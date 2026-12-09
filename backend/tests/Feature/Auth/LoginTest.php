<?php

namespace Tests\Feature\Auth;

use App\Enums\UserStatus;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class LoginTest extends TestCase
{
    use RefreshDatabase;

    private function login(string $email, string $password = 'Password123')
    {
        return $this->spa()->postJson('/api/v1/auth/login', ['email' => $email, 'password' => $password]);
    }

    /** Security test 4 */
    public function test_active_employee_can_log_in(): void
    {
        $user = User::factory()->create(['email' => 'emp@example.com']);

        $this->login('emp@example.com')
            ->assertOk()
            ->assertJsonPath('data.email', 'emp@example.com')
            ->assertJsonPath('data.role.name', 'employee')
            ->assertJsonPath('data.permissions', ['meal.manage_own', 'meal.view_own'])
            ->assertJsonMissingPath('data.password');

        $this->assertAuthenticatedAs($user, 'web');
        $this->assertNotNull($user->fresh()->last_login_at);
    }

    public function test_login_is_case_insensitive_on_email(): void
    {
        User::factory()->create(['email' => 'emp@example.com']);

        $this->login('EMP@Example.com')->assertOk();
    }

    /** Security tests 1, 2, 3: pending / rejected / inactive can never log in. */
    public function test_pending_rejected_and_inactive_users_cannot_log_in(): void
    {
        foreach (['pending' => UserStatus::Pending, 'rejected' => UserStatus::Rejected, 'inactive' => UserStatus::Inactive] as $label => $status) {
            User::factory()->status($status)->create(['email' => "{$label}@example.com"]);

            $this->login("{$label}@example.com")
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'account_not_active');

            $this->assertGuest('web');
        }
    }

    public function test_non_active_responses_do_not_reveal_which_status_the_account_has(): void
    {
        User::factory()->pending()->create(['email' => 'p@example.com']);
        User::factory()->rejected()->create(['email' => 'r@example.com']);
        User::factory()->inactive()->create(['email' => 'i@example.com']);

        $bodies = collect(['p', 'r', 'i'])->map(function ($l) {
            $json = $this->login("{$l}@example.com")->json('error');
            unset($json['request_id']);

            return $json;
        })->unique()->values();

        $this->assertCount(1, $bodies, 'pending, rejected and inactive must get the identical answer');
        foreach (['pending', 'rejected', 'inactive', 'deactivated'] as $word) {
            $this->assertStringNotContainsStringIgnoringCase($word, json_encode($bodies[0]));
        }
    }

    public function test_wrong_password_and_unknown_email_get_the_same_answer(): void
    {
        User::factory()->create(['email' => 'emp@example.com']);

        $wrong = $this->login('emp@example.com', 'WrongPass99')->assertStatus(401)->json('error');
        $unknown = $this->login('nobody@example.com')->assertStatus(401)->json('error');

        unset($wrong['request_id'], $unknown['request_id']);
        $this->assertSame($wrong, $unknown);
        $this->assertSame('invalid_credentials', $wrong['code']);
    }

    public function test_a_wrong_password_does_not_leak_account_status(): void
    {
        User::factory()->pending()->create(['email' => 'p@example.com']);

        // Wrong password for a pending account must look exactly like any other wrong password.
        $this->login('p@example.com', 'WrongPass99')->assertStatus(401)->assertJsonPath('error.code', 'invalid_credentials');
    }

    public function test_login_is_throttled_per_email_and_ip(): void
    {
        User::factory()->create(['email' => 'emp@example.com']);

        for ($i = 0; $i < 5; $i++) {
            $this->login('emp@example.com', 'WrongPass99')->assertStatus(401);
        }

        $this->login('emp@example.com', 'WrongPass99')->assertStatus(429)->assertHeader('Retry-After');
        $this->login('emp@example.com')->assertStatus(429, 'even the right password is blocked while throttled');
    }

    public function test_login_requires_the_web_client_session(): void
    {
        User::factory()->create(['email' => 'emp@example.com']);

        // No SPA Origin header -> no session store -> refused instead of crashing.
        $this->postJson('/api/v1/auth/login', ['email' => 'emp@example.com', 'password' => 'Password123'])
            ->assertStatus(400)->assertJsonPath('error.code', 'web_client_required');
    }

    public function test_protected_routes_need_authentication(): void
    {
        $this->getJson('/api/v1/auth/me')->assertStatus(401)->assertJsonPath('error.code', 'unauthenticated');
    }

    public function test_me_returns_the_current_user_with_permissions(): void
    {
        $user = User::factory()->manager()->create();

        $this->actingAs($user, 'web')->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.role.name', 'meal_manager')
            ->assertJsonFragment(['permissions' => $user->permissionKeys()]);
    }

    public function test_logout_signs_the_user_out(): void
    {
        $user = User::factory()->create();

        $this->spa()->actingAs($user, 'web')->postJson('/api/v1/auth/logout')->assertNoContent();

        $this->assertGuest('web');
    }

    /** Security test 7: an existing session of a user deactivated mid-session is rejected. */
    public function test_a_deactivated_users_existing_session_is_rejected_on_the_next_request(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'web')->getJson('/api/v1/auth/me')->assertOk();

        // An admin deactivates the account elsewhere; this client still holds a valid session.
        User::whereKey($user->id)->update(['status' => 'inactive']);

        $this->actingAs($user, 'web')->getJson('/api/v1/auth/me')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'account_not_active');
    }

    public function test_a_soft_deleted_user_is_rejected_too(): void
    {
        $user = User::factory()->create();
        $user->delete();

        $this->actingAs($user, 'web')->getJson('/api/v1/auth/me')->assertStatus(403);
    }

    public function test_session_rows_belonging_to_a_user_can_be_found_by_user_id(): void
    {
        // Guards the premise AccountService::revokeAllSessions relies on.
        $user = User::factory()->create();
        DB::table('sessions')->insert(['id' => 's1', 'user_id' => $user->id, 'payload' => 'x', 'last_activity' => time()]);

        $this->assertSame(1, DB::table('sessions')->where('user_id', $user->id)->count());
    }
}
