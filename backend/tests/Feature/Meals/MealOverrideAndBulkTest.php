<?php

namespace Tests\Feature\Meals;

use App\Models\User;
use Illuminate\Support\Facades\DB;

class MealOverrideAndBulkTest extends MealTestCase
{
    /* ---------------------------------------------------------------- override after the cut-off */

    public function test_a_manager_can_override_after_the_cutoff_only_with_a_reason(): void
    {
        $mgr = $this->manager();
        $this->at('2026-11-30 11:00');

        $this->mealPut(self::TODAY, true, $mgr)->assertStatus(422)
            ->assertJsonPath('error.code', 'override_reason_required')->assertJsonPath('error.details.can_override', true);
        $this->mealPut(self::TODAY, true, $mgr, ['reason' => '   '])->assertStatus(422)->assertJsonPath('error.code', 'override_reason_required');
        $this->assertNull($this->mealStatus($mgr, self::TODAY));

        $this->mealPut(self::TODAY, true, $mgr, ['reason' => 'Late lunch meeting'])->assertOk()
            ->assertJsonPath('data.changed', true)->assertJsonPath('data.override', true);

        $row = DB::table('meal_selections')->where('user_id', $mgr->id)->first();
        $this->assertSame('manager', $row->source);
        $this->assertSame('Late lunch meeting', $row->override_reason);

        $audit = DB::table('audit_logs')->where('action', 'meal.override')->first();
        $this->assertSame($mgr->id, (int) $audit->actor_id);
        $this->assertSame('manager', $audit->source);
        $this->assertSame(['status' => 'not_selected'], json_decode($audit->before, true));
        $this->assertSame('Late lunch meeting', json_decode($audit->after, true)['reason']);
    }

    public function test_an_admin_override_is_recorded_with_source_admin(): void
    {
        $admin = $this->admin();
        $this->at('2026-11-30 12:00');

        $this->mealPut(self::TODAY, true, $admin, ['reason' => 'Visitor lunch'])->assertOk();

        $this->assertSame('admin', DB::table('meal_selections')->where('user_id', $admin->id)->value('source'));
        $this->assertSame('admin', DB::table('meal_selection_events')->where('user_id', $admin->id)->value('source'));
    }

    public function test_an_employee_cannot_override_even_with_a_reason(): void
    {
        $this->at('2026-11-30 11:00');

        $this->mealPut(self::TODAY, true, $this->employee(), ['reason' => 'I was late'])->assertStatus(422)->assertJsonPath('error.code', 'selection_locked');
        $this->assertSame(0, DB::table('meal_selections')->count());
    }

    public function test_an_override_cannot_get_around_weekends_holidays_or_the_horizon(): void
    {
        $mgr = $this->manager();
        $this->holiday(self::TUE, 'Holiday');

        $this->mealPut(self::FRI, true, $mgr, ['reason' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable');
        $this->mealPut(self::TUE, true, $mgr, ['reason' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable');
        $this->mealPut('2026-12-31', true, $mgr, ['reason' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'beyond_booking_horizon');
    }

    public function test_overriding_a_past_day_is_off_by_default_and_needs_the_setting_and_a_reason(): void
    {
        $mgr = $this->manager();

        $this->mealPut('2026-11-25', true, $mgr, ['reason' => 'forgot'])->assertStatus(422)->assertJsonPath('error.code', 'date_in_past');

        $this->setting('meal.override_allow_past', true);
        $this->mealPut('2026-11-26', true, $mgr)->assertStatus(422)->assertJsonPath('error.code', 'override_reason_required');
        $this->mealPut('2026-11-26', true, $mgr, ['reason' => 'Correcting the sheet'])->assertOk()->assertJsonPath('data.override', true);
    }

    public function test_an_employee_can_never_change_a_past_day_even_when_the_setting_is_on(): void
    {
        $this->setting('meal.override_allow_past', true);

        $this->mealPut('2026-11-26', true, $this->employee(), ['reason' => 'please'])->assertStatus(422)->assertJsonPath('error.code', 'date_in_past');
    }

    /* ---------------------------------------------------------------- on behalf of someone else */

    public function test_a_manager_sets_a_meal_for_an_employee_before_the_cutoff_and_it_is_audited(): void
    {
        $mgr = $this->manager();
        $emp = $this->employee();

        $this->actingAs($mgr, 'web')->putJson("/api/v1/meals/users/{$emp->id}/".self::TUE, ['selected' => true])
            ->assertOk()->assertJsonPath('data.changed', true)->assertJsonPath('data.override', false);

        $row = DB::table('meal_selections')->where('user_id', $emp->id)->first();
        $this->assertSame('manager', $row->source);
        $this->assertSame($mgr->id, (int) $row->changed_by);

        $audit = DB::table('audit_logs')->where('action', 'meal.set_for_other')->first();
        $this->assertSame($mgr->id, (int) $audit->actor_id);
        $this->assertSame($emp->id, json_decode($audit->after, true)['user_id']);
    }

    public function test_on_behalf_after_the_cutoff_is_an_override_needing_a_reason(): void
    {
        $admin = $this->admin();
        $emp = $this->employee();
        $this->at('2026-11-30 11:00');
        $url = "/api/v1/meals/users/{$emp->id}/".self::TODAY;

        $this->actingAs($admin, 'web')->putJson($url, ['selected' => true])->assertStatus(422)->assertJsonPath('error.code', 'override_reason_required');
        $this->putJson($url, ['selected' => true, 'reason' => 'Asked by phone'])->assertOk()->assertJsonPath('data.override', true);

        $this->assertSame('admin', DB::table('meal_selections')->where('user_id', $emp->id)->value('source'));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'meal.override')->count());
    }

    public function test_a_manager_can_cancel_an_employees_meal(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);

        $this->actingAs($this->manager(), 'web')->putJson("/api/v1/meals/users/{$emp->id}/".self::TUE, ['selected' => false])
            ->assertOk()->assertJsonPath('data.status', 'not_selected');

        $this->assertSame('cancelled', $this->mealStatus($emp, self::TUE));
    }

    public function test_meals_cannot_be_set_for_an_account_that_is_not_active(): void
    {
        $gone = User::factory()->inactive()->create();

        $this->actingAs($this->manager(), 'web')->putJson("/api/v1/meals/users/{$gone->id}/".self::TUE, ['selected' => true])
            ->assertStatus(422)->assertJsonPath('error.code', 'employee_not_active');
    }

    public function test_an_unknown_employee_is_a_404(): void
    {
        $this->actingAs($this->manager(), 'web')->putJson('/api/v1/meals/users/999999/'.self::TUE, ['selected' => true])->assertNotFound();
    }

    /* ---------------------------------------------------------------- bulk */

    public function test_bulk_saves_the_valid_days_and_reports_each_failure(): void
    {
        $emp = $this->employee();
        $this->at('2026-11-30 11:00'); // today is now locked

        $res = $this->actingAs($emp, 'web')->postJson('/api/v1/meals/bulk', [
            'dates' => [self::TUE, self::FRI, '2026-11-29', self::TODAY, self::SUN, self::TUE],
            'selected' => true,
        ])->assertOk();

        $by = collect($res->json('data'))->keyBy('date');
        $this->assertTrue($by[self::TUE]['ok']);
        $this->assertTrue($by[self::SUN]['ok']);
        $this->assertSame('date_unavailable', $by[self::FRI]['code']);
        $this->assertSame('date_in_past', $by['2026-11-29']['code']);
        $this->assertSame('selection_locked', $by[self::TODAY]['code']);
        $this->assertCount(5, $by, 'the repeated date was de-duplicated');
        $res->assertJsonPath('meta.summary', ['requested' => 5, 'changed' => 2, 'unchanged' => 0, 'failed' => 3]);

        $this->assertSame('selected', $this->mealStatus($emp, self::TUE));
        $this->assertSame('selected', $this->mealStatus($emp, self::SUN));
        $this->assertNull($this->mealStatus($emp, self::FRI));
        $this->assertNull($this->mealStatus($emp, self::TODAY));
    }

    public function test_bulk_is_idempotent_and_can_cancel(): void
    {
        $emp = $this->employee();
        $this->actingAs($emp, 'web');
        $payload = ['dates' => [self::TUE, self::SUN], 'selected' => true];

        $this->postJson('/api/v1/meals/bulk', $payload)->assertJsonPath('meta.summary.changed', 2);
        $this->postJson('/api/v1/meals/bulk', $payload)->assertJsonPath('meta.summary.changed', 0)->assertJsonPath('meta.summary.unchanged', 2);
        $this->postJson('/api/v1/meals/bulk', ['dates' => [self::TUE], 'selected' => false])->assertJsonPath('meta.summary.changed', 1);

        $this->assertSame('cancelled', $this->mealStatus($emp, self::TUE));
        $this->assertSame('selected', $this->mealStatus($emp, self::SUN));
        $this->assertSame(2, DB::table('meal_selections')->where('user_id', $emp->id)->count());
    }

    public function test_bulk_validates_its_input_and_honours_the_admin_limit(): void
    {
        $this->actingAs($this->employee(), 'web');

        $this->postJson('/api/v1/meals/bulk', ['dates' => [], 'selected' => true])->assertStatus(422);
        $this->postJson('/api/v1/meals/bulk', ['dates' => ['nope'], 'selected' => true])->assertStatus(422);
        $this->postJson('/api/v1/meals/bulk', ['dates' => ['2026-02-30'], 'selected' => true])->assertStatus(422);
        $this->postJson('/api/v1/meals/bulk', ['dates' => [self::TUE], 'selected' => 'x'])->assertStatus(422);

        $this->setting('meal.bulk_max_dates', 2);
        $this->postJson('/api/v1/meals/bulk', ['dates' => [self::TUE, self::SUN, '2026-12-07'], 'selected' => true])->assertStatus(422);
        $this->postJson('/api/v1/meals/bulk', ['dates' => [self::TUE, self::SUN], 'selected' => true])->assertOk();
    }

    public function test_bulk_always_acts_on_the_signed_in_person_only(): void
    {
        $me = $this->employee();
        $other = $this->employee();

        $this->actingAs($me, 'web')->postJson('/api/v1/meals/bulk', ['dates' => [self::TUE], 'selected' => true, 'user_id' => $other->id])->assertOk();

        $this->assertSame('selected', $this->mealStatus($me, self::TUE));
        $this->assertNull($this->mealStatus($other, self::TUE));
    }

    public function test_a_manager_bulk_with_a_reason_overrides_the_locked_days_in_it(): void
    {
        $mgr = $this->manager();
        $this->at('2026-11-30 11:00');

        $res = $this->actingAs($mgr, 'web')->postJson('/api/v1/meals/bulk', [
            'dates' => [self::TODAY, self::TUE], 'selected' => true, 'reason' => 'Team event',
        ])->assertOk();

        $by = collect($res->json('data'))->keyBy('date');
        $this->assertTrue($by[self::TODAY]['override']);
        $this->assertFalse($by[self::TUE]['override']);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'meal.override')->count());
    }
}
