<?php

namespace App\Models;

use App\Enums\UserStatus;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Facades\DB;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable, SoftDeletes;

    /**
     * Mass assignment is deliberately tiny. role_id, status, password, registered_via
     * and the status_* columns are ONLY ever set explicitly by AccountService, so
     * nothing the browser sends can reach them (over-posting protection).
     */
    protected $fillable = ['name', 'phone'];

    protected $hidden = ['password', 'remember_token'];

    private ?array $permissionKeys = null;

    protected function casts(): array
    {
        return [
            'id' => 'integer',
            'role_id' => 'integer',
            'department_id' => 'integer',
            'status_changed_by' => 'integer',
            'status' => UserStatus::class,
            'password' => 'hashed',
            'status_changed_at' => 'datetime',
            'last_login_at' => 'datetime',
        ];
    }

    public function role(): BelongsTo
    {
        return $this->belongsTo(Role::class);
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class);
    }

    public function statusChangedBy(): BelongsTo
    {
        return $this->belongsTo(self::class, 'status_changed_by');
    }

    public function isActive(): bool
    {
        return $this->status === UserStatus::Active;
    }

    /** @return string[] permission keys granted through the user's role */
    public function permissionKeys(): array
    {
        return $this->permissionKeys ??= DB::table('role_permissions')
            ->join('permissions', 'permissions.id', '=', 'role_permissions.permission_id')
            ->where('role_permissions.role_id', $this->role_id)
            ->orderBy('permissions.key')   // a stable order for the API and for tests
            ->pluck('permissions.key')
            ->all();
    }

    public function hasPermission(string $key): bool
    {
        return in_array($key, $this->permissionKeys(), true);
    }

    /** Only active accounts may use the password-reset flow (pending/rejected/inactive get nothing). */
    public function scopeActive($query)
    {
        return $query->where('status', UserStatus::Active->value);
    }
}
