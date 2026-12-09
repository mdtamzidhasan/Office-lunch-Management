<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Enums\UserStatus;
use App\Http\Controllers\Controller;
use App\Http\Requests\AdminCreateUserRequest;
use App\Http\Requests\UpdateUserRequest;
use App\Http\Resources\UserResource;
use App\Models\Role;
use App\Models\User;
use App\Services\AccountService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use App\Support\Permissions;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Permission checks live on the routes (permission:user.*); this class never trusts the UI. */
class UserController extends Controller
{
    private const SORTABLE = ['name', 'email', 'employee_code', 'status', 'created_at'];

    public function __construct(
        private readonly AccountService $accounts,
        private readonly SettingsService $settings,
    ) {
    }

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'status' => ['nullable', Rule::in(array_column(UserStatus::cases(), 'value'))],
            'department_id' => ['nullable', 'integer'],
            'role_id' => ['nullable', 'integer'],
            'q' => ['nullable', 'string', 'max:100'],
            'sort' => ['nullable', Rule::in(self::SORTABLE)],
            'direction' => ['nullable', Rule::in(['asc', 'desc'])],
            'per_page' => ['nullable', 'integer', 'min:1'],
        ]);

        $perPage = min(
            (int) ($filters['per_page'] ?? $this->settings->int('pagination.default_per_page', 20)),
            $this->settings->int('pagination.max_per_page', 100),
        );

        $users = User::query()
            ->with(['role', 'department'])
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->when($filters['department_id'] ?? null, fn ($q, $v) => $q->where('department_id', $v))
            ->when($filters['role_id'] ?? null, fn ($q, $v) => $q->where('role_id', $v))
            ->when($filters['q'] ?? null, function ($q, $term) {
                $like = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $term).'%';
                $q->where(fn ($w) => $w
                    ->whereRaw("name LIKE ? ESCAPE '\\'", [$like])
                    ->orWhereRaw("email LIKE ? ESCAPE '\\'", [$like])
                    ->orWhereRaw("employee_code LIKE ? ESCAPE '\\'", [$like]));
            })
            ->orderBy($filters['sort'] ?? 'created_at', $filters['direction'] ?? 'desc')
            ->orderBy('id')   // deterministic order: SQL Server OFFSET/FETCH needs a stable ORDER BY
            ->paginate($perPage);

        return ApiResponse::paginated($users, UserResource::class);
    }

    public function show(User $user): JsonResponse
    {
        return ApiResponse::success(
            (new UserResource($user->load('role', 'department', 'statusChangedBy')))->resolve()
        );
    }

    public function store(AdminCreateUserRequest $request): JsonResponse
    {
        $data = $request->validatedData();

        // Creating anyone above the Employee role is a role assignment, so it needs role.manage as well.
        // Otherwise a person holding only user.create could mint an Admin.
        $employeeRoleId = Role::query()->where('name', Permissions::ROLE_EMPLOYEE)->value('id');
        if ((int) $data['role_id'] !== (int) $employeeRoleId && ! $request->user()->hasPermission('role.manage')) {
            throw new AuthorizationException();
        }

        $user = $this->accounts->createByAdmin($data, $request->user());

        return ApiResponse::success((new UserResource($user->load('role', 'department')))->resolve(), 201);
    }

    public function update(UpdateUserRequest $request, User $user): JsonResponse
    {
        $data = $request->validatedData();

        // Changing the role needs role.manage on top of user.update (no privilege escalation by user editors).
        if ((int) $data['role_id'] !== (int) $user->role_id && ! $request->user()->hasPermission('role.manage')) {
            throw new AuthorizationException();
        }

        $updated = $this->accounts->updateUser($user, $data, $request->user());

        return ApiResponse::success(
            (new UserResource($updated->load('role', 'department', 'statusChangedBy')))->resolve()
        );
    }

    public function activate(Request $request, User $user): JsonResponse
    {
        return $this->change($request, $user, fn ($reason) => $this->accounts->activate($user, $request->user(), $reason));
    }

    public function reject(Request $request, User $user): JsonResponse
    {
        return $this->change($request, $user, fn ($reason) => $this->accounts->reject($user, $request->user(), $reason));
    }

    public function deactivate(Request $request, User $user): JsonResponse
    {
        return $this->change($request, $user, fn ($reason) => $this->accounts->deactivate($user, $request->user(), $reason));
    }

    private function change(Request $request, User $user, callable $action): JsonResponse
    {
        $data = $request->validate(['reason' => ['nullable', 'string', 'max:500']]);
        $changed = $action($data['reason'] ?? null);

        return ApiResponse::success((new UserResource($changed->load('role', 'department', 'statusChangedBy')))->resolve());
    }
}
