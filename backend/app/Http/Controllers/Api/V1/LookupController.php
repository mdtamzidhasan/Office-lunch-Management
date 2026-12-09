<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Department;
use App\Models\Role;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;

class LookupController extends Controller
{
    /** Public: the registration form needs the active departments. */
    public function departments(): JsonResponse
    {
        return ApiResponse::success(
            Department::query()->where('is_active', 1)->orderBy('name')->get(['id', 'name'])
                ->map(fn ($d) => ['id' => $d->id, 'name' => $d->name])->values()
        );
    }

    /** Admin forms (create employee, filters). */
    public function roles(): JsonResponse
    {
        return ApiResponse::success(
            Role::query()->orderBy('id')->get(['id', 'name', 'label'])
                ->map(fn ($r) => ['id' => $r->id, 'name' => $r->name, 'label' => $r->label])->values()
        );
    }
}
