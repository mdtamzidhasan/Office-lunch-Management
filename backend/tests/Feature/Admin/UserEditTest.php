<?php

namespace Tests\Feature\Admin;

use App\Enums\UserStatus;
use App\Models\Department;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class UserEditTest extends TestCase
{
    use RefreshDatabase;

    private function roleId(string $name): int
    {
        return (int) Role::where('name', $name)->value('id');
    }

    /** A role holding exactly the given permissions (to test "user.update without role.manage" etc.). */
    private function actorWith(array $permissions): User
    {
        $roleId = DB::table('roles')->insertGetId(['name' => 'r_'.uniqid(), 'label' => 'R', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);
        foreach ($permissions as $key) {
            DB::table('role_permissions')->insert(['role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('key', $key)->value('id')]);
        }

        return User::factory()->create(['role_id' => $roleId]);
    }

    private function payload(User $u, array $over = []): array
    {
        return array_merge([
            'name' => $u->name, 'employee_code' => $u->employee_code, 'email' => $u->email,
            'phone' => $u->phone, 'department_id' => $u->department_id, 'role_id' => $u->role_id,
        ], $over);
    }

    public function test_admin_edits_an_employee_and_only_the_changes_are_audited(): void
    {
        $admin = User::factory()->admin()->create();
        $dept = Department::create(['name' => 'Finance', 'is_active' => true]);
        $user = User::factory()->create(['name' => 'Old Name', 'email' => 'old@example.com']);

        $this->actingAs($admin, 'web')->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, [
            'name' => 'New Name', 'email' => 'NEW@Example.com', 'phone' => '01711111111', 'department_id' => $dept->id,
        ]))->assertOk()
            ->assertJsonPath('data.name', 'New Name')
            ->assertJsonPath('data.email', 'new@example.com')
            ->assertJsonPath('data.department.name', 'Finance');

        $log = DB::table('audit_logs')->where('action', 'user.updated')->where('entity_id', $user->id)->first();
        $this->assertSame($admin->id, (int) $log->actor_id);
        $this->assertEqualsCanonicalizing(['name', 'email', 'phone', 'department_id'], array_keys(json_decode($log->after, true)));
        $this->assertSame('Old Name', json_decode($log->before, true)['name']);
        $this->assertArrayNotHasKey('employee_code', json_decode($log->after, true), 'unchanged fields are not logged');
    }

    public function test_saving_without_changes_writes_no_audit_row(): void
    {
        $user = User::factory()->create();

        $this->actingAs(User::factory()->admin()->create(), 'web')
            ->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user))->assertOk();

        $this->assertSame(0, DB::table('audit_logs')->where('action', 'user.updated')->count());
    }

    public function test_email_and_employee_id_must_stay_unique_but_may_stay_the_same(): void
    {
        $admin = User::factory()->admin()->create();
        $other = User::factory()->create(['email' => 'taken@example.com', 'employee_code' => 'TAKEN-1']);
        $user = User::factory()->create();

        $this->actingAs($admin, 'web')->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['email' => 'taken@example.com']))
            ->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['email']]]);
        $this->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['employee_code' => 'TAKEN-1']))
            ->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['employee_code']]]);
        $this->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user))->assertOk();

        $this->assertNotNull($other);
    }

    public function test_status_password_and_other_fields_cannot_be_over_posted(): void
    {
        $user = User::factory()->create();
        $hash = $user->password;

        $this->actingAs(User::factory()->admin()->create(), 'web')
            ->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, [
                'name' => 'Edited', 'status' => 'inactive', 'password' => 'Hacked12345', 'registered_via' => 'self', 'status_reason' => 'x',
            ]))->assertOk();

        $fresh = $user->fresh();
        $this->assertSame(UserStatus::Active, $fresh->status);
        $this->assertSame($hash, $fresh->password);
        $this->assertSame('admin', $fresh->registered_via);
    }

    public function test_changing_the_email_invalidates_a_pending_reset_link_for_the_old_address(): void
    {
        $user = User::factory()->create(['email' => 'old@example.com']);
        DB::table('password_reset_tokens')->insert(['email' => 'old@example.com', 'token' => 'x', 'created_at' => now()]);

        $this->actingAs(User::factory()->admin()->create(), 'web')
            ->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['email' => 'new@example.com']))->assertOk();

        $this->assertSame(0, DB::table('password_reset_tokens')->where('email', 'old@example.com')->count());
    }

    public function test_validation_for_name_role_and_department(): void
    {
        $user = User::factory()->create();

        $this->actingAs(User::factory()->admin()->create(), 'web')
            ->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['name' => '', 'role_id' => 9999, 'department_id' => 9999]))
            ->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['name', 'role_id', 'department_id']]]);
    }

    public function test_a_deactivated_department_stays_on_its_users_but_cannot_be_newly_assigned(): void
    {
        $closed = Department::create(['name' => 'Closed', 'is_active' => false]);
        $holder = User::factory()->create(['department_id' => $closed->id]);
        $other = User::factory()->create();

        $this->actingAs(User::factory()->admin()->create(), 'web');
        $this->putJson("/api/v1/admin/users/{$holder->id}", $this->payload($holder, ['name' => 'Still Here']))->assertOk();
        $this->putJson("/api/v1/admin/users/{$other->id}", $this->payload($other, ['department_id' => $closed->id]))->assertStatus(422);
    }

    /* ---------- role changes ---------- */

    public function test_a_role_change_is_audited_separately_and_takes_effect_immediately(): void
    {
        $admin = User::factory()->admin()->create();
        $user = User::factory()->create();

        $this->actingAs($admin, 'web')->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['role_id' => $this->roleId('meal_manager')]))
            ->assertOk()->assertJsonPath('data.role.name', 'meal_manager');

        $log = DB::table('audit_logs')->where('action', 'user.role_changed')->where('entity_id', $user->id)->first();
        $this->assertSame(['role' => 'employee'], json_decode($log->before, true));
        $this->assertSame(['role' => 'meal_manager'], json_decode($log->after, true));

        // no re-login needed: the very next request already carries the manager's permissions
        $this->actingAs($user->fresh(), 'web')->getJson('/api/v1/auth/me')
            ->assertOk()->assertJsonFragment(['permissions' => $user->fresh()->permissionKeys()]);
        $this->assertContains('meal.override', $user->fresh()->permissionKeys());
    }

    public function test_an_admin_cannot_change_their_own_role(): void
    {
        $admin = User::factory()->admin()->create();
        User::factory()->admin()->create();

        $this->actingAs($admin, 'web')->putJson("/api/v1/admin/users/{$admin->id}", $this->payload($admin, ['role_id' => $this->roleId('employee')]))
            ->assertStatus(409)->assertJsonPath('error.code', 'cannot_change_own_role');
        $this->assertSame('admin', $admin->fresh()->role->name);
    }

    public function test_the_last_active_admin_cannot_be_moved_to_another_role(): void
    {
        $lastAdmin = User::factory()->admin()->create();
        // an actor who may edit users and roles but is not an admin
        $actor = $this->actorWith(['user.update', 'role.manage']);

        $this->actingAs($actor, 'web')->putJson("/api/v1/admin/users/{$lastAdmin->id}", $this->payload($lastAdmin, ['role_id' => $this->roleId('employee')]))
            ->assertStatus(409)->assertJsonPath('error.code', 'last_admin');
    }

    public function test_an_admin_can_be_moved_when_another_active_admin_exists(): void
    {
        $one = User::factory()->admin()->create();
        $two = User::factory()->admin()->create();

        $this->actingAs($one, 'web')->putJson("/api/v1/admin/users/{$two->id}", $this->payload($two, ['role_id' => $this->roleId('employee')]))
            ->assertOk();
    }

    /** No privilege escalation: editing users is not the same as granting roles. */
    public function test_user_update_alone_cannot_change_a_role_but_can_edit_other_fields(): void
    {
        $editor = $this->actorWith(['user.view', 'user.update']);
        $user = User::factory()->create();

        $this->actingAs($editor, 'web');
        $this->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['role_id' => $this->roleId('admin')]))
            ->assertStatus(403);
        $this->assertSame('employee', $user->fresh()->role->name);

        $this->putJson("/api/v1/admin/users/{$user->id}", $this->payload($user, ['name' => 'Renamed']))->assertOk();
    }

    public function test_user_create_alone_can_add_employees_but_not_managers_or_admins(): void
    {
        $creator = $this->actorWith(['user.create']);
        $this->actingAs($creator, 'web');

        $base = ['name' => 'N', 'employee_code' => 'C-1', 'email' => 'n1@example.com', 'password' => 'Initial12345'];

        $this->postJson('/api/v1/admin/users', $base + ['role_id' => $this->roleId('employee')])->assertCreated();

        foreach (['meal_manager', 'admin'] as $i => $role) {
            $this->postJson('/api/v1/admin/users', ['employee_code' => "C-x{$i}", 'email' => "x{$i}@example.com"] + $base + ['role_id' => $this->roleId($role)])
                ->assertForbidden();
        }
        $this->assertSame(0, User::whereIn('email', ['x0@example.com', 'x1@example.com'])->count());
    }

    public function test_employees_cannot_edit_anyone_including_themselves_through_the_admin_endpoint(): void
    {
        $employee = User::factory()->create();

        $this->actingAs($employee, 'web')->putJson("/api/v1/admin/users/{$employee->id}", $this->payload($employee, ['role_id' => $this->roleId('admin')]))
            ->assertForbidden();
        $this->assertSame('employee', $employee->fresh()->role->name);
    }

    public function test_editing_an_unknown_user_returns_404(): void
    {
        $this->actingAs(User::factory()->admin()->create(), 'web')->putJson('/api/v1/admin/users/999999', [])->assertNotFound();
    }
}
