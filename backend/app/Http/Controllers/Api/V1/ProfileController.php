<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Http\Resources\UserResource;
use App\Services\AccountService;
use App\Support\ApiResponse;
use App\Support\PasswordRules;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class ProfileController extends Controller
{
    public function __construct(private readonly AccountService $accounts)
    {
    }

    /** Own name and phone only. Email, employee ID, role, status, department are not editable here. */
    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:150'],
            'phone' => ['nullable', 'string', 'max:30'],
        ]);

        $user = $request->user();
        $user->fill($data)->save();   // $fillable is only name + phone

        return ApiResponse::success((new UserResource($user->load('role', 'department')))->withPermissions()->resolve());
    }

    public function changePassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'confirmed', 'different:current_password', PasswordRules::make()],
        ]);

        $user = $request->user();

        if (! Hash::check($data['current_password'], $user->password)) {
            throw ValidationException::withMessages(['current_password' => ['The current password is incorrect.']]);
        }

        $user->forceFill(['password' => $data['password']])->save();

        // Other devices must sign in again; this one stays signed in.
        $this->accounts->revokeOtherSessions($user, $request->hasSession() ? $request->session()->getId() : null);

        return ApiResponse::success(['message' => 'Your password has been changed.']);
    }
}
