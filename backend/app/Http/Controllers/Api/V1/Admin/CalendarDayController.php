<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Services\AuditLogger;
use App\Services\MealCalendar;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Holidays and per-date overrides (docs/02 section 3.9). The Bangladesh government holiday list
 * is entered here by the Admin each year: the dates (especially the Islamic-calendar ones) change
 * every year, so nothing is hardcoded or guessed.
 */
class CalendarDayController extends Controller
{
    public function __construct(private readonly MealCalendar $calendar, private readonly AuditLogger $audit)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $year = (int) ($request->validate(['year' => ['nullable', 'integer', 'between:2000,2100']])['year'] ?? $this->calendar->today()->year);
        $from = sprintf('%04d-01-01', $year);
        $to = sprintf('%04d-12-31', $year);

        $counts = DB::table('meal_selections')->where('status', 'selected')->whereBetween('meal_date', [$from, $to])
            ->selectRaw('meal_date, COUNT(*) as n')->groupBy('meal_date')->pluck('n', 'meal_date');

        $days = DB::table('calendar_days')->whereBetween('date', [$from, $to])->orderBy('date')->get()
            ->map(fn ($r) => $this->shape($r, (int) ($counts[$r->date] ?? 0)))->values();

        return ApiResponse::success($days, 200, ['year' => $year, 'weekend_days' => $this->calendar->weekendDays()]);
    }

    public function upsert(Request $request, string $date): JsonResponse
    {
        $this->assertDate($date);
        $data = $request->validate([
            'kind' => ['required', Rule::in(['holiday', 'weekend_enabled', 'workday_override'])],
            'name' => ['nullable', 'string', 'max:150'],
            'meals_enabled' => ['required', 'boolean'],
            'cancel_existing' => ['sometimes', 'boolean'],
        ]);

        // "open this date" must enable lunches; "close this normal workday" must disable them
        if ($data['kind'] === 'weekend_enabled' && ! $data['meals_enabled']) {
            throw ValidationException::withMessages(['meals_enabled' => ['Opening a date means lunches are enabled.']]);
        }
        if ($data['kind'] === 'workday_override' && $data['meals_enabled']) {
            throw ValidationException::withMessages(['meals_enabled' => ['Closing a date means lunches are disabled.']]);
        }

        $actor = $request->user();
        $cancelled = 0;

        $row = DB::transaction(function () use ($date, $data, $actor, &$cancelled) {
            $existing = DB::table('calendar_days')->where('date', $date)->lockForUpdate()->first();
            $cancelled = $this->releaseSelectionsIfClosing($date, (bool) $data['meals_enabled'], (bool) ($data['cancel_existing'] ?? false), $actor);
            $now = now()->utc()->format('Y-m-d H:i:s.v');
            $values = [
                'kind' => $data['kind'], 'name' => ($data['name'] ?? null) ?: null,
                'meals_enabled' => $data['meals_enabled'] ? 1 : 0, 'source' => 'admin', 'updated_at' => $now,
            ];

            if ($existing) {
                DB::table('calendar_days')->where('date', $date)->update($values);
            } else {
                DB::table('calendar_days')->insert($values + ['date' => $date, 'created_by' => $actor->getKey(), 'created_at' => $now]);
            }

            $after = DB::table('calendar_days')->where('date', $date)->first();
            $this->audit->log('calendar.day_set', 'calendar_day', (int) $after->id,
                $existing ? ['kind' => $existing->kind, 'name' => $existing->name, 'meals_enabled' => (bool) $existing->meals_enabled] : null,
                ['date' => $date, 'kind' => $after->kind, 'name' => $after->name, 'meals_enabled' => (bool) $after->meals_enabled, 'cancelled_meals' => $cancelled],
                'admin', $actor);

            return $after;
        });

        return ApiResponse::success($this->shape($row, 0) + ['cancelled_meals' => $cancelled]);
    }

    /**
     * One click adds the fixed-date national days of a year. Existing rows are never touched, and a
     * date that already has selected lunches is skipped and reported (closing it needs the explicit
     * confirmation of the normal "add a date" flow).
     */
    public function addFixedHolidays(Request $request): JsonResponse
    {
        $year = (int) $request->validate(['year' => ['required', 'integer', 'between:2000,2100']])['year'];
        $actor = $request->user();
        $added = [];
        $skipped = [];

        DB::transaction(function () use ($year, $actor, &$added, &$skipped) {
            $now = now()->utc()->format('Y-m-d H:i:s.v');
            foreach (\App\Support\BangladeshFixedHolidays::for($year) as $date => $name) {
                if (DB::table('calendar_days')->where('date', $date)->exists()) {
                    $skipped[] = ['date' => $date, 'name' => $name, 'why' => 'already_set'];
                    continue;
                }
                if (DB::table('meal_selections')->where('meal_date', $date)->where('status', 'selected')->exists()) {
                    $skipped[] = ['date' => $date, 'name' => $name, 'why' => 'has_selected_meals'];
                    continue;
                }
                DB::table('calendar_days')->insert([
                    'date' => $date, 'kind' => 'holiday', 'name' => $name, 'meals_enabled' => 0, 'source' => 'seed',
                    'created_by' => $actor->getKey(), 'created_at' => $now, 'updated_at' => $now,
                ]);
                $added[] = ['date' => $date, 'name' => $name];
            }

            if ($added !== []) {
                $this->audit->log('calendar.fixed_holidays_added', 'calendar_day', null, null,
                    ['year' => $year, 'dates' => array_column($added, 'date')], 'admin', $actor);
            }
        });

        return ApiResponse::success(['year' => $year, 'added' => $added, 'skipped' => $skipped]);
    }

    /** Removing a row puts the date back under the normal weekend rule. */
    public function destroy(Request $request, string $date): JsonResponse
    {
        $this->assertDate($date);
        $actor = $request->user();
        $cancel = $request->boolean('cancel_existing');
        $cancelled = 0;

        DB::transaction(function () use ($date, $actor, $cancel, &$cancelled) {
            $existing = DB::table('calendar_days')->where('date', $date)->lockForUpdate()->first();
            if (! $existing) {
                throw new ApiException('not_found', 'There is no special setting for this date.', 404);
            }

            $weekend = in_array($this->calendar->parseDate($date)->dayOfWeekIso, $this->calendar->weekendDays(), true);
            $cancelled = $this->releaseSelectionsIfClosing($date, ! $weekend, $cancel, $actor);

            DB::table('calendar_days')->where('date', $date)->delete();
            $this->audit->log('calendar.day_removed', 'calendar_day', (int) $existing->id,
                ['date' => $date, 'kind' => $existing->kind, 'name' => $existing->name, 'meals_enabled' => (bool) $existing->meals_enabled],
                ['cancelled_meals' => $cancelled], 'admin', $actor);
        });

        return ApiResponse::success(['date' => $date, 'cancelled_meals' => $cancelled]);
    }

    /**
     * If the date is about to stop having a lunch service while people have selected lunches on it,
     * refuse unless the Admin explicitly says to cancel them (never silently). Past days are history
     * and are never rewritten.
     */
    private function releaseSelectionsIfClosing(string $date, bool $willBeAvailable, bool $cancelExisting, $actor): int
    {
        if ($willBeAvailable) {
            return 0;
        }

        $selected = DB::table('meal_selections')->where('meal_date', $date)->where('status', 'selected')->lockForUpdate()->get(['id', 'user_id']);
        if ($selected->isEmpty()) {
            return 0;
        }

        if ($this->calendar->parseDate($date) < $this->calendar->today()) {
            throw new ApiException('history_locked', "{$date} is already over and has recorded lunches, so it cannot be closed.", 409, ['count' => $selected->count()]);
        }
        if (! $cancelExisting) {
            throw new ApiException('date_has_selections',
                "{$selected->count()} employee(s) have selected a lunch on {$date}. Confirm to cancel those lunches.", 409, ['count' => $selected->count()]);
        }

        $now = now()->utc()->format('Y-m-d H:i:s.v');
        foreach ($selected as $row) {
            DB::table('meal_selections')->where('id', $row->id)->update([
                'status' => 'cancelled', 'source' => 'system', 'changed_by' => $actor->getKey(),
                'override_reason' => 'Date closed by an administrator', 'updated_at' => $now,
            ]);
            DB::table('meal_selection_events')->insert([
                'meal_selection_id' => $row->id, 'user_id' => $row->user_id, 'meal_date' => $date, 'from_status' => 'selected',
                'to_status' => 'cancelled', 'actor_id' => $actor->getKey(), 'source' => 'system',
                'reason' => 'Date closed by an administrator', 'created_at' => $now,
            ]);
        }

        return $selected->count();
    }

    private function assertDate(string $date): void
    {
        if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || ! checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
            throw ValidationException::withMessages(['date' => ['That is not a real date (use YYYY-MM-DD).']]);
        }
    }

    private function shape(object $r, int $selections): array
    {
        return [
            'date' => $r->date, 'kind' => $r->kind, 'name' => $r->name,
            'meals_enabled' => (bool) $r->meals_enabled, 'source' => $r->source, 'selected_meals' => $selections,
        ];
    }
}
