<?php

namespace App\Http\Controllers\Api\V1;

use App\Enums\UserStatus;
use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\AccountService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use App\Support\PasswordRules;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;

class PasswordResetController extends Controller
{
    public function __construct(
        private readonly AccountService $accounts,
        SettingsService $settings,
    ) {
        // Link lifetime is an Admin setting (auth.reset_token_minutes).
        config(['auth.passwords.users.expire' => $settings->int('auth.reset_token_minutes', 60)]);
    }

    /** Always answers the same way, so the endpoint cannot be used to discover which emails exist. */
    public function forgot(Request $request): JsonResponse
    {
        $data = $request->validate(['email' => ['required', 'string', 'email']]);

        // Only ACTIVE accounts get a link; pending/rejected/inactive silently get nothing.
        Password::sendResetLink([
            'email' => strtolower(trim($data['email'])),
            'status' => UserStatus::Active->value,
        ]);

        return ApiResponse::success(
            ['message' => 'If that email belongs to an active account, a reset link has been sent.'],
            202
        );
    }

    public function reset(Request $request): JsonResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string'],
            'email' => ['required', 'string', 'email'],
            'password' => ['required', 'string', 'confirmed', PasswordRules::make()],
        ]);

        $status = Password::reset(
            [
                'email' => strtolower(trim($data['email'])),
                'password' => $data['password'],
                'password_confirmation' => $request->input('password_confirmation'),
                'token' => $data['token'],
                'status' => UserStatus::Active->value,
            ],
            function (User $user, string $password): void {
                $user->forceFill(['password' => $password, 'remember_token' => Str::random(60)])->save();
                $this->accounts->revokeAllSessions($user);   // every device must sign in again
            }
        );

        if ($status !== Password::PASSWORD_RESET) {
            // The token is deleted on success, so a link works exactly once.
            throw new ApiException('invalid_reset_token', 'This password reset link is invalid or has expired.', 422);
        }

        return ApiResponse::success(['message' => 'Your password has been changed. Please sign in.']);
    }
}
