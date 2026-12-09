<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Services\AuditLogger;
use App\Services\MealCalendar;
use App\Services\OrderService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Restaurants and lunch prices (ORD-01, ORD-02). Restaurants are never deleted (orders point at them):
 * they are deactivated. Prices are history: a new price starts on its date and closes the previous one;
 * orders keep the price they were generated with, so a price change never rewrites an order.
 */
class RestaurantController extends Controller
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly OrderService $orders,
        private readonly MealCalendar $calendar,
        private readonly SettingsService $settings,
    ) {
    }

    public function index(): JsonResponse
    {
        $today = $this->calendar->today()->format('Y-m-d');
        $counts = DB::table('orders')->selectRaw('restaurant_id, COUNT(*) as n')->groupBy('restaurant_id')->pluck('n', 'restaurant_id');

        return ApiResponse::success(
            DB::table('restaurants')->orderBy('name')->get()->map(fn ($r) => $this->shape($r, $today, (int) ($counts[$r->id] ?? 0)))->values(),
            200,
            ['currency' => $this->settings->string('office.currency', 'BDT')],
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request);

        $id = DB::transaction(function () use ($data, $request) {
            $now = $this->stamp();
            // the first restaurant becomes the default so order screens have a sensible starting point
            $makeDefault = ($data['is_default'] ?? false) || ! DB::table('restaurants')->exists();
            if ($makeDefault) {
                DB::table('restaurants')->where('is_default', 1)->update(['is_default' => 0, 'updated_at' => $now]);
            }
            $id = DB::table('restaurants')->insertGetId([
                'name' => trim($data['name']), 'contact_person' => $data['contact_person'] ?? null, 'phone' => $data['phone'] ?? null,
                'address' => $data['address'] ?? null, 'notes' => $data['notes'] ?? null,
                'status' => 'active', 'is_default' => $makeDefault ? 1 : 0, 'created_at' => $now, 'updated_at' => $now,
            ]);
            $this->audit->log('restaurant.created', 'restaurant', $id, null, ['name' => trim($data['name']), 'is_default' => $makeDefault], $this->source($request), $request->user());

            return $id;
        });

        return ApiResponse::success($this->one($id), 201);
    }

    public function update(Request $request, int $restaurant): JsonResponse
    {
        $current = DB::table('restaurants')->where('id', $restaurant)->first();
        if (! $current) {
            throw new ApiException('not_found', 'That restaurant does not exist.', 404);
        }
        $data = $this->validated($request, $restaurant, true);

        DB::transaction(function () use ($current, $data, $request) {
            $now = $this->stamp();
            $default = (bool) $data['is_default'];

            if ($default && $data['status'] !== 'active') {
                throw new ApiException('default_must_be_active', 'The default restaurant must be active.', 422);
            }
            if (! $default && (bool) $current->is_default && $data['status'] === 'active') {
                throw new ApiException('default_required', 'Choose another restaurant as the default instead of removing this one.', 422);
            }
            if ((bool) $current->is_default && $data['status'] !== 'active') {
                throw new ApiException('default_must_be_active', 'The default restaurant cannot be deactivated. Make another restaurant the default first.', 422);
            }
            if ($default && ! (bool) $current->is_default) {
                DB::table('restaurants')->where('is_default', 1)->update(['is_default' => 0, 'updated_at' => $now]);
            }

            $new = [
                'name' => trim($data['name']), 'contact_person' => $data['contact_person'] ?? null, 'phone' => $data['phone'] ?? null,
                'address' => $data['address'] ?? null, 'notes' => $data['notes'] ?? null,
                'status' => $data['status'], 'is_default' => $default ? 1 : 0,
            ];
            $before = array_intersect_key((array) $current, $new);
            $changes = array_filter($new, fn ($v, $k) => (string) $before[$k] !== (string) $v, ARRAY_FILTER_USE_BOTH);
            if ($changes !== []) {
                DB::table('restaurants')->where('id', $current->id)->update($new + ['updated_at' => $now]);
                $this->audit->log('restaurant.updated', 'restaurant', (int) $current->id, array_intersect_key($before, $changes), $changes, $this->source($request), $request->user());
            }
        });

        return ApiResponse::success($this->one($restaurant));
    }

    /* ---------------------------------------------------------------- prices */

    /** Price history of one restaurant, or of the global default when restaurant_id is not given. */
    public function prices(Request $request): JsonResponse
    {
        $request->validate(['restaurant_id' => ['nullable', 'integer', Rule::exists('restaurants', 'id')]]);
        $rid = $request->query('restaurant_id');

        $rows = DB::table('meal_prices')->when($rid, fn ($q) => $q->where('restaurant_id', $rid), fn ($q) => $q->whereNull('restaurant_id'))
            ->orderByDesc('effective_from')->get();
        $names = DB::table('users')->whereIn('id', $rows->pluck('created_by')->filter()->unique())->pluck('name', 'id');

        return ApiResponse::success($rows->map(fn ($p) => [
            'id' => (int) $p->id, 'restaurant_id' => $p->restaurant_id === null ? null : (int) $p->restaurant_id,
            'unit_price' => (float) $p->unit_price, 'effective_from' => $p->effective_from, 'effective_to' => $p->effective_to,
            'created_by' => $names[$p->created_by] ?? null,
        ])->values(), 200, ['currency' => $this->settings->string('office.currency', 'BDT')]);
    }

    public function addPrice(Request $request): JsonResponse
    {
        $data = $request->validate([
            'restaurant_id' => ['nullable', 'integer', Rule::exists('restaurants', 'id')],
            'unit_price' => ['required', 'numeric', 'min:0', 'max:99999999.99', 'regex:/^\d+(\.\d{1,2})?$/'],
            'effective_from' => ['required', 'date_format:Y-m-d'],
        ]);
        $rid = $data['restaurant_id'] ?? null;
        $from = $data['effective_from'];

        $id = DB::transaction(function () use ($data, $rid, $from, $request) {
            $scope = fn () => DB::table('meal_prices')->when($rid, fn ($q) => $q->where('restaurant_id', $rid), fn ($q) => $q->whereNull('restaurant_id'));

            if ($scope()->where('effective_from', $from)->lockForUpdate()->exists()) {
                throw new ApiException('price_exists_for_date', "A price already starts on {$from}. Choose another start date.", 422);
            }

            // the previous price (if any) ends the day before; this one ends the day before the next one (if any)
            $previous = $scope()->where('effective_from', '<', $from)->orderByDesc('effective_from')->first();
            $next = $scope()->where('effective_from', '>', $from)->orderBy('effective_from')->first();
            $day = CarbonImmutable::createFromFormat('!Y-m-d', $from, 'UTC');
            $now = $this->stamp();

            if ($previous) {
                $scope()->where('id', $previous->id)->update(['effective_to' => $day->subDay()->format('Y-m-d'), 'updated_at' => $now]);
            }
            $id = DB::table('meal_prices')->insertGetId([
                'restaurant_id' => $rid, 'unit_price' => $data['unit_price'], 'effective_from' => $from,
                'effective_to' => $next ? CarbonImmutable::createFromFormat('!Y-m-d', $next->effective_from, 'UTC')->subDay()->format('Y-m-d') : null,
                'created_by' => $request->user()->getKey(), 'created_at' => $now, 'updated_at' => $now,
            ]);
            $this->audit->log('price.added', 'meal_price', $id, null,
                ['restaurant_id' => $rid, 'unit_price' => (float) $data['unit_price'], 'effective_from' => $from], $this->source($request), $request->user());

            return $id;
        });

        $row = DB::table('meal_prices')->where('id', $id)->first();

        return ApiResponse::success([
            'id' => (int) $row->id, 'restaurant_id' => $row->restaurant_id === null ? null : (int) $row->restaurant_id,
            'unit_price' => (float) $row->unit_price, 'effective_from' => $row->effective_from, 'effective_to' => $row->effective_to,
        ], 201);
    }

    /* ---------------------------------------------------------------- helpers */

    private function validated(Request $request, ?int $ignoreId = null, bool $full = false): array
    {
        return $request->validate([
            'name' => ['required', 'string', 'max:150', Rule::unique('restaurants', 'name')->ignore($ignoreId)],
            'contact_person' => ['nullable', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:30'],
            'address' => ['nullable', 'string', 'max:300'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'is_default' => [$full ? 'required' : 'nullable', 'boolean'],
            'status' => [$full ? 'required' : 'nullable', 'in:active,inactive'],
        ]);
    }

    private function one(int $id): array
    {
        $r = DB::table('restaurants')->where('id', $id)->first();

        return $this->shape($r, $this->calendar->today()->format('Y-m-d'), (int) DB::table('orders')->where('restaurant_id', $id)->count());
    }

    private function shape(object $r, string $today, int $orders): array
    {
        $price = $this->orders->priceFor((int) $r->id, $today);

        return [
            'id' => (int) $r->id, 'name' => $r->name, 'contact_person' => $r->contact_person, 'phone' => $r->phone,
            'address' => $r->address, 'notes' => $r->notes, 'status' => $r->status, 'is_default' => (bool) $r->is_default,
            'current_price' => $price['unit_price'] ?? null, 'price_source' => $price['source'] ?? null, 'orders_count' => $orders,
        ];
    }

    private function stamp(): string
    {
        return now()->utc()->format('Y-m-d H:i:s.v');
    }

    private function source(Request $request): string
    {
        $request->user()->loadMissing('role');

        return $request->user()->role?->name === 'admin' ? 'admin' : 'manager';
    }
}
