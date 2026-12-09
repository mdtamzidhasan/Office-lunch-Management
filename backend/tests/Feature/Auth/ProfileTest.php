<?php

namespace Tests\Feature\Auth;

use App\Enums\UserStatus;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ProfileTest extends TestCase
{
    use RefreshDatabase;

    public function test_user_updates_only_name_and_phone(): void
    {
        $user = User::factory()->create(['email' => 'emp@example.com', 'employee_code' => 'EMP-5']);
        $adminRole = Role::where('name', 'admin')->value('id');

        $this->actingAs($user, 'web')->putJson('/api/v1/auth/profile', [
            'name' => 'New Name', 'phone' => '01711111111',
            // over-posting attempts, all must be ignored
            'email' => 'hacker@example.com', 'employee_code' => 'HACK', 'role_id' => $adminRole,
            'status' => 'inactive', 'password' => 'Hacked12345', 'department_id' => 1,
        ])->assertOk()->assertJsonPath('data.name', 'New Name');

        $fresh = $user->fresh();
        $this->assertSame('New Name', $fresh->name);
        $this->assertSame('01711111111', $fresh->phone);
        $this->assertSame('emp@example.com', $fresh->email);
        $this->assertSame('EMP-5', $fresh->employee_code);
        $this->assertSame('employee', $fresh->role->name);
        $this->assertSame(UserStatus::Active, $fresh->status);
        $this->assertNull($fresh->department_id);
    }

    public function test_profile_needs_a_name(): void
    {
        $this->actingAs(User::factory()->create(), 'web')->putJson('/api/v1/auth/profile', ['name' => ''])
            ->assertStatus(422);
    }

    public function test_user_model_blocks_mass_assignment_of_privileged_fields(): void
    {
        $user = new User();
        $user->fill(['name' => 'A', 'role_id' => 1, 'status' => 'active', 'password' => 'x', 'email' => 'a@b.c']);

        $this->assertSame(['name' => 'A'], $user->getAttributes());
    }
}
