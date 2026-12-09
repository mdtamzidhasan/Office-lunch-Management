<?php

namespace Tests\Feature\Meals;

use App\Models\Department;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class MealCalendarAndSheetTest extends MealTestCase
{
    /* ---------------------------------------------------------------- my calendar */

    public function test_the_month_calendar_lists_every_day_with_its_state(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);
        $this->holiday('2026-12-16', 'Victory Day');

        $res = $this->actingAs($emp, 'web')->getJson('/api/v1/meals/calendar?month=2026-12')->assertOk();

        $res->assertJsonPath('data.month', '2026-12')->assertJsonPath('data.timezone', 'Asia/Dhaka')
            ->assertJsonPath('data.cutoff_time', '10:30')->assertJsonPath('data.horizon_end', '2026-12-30')
            ->assertJsonPath('data.today', '2026-11-30')->assertJsonCount(31, 'data.days');

        $days = collect($res->json('data.days'))->keyBy('date');
        $this->assertSame('open', $days['2026-12-01']['state']);
        $this->assertTrue($days['2026-12-01']['selected']);
        $this->assertSame('2026-12-01T04:30:00+00:00', $days['2026-12-01']['cutoff_at']);
        $this->assertSame('unavailable', $days['2026-12-04']['state']);
        $this->assertSame('weekend', $days['2026-12-04']['reason']);
        $this->assertSame('holiday', $days['2026-12-16']['reason']);
        $this->assertSame('Victory Day', $days['2026-12-16']['holiday_name']);
        $this->assertSame('beyond_horizon', $days['2026-12-31']['state']);
        $this->assertFalse($days['2026-12-02']['selected'], 'Not Selected is the default');
        $this->assertSame(1, $res->json('data.selected_count'));
    }

    public function test_the_server_clock_is_sent_so_the_screen_never_trusts_the_browser_clock(): void
    {
        $this->actingAs($this->employee(), 'web')->getJson('/api/v1/meals/calendar')
            ->assertOk()->assertJsonPath('data.now', '2026-11-30T03:00:00+00:00');
    }

    public function test_today_is_open_then_locked_and_override_is_offered_only_to_those_who_may(): void
    {
        $emp = $this->employee();
        $mgr = $this->manager();

        $today = fn ($user) => collect($this->actingAs($user, 'web')->getJson('/api/v1/meals/calendar?month=2026-11')->json('data.days'))->firstWhere('date', self::TODAY);

        $this->assertSame('open', $today($emp)['state']);
        $this->assertTrue($today($emp)['can_edit']);

        $this->at('2026-11-30 10:30');
        $this->assertSame('locked', $today($emp)['state']);
        $this->assertFalse($today($emp)['can_edit']);
        $this->assertFalse($today($emp)['can_override']);
        $this->assertTrue($today($mgr)['can_override']);
    }

    public function test_the_calendar_shows_only_the_signed_in_persons_meals(): void
    {
        $me = $this->employee();
        $other = $this->employee();
        $this->select($other, self::TUE);

        $res = $this->actingAs($me, 'web')->getJson('/api/v1/meals/calendar?month=2026-12');

        $this->assertSame(0, $res->json('data.selected_count'));
        $this->assertFalse(collect($res->json('data.days'))->firstWhere('date', self::TUE)['selected']);
    }

    public function test_cancelled_days_are_not_selected_in_the_calendar_count(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE, 'cancelled');
        $this->select($emp, self::SUN);

        $this->actingAs($emp, 'web')->getJson('/api/v1/meals/calendar?month=2026-12')->assertJsonPath('data.selected_count', 1);
    }

    public function test_the_month_parameter_is_validated_and_limited(): void
    {
        $this->actingAs($this->employee(), 'web');

        $this->getJson('/api/v1/meals/calendar?month=2026-13')->assertStatus(422);
        $this->getJson('/api/v1/meals/calendar?month=banana')->assertStatus(422);
        $this->getJson('/api/v1/meals/calendar?month=2099-01')->assertStatus(422);
        $this->getJson('/api/v1/meals/calendar?month=2026-01')->assertOk(); // past months are viewable (history)
    }

    /* ---------------------------------------------------------------- manager sheet */

    private function sheet(array $query = [], ?User $as = null)
    {
        return $this->actingAs($as ?? $this->manager(), 'web')->getJson('/api/v1/meals/sheet?'.http_build_query($query + ['month' => '2026-12']));
    }

    public function test_the_sheet_counts_only_selected_meals(): void
    {
        $a = $this->employee();
        $b = $this->employee();
        $c = $this->employee();
        $this->select($a, self::TUE);
        $this->select($b, self::TUE);
        $this->select($c, self::TUE, 'cancelled');   // cancelled is not a lunch
        // $c has no other row at all: Not Selected is not a lunch either

        $res = $this->sheet()->assertOk();

        $days = collect($res->json('data.days'))->keyBy('date');
        $this->assertSame(2, $days[self::TUE]['total']);
        $this->assertSame(0, $days[self::SUN]['total']);
        $this->assertSame(2, $res->json('data.grand_total'));

        $rows = collect($res->json('data.rows'))->keyBy('user.id');
        $this->assertSame([self::TUE], $rows[$a->id]['selected']);
        $this->assertSame(1, $rows[$a->id]['total']);
        $this->assertSame(0, $rows[$c->id]['total']);
    }

    public function test_totals_cover_everyone_who_matches_not_just_the_visible_page(): void
    {
        foreach (range(1, 5) as $i) {
            $this->select($this->employee(['name' => "Person {$i}"]), self::TUE);
        }

        $res = $this->sheet(['per_page' => 2])->assertOk();

        $res->assertJsonCount(2, 'data.rows')->assertJsonPath('meta.total', 6)->assertJsonPath('meta.last_page', 3); // 5 employees + the manager viewing the sheet
        $this->assertSame(5, collect($res->json('data.days'))->firstWhere('date', self::TUE)['total']);
        $this->assertSame(5, $res->json('data.grand_total'));
    }

    public function test_filters_by_department_and_search_also_narrow_the_totals(): void
    {
        $fin = Department::create(['name' => 'Finance', 'is_active' => true]);
        $hr = Department::create(['name' => 'HR', 'is_active' => true]);
        $a = $this->employee(['name' => 'Anika Rahman', 'department_id' => $fin->id]);
        $b = $this->employee(['name' => 'Bilal Khan', 'department_id' => $hr->id]);
        $this->select($a, self::TUE);
        $this->select($b, self::TUE);

        $byDept = $this->sheet(['department_id' => $fin->id])->assertOk();
        $this->assertSame([$a->id], collect($byDept->json('data.rows'))->pluck('user.id')->all());
        $this->assertSame(1, $byDept->json('data.grand_total'));

        $bySearch = $this->sheet(['q' => 'bilal'])->assertOk();
        $this->assertSame([$b->id], collect($bySearch->json('data.rows'))->pluck('user.id')->all());
        $this->assertSame('HR', $bySearch->json('data.rows.0.user.department'));

        $this->assertSame(0, $this->sheet(['q' => '%'])->json('meta.total'), 'LIKE wildcards are escaped');
    }

    public function test_history_of_a_deactivated_employee_stays_in_the_sheet_and_the_totals(): void
    {
        $active = $this->employee(['name' => 'Active Person']);
        $gone = User::factory()->inactive()->create(['name' => 'Left Person']);
        User::factory()->inactive()->create(['name' => 'Left Without Lunches']);
        $this->select($gone, self::TUE);

        $res = $this->sheet()->assertOk();

        $names = collect($res->json('data.rows'))->pluck('user.name')->all();
        $this->assertContains('Active Person', $names, 'active employees are always listed');
        $this->assertContains('Left Person', $names, 'a deactivated employee with lunches in the range stays visible');
        $this->assertNotContains('Left Without Lunches', $names);
        $this->assertSame('inactive', collect($res->json('data.rows'))->firstWhere('user.name', 'Left Person')['user']['status']);
        $this->assertSame(1, collect($res->json('data.days'))->firstWhere('date', self::TUE)['total']);

        // a different month in which they had no meals: they are not listed
        $other = $this->sheet(['month' => '2026-11'])->assertOk();
        $this->assertNotContains('Left Person', collect($other->json('data.rows'))->pluck('user.name')->all());
        $this->assertNotNull($active);
    }

    public function test_the_range_can_be_one_day_or_a_custom_span_and_is_capped(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);
        $this->select($emp, self::SUN);

        $day = $this->sheet(['from' => self::TUE, 'to' => self::TUE])->assertOk();
        $day->assertJsonCount(1, 'data.days')->assertJsonPath('data.grand_total', 1);

        $span = $this->sheet(['from' => self::TUE, 'to' => self::SUN])->assertOk();
        $span->assertJsonCount(6, 'data.days')->assertJsonPath('data.grand_total', 2);

        $this->sheet(['from' => '2026-12-01', 'to' => '2026-12-31'])->assertOk();           // 31 days: allowed
        $this->sheet(['from' => '2026-12-01', 'to' => '2027-01-05'])->assertStatus(422);    // 36 days: over the limit
        $this->setting('meal.sheet_max_days', 7);
        $this->sheet(['from' => '2026-12-01', 'to' => '2026-12-09'])->assertStatus(422);
        $this->sheet(['from' => '2026-12-05', 'to' => '2026-12-01'])->assertStatus(422);    // to before from
        $this->sheet(['from' => '2026-12-01'])->assertStatus(422);                          // from without to
    }

    public function test_the_day_headers_carry_the_weekend_and_holiday_flags(): void
    {
        $this->holiday('2026-12-16', 'Victory Day');

        $days = collect($this->sheet()->json('data.days'))->keyBy('date');

        $this->assertSame('weekend', $days['2026-12-04']['reason']);
        $this->assertSame('Victory Day', $days['2026-12-16']['holiday_name']);
        $this->assertNull($days['2026-12-02']['reason']);
    }

    public function test_the_sheet_is_for_managers_and_admins_only(): void
    {
        $this->actingAs($this->employee(), 'web')->getJson('/api/v1/meals/sheet')->assertForbidden();
        $this->sheet(as: $this->manager())->assertOk();
        $this->sheet(as: $this->admin())->assertOk();
    }

    public function test_the_sheet_does_not_leak_private_fields(): void
    {
        $this->select($this->employee(), self::TUE);

        $body = $this->sheet()->getContent();

        foreach (['password', 'remember_token', 'email', 'phone'] as $secret) {
            $this->assertStringNotContainsString($secret, $body);
        }
    }

    /** The number of queries must not grow with the number of employees (no N+1). */
    public function test_the_sheet_runs_a_constant_number_of_queries(): void
    {
        $count = function () {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->sheet(['per_page' => 50])->assertOk();
            $n = count(DB::getQueryLog());
            DB::disableQueryLog();

            return $n;
        };

        foreach (range(1, 3) as $i) {
            $this->select($this->employee(), self::TUE);
        }
        $few = $count();

        foreach (range(1, 40) as $i) {
            $this->select($this->employee(['department_id' => Department::firstOrCreate(['name' => 'D'.($i % 5)], ['is_active' => true])->id]), self::TUE);
        }
        $many = $count();

        $this->assertSame($few, $many, "query count grew from {$few} to {$many}");
        $this->assertLessThan(16, $many);
    }
}
