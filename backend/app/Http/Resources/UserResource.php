<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** The only shape in which a user leaves the API (never the password hash or token). */
class UserResource extends JsonResource
{
    /** @var bool include the caller's permission keys (only for /auth/me and login) */
    public bool $withPermissions = false;

    public function withPermissions(): static
    {
        $this->withPermissions = true;

        return $this;
    }

    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'employee_code' => $this->employee_code,
            'name' => $this->name,
            'email' => $this->email,
            'phone' => $this->phone,
            'status' => $this->status->value,
            'status_reason' => $this->status_reason,
            'status_changed_at' => $this->status_changed_at?->toIso8601String(),
            'registered_via' => $this->registered_via,
            'last_login_at' => $this->last_login_at?->toIso8601String(),
            'created_at' => $this->created_at?->toIso8601String(),
            'role' => $this->whenLoaded('role', fn () => [
                'id' => $this->role->id, 'name' => $this->role->name, 'label' => $this->role->label,
            ]),
            'department' => $this->whenLoaded('department', fn () => $this->department
                ? ['id' => $this->department->id, 'name' => $this->department->name] : null),
            'status_changed_by' => $this->whenLoaded('statusChangedBy', fn () => $this->statusChangedBy
                ? ['id' => $this->statusChangedBy->id, 'name' => $this->statusChangedBy->name] : null),
            'permissions' => $this->when($this->withPermissions, fn () => $this->permissionKeys()),
        ];
    }
}
