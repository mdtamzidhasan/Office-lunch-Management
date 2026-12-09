<?php

namespace Tests\Feature\Admin;

use App\Enums\UserStatus;
use App\Models\Role;
use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class UserLifecycleTest extends TestCase
{
    use RefreshDatabase;

    private function admin(): User
    {
        return User::factory()->admin()->create();
    }

    private function pendingUser(): User
    {
        return User::factory()->pending()->create(['email' => 'new@example.com']);
    }

    /** Security test 5: an employee cannot call the admin approval endpoints. */
    public function test_employee_cannot_use_any_admin_user_endpoint(): void
    {
        $employee = User::factory()->create();
        $target = $this->pendingUser();

        $this->actingAs($employee, 'web');

        $this->getJson('/api/v1/admin/users')->assertForbidden();
        $this->getJson("/api/v1/admin/users/{$target->id}")->assertForbidden();
        $this->postJson('/api/v1/admin/users', [])->assertForbidden();
        $this->postJson("/api/v1/admin/users/{$target->id}/activate")->assertForbidden();
        $this->postJson("/api/v1/admin/users/{$target->id}/reject")->assertForbidden();
        $this->postJson("/api/v1/admin/users/{$target->id}/deactivate")->assertForbidden();
        $this->getJson('/api/v1/admin/roles')->assertForbidden();

        $this->assertSame(UserStatus::Pending, $target->fresh()->status);
    }

    public function test_meal_manager_cannot_approve_or_manage_accounts(): void
    {
        $manager = User::factory()->manager()->create();
        $target = $this->pendingUser();

        $this->actingAs($manager, 'web')->postJson("/api/v1/admin/users/{$target->id}/activate")
            ->assertForbidden()->assertJsonPath('error.code', 'forbidden');
    }

    public function test_guests_get_401_on_admin_endpoints(): void
    {
        $this->getJson('/api/v1/admin/users')->assertStatus(401);
        $this->postJson('/api/v1/admin/users/1/activate')->assertStatus(401);
    }

    public function test_admin_activates_a_pending_user_who_can_then_log_in(): void
    {
        $admin = $this->admin();
        $user = $this->pendingUser();

        $this->spa()->postJson('/api/v1/auth/login', ['email' => 'new@example.com', 'password' => 'Password123'])
            ->assertStatus(403);

        $this->actingAs($admin, 'web')
            ->postJson("/api/v1/admin/users/{$user->id}/activate", ['reason' => 'Verified with HR'])
            ->assertOk()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.status_reason', 'Verified with HR')
            ->assertJsonPath('data.status_changed_by.id', $admin->id);

        $this->app['auth']->forgetGuards();
        $this->spa()->postJson('/api/v1/auth/login', ['email' => 'new@example.com', 'password' => 'Password123'])
            ->assertOk();

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'user.activated', 'entity_id' => $user->id, 'actor_id' => $admin->id, 'source' => 'admin',
        ]);
    }

    public function test_admin_rejects_a_pending_user_who_then_cannot_log_in(): void
    {
        $user = $this->pendingUser();

        $this->actingAs($this->admin(), 'web')
            ->postJson("/api/v1/admin/users/{$user->id}/reject", ['reason' => 'Not an employee'])
            ->assertOk()->assertJsonPath('data.status', 'rejected');

        $this->app['auth']->forgetGuards();
        $this->spa()->postJson('/api/v1/auth/login', ['email' => 'new@example.com', 'password' => 'Password123'])
            ->assertStatus(403);
    }

    public function test_deactivation_revokes_sessions_and_blocks_access(): void
    {
        $admin = $this->admin();
        $user = User::factory()->create(['email' => 'emp@example.com']);
        DB::table('sessions')->insert([
            ['id' => 'sess-a', 'user_id' => $user->id, 'payload' => 'x', 'last_activity' => time()],
            ['id' => 'sess-b', 'user_id' => $user->id, 'payload' => 'x', 'last_activity' => time()],
            ['id' => 'sess-other', 'user_id' => $admin->id, 'payload' => 'x', 'last_activity' => time()],
        ]);

        $this->actingAs($admin, 'web')
            ->postJson("/api/v1/admin/users/{$user->id}/deactivate", ['reason' => 'Left the company'])
            ->assertOk()->assertJsonPath('data.status', 'inactive');

        $this->assertSame(0, DB::table('sessions')->where('user_id', $user->id)->count());
        $this->assertSame(1, DB::table('sessions')->where('user_id', $admin->id)->count(), "another user's session is untouched");
    }

    /** docs/01 Q6 + docs/02: future selected lunches auto-cancel, past ones stay, history kept. */
    public function test_deactivation_cancels_future_meals_but_keeps_history(): void
    {
        $admin = $this->admin();
        $user = User::factory()->create();
        $today = now('Asia/Dhaka')->toDateString();
        $past = now('Asia/Dhaka')->subDays(3)->toDateString();
        $future = now('Asia/Dhaka')->addDays(2)->toDateString();

        foreach ([$past, $today, $future] as $date) {
            DB::table('meal_selections')->insert([
                'user_id' => $user->id, 'meal_date' => $date, 'status' => 'selected', 'source' => 'employee',
                'changed_by' => $user->id, 'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        $this->actingAs($admin, 'web')->postJson("/api/v1/admin/users/{$user->id}/deactivate")->assertOk();

        $status = fn ($d) => DB::table('meal_selections')->where('user_id', $user->id)->where('meal_date', $d)->value('status');
        $this->assertSame('selected', $status($past), 'history is preserved');
        $this->assertSame('cancelled', $status($today));
        $this->assertSame('cancelled', $status($future));
        $this->assertSame(3, DB::table('meal_selections')->where('user_id', $user->id)->count(), 'no row is deleted');

        $this->assertSame(2, DB::table('meal_selection_events')->where('user_id', $user->id)
            ->where('source', 'system')->where('to_status', 'cancelled')->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'user.deactivated', 'entity_id' => $user->id]);
    }

    public function test_invalid_status_transitions_return_409(): void
    {
        $admin = $this->admin();
        $active = User::factory()->create();
        $rejected = User::factory()->rejected()->create();

        $this->actingAs($admin, 'web');
        $this->postJson("/api/v1/admin/users/{$active->id}/activate")->assertStatus(409)
            ->assertJsonPath('error.code', 'invalid_status_transition');
        $this->postJson("/api/v1/admin/users/{$active->id}/reject")->assertStatus(409);
        $this->postJson("/api/v1/admin/users/{$rejected->id}/deactivate")->assertStatus(409);
    }

    public function test_an_inactive_user_can_be_reactivated(): void
    {
        $user = User::factory()->inactive()->create();

        $this->actingAs($this->admin(), 'web')->postJson("/api/v1/admin/users/{$user->id}/activate")
            ->assertOk()->assertJsonPath('data.status', 'active');
    }

    public function test_admin_cannot_deactivate_themselves(): void
    {
        $admin = $this->admin();
        User::factory()->admin()->create();   // a second admin exists

        $this->actingAs($admin, 'web')->postJson("/api/v1/admin/users/{$admin->id}/deactivate")
            ->assertStatus(409)->assertJsonPath('error.code', 'cannot_deactivate_self');
    }

    public function test_the_last_active_admin_cannot_be_deactivated(): void
    {
        $lastAdmin = $this->admin();
        // A different user holding the deactivate permission through a custom role would hit the same rule;
        // here an admin-role actor targets the only other admin.
        $actor = User::factory()->manager()->create();
        $roleId = Role::where('name', 'meal_manager')->value('id');
        DB::table('role_permissions')->insert([
            'role_id' => $roleId,
            'permission_id' => DB::table('permissions')->where('key', 'user.deactivate')->value('id'),
        ]);

        $this->actingAs($actor, 'web')->postJson("/api/v1/admin/users/{$lastAdmin->id}/deactivate")
            ->assertStatus(409)->assertJsonPath('error.code', 'last_admin');

        $this->assertSame(UserStatus::Active, $lastAdmin->fresh()->status);
    }

    public function test_reason_is_optional_and_length_limited(): void
    {
        $admin = $this->admin();
        $user = $this->pendingUser();

        $this->actingAs($admin, 'web')
            ->postJson("/api/v1/admin/users/{$user->id}/activate", ['reason' => str_repeat('x', 501)])
            ->assertStatus(422);

        $this->postJson("/api/v1/admin/users/{$user->id}/activate")->assertOk();
    }

    public function test_unknown_user_returns_404(): void
    {
        $this->actingAs($this->admin(), 'web')->postJson('/api/v1/admin/users/999999/activate')->assertNotFound();
    }

    public function test_pending_queue_filtering_search_sorting_and_pagination(): void
    {
        $admin = $this->admin();
        User::factory()->count(3)->pending()->create();
        User::factory()->count(2)->create();
        User::factory()->pending()->create(['name' => 'Zed Unique', 'email' => 'zed@example.com']);

        $this->actingAs($admin, 'web');

        $this->getJson('/api/v1/admin/users?status=pending')->assertOk()
            ->assertJsonPath('meta.total', 4)->assertJsonCount(4, 'data');

        $this->getJson('/api/v1/admin/users?q=zed@')->assertOk()->assertJsonPath('meta.total', 1);
        $this->getJson('/api/v1/admin/users?q=%25')->assertOk()->assertJsonPath('meta.total', 0, 'LIKE wildcards are escaped');

        $page = $this->getJson('/api/v1/admin/users?status=pending&per_page=2&page=2&sort=name&direction=asc')->assertOk();
        $page->assertJsonPath('meta.per_page', 2)->assertJsonPath('meta.page', 2)->assertJsonPath('meta.last_page', 2)
            ->assertJsonCount(2, 'data');

        $this->getJson('/api/v1/admin/users?status=bogus')->assertStatus(422);
        $this->getJson('/api/v1/admin/users?sort=password')->assertStatus(422);
    }

    public function test_per_page_is_capped_by_the_admin_setting(): void
    {
        User::factory()->count(3)->create();
        DB::table('settings')->where('key', 'pagination.max_per_page')->update(['value' => json_encode(2)]);
        app(\App\Services\SettingsService::class)->flush();

        $this->actingAs($this->admin(), 'web')->getJson('/api/v1/admin/users?per_page=500')
            ->assertOk()->assertJsonPath('meta.per_page', 2);
    }

    public function test_user_detail_never_exposes_the_password(): void
    {
        $user = $this->pendingUser();

        $body = $this->actingAs($this->admin(), 'web')->getJson("/api/v1/admin/users/{$user->id}")
            ->assertOk()->getContent();

        $this->assertStringNotContainsString('password', $body);
        $this->assertStringNotContainsString('remember_token', $body);
    }

    public function test_admin_creates_an_active_employee_with_a_password(): void
    {
        $admin = $this->admin();
        $roleId = Role::where('name', 'meal_manager')->value('id');

        $this->actingAs($admin, 'web')->postJson('/api/v1/admin/users', [
            'name' => 'Karim', 'employee_code' => 'EMP-77', 'email' => 'Karim@Example.com',
            'role_id' => $roleId, 'password' => 'Initial12345',
        ])->assertCreated()->assertJsonPath('data.status', 'active')->assertJsonPath('data.role.name', 'meal_manager');

        $user = User::where('email', 'karim@example.com')->firstOrFail();
        $this->assertSame('admin', $user->registered_via);
        $this->assertSame($admin->id, $user->status_changed_by);
        $this->assertDatabaseHas('audit_logs', ['action' => 'user.created', 'entity_id' => $user->id, 'actor_id' => $admin->id]);

        $this->app['auth']->forgetGuards();
        $this->spa()->postJson('/api/v1/auth/login', ['email' => 'karim@example.com', 'password' => 'Initial12345'])->assertOk();
    }

    public function test_admin_created_user_without_a_password_gets_a_set_password_link(): void
    {
        Notification::fake();

        $this->actingAs($this->admin(), 'web')->postJson('/api/v1/admin/users', [
            'name' => 'Salma', 'employee_code' => 'EMP-78', 'email' => 'salma@example.com',
            'role_id' => Role::where('name', 'employee')->value('id'),
        ])->assertCreated();

        $user = User::where('email', 'salma@example.com')->firstOrFail();
        Notification::assertSentTo($user, ResetPassword::class);
    }

    public function test_admin_create_validates_role_status_and_uniqueness(): void
    {
        $this->actingAs($this->admin(), 'web');
        $existing = User::factory()->create(['email' => 'taken@example.com']);

        $this->postJson('/api/v1/admin/users', [
            'name' => 'X', 'employee_code' => 'EMP-1', 'email' => 'taken@example.com', 'role_id' => 99999, 'status' => 'rejected',
        ])->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['email', 'role_id', 'status']]]);

        $this->assertNotNull($existing);
    }
}
