<?php

namespace Tests\Feature\Notifications;

use App\Models\User;
use App\Services\NotificationService;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Meals\MealTestCase;

class NotificationTest extends MealTestCase
{
    private function note(User $u, string $title = 'Hello', bool $read = false, ?string $readAt = null): int
    {
        $id = app(NotificationService::class)->notify($u->id, 'test', $title, 'Body text', ['date' => '2026-12-01']);
        if ($read) {
            DB::table('notifications')->where('id', $id)->update(['read_at' => $readAt ?? now()->utc()->format('Y-m-d H:i:s.v')]);
        }

        return $id;
    }

    private function api(string $method, string $uri, ?User $as, array $data = [])
    {
        return $this->actingAs($as, 'web')->json($method, '/api/v1/'.$uri, $data);
    }

    public function test_a_person_sees_only_their_own_notifications_newest_first(): void
    {
        $me = $this->employee();
        $other = $this->employee();
        $a = $this->note($me, 'First');
        $b = $this->note($me, 'Second', true);
        $this->note($other, 'Not mine');

        $res = $this->api('GET', 'notifications', $me)->assertOk();

        $this->assertSame([$b, $a], array_column($res->json('data'), 'id'));
        $this->assertSame(['Second', 'First'], array_column($res->json('data'), 'title'));
        $this->assertTrue($res->json('data.0.read'));
        $this->assertFalse($res->json('data.1.read'));
        $this->assertSame('Body text', $res->json('data.1.body'));
        $this->assertSame(['date' => '2026-12-01'], $res->json('data.1.data'));
        $this->assertSame(2, $res->json('meta.total'));
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T/', $res->json('data.0.created_at'));
    }

    public function test_the_unread_filter_and_count_follow_read_state(): void
    {
        $me = $this->employee();
        $this->note($me, 'Unread 1');
        $this->note($me, 'Unread 2');
        $this->note($me, 'Done', true);

        $this->assertSame(2, $this->api('GET', 'notifications/unread-count', $me)->json('data.unread'));
        $this->assertSame(['Unread 2', 'Unread 1'], array_column($this->api('GET', 'notifications?unread=1', $me)->json('data'), 'title'));
        $this->assertSame(0, $this->api('GET', 'notifications/unread-count', $this->employee())->json('data.unread'));
    }

    public function test_marking_one_as_read_is_idempotent_and_returns_the_new_count(): void
    {
        $me = $this->employee();
        $a = $this->note($me);
        $this->note($me);

        $this->assertSame(1, $this->api('POST', "notifications/{$a}/read", $me)->assertOk()->json('data.unread'));
        $first = DB::table('notifications')->where('id', $a)->value('read_at');
        $this->travel(5)->minutes();
        $this->assertSame(1, $this->api('POST', "notifications/{$a}/read", $me)->assertOk()->json('data.unread'));

        $this->assertSame($first, DB::table('notifications')->where('id', $a)->value('read_at'), 'the first read time is kept');
    }

    public function test_nobody_can_read_or_mark_someone_elses_notification(): void
    {
        $me = $this->employee();
        $theirs = $this->note($this->employee());

        $this->api('POST', "notifications/{$theirs}/read", $me)->assertNotFound();
        $this->api('POST', 'notifications/999999/read', $me)->assertNotFound();
        $this->assertNull(DB::table('notifications')->where('id', $theirs)->value('read_at'));
    }

    public function test_read_all_marks_only_my_own(): void
    {
        $me = $this->employee();
        $other = $this->employee();
        $this->note($me);
        $this->note($me);
        $this->note($other);

        $this->assertSame(0, $this->api('POST', 'notifications/read-all', $me)->assertOk()->json('data.unread'));

        $this->assertSame(0, app(NotificationService::class)->unreadCount($me->id));
        $this->assertSame(1, app(NotificationService::class)->unreadCount($other->id));
    }

    public function test_it_pages_and_needs_a_signed_in_active_account(): void
    {
        $this->getJson('/api/v1/notifications')->assertStatus(401);

        $me = $this->employee();
        foreach (range(1, 25) as $i) {
            $this->note($me, "N{$i}");
        }

        $this->assertCount(10, $this->api('GET', 'notifications?per_page=10', $me)->json('data'));
        $this->assertSame(3, $this->api('GET', 'notifications?per_page=10', $me)->json('meta.last_page'));

        $this->api('GET', 'notifications', User::factory()->inactive()->create())->assertStatus(403)->assertJsonPath('error.code', 'account_not_active');
    }

    /* ---------------------------------------------------------------- what creates one */

    public function test_approving_a_registration_tells_the_person(): void
    {
        $pending = User::factory()->pending()->create();

        $this->api('POST', "admin/users/{$pending->id}/activate", $this->admin())->assertOk();

        $n = DB::table('notifications')->where('user_id', $pending->id)->first();
        $this->assertSame('account_approved', $n->type);
        $this->assertSame('Your account was approved', $n->title);
        $this->assertSame('You can now choose your lunches.', $n->body);
    }

    public function test_reactivating_says_so_and_rejecting_or_deactivating_creates_none(): void
    {
        $admin = $this->admin();
        $gone = User::factory()->inactive()->create();
        $this->api('POST', "admin/users/{$gone->id}/activate", $admin)->assertOk();
        $this->assertSame('Your account was activated again', DB::table('notifications')->where('user_id', $gone->id)->value('title'));

        $rejected = User::factory()->pending()->create();
        $this->api('POST', "admin/users/{$rejected->id}/reject", $admin, ['reason' => 'not an employee'])->assertOk();
        $leaving = $this->employee();
        $this->api('POST', "admin/users/{$leaving->id}/deactivate", $admin, ['reason' => 'left'])->assertOk();

        $this->assertSame(0, DB::table('notifications')->where('user_id', $rejected->id)->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $leaving->id)->count());
    }

    public function test_a_manager_changing_someones_lunch_tells_them_with_the_reason_but_their_own_change_does_not(): void
    {
        $emp = $this->employee();
        $mgr = $this->manager();

        $this->api('PUT', "meals/users/{$emp->id}/".self::TUE, $mgr, ['selected' => true, 'reason' => 'asked by phone'])->assertOk();
        $this->api('PUT', "meals/users/{$emp->id}/".self::TUE, $mgr, ['selected' => true, 'reason' => 'asked by phone'])->assertOk(); // repeat: nothing changed
        $this->mealPut(self::SUN, true, $emp)->assertOk();                                                                               // their own choice

        $rows = DB::table('notifications')->where('user_id', $emp->id)->get();
        $this->assertCount(1, $rows, 'one for the manager change, none for the repeat and none for their own change');
        $this->assertSame('lunch_changed_by_manager', $rows[0]->type);
        $this->assertSame('Your lunch was added for Tue 1 Dec', $rows[0]->title);
        $this->assertStringContainsString($mgr->name.' changed it. Reason: asked by phone', $rows[0]->body);
        $this->assertSame(['date' => '2026-12-01', 'status' => 'selected'], json_decode($rows[0]->data, true));
    }

    public function test_cancelling_for_someone_says_cancelled(): void
    {
        $emp = $this->employee();
        $this->select($emp, self::TUE);

        $this->api('PUT', "meals/users/{$emp->id}/".self::TUE, $this->manager(), ['selected' => false])->assertOk();

        $this->assertSame('Your lunch was cancelled for Tue 1 Dec', DB::table('notifications')->where('user_id', $emp->id)->value('title'));
    }

    /* ---------------------------------------------------------------- clean-up */

    public function test_the_nightly_clean_up_removes_old_read_notifications_only(): void
    {
        $me = $this->employee();
        $oldRead = $this->note($me, 'old read', true, now()->utc()->subDays(100)->format('Y-m-d H:i:s.v'));
        $recentRead = $this->note($me, 'recent read', true, now()->utc()->subDays(10)->format('Y-m-d H:i:s.v'));
        DB::table('notifications')->insert(['user_id' => $me->id, 'type' => 'test', 'title' => 'old unread', 'created_at' => now()->subDays(200), 'updated_at' => now()->subDays(200)]);

        $this->artisan('notifications:purge')->assertSuccessful();

        $left = DB::table('notifications')->pluck('title', 'id')->all();
        $this->assertArrayNotHasKey($oldRead, $left);
        $this->assertArrayHasKey($recentRead, $left);
        $this->assertContains('old unread', $left, 'unread notifications are never deleted');
    }

    public function test_the_keep_days_are_an_admin_setting(): void
    {
        $me = $this->employee();
        $id = $this->note($me, 'a month old', true, now()->utc()->subDays(40)->format('Y-m-d H:i:s.v'));

        $this->artisan('notifications:purge')->assertSuccessful();
        $this->assertDatabaseHas('notifications', ['id' => $id]);

        $this->setting('notify.keep_read_days', 30);
        $this->artisan('notifications:purge')->assertSuccessful();
        $this->assertDatabaseMissing('notifications', ['id' => $id]);
    }
}
