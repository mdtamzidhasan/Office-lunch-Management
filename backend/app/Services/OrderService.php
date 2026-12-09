<?php

namespace App\Services;

use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;

/**
 * Daily restaurant orders (docs/01 ORD-01..07).
 *
 *  - An order is generated from the SELECTED lunches of one date; the quantity and the unit price are
 *    a snapshot, so later price or selection changes never rewrite it.
 *  - One live (not cancelled) order per date and restaurant. After a cancellation a new one may be
 *    generated; it gets the next `version`. The unique index (date, restaurant, version) is the backstop.
 *  - Status machine prepared -> placed -> confirmed -> delivered; cancelled from any non-final state.
 *    Every change checks the status it started from, so two people cannot both move the same order.
 *  - A lunch that changes after the order is placed/confirmed creates an ADJUSTMENT row; the order's own
 *    figures are only changed by an explicit, audited action (recount while prepared, or actual quantity).
 */
class OrderService
{
    public const TRANSITIONS = [
        'prepared' => ['placed', 'cancelled'],
        'placed' => ['confirmed', 'cancelled'],
        'confirmed' => ['delivered', 'cancelled'],
        'delivered' => [],
        'cancelled' => [],
    ];

    /** Statuses in which a later lunch change must be recorded as an adjustment. */
    public const ADJUSTABLE = ['placed', 'confirmed'];

    public function __construct(
        private readonly MealCalendar $calendar,
        private readonly SettingsService $settings,
        private readonly AuditLogger $audit,
    ) {
    }

    /* ---------------------------------------------------------------- price */

    /** The price in force on $date: the restaurant's own latest one, otherwise the global one. */
    public function priceFor(?int $restaurantId, string $date): ?array
    {
        if ($restaurantId !== null) {
            $own = DB::table('meal_prices')->where('restaurant_id', $restaurantId)->where('effective_from', '<=', $date)
                ->where(fn ($q) => $q->whereNull('effective_to')->orWhere('effective_to', '>=', $date))
                ->orderByDesc('effective_from')->first();
            if ($own) {
                return ['unit_price' => (float) $own->unit_price, 'source' => 'restaurant'];
            }
        }
        $global = DB::table('meal_prices')->whereNull('restaurant_id')->where('effective_from', '<=', $date)
            ->where(fn ($q) => $q->whereNull('effective_to')->orWhere('effective_to', '>=', $date))
            ->orderByDesc('effective_from')->first();

        return $global ? ['unit_price' => (float) $global->unit_price, 'source' => 'global'] : null;
    }

    public function selectedCount(string $date): int
    {
        return (int) DB::table('meal_selections')->where('meal_date', $date)->where('status', 'selected')->count();
    }

    public static function money(float $qty, float $price): float
    {
        return round($qty * $price, 2);
    }

    /* ---------------------------------------------------------------- generate */

    /**
     * What generating an order for this date and restaurant would do, or why it cannot.
     *
     * @return array{date:string, restaurant_id:int, quantity:int, unit_price:float|null, price_source:string|null, estimated_total:float|null, cutoff_at:string, cutoff_reached:bool, existing_order_id:int|null, blockers:list<array{code:string,message:string}>}
     */
    public function preview(string $date, int $restaurantId): array
    {
        $day = $this->calendar->parseDate($date);
        $info = $this->calendar->state($day, $this->calendar->rows($date, $date)->get($date));
        $cutoff = $this->calendar->cutoffAt($day);
        $reached = $this->calendar->now() >= $cutoff;
        $blockers = [];

        $restaurant = DB::table('restaurants')->where('id', $restaurantId)->first();
        if (! $restaurant) {
            $blockers[] = ['code' => 'restaurant_not_found', 'message' => 'That restaurant does not exist.'];
        } elseif ($restaurant->status !== 'active') {
            $blockers[] = ['code' => 'restaurant_not_active', 'message' => 'That restaurant is not active.'];
        }

        if ($info['state'] === MealCalendar::STATE_UNAVAILABLE) {
            $blockers[] = ['code' => 'date_unavailable', 'message' => "There is no lunch service on {$date}, so there is nothing to order."];
        }
        if ($date < $this->calendar->today()->format('Y-m-d')) {
            $blockers[] = ['code' => 'date_in_past', 'message' => "{$date} is already over."];
        }
        if ($this->settings->bool('order.require_cutoff_passed', true) && ! $reached) {
            $blockers[] = ['code' => 'cutoff_not_reached', 'message' => 'The cut-off for this day has not passed yet, so the number of lunches can still change.'];
        }

        $qty = $this->selectedCount($date);
        if ($qty === 0 && $info['state'] !== MealCalendar::STATE_UNAVAILABLE) {
            $blockers[] = ['code' => 'no_meals', 'message' => 'Nobody has selected a lunch for this day.'];
        }

        $price = $this->priceFor($restaurantId, $date);
        if ($price === null) {
            $blockers[] = ['code' => 'no_price', 'message' => 'No lunch price is set for this day. Ask an Admin to add one.'];
        }

        $existing = DB::table('orders')->where('order_date', $date)->where('restaurant_id', $restaurantId)->where('status', '!=', 'cancelled')->value('id');
        if ($existing) {
            $blockers[] = ['code' => 'order_exists', 'message' => 'An order for this day and restaurant already exists. Cancel it first to generate a new version.'];
        }

        return [
            'date' => $date, 'restaurant_id' => $restaurantId, 'quantity' => $qty,
            'unit_price' => $price['unit_price'] ?? null, 'price_source' => $price['source'] ?? null,
            'estimated_total' => $price ? self::money($qty, $price['unit_price']) : null,
            'cutoff_at' => $cutoff->toIso8601String(), 'cutoff_reached' => $reached,
            'existing_order_id' => $existing ? (int) $existing : null,
            'blockers' => $blockers,
        ];
    }

    /** @throws ApiException */
    public function generate(User $actor, string $date, int $restaurantId, ?string $notes): int
    {
        $plan = $this->preview($date, $restaurantId);
        if ($plan['blockers'] !== []) {
            $first = $plan['blockers'][0];
            throw new ApiException($first['code'], $first['message'], $first['code'] === 'order_exists' ? 409 : 422,
                ['blockers' => $plan['blockers'], 'order_id' => $plan['existing_order_id']]);
        }

        try {
            return DB::transaction(function () use ($actor, $date, $restaurantId, $notes) {
                // re-check under lock: another request may have generated it a moment ago
                $all = DB::table('orders')->where('order_date', $date)->where('restaurant_id', $restaurantId)->lockForUpdate()->get(['id', 'status', 'version']);
                if ($all->contains(fn ($o) => $o->status !== 'cancelled')) {
                    throw new ApiException('order_exists', 'An order for this day and restaurant already exists.', 409,
                        ['order_id' => (int) $all->firstWhere(fn ($o) => $o->status !== 'cancelled')->id]);
                }

                $qty = $this->selectedCount($date);
                $price = $this->priceFor($restaurantId, $date);
                $now = $this->stamp();
                $version = (int) ($all->max('version') ?? 0) + 1;

                $id = DB::table('orders')->insertGetId([
                    'order_date' => $date, 'restaurant_id' => $restaurantId, 'version' => $version, 'status' => 'prepared',
                    'estimated_qty' => $qty, 'unit_price' => $price['unit_price'], 'estimated_total' => self::money($qty, $price['unit_price']),
                    'notes' => $this->clean($notes), 'created_by' => $actor->getKey(), 'created_at' => $now, 'updated_at' => $now,
                ]);
                $this->history($id, null, 'prepared', $actor, null, $now);
                $this->audit->log('order.generated', 'order', $id, null,
                    ['date' => $date, 'restaurant_id' => $restaurantId, 'version' => $version, 'quantity' => $qty, 'unit_price' => $price['unit_price']],
                    $this->source($actor), $actor);

                return $id;
            });
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), 'duplicate key') || str_contains($e->getMessage(), 'UNIQUE KEY')) {
                throw new ApiException('order_exists', 'An order for this day and restaurant already exists.', 409);
            }
            throw $e;
        }
    }

    /** While still `prepared` the estimate may follow the current selections (explicit, audited). */
    public function recount(User $actor, int $orderId): array
    {
        return DB::transaction(function () use ($actor, $orderId) {
            $order = $this->lock($orderId);
            if ($order->status !== 'prepared') {
                throw new ApiException('order_not_editable', 'Only an order that is still being prepared can be recounted. After it is placed, changes are recorded as adjustments.', 409);
            }
            $qty = $this->selectedCount($order->order_date);
            if ($qty === (int) $order->estimated_qty) {
                return ['changed' => false];
            }
            $total = self::money($qty, (float) $order->unit_price);
            DB::table('orders')->where('id', $orderId)->update(['estimated_qty' => $qty, 'estimated_total' => $total, 'updated_at' => $this->stamp()]);
            $this->audit->log('order.recounted', 'order', $orderId,
                ['quantity' => (int) $order->estimated_qty, 'total' => (float) $order->estimated_total],
                ['quantity' => $qty, 'total' => $total], $this->source($actor), $actor);

            return ['changed' => true];
        });
    }

    /* ---------------------------------------------------------------- status */

    /** @throws ApiException */
    public function transition(User $actor, int $orderId, string $to, ?string $note, ?int $actualQty = null): void
    {
        $note = $this->clean($note);

        DB::transaction(function () use ($actor, $orderId, $to, $note, $actualQty) {
            $order = $this->lock($orderId);
            $from = $order->status;

            if (! in_array($to, self::TRANSITIONS[$from] ?? [], true)) {
                throw new ApiException('invalid_transition', "An order that is {$from} cannot become {$to}.", 409,
                    ['from' => $from, 'to' => $to, 'allowed' => self::TRANSITIONS[$from] ?? []]);
            }
            if ($to === 'cancelled' && $note === null) {
                throw new ApiException('reason_required', 'Enter a reason to cancel the order.', 422);
            }
            if ($to === 'placed' && (int) $order->estimated_qty === 0) {
                throw new ApiException('order_empty', 'An order with no lunches cannot be placed.', 422);
            }

            $now = $this->stamp();
            $update = ['status' => $to, 'updated_at' => $now];
            if ($to === 'placed') {
                $update['placed_at'] = $now;
            } elseif ($to === 'confirmed') {
                $update['confirmed_at'] = $now;
            } elseif ($to === 'delivered') {
                $update['delivered_at'] = $now;
                if ($actualQty !== null) {
                    $update['actual_qty'] = $actualQty;
                    $update['actual_total'] = self::money($actualQty, (float) $order->unit_price);
                }
            }

            // the guard on status makes a second, simultaneous change fail instead of overwriting the first
            $moved = DB::table('orders')->where('id', $orderId)->where('status', $from)->update($update);
            if ($moved !== 1) {
                throw new ApiException('order_changed', 'Someone else just changed this order. Reload it and try again.', 409);
            }

            $this->history($orderId, $from, $to, $actor, $note, $now);
            $this->audit->log('order.status_changed', 'order', $orderId, ['status' => $from],
                ['status' => $to, 'note' => $note] + ($actualQty !== null && $to === 'delivered' ? ['actual_qty' => $actualQty] : []),
                $this->source($actor), $actor);
        });
    }

    /** The quantity actually delivered/charged, kept apart from the estimate (ORD-05). */
    public function setActual(User $actor, int $orderId, int $qty): void
    {
        DB::transaction(function () use ($actor, $orderId, $qty) {
            $order = $this->lock($orderId);
            if (! in_array($order->status, ['placed', 'confirmed', 'delivered'], true)) {
                throw new ApiException('order_not_editable', 'The actual quantity can be recorded once the order has been placed.', 409);
            }
            $total = self::money($qty, (float) $order->unit_price);
            DB::table('orders')->where('id', $orderId)->update(['actual_qty' => $qty, 'actual_total' => $total, 'updated_at' => $this->stamp()]);
            $this->audit->log('order.actual_set', 'order', $orderId,
                ['actual_qty' => $order->actual_qty === null ? null : (int) $order->actual_qty],
                ['actual_qty' => $qty, 'actual_total' => $total], $this->source($actor), $actor);
        });
    }

    /* ---------------------------------------------------------------- adjustments */

    /**
     * Called by SelectionService after a lunch really changed. +1 = a lunch was added, -1 = removed.
     * Every placed/confirmed order of that date gets a pending adjustment; the order itself is untouched.
     */
    public function recordSelectionChange(int $userId, string $date, int $delta, User $actor, ?string $reason): void
    {
        $orders = DB::table('orders')->where('order_date', $date)->whereIn('status', self::ADJUSTABLE)->get(['id']);
        foreach ($orders as $o) {
            $id = DB::table('order_adjustments')->insertGetId([
                'order_id' => $o->id, 'user_id' => $userId, 'meal_date' => $date, 'delta_qty' => $delta,
                'reason' => $this->clean($reason), 'created_by' => $actor->getKey(), 'created_at' => $this->stamp(),
            ]);
            $this->audit->log('order.adjustment_recorded', 'order', (int) $o->id, null,
                ['adjustment_id' => $id, 'user_id' => $userId, 'delta' => $delta, 'date' => $date], $this->source($actor), $actor);
        }
    }

    public function resolveAdjustment(User $actor, int $orderId, int $adjustmentId): void
    {
        DB::transaction(function () use ($actor, $orderId, $adjustmentId) {
            $adj = DB::table('order_adjustments')->where('id', $adjustmentId)->where('order_id', $orderId)->lockForUpdate()->first();
            if (! $adj) {
                throw new ApiException('not_found', 'That adjustment does not exist on this order.', 404);
            }
            if ($adj->resolved_at !== null) {
                return; // already resolved: nothing to do
            }
            DB::table('order_adjustments')->where('id', $adjustmentId)->update(['resolved_at' => $this->stamp()]);
            $this->audit->log('order.adjustment_resolved', 'order', $orderId, null,
                ['adjustment_id' => $adjustmentId, 'delta' => (int) $adj->delta_qty], $this->source($actor), $actor);
        });
    }

    /* ---------------------------------------------------------------- helpers */

    private function lock(int $orderId): object
    {
        $order = DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
        if (! $order) {
            throw new ApiException('not_found', 'That order does not exist.', 404);
        }

        return $order;
    }

    private function history(int $orderId, ?string $from, string $to, User $actor, ?string $note, string $now): void
    {
        DB::table('order_status_history')->insert([
            'order_id' => $orderId, 'from_status' => $from, 'to_status' => $to,
            'actor_id' => $actor->getKey(), 'note' => $note, 'created_at' => $now,
        ]);
    }

    private function clean(?string $text): ?string
    {
        $text = $text === null ? null : trim($text);

        return $text === '' ? null : $text;
    }

    private function stamp(): string
    {
        return now()->utc()->format('Y-m-d H:i:s.v');
    }

    private function source(User $actor): string
    {
        $actor->loadMissing('role');

        return $actor->role?->name === 'admin' ? 'admin' : 'manager';
    }
}
