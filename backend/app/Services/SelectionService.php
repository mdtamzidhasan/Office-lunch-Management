<?php

namespace App\Services;

use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;

/**
 * Create / change / cancel one person's lunch for one date, with every rule the server must
 * enforce itself (docs/01 section 5):
 *  - default is Not Selected: no row means no lunch, and only status 'selected' is ever counted;
 *  - one row per employee per date (unique index), repeated requests change nothing;
 *  - weekends/holidays/closed dates, past dates, the booking horizon, the opening window and the
 *    cut-off are decided HERE from settings and the server clock, never from the request;
 *  - after the cut-off only a holder of `meal.override` may change it, and only with a reason;
 *  - every change leaves an event row; overrides and changes on behalf also leave an audit row.
 */
class SelectionService
{
    public function __construct(
        private readonly MealCalendar $calendar,
        private readonly SettingsService $settings,
        private readonly AuditLogger $audit,
    ) {
    }

    /**
     * @return array{date:string, status:string, changed:bool, override:bool}
     *
     * @throws ApiException when a rule forbids the change
     */
    public function change(User $employee, string $date, bool $selected, User $actor, ?string $reason = null): array
    {
        $reason = $reason === null ? null : trim($reason);
        $reason = $reason === '' ? null : $reason;
        $own = $actor->is($employee);

        if (! $own && ! $employee->isActive()) {
            throw new ApiException('employee_not_active', 'Lunches cannot be set for an account that is not active.', 422);
        }

        $day = $this->calendar->parseDate($date);
        $info = $this->calendar->state($day, $this->calendar->rows($date, $date)->get($date));
        $override = $this->authorise($info, $actor, $reason, $date);

        $source = ($own && ! $override) ? 'employee' : $this->actorSource($actor);
        $note = ($override || ! $own) ? $reason : null; // an employee's own request can never carry a bypass note

        return $this->withDuplicateRetry(fn () => DB::transaction(
            fn () => $this->apply($employee, $date, $selected, $actor, $source, $note, $override, ! $own)
        ));
    }

    /**
     * Same rules per date; each date commits on its own, so valid dates are saved and the
     * invalid ones are reported (partial success is explicit).
     *
     * @param  string[]  $dates
     * @return array{results: array<int, array<string, mixed>>, summary: array<string,int>}
     */
    public function bulk(User $employee, array $dates, bool $selected, User $actor, ?string $reason = null): array
    {
        $results = [];
        $summary = ['requested' => 0, 'changed' => 0, 'unchanged' => 0, 'failed' => 0];

        $unique = array_values(array_unique($dates));
        sort($unique);

        foreach ($unique as $date) {
            $summary['requested']++;
            try {
                $r = $this->change($employee, $date, $selected, $actor, $reason);
                $r['ok'] = true;
                $summary[$r['changed'] ? 'changed' : 'unchanged']++;
                $results[] = $r;
            } catch (ApiException $e) {
                $summary['failed']++;
                $results[] = ['date' => $date, 'ok' => false, 'code' => $e->errorCode, 'message' => $e->getMessage()];
            }
        }

        return ['results' => $results, 'summary' => $summary];
    }

    /** Decide whether the change is allowed; returns true when it is an override. */
    private function authorise(array $info, User $actor, ?string $reason, string $date): bool
    {
        $canOverride = $actor->hasPermission('meal.override');

        switch ($info['state']) {
            case MealCalendar::STATE_OPEN:
                return false;

            case MealCalendar::STATE_UNAVAILABLE:
                throw new ApiException('date_unavailable', match ($info['reason']) {
                    'weekend' => "{$date} is a weekend day, so there is no lunch service.",
                    'holiday' => "{$date} is a holiday".($info['holiday_name'] ? " ({$info['holiday_name']})" : '').', so there is no lunch service.',
                    default => "Lunches are closed on {$date}.",
                }, 422, ['reason' => $info['reason']]);

            case MealCalendar::STATE_BEYOND:
                throw new ApiException('beyond_booking_horizon', "{$date} is further ahead than lunches can be booked.", 422);

            case MealCalendar::STATE_NOT_OPEN:
                throw new ApiException('selection_not_open', "Selection for {$date} has not opened yet.", 422);

            case MealCalendar::STATE_PAST:
                if (! ($canOverride && $this->settings->bool('meal.override_allow_past'))) {
                    throw new ApiException('date_in_past', "{$date} is already over, so it can no longer be changed.", 422);
                }
                break;

            case MealCalendar::STATE_LOCKED:
                if (! $canOverride) {
                    throw new ApiException('selection_locked', sprintf(
                        'Changes for %s closed at %s (%s).', $date,
                        $info['cutoff_at']->setTimezone($this->calendar->timezone())->format('g:i A'), $this->calendar->timezone(),
                    ), 422, ['can_override' => false, 'cutoff_at' => $info['cutoff_at']->toIso8601String()]);
                }
                break;
        }

        // past or locked, and the actor may override: a reason is mandatory
        if ($reason === null) {
            throw new ApiException('override_reason_required',
                'This day is closed for normal changes. Enter a reason to change it anyway.', 422,
                ['can_override' => true, 'cutoff_at' => $info['cutoff_at']->toIso8601String()]);
        }

        return true;
    }

    private function actorSource(User $actor): string
    {
        $actor->loadMissing('role');

        return $actor->role?->name === 'admin' ? 'admin' : 'manager';
    }

    private function apply(User $employee, string $date, bool $selected, User $actor, string $source, ?string $note, bool $override, bool $onBehalf): array
    {
        $target = $selected ? 'selected' : 'cancelled';
        $row = $this->lockRow($employee->getKey(), $date);
        $now = now()->utc()->format('Y-m-d H:i:s.v');
        $result = ['date' => $date, 'status' => $selected ? 'selected' : 'not_selected', 'changed' => false, 'override' => $override];

        if ($row === null && ! $selected) {
            return $result;                       // already Not Selected (no row): nothing to do
        }
        if ($row !== null && $row->status === $target) {
            return $result + ['status' => $selected ? 'selected' : 'not_selected']; // repeated request: idempotent
        }

        $before = $row?->status;

        if ($row === null) {
            $id = DB::table('meal_selections')->insertGetId([
                'user_id' => $employee->getKey(), 'meal_date' => $date, 'status' => $target, 'source' => $source,
                'changed_by' => $actor->getKey(), 'override_reason' => $note, 'created_at' => $now, 'updated_at' => $now,
            ]);
        } else {
            $id = (int) $row->id;
            DB::table('meal_selections')->where('id', $id)->update([
                'status' => $target, 'source' => $source, 'changed_by' => $actor->getKey(),
                'override_reason' => $note, 'updated_at' => $now,
            ]);
        }

        DB::table('meal_selection_events')->insert([
            'meal_selection_id' => $id, 'user_id' => $employee->getKey(), 'meal_date' => $date,
            'from_status' => $before, 'to_status' => $target, 'actor_id' => $actor->getKey(),
            'source' => $source, 'reason' => $note, 'created_at' => $now,
        ]);

        if ($override || $onBehalf) {
            $this->audit->log($override ? 'meal.override' : 'meal.set_for_other', 'meal_selection', $id,
                ['status' => $before ?? 'not_selected'],
                ['status' => $target, 'date' => $date, 'user_id' => $employee->getKey(), 'reason' => $note],
                $source, $actor);
        }

        // someone else changed this person's lunch: tell them (their own changes need no notice)
        if ($onBehalf) {
            app(NotificationService::class)->notify(
                $employee->getKey(), 'lunch_changed_by_manager',
                'Your lunch was '.($selected ? 'added' : 'cancelled').' for '.\Carbon\CarbonImmutable::createFromFormat('!Y-m-d', $date)->format('D j M'),
                "{$actor->name} changed it".($note ? ". Reason: {$note}" : '.'),
                ['date' => $date, 'status' => $selected ? 'selected' : 'cancelled'],
            );
        }

        // an order already placed with the restaurant is never rewritten: the change becomes an adjustment to review
        if ($before === 'selected' || $target === 'selected') {
            app(OrderService::class)->recordSelectionChange($employee->getKey(), $date, $selected ? 1 : -1, $actor, $note);
        }

        return ['changed' => true] + $result;
    }

    /** Overridable in tests to simulate a read that misses a row another request just inserted. */
    protected function lockRow(int $userId, string $date): ?object
    {
        return DB::table('meal_selections')->where('user_id', $userId)->where('meal_date', $date)->lockForUpdate()->first();
    }

    /** Two simultaneous first-time requests can both try to insert; the unique index stops one, which then re-reads and applies. */
    private function withDuplicateRetry(callable $work): array
    {
        try {
            return $work();
        } catch (QueryException $e) {
            if (! (str_contains($e->getMessage(), 'duplicate key') || str_contains($e->getMessage(), 'UNIQUE KEY'))) {
                throw $e;
            }

            return $work();
        }
    }
}
