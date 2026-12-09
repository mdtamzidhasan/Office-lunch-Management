<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Tests\TestCase;

class PasswordFlowTest extends TestCase
{
    use RefreshDatabase;

    private function token(User $user): string
    {
        return Password::broker()->createToken($user);
    }

    public function test_forgot_password_gives_the_same_answer_for_every_email(): void
    {
        Notification::fake();
        User::factory()->create(['email' => 'active@example.com']);
        User::factory()->pending()->create(['email' => 'pending@example.com']);

        $answers = collect(['active@example.com', 'pending@example.com', 'nobody@example.com'])
            ->map(fn ($email) => $this->postJson('/api/v1/auth/forgot-password', ['email' => $email])
                ->assertStatus(202)->json('data'))
            ->unique()->values();

        $this->assertCount(1, $answers, 'the response must not reveal whether an email exists');
    }

    public function test_only_active_accounts_receive_a_reset_link(): void
    {
        Notification::fake();
        $active = User::factory()->create(['email' => 'active@example.com']);
        $pending = User::factory()->pending()->create(['email' => 'pending@example.com']);
        $rejected = User::factory()->rejected()->create(['email' => 'rejected@example.com']);
        $inactive = User::factory()->inactive()->create(['email' => 'inactive@example.com']);

        foreach (['active', 'pending', 'rejected', 'inactive'] as $l) {
            $this->postJson('/api/v1/auth/forgot-password', ['email' => "{$l}@example.com"])->assertStatus(202);
        }

        Notification::assertSentTo($active, ResetPassword::class);
        Notification::assertNotSentTo($pending, ResetPassword::class);
        Notification::assertNotSentTo($rejected, ResetPassword::class);
        Notification::assertNotSentTo($inactive, ResetPassword::class);
    }

    public function test_reset_link_points_to_the_react_app_and_the_token_is_stored_hashed(): void
    {
        Notification::fake();
        $user = User::factory()->create(['email' => 'active@example.com']);

        $this->postJson('/api/v1/auth/forgot-password', ['email' => 'active@example.com'])->assertStatus(202);

        Notification::assertSentTo($user, ResetPassword::class, function (ResetPassword $n) use ($user) {
            $url = $n->toMail($user)->actionUrl;
            $this->assertStringStartsWith(rtrim(config('app.frontend_url'), '/').'/reset-password?token=', $url);
            $this->assertStringContainsString('email=active%40example.com', $url);
            // The raw token is in the link; the database holds only a hash of it.
            $plain = $n->token;
            $this->assertNotSame($plain, DB::table('password_reset_tokens')->where('email', 'active@example.com')->value('token'));

            return true;
        });
    }

    public function test_a_valid_token_resets_the_password_and_signs_out_every_device(): void
    {
        $user = User::factory()->create(['email' => 'active@example.com']);
        DB::table('sessions')->insert(['id' => 's1', 'user_id' => $user->id, 'payload' => 'x', 'last_activity' => time()]);
        $token = $this->token($user);

        $this->postJson('/api/v1/auth/reset-password', [
            'token' => $token, 'email' => 'active@example.com',
            'password' => 'BrandNew12345', 'password_confirmation' => 'BrandNew12345',
        ])->assertOk();

        $this->assertTrue(Hash::check('BrandNew12345', $user->fresh()->password));
        $this->assertSame(0, DB::table('sessions')->where('user_id', $user->id)->count());
    }

    public function test_a_reset_token_works_only_once(): void
    {
        $user = User::factory()->create(['email' => 'active@example.com']);
        $token = $this->token($user);
        $payload = ['token' => $token, 'email' => 'active@example.com', 'password' => 'BrandNew12345', 'password_confirmation' => 'BrandNew12345'];

        $this->postJson('/api/v1/auth/reset-password', $payload)->assertOk();
        $this->postJson('/api/v1/auth/reset-password', array_merge($payload, [
            'password' => 'Another12345', 'password_confirmation' => 'Another12345',
        ]))->assertStatus(422)->assertJsonPath('error.code', 'invalid_reset_token');

        $this->assertTrue(Hash::check('BrandNew12345', $user->fresh()->password), 'second use must not change it');
    }

    public function test_an_expired_token_is_rejected(): void
    {
        $user = User::factory()->create(['email' => 'active@example.com']);
        $token = $this->token($user);

        $this->travel(61)->minutes();

        $this->postJson('/api/v1/auth/reset-password', [
            'token' => $token, 'email' => 'active@example.com',
            'password' => 'BrandNew12345', 'password_confirmation' => 'BrandNew12345',
        ])->assertStatus(422)->assertJsonPath('error.code', 'invalid_reset_token');
    }

    public function test_a_wrong_token_is_rejected(): void
    {
        User::factory()->create(['email' => 'active@example.com']);

        $this->postJson('/api/v1/auth/reset-password', [
            'token' => 'not-a-real-token', 'email' => 'active@example.com',
            'password' => 'BrandNew12345', 'password_confirmation' => 'BrandNew12345',
        ])->assertStatus(422)->assertJsonPath('error.code', 'invalid_reset_token');
    }

    public function test_a_non_active_account_cannot_reset_even_with_a_valid_token(): void
    {
        $user = User::factory()->pending()->create(['email' => 'pending@example.com']);
        $token = $this->token($user);

        $this->postJson('/api/v1/auth/reset-password', [
            'token' => $token, 'email' => 'pending@example.com',
            'password' => 'BrandNew12345', 'password_confirmation' => 'BrandNew12345',
        ])->assertStatus(422);

        $this->assertTrue(Hash::check('Password123', $user->fresh()->password));
    }

    public function test_reset_enforces_the_password_rules(): void
    {
        $user = User::factory()->create(['email' => 'active@example.com']);

        $this->postJson('/api/v1/auth/reset-password', [
            'token' => $this->token($user), 'email' => 'active@example.com',
            'password' => 'weak', 'password_confirmation' => 'weak',
        ])->assertStatus(422);
    }

    public function test_password_reset_requests_are_rate_limited(): void
    {
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/v1/auth/forgot-password', ['email' => "u{$i}@example.com"])->assertStatus(202);
        }

        $this->postJson('/api/v1/auth/forgot-password', ['email' => 'u6@example.com'])->assertStatus(429);
    }

    public function test_user_can_change_their_own_password(): void
    {
        $user = User::factory()->create();
        DB::table('sessions')->insert(['id' => 'other', 'user_id' => $user->id, 'payload' => 'x', 'last_activity' => time()]);

        $this->spa()->actingAs($user, 'web')->putJson('/api/v1/auth/password', [
            'current_password' => 'Password123', 'password' => 'Changed12345', 'password_confirmation' => 'Changed12345',
        ])->assertOk();

        $this->assertTrue(Hash::check('Changed12345', $user->fresh()->password));
        $this->assertSame(0, DB::table('sessions')->where('user_id', $user->id)->where('id', 'other')->count());
    }

    public function test_changing_password_needs_the_correct_current_password(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'web')->putJson('/api/v1/auth/password', [
            'current_password' => 'WrongPass99', 'password' => 'Changed12345', 'password_confirmation' => 'Changed12345',
        ])->assertStatus(422)->assertJsonStructure(['error' => ['details' => ['current_password']]]);

        $this->assertTrue(Hash::check('Password123', $user->fresh()->password));
    }

    public function test_new_password_must_differ_from_the_current_one(): void
    {
        $this->actingAs(User::factory()->create(), 'web')->putJson('/api/v1/auth/password', [
            'current_password' => 'Password123', 'password' => 'Password123', 'password_confirmation' => 'Password123',
        ])->assertStatus(422);
    }
}
