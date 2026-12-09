<?php

namespace Tests\Feature\Meals;

use App\Services\MealCalendar;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/** The date rules themselves (MealCalendar), independent of HTTP. */
class MealCalendarRulesTest extends MealTestCase
{
    private function cal(): MealCalendar
    {
        return app(MealCalendar::class);
    }

    private function state(string $date): string
    {
        $c = $this->cal();

        return $c->state($c->parseDate($date), $c->rows($date, $date)->get($date))['state'];
    }

    public function test_the_default_cutoff_is_10_30_office_time_which_is_04_30_utc_in_dhaka(): void
    {
        $this->assertSame('2026-11-30T04:30:00+00:00', $this->cal()->cutoffAt($this->cal()->parseDate(self::TODAY))->toIso8601String());
    }

    public function test_a_day_is_open_until_the_cutoff_instant_and_locked_from_that_instant(): void
    {
        $this->at('2026-11-30 10:29:59');
        $this->assertSame('open', $this->state(self::TODAY));

        $this->at('2026-11-30 10:30:00');
        $this->assertSame('locked', $this->state(self::TODAY), '10:30:00 itself is already locked');

        $this->at('2026-11-30 10:30:01');
        $this->assertSame('locked', $this->state(self::TODAY));
        $this->assertSame('open', $this->state(self::TUE), 'tomorrow is unaffected by today\'s cut-off');
    }

    public function test_friday_and_saturday_are_weekend_and_sunday_is_a_working_day(): void
    {
        $this->assertSame('unavailable', $this->state(self::FRI));
        $this->assertSame('unavailable', $this->state(self::SAT));
        $this->assertSame('open', $this->state(self::SUN));

        $c = $this->cal();
        $this->assertSame('weekend', $c->state($c->parseDate(self::FRI), null)['reason']);
    }

    public function test_the_weekend_comes_from_the_setting_not_from_code(): void
    {
        $this->setting('calendar.weekend_days', [4]); // Thursday only

        $this->assertSame('open', $this->state(self::FRI));
        $this->assertSame('unavailable', $this->state('2026-12-03')); // a Thursday
    }

    public function test_calendar_rows_beat_the_weekend_rule_in_both_directions(): void
    {
        $this->holiday(self::TUE, 'Some Holiday');
        $this->assertSame('unavailable', $this->state(self::TUE));
        $c = $this->cal();
        $this->assertSame('holiday', $c->state($c->parseDate(self::TUE), $c->rows(self::TUE, self::TUE)->get(self::TUE))['reason']);
        $this->assertSame('Some Holiday', $c->state($c->parseDate(self::TUE), $c->rows(self::TUE, self::TUE)->get(self::TUE))['holiday_name']);

        // Admin opens a weekend date
        DB::table('calendar_days')->insert(['date' => self::FRI, 'kind' => 'weekend_enabled', 'name' => null, 'meals_enabled' => 1, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);
        $this->assertSame('open', $this->state(self::FRI));

        // A holiday with lunches switched on is available, a normal workday can be closed
        $this->holiday('2026-12-08', 'Enabled Holiday', true);
        $this->assertSame('open', $this->state('2026-12-08'));
        DB::table('calendar_days')->insert(['date' => '2026-12-09', 'kind' => 'workday_override', 'name' => null, 'meals_enabled' => 0, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);
        $this->assertSame('unavailable', $this->state('2026-12-09'));
    }

    public function test_past_days_are_past_and_the_horizon_defaults_to_one_month(): void
    {
        $this->assertSame('past', $this->state('2026-11-29'));
        $this->assertSame('open', $this->state('2026-12-30'), 'exactly one month ahead is allowed');
        $this->assertSame('beyond_horizon', $this->state('2026-12-31'));
    }

    public function test_the_horizon_does_not_overflow_at_month_end_and_honours_days_and_weeks(): void
    {
        $this->at('2027-01-31 09:00');
        $this->assertSame('2027-02-28', $this->cal()->horizonEnd($this->cal()->today())->format('Y-m-d'));

        $this->at('2026-11-30 09:00');
        $this->setting('meal.booking_horizon_unit', 'day');
        $this->setting('meal.booking_horizon_value', 10);
        $this->assertSame('2026-12-10', $this->cal()->horizonEnd($this->cal()->today())->format('Y-m-d'));

        $this->setting('meal.booking_horizon_unit', 'week');
        $this->setting('meal.booking_horizon_value', 2);
        $this->assertSame('2026-12-14', $this->cal()->horizonEnd($this->cal()->today())->format('Y-m-d'));
    }

    public function test_the_opening_window_keeps_far_days_closed_until_their_time(): void
    {
        $this->setting('meal.opening_window_days_before', 3);

        $this->assertSame('not_open_yet', $this->state('2026-12-10'));
        $this->assertSame('open', $this->state('2026-12-03'), 'exactly 3 days ahead is open');
        $this->at('2026-12-07 09:00');
        $this->assertSame('open', $this->state('2026-12-10'));
    }

    public function test_the_cutoff_day_offset_moves_the_cutoff_to_an_earlier_day(): void
    {
        $this->setting('meal.cutoff_day_offset', 1);
        $c = $this->cal();

        $this->assertSame('2026-12-01T04:30:00+00:00', $c->cutoffAt($c->parseDate('2026-12-02'))->toIso8601String());
        // today's lunch had its cut-off yesterday, so it is already locked
        $this->assertSame('locked', $this->state(self::TODAY));
        $this->assertSame('open', $this->state(self::TUE));
    }

    public function test_changing_the_cutoff_setting_changes_the_outcome_immediately(): void
    {
        $this->at('2026-11-30 10:45');
        $this->assertSame('locked', $this->state(self::TODAY));

        $this->setting('meal.cutoff_time', '11:00');
        $this->assertSame('open', $this->state(self::TODAY));

        $this->setting('meal.cutoff_time', '10:45'); // exactly now
        $this->assertSame('locked', $this->state(self::TODAY));
    }

    public function test_the_office_date_not_the_utc_date_decides_what_is_today(): void
    {
        // 18:30 UTC on 30 Nov is already 00:30 on 1 Dec in Dhaka
        $this->travelTo(CarbonImmutable::parse('2026-11-30 18:30:00', 'UTC'));

        $this->assertSame('2026-12-01', $this->cal()->today()->format('Y-m-d'));
        $this->assertSame('past', $this->state(self::TODAY));
        $this->assertSame('open', $this->state(self::TUE)); // its cut-off (10:30 Dhaka) is still ahead
    }

    public function test_the_cutoff_follows_the_timezone_database_across_a_dst_change(): void
    {
        $this->setting('office.timezone', 'America/New_York');
        $c = $this->cal();

        // US clocks went forward on 2026-03-08: 10:30 local is 15:30Z before, 14:30Z after
        $this->assertSame('2026-03-07T15:30:00+00:00', $c->cutoffAt($c->parseDate('2026-03-07'))->toIso8601String());
        $this->assertSame('2026-03-08T14:30:00+00:00', $c->cutoffAt($c->parseDate('2026-03-08'))->toIso8601String());
    }
}
