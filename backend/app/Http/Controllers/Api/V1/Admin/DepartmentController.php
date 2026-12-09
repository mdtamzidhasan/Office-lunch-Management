<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\Department;
use App\Services\AuditLogger;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Departments are never deleted (users and history point at them): they are deactivated instead. */
class DepartmentController extends Controller
{
    public function __construct(private readonly AuditLogger $audit)
    {
    }

    public function index(): JsonResponse
    {
        return ApiResponse::success(
            Department::query()->withCount('users')->orderBy('name')->get()->map(fn ($d) => $this->shape($d))->values()
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120', Rule::unique('departments', 'name')],
            'code' => ['nullable', 'string', 'max:30'],
        ]);

        $department = DB::transaction(function () use ($data, $request) {
            $department = Department::query()->create([
                'name' => trim($data['name']), 'code' => $data['code'] ?? null, 'is_active' => true,
            ]);
            $this->audit->log('department.created', 'department', $department->id, null,
                ['name' => $department->name, 'code' => $department->code], 'admin', $request->user());

            return $department;
        });

        return ApiResponse::success($this->shape($department->loadCount('users')), 201);
    }

    public function update(Request $request, Department $department): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120', Rule::unique('departments', 'name')->ignore($department->id)],
            'code' => ['nullable', 'string', 'max:30'],
            'is_active' => ['required', 'boolean'],
        ]);
        $data['name'] = trim($data['name']);

        DB::transaction(function () use ($department, $data, $request) {
            $department->fill(['name' => $data['name'], 'code' => $data['code'] ?? null, 'is_active' => $data['is_active']]);
            $changes = $department->getDirty();

            if ($changes !== []) {
                $before = array_intersect_key($department->getOriginal(), $changes);
                $department->save();
                $this->audit->log('department.updated', 'department', $department->id, $before, $changes, 'admin', $request->user());
            }
        });

        return ApiResponse::success($this->shape($department->loadCount('users')));
    }

    private function shape(Department $d): array
    {
        return [
            'id' => $d->id, 'name' => $d->name, 'code' => $d->code,
            'is_active' => $d->is_active, 'users_count' => (int) $d->users_count,
        ];
    }
}
