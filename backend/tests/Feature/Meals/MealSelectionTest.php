<?php

namespace Tests\Feature\Meals;

use App\Models\User;
use App\Services\SelectionService;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

class MealSelectionTest extends MealTestCase
{
    public function test_an_employee_selects_then_cancels_a_future_day(): void
    {
        $emp = $this->employee();

        $this->mealPut(self::TUE, true, $emp)->assertOk()
            ->assertJsonPath('data.status', 'selected')->assertJsonPath('data.changed', true)->assertJsonPath('data.override', false);

        $row = DB::table('meal_selections')->where('user_id', $emp->id)->first();
        $this->assertSame('selected', $row->status);
        $this->assertSame('employee', $row->source);
        $this->assertSame($emp->id, (int) $row->changed_by);

        $this->mealPut(self::TUE, false, $emp)->assertOk()->assertJsonPath('data.status', 'not_selected')->assertJsonPath('data.changed', true);

        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $emp->id)->count(), 'cancelling keeps the row (history)');
        $this->assertSame('cancelled', $this->mealStatus($emp, self::TUE));

        $events = DB::table('meal_selection_events')->where('user_id', $emp->id)->orderBy('id')->get();
        $this->assertSame([[null, 'selected'], ['selected', 'cancelled']], $events->map(fn ($e) => [$e->from_status, $e->to_status])->all());
        $this->assertSame('employee', $events[0]->source);
    }

    public function test_repeating_a_request_is_idempotent(): void
    {
        $emp = $this->employee();

        $this->mealPut(self::TUE, true, $emp)->assertJsonPath('data.changed', true);
        $this->mealPut(self::TUE, true, $emp)->assertOk()->assertJsonPath('data.changed', false)->assertJsonPath('data.status', 'selected');

        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $emp->id)->count());
        $this->assertSame(1, DB::table('meal_selection_events')->where('user_id', $emp->id)->count(), 'no event for a no-op');
    }

    public function test_cancelling_a_day_that_was_never_selected_does_nothing(): void
    {
        $emp = $this->employee();

        $this->mealPut(self::TUE, false, $emp)->assertOk()->assertJsonPath('data.changed', false)->assertJsonPath('data.status', 'not_selected');

        $this->assertSame(0, DB::table('meal_selections')->count(), 'Not Selected is the absence of a row');
    }

    public function test_a_cancelled_day_can_be_selected_again_on_the_same_row(): void
    {
        $emp = $this->employee();
        $this->mealPut(self::TUE, true, $emp);
        $this->mealPut(self::TUE, false, $emp);
        $this->mealPut(self::TUE, true, $emp)->assertJsonPath('data.changed', true);

        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $emp->id)->count());
        $this->assertSame('selected', $this->mealStatus($emp, self::TUE));
    }

    public function test_the_boundary_is_exact_open_at_10_29_59_and_locked_at_10_30_00(): void
    {
        $emp = $this->employee();

        $this->at('2026-11-30 10:29:59');
        $this->mealPut(self::TODAY, true, $emp)->assertOk()->assertJsonPath('data.changed', true);

        $this->at('2026-11-30 10:30:00');
        $this->mealPut(self::TODAY, false, $emp)->assertStatus(422)->assertJsonPath('error.code', 'selection_locked')
            ->assertJsonPath('error.details.can_override', false);

        $this->assertSame('selected', $this->mealStatus($emp, self::TODAY), 'the locked request changed nothing');
    }

    public function test_the_locked_message_names_the_cutoff_in_office_time(): void
    {
        $this->at('2026-11-30 11:00');

        $this->mealPut(self::TODAY, true)->assertStatus(422)
            ->assertJsonPath('error.message', 'Changes for 2026-11-30 closed at 10:30 AM (Asia/Dhaka).')
            ->assertJsonPath('error.details.cutoff_at', '2026-11-30T04:30:00+00:00');
    }

    public function test_past_days_are_rejected(): void
    {
        $this->mealPut('2026-11-29', true)->assertStatus(422)->assertJsonPath('error.code', 'date_in_past');
        $this->assertSame(0, DB::table('meal_selections')->count());
    }

    public function test_weekend_days_are_rejected_with_a_clear_reason(): void
    {
        $this->mealPut(self::FRI, true)->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable')
            ->assertJsonPath('error.details.reason', 'weekend');
        $this->mealPut(self::SAT, true)->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable');
        $this->mealPut(self::SUN, true)->assertOk();
    }

    public function test_a_holiday_is_rejected_until_an_admin_enables_meals_on_it(): void
    {
        $this->holiday(self::TUE, 'Victory Day');

        $this->mealPut(self::TUE, true)->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable')
            ->assertJsonPath('error.details.reason', 'holiday');
        $this->assertStringContainsString('Victory Day', $this->mealPut(self::TUE, true)->json('error.message'));

        DB::table('calendar_days')->where('date', self::TUE)->update(['meals_enabled' => 1]);
        $this->mealPut(self::TUE, true)->assertOk();
    }

    public function test_a_weekend_day_the_admin_opened_can_be_selected(): void
    {
        DB::table('calendar_days')->insert(['date' => self::FRI, 'kind' => 'weekend_enabled', 'meals_enabled' => 1, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);

        $this->mealPut(self::FRI, true)->assertOk()->assertJsonPath('data.changed', true);
    }

    public function test_days_beyond_the_booking_horizon_and_before_the_window_opens_are_rejected(): void
    {
        $this->mealPut('2026-12-30', true)->assertOk();
        $this->mealPut('2026-12-31', true)->assertStatus(422)->assertJsonPath('error.code', 'beyond_booking_horizon');

        $this->setting('meal.opening_window_days_before', 3);
        $this->mealPut('2026-12-10', true)->assertStatus(422)->assertJsonPath('error.code', 'selection_not_open');
    }

    public function test_the_office_date_decides_past_even_when_utc_is_still_yesterday(): void
    {
        $this->travelTo(CarbonImmutable::parse('2026-11-30 18:30:00', 'UTC')); // 00:30 on 1 Dec in Dhaka
        $emp = $this->employee();

        $this->mealPut(self::TODAY, true, $emp)->assertStatus(422)->assertJsonPath('error.code', 'date_in_past');
        $this->mealPut(self::TUE, true, $emp)->assertOk();
    }

    public function test_the_cutoff_setting_applies_at_once_without_any_code_change(): void
    {
        $emp = $this->employee();
        $this->at('2026-11-30 10:45');

        $this->mealPut(self::TODAY, true, $emp)->assertStatus(422);
        $this->setting('meal.cutoff_time', '11:00');
        $this->mealPut(self::TODAY, true, $emp)->assertOk();
    }

    public function test_the_client_cannot_bypass_the_rules_by_what_it_sends(): void
    {
        $emp = $this->employee();
        $this->at('2026-11-30 11:00'); // locked

        $this->mealPut(self::TODAY, true, $emp, [
            'reason' => 'please', 'override' => true, 'force' => true, 'source' => 'admin', 'status' => 'selected',
            'cutoff_time' => '23:59', 'now' => '2026-11-30 08:00', 'user_id' => 999,
        ])->assertStatus(422)->assertJsonPath('error.code', 'selection_locked');

        $this->assertSame(0, DB::table('meal_selections')->count());
    }

    public function test_a_user_id_in_the_body_cannot_redirect_the_change_to_someone_else(): void
    {
        $me = $this->employee();
        $other = $this->employee();

        $this->mealPut(self::TUE, true, $me, ['user_id' => $other->id, 'employee_id' => $other->id])->assertOk();

        $this->assertSame('selected', $this->mealStatus($me, self::TUE));
        $this->assertNull($this->mealStatus($other, self::TUE));
    }

    public function test_an_employee_cannot_change_another_employees_meal_through_the_manager_endpoint(): void
    {
        $other = $this->employee();

        $this->actingAs($this->employee(), 'web')->putJson('/api/v1/meals/users/'.$other->id.'/'.self::TUE, ['selected' => true])
            ->assertForbidden();

        $this->assertNull($this->mealStatus($other, self::TUE));
    }

    public function test_impossible_and_malformed_dates_are_rejected(): void
    {
        $emp = $this->employee();
        $this->actingAs($emp, 'web');

        $this->putJson('/api/v1/meals/2026-02-30', ['selected' => true])->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['date']]]);
        $this->putJson('/api/v1/meals/not-a-date', ['selected' => true])->assertNotFound();
        $this->putJson('/api/v1/meals/2026-12-01', [])->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['selected']]]);
        $this->putJson('/api/v1/meals/2026-12-01', ['selected' => 'maybe'])->assertStatus(422);
    }

    public function test_a_deactivated_account_cannot_select(): void
    {
        $this->mealPut(self::TUE, true, User::factory()->inactive()->create())->assertStatus(403)->assertJsonPath('error.code', 'account_not_active');
    }

    public function test_a_role_without_the_meal_permission_cannot_select(): void
    {
        $roleId = DB::table('roles')->insertGetId(['name' => 'no_meals', 'label' => 'No lunches', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);

        $this->mealPut(self::TUE, true, User::factory()->create(['role_id' => $roleId]))->assertForbidden();
    }

    public function test_guests_cannot_use_the_meal_endpoints(): void
    {
        $this->putJson('/api/v1/meals/'.self::TUE, ['selected' => true])->assertStatus(401);
        $this->getJson('/api/v1/meals/calendar')->assertStatus(401);
    }

    /** Two requests for a brand-new day that both miss the row: the unique index stops one insert and the retry applies it. */
    public function test_a_duplicate_insert_race_is_resolved_by_one_retry(): void
    {
        $emp = $this->employee();
        // the row already exists (another request inserted it), but this request's first read misses it
        $this->select($emp, self::TUE, 'cancelled');

        $racy = new class(app(\App\Services\MealCalendar::class), app(\App\Services\SettingsService::class), app(\App\Services\AuditLogger::class)) extends SelectionService {
            private int $reads = 0;

            protected function lockRow(int $userId, string $date): ?object
            {
                return ++$this->reads === 1 ? null : parent::lockRow($userId, $date);
            }
        };

        $result = $racy->change($emp, self::TUE, true, $emp);

        $this->assertTrue($result['changed']);
        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $emp->id)->count(), 'still exactly one row');
        $this->assertSame('selected', $this->mealStatus($emp, self::TUE));
    }

    public function test_the_unique_index_is_the_last_line_of_defence(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);

        $this->expectException(\Illuminate\Database\QueryException::class);
        $this->select($emp, self::TUE);
    }
}
