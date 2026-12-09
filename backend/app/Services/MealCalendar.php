<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * All the date rules in one place (docs/01, docs/02 section 2). Every value comes from the
 * Admin-editable settings; nothing about the office, the cut-off or the weekend is fixed in code.
 * Lunch dates are plain office-local calendar dates; the cut-off instant is computed with the
 * timezone database and compared with the SERVER clock, never the browser's.
 */
class MealCalendar
{
    public const STATE_OPEN = 'open';              // employees can change it
    public const STATE_LOCKED = 'locked';          // cut-off has passed (today or later): override only
    public const STATE_PAST = 'past';              // the day is over
    public const STATE_UNAVAILABLE = 'unavailable'; // weekend / holiday / closed: no lunches that day
    public const STATE_BEYOND = 'beyond_horizon';  // further ahead than employees may book
    public const STATE_NOT_OPEN = 'not_open_yet';  // opening window has not started

    public function __construct(private readonly SettingsService $settings)
    {
    }

    public function timezone(): string
    {
        return $this->settings->timezone();
    }

    public function now(): CarbonImmutable
    {
        return CarbonImmutable::now('UTC');
    }

    /** Today's date in the OFFICE timezone, at 00:00 local. */
    public function today(): CarbonImmutable
    {
        return $this->now()->setTimezone($this->timezone())->startOfDay();
    }

    public function parseDate(string $date): CarbonImmutable
    {
        return CarbonImmutable::createFromFormat('!Y-m-d', $date, $this->timezone());
    }

    /** @return int[] ISO weekday numbers (1 = Monday ... 7 = Sunday) */
    public function weekendDays(): array
    {
        return array_map('intval', $this->settings->array('calendar.weekend_days'));
    }

    /** Calendar rows (holidays / enabled / closed dates) for a range, keyed by Y-m-d. */
    public function rows(string $from, string $to): Collection
    {
        return DB::table('calendar_days')
            ->whereBetween('date', [$from, $to])
            ->get(['date', 'kind', 'name', 'meals_enabled'])
            ->keyBy('date');
    }

    /** The instant after which employees may no longer change the lunch of $date (UTC). */
    public function cutoffAt(CarbonImmutable $date): CarbonImmutable
    {
        $time = $this->settings->string('meal.cutoff_time', '10:30');
        $offset = max(0, $this->settings->int('meal.cutoff_day_offset', 0));

        return CarbonImmutable::createFromFormat('Y-m-d H:i', $date->format('Y-m-d').' '.$time, $this->timezone())
            ->subDays($offset)
            ->utc();
    }

    /** How far ahead employees may book, inclusive (office-local date). */
    public function horizonEnd(CarbonImmutable $today): CarbonImmutable
    {
        $value = max(1, $this->settings->int('meal.booking_horizon_value', 1));

        return match ($this->settings->string('meal.booking_horizon_unit', 'month')) {
            'day' => $today->addDays($value),
            'week' => $today->addWeeks($value),
            default => $today->addMonthsNoOverflow($value),
        };
    }

    /**
     * @param  object|null  $row  the calendar_days row for this date, if any
     * @return array{state:string, reason:?string, holiday_name:?string, cutoff_at:CarbonImmutable}
     */
    public function state(CarbonImmutable $date, ?object $row, ?CarbonImmutable $now = null): array
    {
        $now ??= $this->now();
        $today = $now->setTimezone($this->timezone())->startOfDay();
        $cutoff = $this->cutoffAt($date);

        // A calendar row always wins; otherwise the weekend setting decides.
        [$available, $reason] = $row
            ? ((bool) $row->meals_enabled ? [true, null] : [false, $row->kind === 'holiday' ? 'holiday' : 'closed'])
            : (in_array($date->dayOfWeekIso, $this->weekendDays(), true) ? [false, 'weekend'] : [true, null]);

        $base = [
            'reason' => $reason,
            'holiday_name' => $row && $row->kind === 'holiday' ? ($row->name ?: null) : null,
            'cutoff_at' => $cutoff,
        ];

        if (! $available) {
            return ['state' => self::STATE_UNAVAILABLE] + $base;
        }
        if ($date < $today) {
            return ['state' => self::STATE_PAST] + $base;
        }
        if ($date > $this->horizonEnd($today)) {
            return ['state' => self::STATE_BEYOND] + $base;
        }

        $window = $this->settings->get('meal.opening_window_days_before');
        if ($window !== null && $date->subDays((int) $window)->startOfDay() > $today) {
            return ['state' => self::STATE_NOT_OPEN] + $base;
        }

        // At or after the cut-off instant the day is locked (10:30:00 itself is already locked).
        return ['state' => $now >= $cutoff ? self::STATE_LOCKED : self::STATE_OPEN] + $base;
    }
}
