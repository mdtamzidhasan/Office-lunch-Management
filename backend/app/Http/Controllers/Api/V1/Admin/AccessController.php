<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Models\Permission;
use App\Models\Role;
use App\Services\AuditLogger;
use App\Support\ApiResponse;
use App\Support\Permissions;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Which role holds which permission is data the Admin edits here (docs/02 section 1.3). */
class AccessController extends Controller
{
    public function __construct(private readonly AuditLogger $audit)
    {
    }

    public function index(): JsonResponse
    {
        $permissions = Permission::query()->orderBy('group')->orderBy('key')->get(['id', 'key', 'group', 'description']);

        $roles = Role::query()->withCount('users')->orderBy('id')->get()->map(fn (Role $r) => $this->shape($r));

        return ApiResponse::success([
            'roles' => $roles->values(),
            'permissions' => $permissions->map(fn ($p) => [
                'key' => $p->key, 'group' => $p->group, 'description' => $p->description,
            ])->values(),
        ]);
    }

    public function syncPermissions(Request $request, Role $role): JsonResponse
    {
        $data = $request->validate([
            'permissions' => ['present', 'array'],
            'permissions.*' => ['string', 'distinct', Rule::exists('permissions', 'key')],
        ]);

        // The Admin role is the safety net: it always holds everything, so nobody can lock the system out.
        if ($role->name === Permissions::ROLE_ADMIN) {
            throw new ApiException('role_locked', 'The Admin role always keeps every permission and cannot be changed.', 409);
        }

        DB::transaction(function () use ($role, $data, $request) {
            $current = DB::table('role_permissions')
                ->join('permissions', 'permissions.id', '=', 'role_permissions.permission_id')
                ->where('role_permissions.role_id', $role->id)->pluck('permissions.key')->all();

            $added = array_values(array_diff($data['permissions'], $current));
            $removed = array_values(array_diff($current, $data['permissions']));

            if ($added === [] && $removed === []) {
                return;
            }

            DB::table('role_permissions')->where('role_id', $role->id)->delete();
            foreach (Permission::query()->whereIn('key', $data['permissions'])->pluck('id') as $permissionId) {
                DB::table('role_permissions')->insert(['role_id' => $role->id, 'permission_id' => $permissionId]);
            }

            $this->audit->log('role.permissions_changed', 'role', $role->id,
                ['removed' => $removed], ['added' => $added], 'admin', $request->user());
        });

        return ApiResponse::success($this->shape($role->loadCount('users')));
    }

    private function shape(Role $role): array
    {
        return [
            'id' => $role->id,
            'name' => $role->name,
            'label' => $role->label,
            'is_system' => $role->is_system,
            'locked' => $role->name === Permissions::ROLE_ADMIN,
            'users_count' => (int) ($role->users_count ?? 0),
            'permissions' => DB::table('role_permissions')
                ->join('permissions', 'permissions.id', '=', 'role_permissions.permission_id')
                ->where('role_permissions.role_id', $role->id)->orderBy('permissions.key')->pluck('permissions.key')->all(),
        ];
    }
}
