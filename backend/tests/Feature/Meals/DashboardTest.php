<?php

namespace Tests\Feature\Meals;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/** Dashboard numbers. World: now = Mon 2026-11-30 09:00 Dhaka, so today = Nov 30 and tomorrow = Tue Dec 1 (next month). */
class DashboardTest extends MealTestCase
{
    private function dash(?User $as = null)
    {
        return $this->actingAs($as ?? $this->manager(), 'web')->getJson('/api/v1/meals/dashboard');
    }

    private function audit(string $action, string $source, ?int $actorId, ?int $entityId = null, string $entityType = 'user', ?array $after = null): void
    {
        DB::table('audit_logs')->insert([
            'occurred_at' => now()->utc()->format('Y-m-d H:i:s.v'), 'actor_id' => $actorId, 'source' => $source,
            'action' => $action, 'entity_type' => $entityType, 'entity_id' => $entityId,
            'before' => null, 'after' => $after === null ? null : json_encode($after),
        ]);
    }

    /* ---------------------------------------------------------------- counts */

    public function test_it_counts_active_employees_only(): void
    {
        $this->employee();
        $this->employee();
        User::factory()->inactive()->create();
        User::factory()->pending()->create();
        User::factory()->rejected()->create();
        User::factory()->create()->delete(); // soft-deleted

        $res = $this->dash()->assertOk();

        $this->assertSame(3, $res->json('data.employees.active'), '2 employees + the manager viewing the dashboard');
    }

    public function test_today_tomorrow_and_month_count_only_selected_meals_of_the_right_dates(): void
    {
        [$a, $b, $c, $d, $e] = [$this->employee(), $this->employee(), $this->employee(), $this->employee(), $this->employee()];
        $this->select($a, '2026-11-30');                 // today
        $this->select($b, '2026-11-30');                 // today
        $this->select($c, '2026-11-30', 'cancelled');    // cancelled: not a lunch
        $this->select($a, '2026-12-01');                 // tomorrow (next month)
        $this->select($c, '2026-11-10');                 // earlier this month
        $this->select($d, '2026-10-31');                 // last month: not counted
        $this->select($e, '2026-12-05');                 // next month, not tomorrow: not counted

        $data = $this->dash()->assertOk()->json('data');

        $this->assertSame(2, $data['meals']['today']['selected']);
        $this->assertSame(1, $data['meals']['tomorrow']['selected']);
        $this->assertSame('2026-11', $data['meals']['month']['month']);
        $this->assertSame(3, $data['meals']['month']['total'], 'two today + one on the 10th; tomorrow (December) is not part of November');
        $this->assertSame('2026-11-30', $data['meals']['today']['date']);
        $this->assertSame('2026-12-01', $data['meals']['tomorrow']['date']);
    }

    public function test_not_selected_is_never_counted_as_a_meal(): void
    {
        $this->employee();
        $this->employee();

        $data = $this->dash()->assertOk()->json('data');

        $this->assertSame(0, $data['meals']['today']['selected']);
        $this->assertSame(0, $data['meals']['month']['total']);
    }

    public function test_the_month_includes_meals_of_a_deactivated_employee_but_the_active_count_does_not(): void
    {
        $gone = User::factory()->inactive()->create();
        $this->select($gone, '2026-11-12');

        $data = $this->dash()->assertOk()->json('data');

        $this->assertSame(1, $data['meals']['month']['total'], 'history stays in the totals');
        $this->assertSame(1, $data['employees']['active'], 'only the viewing manager is active');
    }

    public function test_the_last_and_first_day_of_the_month_are_inside_it(): void
    {
        $emp = $this->employee();
        $this->select($emp, '2026-11-01');
        $this->select($emp, '2026-11-30');
        $this->select($emp, '2026-10-31');
        $this->select($emp, '2026-12-01');

        $this->assertSame(2, $this->dash()->json('data.meals.month.total'));
    }

    public function test_the_office_date_not_utc_decides_today_and_the_month(): void
    {
        $emp = $this->employee();
        $this->select($emp, '2026-11-30');
        $this->select($emp, '2026-12-01');
        // 18:30 UTC on 30 Nov is already 00:30 on 1 Dec in Dhaka
        $this->travelTo(CarbonImmutable::parse('2026-11-30 18:30:00', 'UTC'));

        $data = $this->dash()->assertOk()->json('data');

        $this->assertSame('2026-12-01', $data['today']);
        $this->assertSame('2026-12', $data['meals']['month']['month']);
        $this->assertSame(1, $data['meals']['today']['selected']);
        $this->assertSame(1, $data['meals']['month']['total'], 'December now: only the Dec 1 lunch');
    }

    /* ---------------------------------------------------------------- service days */

    public function test_a_weekend_tomorrow_is_reported_as_no_meal_service_not_as_zero_meals(): void
    {
        $this->at('2026-12-03 09:00'); // Thursday: tomorrow is Friday

        $tomorrow = $this->dash()->assertOk()->json('data.meals.tomorrow');

        $this->assertFalse($tomorrow['service']);
        $this->assertSame('weekend', $tomorrow['reason']);
        $this->assertNull($tomorrow['not_selected'], 'no service means no "not selected" figure');
        $this->assertNull($tomorrow['cutoff_at']);
    }

    public function test_a_holiday_today_shows_its_name_and_moves_the_relevant_day_forward(): void
    {
        $this->holiday('2026-11-30', 'Test Holiday');
        $this->employee();

        $data = $this->dash()->assertOk()->json('data');

        $this->assertFalse($data['meals']['today']['service']);
        $this->assertSame('Test Holiday', $data['meals']['today']['holiday_name']);
        $this->assertSame('2026-12-01', $data['not_selected']['date'], 'the next day with a lunch service');
    }

    public function test_the_relevant_date_is_today_when_there_is_service_and_skips_the_weekend_otherwise(): void
    {
        $this->employee();
        $this->assertSame('2026-11-30', $this->dash()->json('data.not_selected.date'));

        $this->at('2026-12-04 09:00'); // Friday
        $this->assertSame('2026-12-06', $this->dash()->json('data.not_selected.date'), 'Sunday is the next working day');
    }

    public function test_not_selected_counts_active_people_without_a_selected_meal_on_that_date(): void
    {
        [$a, $b, $c] = [$this->employee(), $this->employee(), $this->employee()];
        $gone = User::factory()->inactive()->create();
        $ghost = User::factory()->create();
        $ghost->delete();
        $this->select($a, '2026-11-30');                 // chose
        $this->select($b, '2026-11-30', 'cancelled');    // cancelled = has not chosen
        $this->select($gone, '2026-11-30');              // deactivated: must not reduce the active figure
        $this->select($c, '2026-12-01');                 // chose another day, not today

        $data = $this->dash()->assertOk()->json('data');

        // active people: a, b, c and the manager viewing = 4; only `a` has selected today
        $this->assertSame(3, $data['not_selected']['count']);
        $this->assertSame(3, $data['meals']['today']['not_selected']);
        $this->assertSame(3, $data['meals']['tomorrow']['not_selected'], 'tomorrow: 4 active, only c selected');
    }

    public function test_not_selected_is_null_when_nothing_in_the_window_has_a_meal_service(): void
    {
        $this->setting('calendar.weekend_days', [1, 2, 3, 4, 5, 6, 7]);

        $data = $this->dash()->assertOk()->json('data');

        $this->assertNull($data['not_selected']);
        $this->assertFalse($data['meals']['today']['service']);
    }

    public function test_the_cutoff_state_follows_the_server_clock(): void
    {
        $this->assertFalse($this->dash()->json('data.meals.today.locked'));
        $this->assertSame('2026-11-30T04:30:00+00:00', $this->dash()->json('data.meals.today.cutoff_at'));

        $this->at('2026-11-30 10:30');
        $this->assertTrue($this->dash()->json('data.meals.today.locked'));
        $this->assertTrue($this->dash()->json('data.not_selected.locked'));
    }

    /* ---------------------------------------------------------------- permission-dependent sections */

    public function test_pending_registrations_and_activity_are_hidden_from_people_without_those_permissions(): void
    {
        User::factory()->pending()->create();
        $this->audit('settings.changed', 'admin', null, null, 'settings', ['meal.cutoff_time' => '11:00']);

        $manager = $this->dash($this->manager())->assertOk()->json('data');
        $this->assertNull($manager['pending_registrations']);
        $this->assertNull($manager['recent_activity']);

        $admin = $this->dash($this->admin())->assertOk()->json('data');
        $this->assertSame(1, $admin['pending_registrations']);
        $this->assertIsArray($admin['recent_activity']);
    }

    public function test_employees_and_deactivated_managers_are_refused(): void
    {
        $this->getJson('/api/v1/meals/dashboard')->assertStatus(401);
        $this->actingAs($this->employee(), 'web')->getJson('/api/v1/meals/dashboard')->assertForbidden();
        $this->actingAs(User::factory()->manager()->inactive()->create(), 'web')->getJson('/api/v1/meals/dashboard')
            ->assertStatus(403)->assertJsonPath('error.code', 'account_not_active');
    }

    /* ---------------------------------------------------------------- recent administrative activity */

    public function test_recent_activity_lists_administrative_actions_newest_first_with_readable_names(): void
    {
        $admin = $this->admin();
        $emp = $this->employee(['name' => 'Karim Hossain']);
        $this->audit('user.registered', 'employee', null, $emp->id);                 // a public sign-up: not "administrative"
        $this->audit('user.activated', 'admin', $admin->id, $emp->id);
        $this->audit('meal.override', 'manager', $admin->id, 5, 'meal_selection', ['status' => 'selected', 'date' => '2026-12-03', 'user_id' => $emp->id, 'reason' => 'x']);
        $this->audit('settings.changed', 'admin', $admin->id, null, 'settings', ['meal.cutoff_time' => '11:00', 'calendar.weekend_days' => [6, 7]]);
        $this->audit('something.new', 'system', null);

        $list = $this->dash($admin)->assertOk()->json('data.recent_activity');

        $this->assertCount(4, $list, 'the employee sign-up is not listed');
        $this->assertSame(['Something new', 'Changed settings', 'Changed a lunch after the cut-off', 'Activated an account'], array_column($list, 'label'));
        $this->assertSame('System', $list[0]['actor'], 'a missing actor means the system');
        $this->assertSame('meal.cutoff_time, calendar.weekend_days', $list[1]['detail']);
        $this->assertSame('Karim Hossain', $list[2]['target']);
        $this->assertSame('2026-12-03 (selected)', $list[2]['detail']);
        $this->assertSame($admin->name, $list[3]['actor']);
        $this->assertSame('Karim Hossain', $list[3]['target']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T/', $list[3]['occurred_at']);
    }

    public function test_the_activity_length_is_an_admin_setting(): void
    {
        $admin = $this->admin();
        foreach (range(1, 12) as $i) {
            $this->audit('user.updated', 'admin', $admin->id, $admin->id);
        }

        $this->assertCount(10, $this->dash($admin)->json('data.recent_activity'));
        $this->setting('dashboard.recent_activity_limit', 3);
        $this->assertCount(3, $this->dash($admin)->json('data.recent_activity'));
    }

    public function test_activity_never_leaks_raw_before_after_values_or_secrets(): void
    {
        $admin = $this->admin();
        $this->audit('user.updated', 'admin', $admin->id, $admin->id, 'user', ['email' => 'secret@example.com', 'password' => '[redacted]']);

        $body = $this->dash($admin)->getContent();

        $this->assertStringNotContainsString('secret@example.com', $body);
        $this->assertStringNotContainsString('"before"', $body);
        $this->assertStringNotContainsString('"after"', $body);
    }

    public function test_the_dashboard_carries_no_personal_contact_data(): void
    {
        $this->employee(['email' => 'private.person@example.com', 'phone' => '01799999999']);

        $body = $this->dash($this->admin())->getContent();

        $this->assertStringNotContainsString('private.person@example.com', $body);
        $this->assertStringNotContainsString('01799999999', $body);
    }

    public function test_the_number_of_queries_does_not_grow_with_the_data(): void
    {
        $admin = $this->admin();
        $count = function () use ($admin) {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->dash($admin)->assertOk();
            $n = count(DB::getQueryLog());
            DB::disableQueryLog();

            return $n;
        };

        foreach (range(1, 3) as $i) {
            $e = $this->employee();
            $this->select($e, '2026-11-30');
            $this->audit('user.updated', 'admin', $admin->id, $e->id);
        }
        $count(); // warm-up: settings and permissions are cached after the first request
        $few = $count();

        foreach (range(1, 40) as $i) {
            $e = $this->employee();
            $this->select($e, '2026-11-30');
            $this->select($e, '2026-12-01');
            $this->audit('user.updated', 'admin', $admin->id, $e->id);
        }
        $many = $count();

        $this->assertSame($few, $many, "query count grew from {$few} to {$many}");
        $this->assertLessThan(25, $many);
    }
}
