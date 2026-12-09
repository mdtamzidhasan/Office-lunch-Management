<?php

namespace App\Support;

use Illuminate\Http\JsonResponse;

/**
 * One place that defines the API envelope (docs/02 section 1.2):
 *   success: { "data": ..., "meta": {...} }
 *   error:   { "error": { "code", "message", "details", "request_id" } }
 */
final class ApiResponse
{
    public static function success(mixed $data = null, int $status = 200, array $meta = []): JsonResponse
    {
        $body = ['data' => $data];
        if ($meta !== []) {
            $body['meta'] = $meta;
        }

        return response()->json($body, $status);
    }

    /** Paginated list in the standard envelope: { data: [...], meta: { page, per_page, total, last_page } } */
    public static function paginated(\Illuminate\Contracts\Pagination\LengthAwarePaginator $paginator, string $resourceClass): JsonResponse
    {
        return self::success(
            $resourceClass::collection($paginator->getCollection())->resolve(),
            200,
            [
                'page' => $paginator->currentPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'last_page' => $paginator->lastPage(),
            ],
        );
    }

    public static function error(string $code, string $message, int $status, array $details = []): JsonResponse
    {
        $error = [
            'code' => $code,
            'message' => $message,
            'request_id' => request()->attributes->get('request_id'),
        ];
        if ($details !== []) {
            $error['details'] = $details;
        }

        return response()->json(['error' => $error], $status);
    }
}
