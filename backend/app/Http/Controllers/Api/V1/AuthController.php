<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Http\Requests\RegisterRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\AccountService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    private static ?string $dummyHash = null;

    public function __construct(private readonly AccountService $accounts)
    {
    }

    /** Self-registration: creates a Pending Employee. It cannot log in until an Admin activates it. */
    public function register(RegisterRequest $request): JsonResponse
    {
        $this->accounts->register($request->validatedData());

        return ApiResponse::success([
            'status' => 'pending',
            'message' => 'Your registration was received. An administrator must approve it before you can sign in.',
        ], 201);
    }

    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'string', 'email'],
            'password' => ['required', 'string'],
        ]);

        $user = User::query()->where('email', strtolower(trim($data['email'])))->first();

        // Always run one hash check so an unknown email costs the same as a wrong password.
        $passwordOk = Hash::check($data['password'], $user?->password ?? $this->dummyHash());

        if (! $user || ! $passwordOk) {
            throw new ApiException('invalid_credentials', 'These credentials do not match our records.', 401);
        }

        // Pending, rejected and inactive accounts all get the same answer, with no status detail.
        if (! $user->isActive()) {
            throw new ApiException('account_not_active',
                'Your account is not active. If you registered recently, please wait for administrator approval.', 403);
        }

        if (! $request->hasSession()) {
            throw new ApiException('web_client_required', 'Sign-in is only available from the web application.', 400);
        }

        Auth::guard('web')->login($user);
        $request->session()->regenerate();
        $user->forceFill(['last_login_at' => now()->utc()])->save();

        return ApiResponse::success((new UserResource($user->load('role', 'department')))->withPermissions()->resolve());
    }

    public function logout(Request $request): Response
    {
        Auth::guard('web')->logout();

        if ($request->hasSession()) {
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->noContent();
    }

    public function me(Request $request): JsonResponse
    {
        return ApiResponse::success(
            (new UserResource($request->user()->load('role', 'department')))->withPermissions()->resolve()
        );
    }

    private function dummyHash(): string
    {
        return self::$dummyHash ??= Hash::make(Str::random(40));
    }
}
