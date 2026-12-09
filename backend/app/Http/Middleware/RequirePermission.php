<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Usage: ->middleware('permission:user.approve'). Server-side RBAC; the UI is never the gate. */
class RequirePermission
{
    public function handle(Request $request, Closure $next, string ...$permissions): Response
    {
        $user = $request->user();

        if (! $user) {
            throw new \Illuminate\Auth\AuthenticationException();
        }

        foreach ($permissions as $permission) {
            if (! $user->hasPermission($permission)) {
                throw new AuthorizationException();
            }
        }

        return $next($request);
    }
}
