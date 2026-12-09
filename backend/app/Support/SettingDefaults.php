<?php

namespace App\Support;

/**
 * First-install defaults for Admin-editable settings (docs/01 "nothing hardcoded").
 * These are inserted once; after that the database value always wins.
 * key => [value, type, group, label, description]
 */
final class SettingDefaults
{
    public static function all(): array
    {
        return [
            'office.name' => ['Office', 'string', 'office', 'Office name', 'Shown in the app and in reports.'],
            'office.timezone' => ['Asia/Dhaka', 'string', 'office', 'Office timezone', 'IANA timezone used for lunch dates and the cut-off.'],

            'office.currency' => ['BDT', 'string', 'office', 'Currency', 'Three-letter currency code (for example BDT) used to show lunch prices and order totals.'],

            'calendar.weekend_days' => [[5, 6], 'json', 'calendar', 'Weekend days', 'ISO weekday numbers (1=Mon ... 7=Sun). Default Friday and Saturday.'],

            'meal.cutoff_time' => ['10:30', 'time', 'meal', 'Cut-off time', 'Local time (HH:MM) after which employees can no longer change a lunch.'],
            'meal.cutoff_day_offset' => [0, 'int', 'meal', 'Cut-off day offset', 'Days before the lunch date the cut-off applies (0 = same day).'],
            'meal.booking_horizon_value' => [1, 'int', 'meal', 'Booking horizon (amount)', 'How far ahead employees may select.'],
            'meal.booking_horizon_unit' => ['month', 'string', 'meal', 'Booking horizon (unit)', 'day, week or month.'],
            'meal.opening_window_days_before' => [null, 'int', 'meal', 'Selection opening window', 'Days before the lunch date selection opens (empty = always open within the horizon).'],
            'meal.override_allow_past' => [false, 'bool', 'meal', 'Allow overrides on past dates', 'If on, people with the override permission may also change lunches of days that are already over (reason required).'],
            'meal.bulk_max_dates' => [62, 'int', 'meal', 'Most days in one bulk change', 'Upper limit of dates accepted by one bulk selection request.'],
            'meal.export_max_employees' => [2000, 'int', 'meal', 'Most employees in one export', 'Upper limit of employee rows in one lunch-sheet export.'],
            'dashboard.recent_activity_limit' => [10, 'int', 'dashboard', 'Recent activity rows', 'How many recent administrative actions the dashboard lists.'],
            'dashboard.lookahead_days' => [14, 'int', 'dashboard', 'Next lunch day look-ahead', 'How many days ahead the dashboard looks for the next day with a lunch service.'],
            'meal.sheet_max_days' => [31, 'int', 'meal', 'Longest lunch-sheet range', 'Most days the manager lunch sheet can show at once.'],

            'order.require_cutoff_passed' => [true, 'bool', 'order', 'Orders only after the cut-off', 'If on, a restaurant order for a day can be generated only once that day\'s cut-off has passed, so the quantity is final. Turn off to allow earlier (changes after placing are then recorded as adjustments).'],

            'report.max_days' => [366, 'int', 'report', 'Longest report range', 'Most days one report or report export may cover.'],

            'notify.reminders_enabled' => [true, 'bool', 'notifications', 'Send cut-off reminders', 'If on, people who have not chosen a lunch get an in-app reminder shortly before the cut-off.'],
            'notify.keep_read_days' => [90, 'int', 'notifications', 'Keep read notifications for (days)', 'Notifications read more than this many days ago are deleted every night. Unread ones are kept.'],
            'audit.export_max_rows' => [20000, 'int', 'audit', 'Most entries in one audit export', 'Upper limit of audit log entries in one Excel export.'],

            'notify.reminder_minutes_before_cutoff' => [30, 'int', 'notifications', 'Reminder lead time', 'Minutes before the cut-off to remind employees.'],

            'auth.reset_token_minutes' => [60, 'int', 'auth', 'Password reset link lifetime', 'Minutes a reset link stays valid.'],
            'auth.password_min_length' => [8, 'int', 'auth', 'Minimum password length', 'Applies to registration, reset and change.'],

            'ratelimit.register_per_minute' => [5, 'int', 'security', 'Registrations per minute', 'Per IP address.'],
            'ratelimit.login_per_minute' => [5, 'int', 'security', 'Login attempts per minute', 'Per email + IP address.'],
            'ratelimit.password_reset_per_minute' => [5, 'int', 'security', 'Password reset requests per minute', 'Per IP address.'],

            'pagination.default_per_page' => [20, 'int', 'system', 'Default page size', 'Rows per page when the client does not ask.'],
            'pagination.max_per_page' => [100, 'int', 'system', 'Maximum page size', 'Upper limit for per_page.'],
        ];
    }

    public static function defaultValue(string $key): mixed
    {
        return self::all()[$key][0] ?? null;
    }
}
