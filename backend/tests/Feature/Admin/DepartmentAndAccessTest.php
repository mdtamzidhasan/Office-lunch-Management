<?php

namespace Tests\Feature\Admin;

use App\Models\Department;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class DepartmentAndAccessTest extends TestCase
{
    use RefreshDatabase;

    private function admin(): User
    {
        return User::factory()->admin()->create();
    }

    /* ---------- departments ---------- */

    public function test_admin_creates_lists_and_renames_departments_with_audit(): void
    {
        $admin = $this->admin();
        $this->actingAs($admin, 'web');

        $id = $this->postJson('/api/v1/admin/departments', ['name' => '  Finance ', 'code' => 'FIN'])
            ->assertCreated()->assertJsonPath('data.name', 'Finance')->assertJsonPath('data.is_active', true)
            ->json('data.id');
        User::factory()->count(2)->create(['department_id' => $id]);

        $this->getJson('/api/v1/admin/departments')->assertOk()
            ->assertJsonPath('data.0.users_count', 2)->assertJsonPath('data.0.code', 'FIN');

        $this->putJson("/api/v1/admin/departments/{$id}", ['name' => 'Accounts', 'code' => 'FIN', 'is_active' => true])
            ->assertOk()->assertJsonPath('data.name', 'Accounts');

        $this->assertDatabaseHas('audit_logs', ['action' => 'department.created', 'entity_id' => $id, 'actor_id' => $admin->id]);
        $log = DB::table('audit_logs')->where('action', 'department.updated')->where('entity_id', $id)->first();
        $this->assertSame(['name' => 'Finance'], json_decode($log->before, true));
        $this->assertSame(['name' => 'Accounts'], json_decode($log->after, true));
    }

    public function test_department_names_are_unique_and_validated(): void
    {
        Department::create(['name' => 'Finance', 'is_active' => true]);
        $this->actingAs($this->admin(), 'web');

        $this->postJson('/api/v1/admin/departments', ['name' => 'Finance'])->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['name']]]);
        $this->postJson('/api/v1/admin/departments', ['name' => ''])->assertStatus(422);
        $this->postJson('/api/v1/admin/departments', ['name' => str_repeat('x', 121)])->assertStatus(422);

        $other = Department::create(['name' => 'HR', 'is_active' => true]);
        $this->putJson("/api/v1/admin/departments/{$other->id}", ['name' => 'Finance', 'is_active' => true])->assertStatus(422);
        $this->putJson("/api/v1/admin/departments/{$other->id}", ['name' => 'HR', 'is_active' => true])->assertOk();
    }

    public function test_a_department_is_deactivated_not_deleted_and_users_keep_it(): void
    {
        $dept = Department::create(['name' => 'Ops', 'is_active' => true]);
        $user = User::factory()->create(['department_id' => $dept->id]);
        $this->actingAs($this->admin(), 'web');

        $this->putJson("/api/v1/admin/departments/{$dept->id}", ['name' => 'Ops', 'is_active' => false])
            ->assertOk()->assertJsonPath('data.is_active', false);

        $this->assertSame($dept->id, $user->fresh()->department_id);
        $this->deleteJson("/api/v1/admin/departments/{$dept->id}")->assertStatus(405);
        $this->assertDatabaseHas('departments', ['id' => $dept->id]);
    }

    public function test_the_public_list_shows_only_active_departments(): void
    {
        Department::create(['name' => 'Open', 'is_active' => true]);
        Department::create(['name' => 'Shut', 'is_active' => false]);

        $this->getJson('/api/v1/departments')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.name', 'Open');
    }

    public function test_a_no_op_department_save_writes_no_audit_row(): void
    {
        $dept = Department::create(['name' => 'Ops', 'code' => null, 'is_active' => true]);

        $this->actingAs($this->admin(), 'web')->putJson("/api/v1/admin/departments/{$dept->id}", ['name' => 'Ops', 'is_active' => true])->assertOk();

        $this->assertSame(0, DB::table('audit_logs')->where('action', 'department.updated')->count());
    }

    /* ---------- roles and permissions ---------- */

    public function test_access_overview_lists_roles_with_permissions_and_the_catalogue(): void
    {
        User::factory()->count(2)->create();
        $this->actingAs($this->admin(), 'web');

        $res = $this->getJson('/api/v1/admin/access')->assertOk();

        $roles = collect($res->json('data.roles'))->keyBy('name');
        $this->assertTrue($roles['admin']['locked']);
        $this->assertFalse($roles['meal_manager']['locked']);
        $this->assertSame(['meal.manage_own', 'meal.view_own'], $roles['employee']['permissions']);
        $this->assertSame(2, $roles['employee']['users_count']);
        $this->assertCount(19, $res->json('data.permissions'));
        $this->assertArrayHasKey('description', $res->json('data.permissions.0'));
    }

    public function test_changing_a_roles_permissions_takes_effect_for_its_users_at_once_and_is_audited(): void
    {
        $admin = $this->admin();
        $manager = User::factory()->manager()->create();
        $managerRole = Role::where('name', 'meal_manager')->first();
        $keys = $manager->permissionKeys();
        $this->assertContains('meal.override', $keys);

        $this->actingAs($admin, 'web')->putJson("/api/v1/admin/roles/{$managerRole->id}/permissions", [
            'permissions' => array_values(array_diff($keys, ['meal.override'])) + [99 => 'audit.view'],
        ])->assertOk();

        $after = User::find($manager->id)->permissionKeys();
        $this->assertNotContains('meal.override', $after);
        $this->assertContains('audit.view', $after);

        $log = DB::table('audit_logs')->where('action', 'role.permissions_changed')->where('entity_id', $managerRole->id)->first();
        $this->assertSame(['removed' => ['meal.override']], json_decode($log->before, true));
        $this->assertSame(['added' => ['audit.view']], json_decode($log->after, true));
        $this->assertSame($admin->id, (int) $log->actor_id);
    }

    public function test_the_admin_role_is_locked(): void
    {
        $adminRole = Role::where('name', 'admin')->first();
        $before = DB::table('role_permissions')->where('role_id', $adminRole->id)->count();

        $this->actingAs($this->admin(), 'web')->putJson("/api/v1/admin/roles/{$adminRole->id}/permissions", ['permissions' => []])
            ->assertStatus(409)->assertJsonPath('error.code', 'role_locked');

        $this->assertSame($before, DB::table('role_permissions')->where('role_id', $adminRole->id)->count());
    }

    public function test_unknown_or_repeated_permission_keys_are_rejected_and_nothing_changes(): void
    {
        $employeeRole = Role::where('name', 'employee')->first();
        $this->actingAs($this->admin(), 'web');

        $this->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", ['permissions' => ['meal.view_own', 'made.up']])
            ->assertStatus(422);
        $this->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", ['permissions' => ['meal.view_own', 'meal.view_own']])
            ->assertStatus(422);
        $this->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", [])->assertStatus(422);

        $this->assertSame(2, DB::table('role_permissions')->where('role_id', $employeeRole->id)->count());
    }

    public function test_an_unchanged_permission_set_writes_no_audit_row(): void
    {
        $employeeRole = Role::where('name', 'employee')->first();

        $this->actingAs($this->admin(), 'web')->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", [
            'permissions' => ['meal.manage_own', 'meal.view_own'],
        ])->assertOk();

        $this->assertSame(0, DB::table('audit_logs')->where('action', 'role.permissions_changed')->count());
    }

    public function test_a_role_can_be_emptied_and_its_users_then_hold_no_permissions(): void
    {
        $employeeRole = Role::where('name', 'employee')->first();
        $employee = User::factory()->create();

        $this->actingAs($this->admin(), 'web')->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", ['permissions' => []])->assertOk();

        $this->actingAs(User::find($employee->id), 'web')->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.permissions', []);
    }

    public function test_managers_and_employees_cannot_read_or_change_access(): void
    {
        $employeeRole = Role::where('name', 'employee')->first();

        foreach ([User::factory()->manager()->create(), User::factory()->create()] as $user) {
            $this->actingAs($user, 'web');
            $this->getJson('/api/v1/admin/access')->assertForbidden();
            $this->putJson("/api/v1/admin/roles/{$employeeRole->id}/permissions", ['permissions' => ['user.view']])->assertForbidden();
        }
        $this->assertSame(2, DB::table('role_permissions')->where('role_id', $employeeRole->id)->count());
    }
}
