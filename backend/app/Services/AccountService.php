<?php

namespace App\Services;

use App\Enums\UserStatus;
use App\Exceptions\ApiException;
use App\Models\Role;
use App\Models\User;
use App\Support\Permissions;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Every account state change goes through here, inside a transaction, with an
 * audit row. Controllers never set status/role themselves.
 */
class AccountService
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly SettingsService $settings,
    ) {
    }

    /** Public self-registration: always a Pending Employee, whatever the client sent. */
    public function register(array $data): User
    {
        $role = Role::query()->where('name', Permissions::ROLE_EMPLOYEE)->firstOrFail();

        $user = $this->insertUser([
            'name' => $data['name'],
            'employee_code' => $data['employee_code'],
            'email' => $data['email'],
            'phone' => $data['phone'] ?? null,
            'department_id' => $data['department_id'] ?? null,
            'password' => $data['password'],
            'role_id' => $role->getKey(),
            'status' => UserStatus::Pending->value,
            'registered_via' => 'self',
        ]);

        $this->audit->log('user.registered', 'user', $user->getKey(), null, ['status' => 'pending'], 'employee');

        return $user;
    }

    /** Admin-created account. Without a password the user receives a set-password link. */
    public function createByAdmin(array $data, User $actor): User
    {
        $status = UserStatus::from($data['status'] ?? UserStatus::Active->value);
        $hasPassword = ! empty($data['password']);

        $user = $this->insertUser([
            'name' => $data['name'],
            'employee_code' => $data['employee_code'],
            'email' => $data['email'],
            'phone' => $data['phone'] ?? null,
            'department_id' => $data['department_id'] ?? null,
            'password' => $hasPassword ? $data['password'] : Str::random(48),
            'role_id' => $data['role_id'],
            'status' => $status->value,
            'status_changed_by' => $actor->getKey(),
            'status_changed_at' => now()->utc(),
            'registered_via' => 'admin',
        ]);

        $this->audit->log('user.created', 'user', $user->getKey(), null, [
            'status' => $status->value, 'role_id' => $data['role_id'], 'department_id' => $data['department_id'] ?? null,
        ], 'admin', $actor);

        if (! $hasPassword && $status === UserStatus::Active) {
            Password::broker()->sendResetLink(['email' => $user->email, 'status' => UserStatus::Active->value]);
        }

        return $user;
    }

    public function activate(User $user, User $actor, ?string $reason = null): User
    {
        return $this->transition($user, UserStatus::Active, $actor, $reason,
            [UserStatus::Pending, UserStatus::Rejected, UserStatus::Inactive], 'user.activated');
    }

    public function reject(User $user, User $actor, ?string $reason = null): User
    {
        return $this->transition($user, UserStatus::Rejected, $actor, $reason,
            [UserStatus::Pending], 'user.rejected');
    }

    public function deactivate(User $user, User $actor, ?string $reason = null): User
    {
        return $this->transition($user, UserStatus::Inactive, $actor, $reason,
            [UserStatus::Active], 'user.deactivated');
    }

    public function revokeAllSessions(User $user): void
    {
        DB::table('sessions')->where('user_id', $user->getKey())->delete();
    }

    public function revokeOtherSessions(User $user, ?string $keepSessionId): void
    {
        DB::table('sessions')
            ->where('user_id', $user->getKey())
            ->when($keepSessionId, fn ($q) => $q->where('id', '!=', $keepSessionId))
            ->delete();
    }

    private function transition(User $user, UserStatus $to, User $actor, ?string $reason, array $allowedFrom, string $action): User
    {
        return DB::transaction(function () use ($user, $to, $actor, $reason, $allowedFrom, $action) {
            // Lock the row so two admins acting at once cannot both succeed.
            $locked = User::query()->whereKey($user->getKey())->lockForUpdate()->firstOrFail();

            if (! in_array($locked->status, $allowedFrom, true)) {
                throw new ApiException('invalid_status_transition',
                    "This account cannot be changed from '{$locked->status->value}' to '{$to->value}'.", 409);
            }

            if ($to === UserStatus::Inactive) {
                $this->assertCanDeactivate($locked, $actor);
            }

            $before = ['status' => $locked->status->value, 'status_reason' => $locked->status_reason];

            $locked->forceFill([
                'status' => $to->value,
                'status_reason' => $reason,
                'status_changed_by' => $actor->getKey(),
                'status_changed_at' => now()->utc(),
            ])->save();

            $after = ['status' => $to->value, 'status_reason' => $reason];

            if ($to !== UserStatus::Active) {
                // Deactivated/rejected users lose every live session at once.
                $this->revokeAllSessions($locked);
                DB::table('password_reset_tokens')->where('email', $locked->email)->delete();
            }

            if ($to === UserStatus::Inactive) {
                $after['future_meals_cancelled'] = $this->cancelFutureMeals($locked, $actor);
            }

            $this->audit->log($action, 'user', $locked->getKey(), $before, $after, 'admin', $actor);

            if ($to === UserStatus::Active) {
                // a rejected person can never sign in, so only an approval or re-activation has a reader
                app(NotificationService::class)->notify(
                    $locked->getKey(), 'account_approved',
                    $before['status'] === 'pending' ? 'Your account was approved' : 'Your account was activated again',
                    'You can now choose your lunches.',
                );
            }

            return $locked;
        });
    }

    private function assertCanDeactivate(User $target, User $actor): void
    {
        if ($target->getKey() === $actor->getKey()) {
            throw new ApiException('cannot_deactivate_self', 'You cannot deactivate your own account.', 409);
        }

        if ($target->role_id === Role::query()->where('name', Permissions::ROLE_ADMIN)->value('id')) {
            $activeAdmins = User::query()->active()->where('role_id', $target->role_id)->count();
            if ($activeAdmins <= 1) {
                throw new ApiException('last_admin', 'The last active Admin cannot be deactivated.', 409);
            }
        }
    }

    /**
     * Future "selected" lunches become "cancelled" (source=system, audited per row).
     * Past lunches are untouched, so history and reports stay intact.
     *
     * @return int number of lunches cancelled
     */
    private function cancelFutureMeals(User $user, User $actor): int
    {
        $today = Carbon::now($this->settings->timezone())->toDateString();
        $now = now()->utc()->format('Y-m-d H:i:s.v');

        $rows = DB::table('meal_selections')
            ->where('user_id', $user->getKey())
            ->where('status', 'selected')
            ->where('meal_date', '>=', $today)
            ->lockForUpdate()
            ->get(['id', 'meal_date']);

        foreach ($rows as $row) {
            DB::table('meal_selections')->where('id', $row->id)->update([
                'status' => 'cancelled', 'source' => 'system', 'changed_by' => $actor->getKey(),
                'override_reason' => 'Account deactivated', 'updated_at' => $now,
            ]);
            DB::table('meal_selection_events')->insert([
                'meal_selection_id' => $row->id, 'user_id' => $user->getKey(), 'meal_date' => $row->meal_date,
                'from_status' => 'selected', 'to_status' => 'cancelled', 'actor_id' => null,
                'source' => 'system', 'reason' => 'Account deactivated', 'created_at' => $now,
            ]);
            // a lunch already ordered from the restaurant becomes an adjustment to review, never a silent change
            app(OrderService::class)->recordSelectionChange($user->getKey(), $row->meal_date, -1, $actor, 'Account deactivated');
        }

        return $rows->count();
    }

    /**
     * Admin edit of an employee (name, employee ID, email, phone, department, role).
     * Only fields that actually changed are written and audited. A role change is audited
     * a second time on its own, because it changes what the person is allowed to do.
     */
    public function updateUser(User $user, array $data, User $actor): User
    {
        $editable = ['name', 'employee_code', 'email', 'phone', 'department_id', 'role_id'];

        try {
            return DB::transaction(function () use ($user, $data, $actor, $editable) {
                $locked = User::query()->whereKey($user->getKey())->lockForUpdate()->firstOrFail();

                $incoming = array_intersect_key($data, array_flip($editable));
                $changes = [];
                foreach ($incoming as $field => $value) {
                    $old = $locked->getAttribute($field);
                    if ($old !== ($value === '' ? null : $value)) {
                        $changes[$field] = [$old, $value === '' ? null : $value];
                    }
                }

                if ($changes === []) {
                    return $locked;
                }

                if (isset($changes['role_id'])) {
                    $this->assertCanChangeRole($locked, $actor);
                }

                $oldRole = $locked->role()->first();
                $oldEmail = $locked->email;

                $locked->forceFill(array_map(fn ($c) => $c[1], $changes))->save();

                if (isset($changes['email'])) {
                    DB::table('password_reset_tokens')->where('email', $oldEmail)->delete();
                }

                $this->audit->log('user.updated', 'user', $locked->getKey(),
                    array_map(fn ($c) => $c[0], $changes),
                    array_map(fn ($c) => $c[1], $changes),
                    'admin', $actor);

                if (isset($changes['role_id'])) {
                    $this->audit->log('user.role_changed', 'user', $locked->getKey(),
                        ['role' => $oldRole?->name], ['role' => $locked->role()->value('name')], 'admin', $actor);
                }

                return $locked;
            });
        } catch (QueryException $e) {
            $this->rethrowDuplicate($e);
        }
    }

    private function assertCanChangeRole(User $target, User $actor): void
    {
        if ($target->getKey() === $actor->getKey()) {
            throw new ApiException('cannot_change_own_role', 'You cannot change your own role.', 409);
        }

        $adminRoleId = Role::query()->where('name', Permissions::ROLE_ADMIN)->value('id');
        if ($target->role_id === $adminRoleId && $target->isActive()) {
            $activeAdmins = User::query()->active()->where('role_id', $adminRoleId)->count();
            if ($activeAdmins <= 1) {
                throw new ApiException('last_admin', 'The last active Admin cannot be moved to another role.', 409);
            }
        }
    }

    private function rethrowDuplicate(QueryException $e): never
    {
        // The unique indexes are the real guard under concurrent requests.
        if (str_contains($e->getMessage(), 'duplicate key') || str_contains($e->getMessage(), 'UNIQUE KEY')) {
            throw ValidationException::withMessages([
                'email' => ['This email or employee ID is already registered.'],
            ]);
        }
        throw $e;
    }

    private function insertUser(array $attributes): User
    {
        try {
            return DB::transaction(function () use ($attributes) {
                $user = new User();
                $user->forceFill($attributes)->save();

                return $user;
            });
        } catch (QueryException $e) {
            $this->rethrowDuplicate($e);
        }
    }
}
