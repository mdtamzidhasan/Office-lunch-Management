<?php

namespace App\Support;

use Illuminate\Validation\Rule;

/**
 * Which settings the Admin screen may change, and what a valid value looks like. The keys
 * contain dots, so values are validated one by one rather than through Laravel's nested rules.
 */
final class EditableSettings
{
    /** @return array<string, array> key => validation rules for its value */
    public static function rules(): array
    {
        return [
            'office.name' => ['required', 'string', 'max:120'],
            'office.timezone' => ['required', 'string', Rule::in(\DateTimeZone::listIdentifiers())],
            'calendar.weekend_days' => ['present', 'array', 'max:7'], // empty = no weekend at all
            'meal.cutoff_time' => ['required', 'string', 'regex:/^([01]\d|2[0-3]):[0-5]\d$/'],
            'meal.cutoff_day_offset' => ['required', 'integer', 'between:0,14'],
            'meal.booking_horizon_value' => ['required', 'integer', 'between:1,36'],
            'meal.booking_horizon_unit' => ['required', Rule::in(['day', 'week', 'month'])],
            'meal.opening_window_days_before' => ['nullable', 'integer', 'between:0,365'],
            'meal.override_allow_past' => ['required', 'boolean'],
            'meal.bulk_max_dates' => ['required', 'integer', 'between:1,93'],
            'meal.sheet_max_days' => ['required', 'integer', 'between:1,62'],
            'meal.export_max_employees' => ['required', 'integer', 'between:1,20000'],
            'dashboard.recent_activity_limit' => ['required', 'integer', 'between:1,50'],
            'dashboard.lookahead_days' => ['required', 'integer', 'between:1,60'],
            'order.require_cutoff_passed' => ['required', 'boolean'],
            'report.max_days' => ['required', 'integer', 'between:1,1096'],
            'notify.reminders_enabled' => ['required', 'boolean'],
            'notify.reminder_minutes_before_cutoff' => ['required', 'integer', 'between:1,1440'],
            'notify.keep_read_days' => ['required', 'integer', 'between:1,3650'],
            'audit.export_max_rows' => ['required', 'integer', 'between:1,200000'],
            'office.currency' => ['required', 'string', 'regex:/^[A-Z]{3}$/'],
        ];
    }

    /** @return string[] */
    public static function keys(): array
    {
        return array_keys(self::rules());
    }

    /** Extra check for the weekend list: ISO weekdays 1-7, no repeats. */
    public static function weekendDaysValid(mixed $value): bool
    {
        if (! is_array($value)) {
            return false;
        }
        foreach ($value as $day) {
            if (! is_int($day) || $day < 1 || $day > 7) {
                return false;
            }
        }

        return count($value) === count(array_unique($value));
    }
}
