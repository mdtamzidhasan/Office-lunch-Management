<?php

namespace App\Http\Middleware;

use App\Enums\UserStatus;
use App\Exceptions\ApiException;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/**
 * Runs after authentication on every protected route. The status is re-read
 * from the database on EVERY request (never trusted from the session), so a
 * deactivated user's existing session stops working immediately.
 */
class EnsureUserIsActive
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user) {
            $status = DB::table('users')
                ->where('id', $user->getKey())
                ->whereNull('deleted_at')
                ->value('status');

            if ($status !== UserStatus::Active->value) {
                Auth::guard('web')->logout();
                if ($request->hasSession()) {
                    $request->session()->invalidate();
                }

                throw new ApiException('account_not_active', 'Your account is not active.', 403);
            }
        }

        return $next($request);
    }
}
