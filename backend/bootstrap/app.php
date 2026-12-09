<?php

use App\Exceptions\ApiException;
use App\Http\Middleware\AssignRequestId;
use App\Http\Middleware\EnsureUserIsActive;
use App\Http\Middleware\RequirePermission;
use App\Support\ApiResponse;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api/v1',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // Correlation id on every request (web + api).
        $middleware->prepend(AssignRequestId::class);

        // Sanctum cookie-based SPA authentication (docs/02 section 1.1).
        $middleware->statefulApi();

        $middleware->alias([
            'active.user' => EnsureUserIsActive::class,
            'permission' => RequirePermission::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $isApi = fn (Request $request) => $request->is('api/*') || $request->expectsJson();

        $exceptions->shouldRenderJsonWhen(fn (Request $request) => $isApi($request));

        // One error envelope for every API failure (docs/02 section 1.2).
        $exceptions->render(function (Throwable $e, Request $request) use ($isApi) {
            if (! $isApi($request)) {
                return null;
            }

            if ($e instanceof ApiException) {
                return ApiResponse::error($e->errorCode, $e->getMessage(), $e->status, $e->details);
            }
            if ($e instanceof ValidationException) {
                return ApiResponse::error('validation_failed', 'The given data was invalid.', 422, $e->errors());
            }
            if ($e instanceof AuthenticationException) {
                return ApiResponse::error('unauthenticated', 'Authentication is required.', 401);
            }
            if ($e instanceof AuthorizationException) {
                return ApiResponse::error('forbidden', 'You are not allowed to perform this action.', 403);
            }
            if ($e instanceof ModelNotFoundException) {
                return ApiResponse::error('not_found', 'The requested resource was not found.', 404);
            }
            if ($e instanceof HttpExceptionInterface) {
                $status = $e->getStatusCode();
                $codes = [
                    400 => 'bad_request', 401 => 'unauthenticated', 403 => 'forbidden',
                    404 => 'not_found', 405 => 'method_not_allowed', 409 => 'conflict',
                    419 => 'csrf_token_mismatch', 422 => 'unprocessable', 429 => 'too_many_requests',
                    503 => 'service_unavailable',
                ];
                $messages = [
                    403 => 'You are not allowed to perform this action.',
                    404 => 'The requested resource was not found.',
                    405 => 'This method is not allowed for the resource.',
                    419 => 'The CSRF token is missing or invalid.',
                    429 => 'Too many requests. Please try again later.',
                ];

                $response = ApiResponse::error(
                    $codes[$status] ?? 'http_error',
                    $messages[$status] ?? 'The request could not be completed.',
                    $status,
                );
                foreach ($e->getHeaders() as $name => $value) {
                    $response->headers->set($name, $value); // e.g. Retry-After
                }

                return $response;
            }

            // Anything unexpected: generic message, never the exception text.
            return ApiResponse::error('server_error', 'An unexpected error occurred.', 500);
        });
    })->create();
