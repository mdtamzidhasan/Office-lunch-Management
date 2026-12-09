<?php

namespace Tests\Feature\Notifications;

use App\Models\User;
use App\Services\ReminderService;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Meals\MealTestCase;

/** World: Mon 2026-11-30, cut-off 10:30 Dhaka, reminder lead 30 minutes, so reminders start at 10:00. */
class ReminderTest extends MealTestCase
{
    private function run_(): int
    {
        return app(ReminderService::class)->run();
    }

    private function reminders(): \Illuminate\Support\Collection
    {
        return DB::table('notifications')->where('type', 'cutoff_reminder')->get()->each(fn ($n) => $n->user_id = (int) $n->user_id);
    }

    public function test_nobody_is_reminded_before_the_lead_time_starts(): void
    {
        $this->employee();

        $this->at('2026-11-30 09:59');

        $this->assertSame(0, $this->run_());
    }

    public function test_people_who_have_not_chosen_are_reminded_inside_the_lead_time(): void
    {
        $waiting = $this->employee();
        $chose = $this->employee();
        $this->select($chose, self::TODAY);
        $cancelled = $this->employee();
        $this->select($cancelled, self::TODAY, 'cancelled'); // a cancelled lunch is not a choice: still reminded

        $this->at('2026-11-30 10:00');
        $sent = $this->run_();

        $ids = $this->reminders()->pluck('user_id')->map(fn ($i) => (int) $i)->all();
        $this->assertContains($waiting->id, $ids);
        $this->assertContains($cancelled->id, $ids);
        $this->assertNotContains($chose->id, $ids);
        $this->assertSame(count($ids), $sent);
    }

    public function test_the_message_names_the_day_and_the_cutoff_in_office_time(): void
    {
        $emp = $this->employee();
        $this->at('2026-11-30 10:15');
        $this->run_();

        $n = $this->reminders()->firstWhere('user_id', $emp->id);

        $this->assertSame('Choose your lunch for Mon 30 Nov', $n->title);
        $this->assertSame('Choices close at 10:30 AM (Asia/Dhaka). You have not chosen a lunch for this day yet.', $n->body);
        $this->assertSame('2026-11-30', json_decode($n->data, true)['date']);
        $this->assertNull($n->read_at);
    }

    public function test_running_again_never_sends_a_second_reminder_for_the_same_day(): void
    {
        $this->employee();
        $this->at('2026-11-30 10:00');
        $first = $this->run_();
        $this->at('2026-11-30 10:20');

        $this->assertGreaterThan(0, $first);
        $this->assertSame(0, $this->run_());
        $this->assertSame($first, $this->reminders()->count());
    }

    public function test_the_cutoff_moment_itself_is_too_late(): void
    {
        $this->employee();

        $this->at('2026-11-30 10:30');

        $this->assertSame(0, $this->run_());
    }

    public function test_someone_who_chooses_after_the_reminder_started_is_not_reminded_by_a_later_run(): void
    {
        $late = $this->employee();
        $this->at('2026-11-30 10:00');
        $this->select($late, self::TODAY);

        $this->run_();

        $this->assertNotContains($late->id, $this->reminders()->pluck('user_id')->all());
    }

    public function test_only_active_people_who_may_choose_lunches_are_reminded(): void
    {
        $inactive = User::factory()->inactive()->create();
        $pending = User::factory()->pending()->create();
        $deleted = $this->employee();
        $deleted->delete();
        $roleId = DB::table('roles')->insertGetId(['name' => 'viewer', 'label' => 'Viewer', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('role_permissions')->insert(['role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('key', 'report.view')->value('id')]);
        $cannotChoose = User::factory()->create(['role_id' => $roleId]);
        $ok = $this->employee();

        $this->at('2026-11-30 10:00');
        $this->run_();

        $ids = $this->reminders()->pluck('user_id')->map(fn ($i) => (int) $i)->all();
        $this->assertContains($ok->id, $ids);
        foreach ([$inactive, $pending, $deleted, $cannotChoose] as $u) {
            $this->assertNotContains($u->id, $ids);
        }
    }

    public function test_no_reminder_for_a_weekend_a_holiday_or_a_closed_day(): void
    {
        $this->employee();

        $this->at('2026-12-04 10:00'); // Friday: weekend
        $this->assertSame(0, $this->run_());

        $this->holiday('2026-12-06', 'Test Holiday');
        $this->at('2026-12-06 10:00'); // Sunday made a holiday
        $this->assertSame(0, $this->run_());
    }

    public function test_an_admin_can_switch_reminders_off_and_change_the_lead_time(): void
    {
        $this->employee();
        $this->at('2026-11-30 09:50');
        $this->assertSame(0, $this->run_(), '40 minutes before: outside a 30-minute lead');

        $this->setting('notify.reminder_minutes_before_cutoff', 60);
        $this->assertGreaterThan(0, $this->run_(), 'a 60-minute lead starts at 09:30');

        DB::table('notifications')->delete();
        $this->setting('notify.reminders_enabled', false);
        $this->assertSame(0, $this->run_());
    }

    public function test_with_a_cutoff_the_day_before_the_reminder_is_for_the_next_day(): void
    {
        $this->setting('meal.cutoff_day_offset', 1); // the cut-off for Tuesday is Monday 10:30
        $emp = $this->employee();

        $this->at('2026-11-30 10:00');
        $this->run_();

        $n = $this->reminders()->where('user_id', $emp->id);
        $this->assertCount(1, $n, "today's own cut-off (Sunday 10:30) is long past, so only Tuesday is reminded");
        $this->assertSame('Choose your lunch for Tue 1 Dec', $n->first()->title);
    }

    public function test_the_command_runs_and_reports_how_many_it_sent(): void
    {
        $this->employee();
        $this->at('2026-11-30 10:00');

        $this->artisan('lunch:send-reminders')->expectsOutputToContain('Reminders sent:')->assertSuccessful();

        $this->assertGreaterThan(0, $this->reminders()->count());
    }

    public function test_the_scheduler_is_set_up_to_run_both_commands(): void
    {
        $events = collect(app(\Illuminate\Console\Scheduling\Schedule::class)->events())->map(fn ($e) => $e->command)->implode(' | ');

        $this->assertStringContainsString('lunch:send-reminders', $events);
        $this->assertStringContainsString('notifications:purge', $events);
    }
}
