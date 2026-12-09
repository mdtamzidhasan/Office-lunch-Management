<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

class HealthController extends Controller
{
    /** Liveness: the process is up. Touches nothing else. */
    public function live(): JsonResponse
    {
        return ApiResponse::success(['status' => 'ok']);
    }

    /**
     * Readiness: can we serve traffic? Reports only ok / unavailable.
     * Never returns host, database name, driver messages or versions.
     */
    public function ready(): JsonResponse
    {
        try {
            DB::select('select 1 as ok');
        } catch (Throwable $e) {
            Log::error('Readiness check failed', ['exception' => $e::class]);

            return ApiResponse::error('service_unavailable', 'Service is not ready.', 503);
        }

        return ApiResponse::success(['status' => 'ready', 'checks' => ['database' => 'ok']]);
    }
}
