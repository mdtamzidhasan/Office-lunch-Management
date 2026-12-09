<?php

namespace Tests\Feature\Auth;

use App\Enums\UserStatus;
use App\Models\Department;
use App\Models\User;
use App\Services\AccountService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class RegistrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_self_registration_creates_a_pending_employee(): void
    {
        $this->postJson('/api/v1/auth/register', $this->registrationPayload())
            ->assertCreated()
            ->assertJsonPath('data.status', 'pending');

        $user = User::where('email', 'rahim@example.com')->firstOrFail();
        $this->assertSame(UserStatus::Pending, $user->status);
        $this->assertSame('employee', $user->role->name);
        $this->assertSame('self', $user->registered_via);
        $this->assertNotSame('Secret1234', $user->password, 'password must be stored hashed');
        $this->assertDatabaseHas('audit_logs', ['action' => 'user.registered', 'entity_id' => $user->id, 'source' => 'employee']);
    }

    /** Security test 6: public registration cannot create an Admin (or any privileged field). */
    public function test_public_registration_cannot_assign_admin_role_or_status(): void
    {
        $adminRoleId = \App\Models\Role::where('name', 'admin')->value('id');

        $this->postJson('/api/v1/auth/register', $this->registrationPayload([
            'role_id' => $adminRoleId,
            'role' => 'admin',
            'status' => 'active',
            'is_admin' => true,
            'registered_via' => 'admin',
            'status_changed_by' => 1,
        ]))->assertCreated();

        $user = User::where('email', 'rahim@example.com')->firstOrFail();
        $this->assertSame('employee', $user->role->name);
        $this->assertSame(UserStatus::Pending, $user->status);
        $this->assertSame('self', $user->registered_via);
        $this->assertNull($user->status_changed_by);
    }

    /** Security test 8: duplicate registration is handled safely. */
    public function test_duplicate_email_is_rejected_with_a_validation_error(): void
    {
        $this->postJson('/api/v1/auth/register', $this->registrationPayload())->assertCreated();

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['employee_code' => 'EMP-2002']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['details' => ['email']]]);

        $this->assertSame(1, User::where('email', 'rahim@example.com')->count());
    }

    public function test_duplicate_email_differing_only_by_case_is_rejected(): void
    {
        $this->postJson('/api/v1/auth/register', $this->registrationPayload())->assertCreated();

        $this->postJson('/api/v1/auth/register', $this->registrationPayload([
            'employee_code' => 'EMP-2002', 'email' => 'RAHIM@Example.com',
        ]))->assertStatus(422);

        $this->assertSame(1, User::count());
    }

    public function test_duplicate_employee_id_is_rejected(): void
    {
        $this->postJson('/api/v1/auth/register', $this->registrationPayload())->assertCreated();

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['email' => 'other@example.com']))
            ->assertStatus(422);

        $this->assertSame(1, User::count());
    }

    /** The unique indexes, not just the validator, protect against two simultaneous requests. */
    public function test_database_unique_index_catches_a_race_that_slips_past_validation(): void
    {
        $service = app(AccountService::class);
        $data = ['name' => 'A', 'employee_code' => 'EMP-9', 'email' => 'race@example.com', 'password' => 'Secret1234'];

        $service->register($data);

        $this->expectException(ValidationException::class);
        $service->register($data);   // bypasses the request validator, hits the DB constraint
    }

    public function test_registration_validates_input(): void
    {
        $this->postJson('/api/v1/auth/register', [])->assertStatus(422)
            ->assertJsonStructure(['error' => ['details' => ['name', 'employee_code', 'email', 'password']]]);

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['password' => 'short', 'password_confirmation' => 'short']))
            ->assertStatus(422);

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['password_confirmation' => 'different1']))
            ->assertStatus(422);

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['employee_code' => "bad code<script>"]))
            ->assertStatus(422);

        $this->assertSame(0, User::count());
    }

    public function test_inactive_department_cannot_be_chosen(): void
    {
        $dept = Department::create(['name' => 'Closed', 'is_active' => false]);

        $this->postJson('/api/v1/auth/register', $this->registrationPayload(['department_id' => $dept->id]))
            ->assertStatus(422);
    }

    public function test_response_never_contains_the_password_or_user_record(): void
    {
        $body = $this->postJson('/api/v1/auth/register', $this->registrationPayload())->getContent();

        $this->assertStringNotContainsString('Secret1234', $body);
        $this->assertStringNotContainsString('password', $body);
    }

    public function test_registration_is_rate_limited(): void
    {
        for ($i = 1; $i <= 5; $i++) {
            $this->postJson('/api/v1/auth/register', $this->registrationPayload([
                'employee_code' => "EMP-{$i}", 'email' => "u{$i}@example.com",
            ]))->assertCreated();
        }

        $this->postJson('/api/v1/auth/register', $this->registrationPayload([
            'employee_code' => 'EMP-6', 'email' => 'u6@example.com',
        ]))->assertStatus(429)->assertJsonPath('error.code', 'too_many_requests');
    }

    public function test_departments_list_is_public_and_only_active(): void
    {
        Department::create(['name' => 'Finance', 'is_active' => true]);
        Department::create(['name' => 'Closed', 'is_active' => false]);

        $this->getJson('/api/v1/departments')->assertOk()
            ->assertJsonCount(1, 'data')->assertJsonPath('data.0.name', 'Finance');
    }
}
