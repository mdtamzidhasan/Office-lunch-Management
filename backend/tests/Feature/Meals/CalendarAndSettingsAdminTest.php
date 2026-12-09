<?php

namespace Tests\Feature\Meals;

use Illuminate\Support\Facades\DB;

class CalendarAndSettingsAdminTest extends MealTestCase
{
    private function asAdmin()
    {
        return $this->actingAs($this->admin(), 'web');
    }

    /* ---------------------------------------------------------------- calendar days */

    public function test_the_admin_adds_lists_and_removes_a_holiday_with_audit(): void
    {
        $admin = $this->admin();
        $this->actingAs($admin, 'web');

        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'holiday', 'name' => 'Victory Day', 'meals_enabled' => false])
            ->assertOk()->assertJsonPath('data.name', 'Victory Day')->assertJsonPath('data.meals_enabled', false);

        $this->getJson('/api/v1/admin/calendar/days?year=2026')->assertOk()
            ->assertJsonCount(1, 'data')->assertJsonPath('data.0.date', '2026-12-16')->assertJsonPath('meta.weekend_days', [5, 6]);
        $this->getJson('/api/v1/admin/calendar/days?year=2027')->assertJsonCount(0, 'data');

        $this->deleteJson('/api/v1/admin/calendar/days/2026-12-16')->assertOk();
        $this->assertSame(0, DB::table('calendar_days')->count());

        $this->assertDatabaseHas('audit_logs', ['action' => 'calendar.day_set', 'actor_id' => $admin->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'calendar.day_removed']);
    }

    public function test_saving_a_date_again_updates_it_instead_of_duplicating(): void
    {
        $this->asAdmin();

        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'holiday', 'name' => 'A', 'meals_enabled' => false])->assertOk();
        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'holiday', 'name' => 'B', 'meals_enabled' => true])->assertOk();

        $this->assertSame(1, DB::table('calendar_days')->count());
        $this->assertSame('B', DB::table('calendar_days')->value('name'));
    }

    public function test_opening_a_weekend_date_lets_employees_select_it(): void
    {
        $emp = $this->employee();
        $this->mealPut(self::FRI, true, $emp)->assertStatus(422);

        $this->asAdmin()->putJson('/api/v1/admin/calendar/days/'.self::FRI, ['kind' => 'weekend_enabled', 'meals_enabled' => true])->assertOk();

        $this->mealPut(self::FRI, true, $emp)->assertOk();
    }

    public function test_the_kind_and_the_enabled_flag_must_agree(): void
    {
        $this->asAdmin();

        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'weekend_enabled', 'meals_enabled' => false])->assertStatus(422);
        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'workday_override', 'meals_enabled' => true])->assertStatus(422);
        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'party', 'meals_enabled' => true])->assertStatus(422);
        $this->putJson('/api/v1/admin/calendar/days/2026-02-30', ['kind' => 'holiday', 'meals_enabled' => false])->assertStatus(422);
        $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'holiday', 'name' => str_repeat('x', 151), 'meals_enabled' => false])->assertStatus(422);
        $this->deleteJson('/api/v1/admin/calendar/days/2026-12-20')->assertNotFound();
    }

    /** No silent cancellations: closing a day that already has lunches needs an explicit yes. */
    public function test_closing_a_day_with_selected_meals_is_refused_until_the_admin_confirms_the_cancellation(): void
    {
        $a = $this->employee();
        $b = $this->employee();
        $this->select($a, self::TUE);
        $this->select($b, self::TUE);
        $this->asAdmin();
        $body = ['kind' => 'holiday', 'name' => 'Surprise holiday', 'meals_enabled' => false];

        $this->putJson('/api/v1/admin/calendar/days/'.self::TUE, $body)
            ->assertStatus(409)->assertJsonPath('error.code', 'date_has_selections')->assertJsonPath('error.details.count', 2);
        $this->assertSame(0, DB::table('calendar_days')->count(), 'nothing was changed');
        $this->assertSame('selected', $this->mealStatus($a, self::TUE));

        $this->putJson('/api/v1/admin/calendar/days/'.self::TUE, $body + ['cancel_existing' => true])->assertOk()->assertJsonPath('data.cancelled_meals', 2);

        $this->assertSame('cancelled', $this->mealStatus($a, self::TUE));
        $this->assertSame('cancelled', $this->mealStatus($b, self::TUE));
    }

    public function test_cancelling_for_a_closed_day_leaves_events_and_an_audit_trail(): void
    {
        $a = $this->employee();
        $this->select($a, self::TUE);

        $this->asAdmin()->putJson('/api/v1/admin/calendar/days/'.self::TUE, ['kind' => 'holiday', 'name' => 'X', 'meals_enabled' => false, 'cancel_existing' => true])->assertOk();

        $event = DB::table('meal_selection_events')->where('user_id', $a->id)->first();
        $this->assertSame('selected', $event->from_status);
        $this->assertSame('cancelled', $event->to_status);
        $this->assertSame('system', $event->source);
        $this->assertSame(1, json_decode(DB::table('audit_logs')->where('action', 'calendar.day_set')->value('after'), true)['cancelled_meals']);
        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $a->id)->count(), 'the row is kept');
    }

    public function test_a_day_that_is_already_over_with_meals_cannot_be_closed(): void
    {
        $this->select($this->employee(), '2026-11-25');

        $this->asAdmin()->putJson('/api/v1/admin/calendar/days/2026-11-25', ['kind' => 'holiday', 'meals_enabled' => false, 'cancel_existing' => true])
            ->assertStatus(409)->assertJsonPath('error.code', 'history_locked');
    }

    public function test_enabling_a_day_never_cancels_anything(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);

        $this->asAdmin()->putJson('/api/v1/admin/calendar/days/'.self::TUE, ['kind' => 'holiday', 'name' => 'Holiday with lunches', 'meals_enabled' => true])
            ->assertOk()->assertJsonPath('data.cancelled_meals', 0);

        $this->assertSame('selected', $this->mealStatus($emp, self::TUE));
    }

    public function test_removing_an_opened_weekend_date_that_has_meals_needs_confirmation_too(): void
    {
        $emp = $this->employee();
        DB::table('calendar_days')->insert(['date' => self::FRI, 'kind' => 'weekend_enabled', 'meals_enabled' => 1, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);
        $this->select($emp, self::FRI);
        $this->asAdmin();

        $this->deleteJson('/api/v1/admin/calendar/days/'.self::FRI)->assertStatus(409)->assertJsonPath('error.code', 'date_has_selections');
        $this->deleteJson('/api/v1/admin/calendar/days/'.self::FRI.'?cancel_existing=1')->assertOk()->assertJsonPath('data.cancelled_meals', 1);
        $this->assertSame('cancelled', $this->mealStatus($emp, self::FRI));
    }

    public function test_the_list_shows_how_many_meals_each_special_date_holds(): void
    {
        $this->holiday(self::TUE, 'Enabled holiday', true);
        $this->select($this->employee(), self::TUE);
        $this->select($this->employee(), self::TUE);

        $this->asAdmin()->getJson('/api/v1/admin/calendar/days?year=2026')->assertJsonPath('data.0.selected_meals', 2);
    }

    /* ---------------------------------------------------------------- fixed national days */

    public function test_one_click_adds_the_fixed_date_national_days_and_only_those(): void
    {
        $admin = $this->admin();

        $res = $this->actingAs($admin, 'web')->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 2027])->assertOk();

        $this->assertCount(6, $res->json('data.added'));
        $this->assertSame([], $res->json('data.skipped'));
        $rows = DB::table('calendar_days')->orderBy('date')->get();
        $this->assertSame(['2027-02-21', '2027-03-26', '2027-04-14', '2027-05-01', '2027-12-16', '2027-12-25'], $rows->pluck('date')->all());
        $this->assertTrue($rows->every(fn ($r) => $r->kind === 'holiday' && (int) $r->meals_enabled === 0 && $r->source === 'seed'));
        $this->assertSame('Victory Day', $rows->firstWhere('date', '2027-12-16')->name);

        // festivals with moving dates are never added by the program
        $names = $rows->pluck('name')->implode(' ');
        foreach (['Eid', 'Buddha', 'Durga', 'Ashura', 'Shab'] as $moving) {
            $this->assertStringNotContainsString($moving, $names);
        }
        $this->assertDatabaseHas('audit_logs', ['action' => 'calendar.fixed_holidays_added', 'actor_id' => $admin->id]);
    }

    public function test_adding_them_twice_changes_nothing_the_second_time(): void
    {
        $this->asAdmin();
        $this->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 2027])->assertOk();

        $again = $this->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 2027])->assertOk();

        $this->assertSame([], $again->json('data.added'));
        $this->assertCount(6, $again->json('data.skipped'));
        $this->assertSame(6, DB::table('calendar_days')->count());
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'calendar.fixed_holidays_added')->count(), 'a no-op is not audited');
    }

    public function test_it_never_overwrites_what_the_admin_already_decided(): void
    {
        // the Admin had opened Victory Day for lunches and renamed it
        DB::table('calendar_days')->insert(['date' => '2027-12-16', 'kind' => 'holiday', 'name' => 'Our own name', 'meals_enabled' => 1, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);

        $res = $this->asAdmin()->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 2027])->assertOk();

        $row = DB::table('calendar_days')->where('date', '2027-12-16')->first();
        $this->assertSame('Our own name', $row->name);
        $this->assertSame(1, (int) $row->meals_enabled);
        $this->assertContains('2027-12-16', collect($res->json('data.skipped'))->where('why', 'already_set')->pluck('date')->all());
        $this->assertCount(5, $res->json('data.added'));
    }

    public function test_a_date_where_people_already_chose_meals_is_skipped_and_reported_not_closed(): void
    {
        $emp = $this->employee();
        $this->select($emp, '2026-12-16');   // Victory Day 2026, someone already chose lunch

        $res = $this->asAdmin()->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 2026])->assertOk();

        $skipped = collect($res->json('data.skipped'))->firstWhere('date', '2026-12-16');
        $this->assertSame('has_selected_meals', $skipped['why']);
        $this->assertSame(0, DB::table('calendar_days')->where('date', '2026-12-16')->count());
        $this->assertSame('selected', $this->mealStatus($emp, '2026-12-16'));
    }

    public function test_the_year_is_validated(): void
    {
        $this->asAdmin();

        $this->postJson('/api/v1/admin/calendar/fixed-holidays', [])->assertStatus(422);
        $this->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 1999])->assertStatus(422);
        $this->postJson('/api/v1/admin/calendar/fixed-holidays', ['year' => 'x'])->assertStatus(422);
    }

    /* ---------------------------------------------------------------- settings */

    public function test_the_admin_reads_the_editable_settings_with_their_current_values(): void
    {
        $res = $this->asAdmin()->getJson('/api/v1/admin/settings')->assertOk();

        $by = collect($res->json('data'))->keyBy('key');
        $this->assertSame('10:30', $by['meal.cutoff_time']['value']);
        $this->assertSame([5, 6], $by['calendar.weekend_days']['value']);
        $this->assertSame('Asia/Dhaka', $by['office.timezone']['value']);
        $this->assertFalse($by['meal.override_allow_past']['value']);
        $this->assertArrayHasKey('label', $by['meal.cutoff_time']);
        $this->assertArrayNotHasKey('auth.password_min_length', $by->all(), 'only the meal/calendar settings are editable here');
    }

    public function test_changing_the_cutoff_in_the_admin_screen_changes_what_employees_can_do_at_once(): void
    {
        $emp = $this->employee();
        $admin = $this->admin();
        $this->at('2026-11-30 10:45');
        $this->mealPut(self::TODAY, true, $emp)->assertStatus(422);

        $this->actingAs($admin, 'web')->putJson('/api/v1/admin/settings', ['settings' => ['meal.cutoff_time' => '11:00']])
            ->assertOk()->assertJsonPath('data.'.$this->index('meal.cutoff_time').'.value', '11:00');

        $this->mealPut(self::TODAY, true, $emp)->assertOk();
    }

    public function test_changing_the_weekend_days_changes_availability(): void
    {
        $emp = $this->employee();

        $this->asAdmin()->putJson('/api/v1/admin/settings', ['settings' => ['calendar.weekend_days' => [6, 7]]])->assertOk();

        $this->mealPut(self::FRI, true, $emp)->assertOk();                       // Friday is now a working day
        $this->mealPut(self::SUN, true, $emp)->assertStatus(422);               // Sunday is now weekend
    }

    public function test_a_settings_change_is_audited_with_before_and_after_and_a_no_op_is_not(): void
    {
        $admin = $this->admin();
        $this->actingAs($admin, 'web')->putJson('/api/v1/admin/settings', ['settings' => ['meal.cutoff_time' => '11:15', 'meal.cutoff_day_offset' => 0]])->assertOk();

        $log = DB::table('audit_logs')->where('action', 'settings.changed')->first();
        $this->assertSame(['meal.cutoff_time' => '10:30'], json_decode($log->before, true));
        $this->assertSame(['meal.cutoff_time' => '11:15'], json_decode($log->after, true));
        $this->assertSame($admin->id, (int) $log->actor_id);

        $this->putJson('/api/v1/admin/settings', ['settings' => ['meal.cutoff_time' => '11:15']])->assertOk();
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'settings.changed')->count());
    }

    public function test_every_setting_value_is_validated(): void
    {
        $this->asAdmin();
        $bad = [
            'meal.cutoff_time' => ['25:00', '9:30', 'noon', 1030],
            'meal.cutoff_day_offset' => [-1, 15, 'x'],
            'meal.booking_horizon_value' => [0, 37],
            'meal.booking_horizon_unit' => ['year', ''],
            'office.timezone' => ['Mars/Olympus', 'Dhaka'],
            'calendar.weekend_days' => [[0], [8], [5, 5], 'friday', [1.5]],
            'meal.override_allow_past' => ['maybe'],
            'meal.bulk_max_dates' => [0, 94],
            'meal.sheet_max_days' => [0, 63],
            'meal.opening_window_days_before' => [-1, 366],
        ];

        foreach ($bad as $key => $values) {
            foreach ($values as $value) {
                $this->putJson('/api/v1/admin/settings', ['settings' => [$key => $value]])
                    ->assertStatus(422, "{$key} should reject ".json_encode($value))
                    ->assertJsonStructure(['error' => ['details' => ["settings.{$key}"]]]);
            }
        }
        $this->assertSame(0, DB::table('audit_logs')->where('action', 'settings.changed')->count());
    }

    public function test_valid_boundary_values_are_accepted(): void
    {
        $this->asAdmin()->putJson('/api/v1/admin/settings', ['settings' => [
            'meal.cutoff_time' => '00:00', 'meal.cutoff_day_offset' => 14, 'meal.booking_horizon_value' => 36,
            'meal.booking_horizon_unit' => 'week', 'office.timezone' => 'America/New_York', 'calendar.weekend_days' => [],
            'meal.opening_window_days_before' => null, 'meal.override_allow_past' => true, 'meal.bulk_max_dates' => 93, 'meal.sheet_max_days' => 62,
        ]])->assertOk();
    }

    public function test_unknown_or_protected_settings_cannot_be_changed_here(): void
    {
        $this->asAdmin();

        $this->putJson('/api/v1/admin/settings', ['settings' => ['auth.password_min_length' => 3]])->assertStatus(422);
        $this->putJson('/api/v1/admin/settings', ['settings' => ['made.up' => 1]])->assertStatus(422);
        $this->putJson('/api/v1/admin/settings', ['settings' => []])->assertStatus(422);
        $this->putJson('/api/v1/admin/settings', [])->assertStatus(422);
        $this->assertSame(8, app(\App\Services\SettingsService::class)->int('auth.password_min_length'));
    }

    public function test_managers_and_employees_cannot_change_settings_or_the_calendar(): void
    {
        foreach ([$this->manager(), $this->employee()] as $user) {
            $this->actingAs($user, 'web');
            $this->getJson('/api/v1/admin/settings')->assertForbidden();
            $this->putJson('/api/v1/admin/settings', ['settings' => ['meal.cutoff_time' => '23:59']])->assertForbidden();
            $this->putJson('/api/v1/admin/calendar/days/2026-12-16', ['kind' => 'holiday', 'meals_enabled' => false])->assertForbidden();
            $this->deleteJson('/api/v1/admin/calendar/days/2026-12-16')->assertForbidden();
        }
        $this->assertSame('10:30', app(\App\Services\SettingsService::class)->string('meal.cutoff_time'));
    }

    private function index(string $key): int
    {
        return array_search($key, \App\Support\EditableSettings::keys(), true);
    }
}
