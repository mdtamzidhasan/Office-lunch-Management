<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /**
     * One test often acts as several people in a row. Sanctum's request guard caches the user it
     * resolved first, which a real server never does (every request is a fresh app), so drop the
     * cached guards before switching to a new actor.
     */
    public function actingAs(\Illuminate\Contracts\Auth\Authenticatable $user, $guard = null)
    {
        $this->app['auth']->forgetGuards();

        return parent::actingAs($user, $guard);
    }

    /** Requests from the React app carry its Origin, which is what makes Sanctum start a session. */
    protected function spa(): static
    {
        return $this->withHeader('Origin', config('cors.allowed_origins')[0]);
    }

    protected function registrationPayload(array $overrides = []): array
    {
        return array_merge([
            'name' => 'Rahim Uddin',
            'employee_code' => 'EMP-1001',
            'email' => 'rahim@example.com',
            'phone' => '01700000000',
            'password' => 'Secret1234',
            'password_confirmation' => 'Secret1234',
        ], $overrides);
    }
}
