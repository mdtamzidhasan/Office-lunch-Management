<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/** Admin edit of an employee. Status is NOT editable here (activate/reject/deactivate have their own audited flow). */
class UpdateUserRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true; // the route's permission:user.update middleware is the gate
    }

    protected function prepareForValidation(): void
    {
        $this->merge([
            'email' => strtolower(trim((string) $this->input('email'))),
            'employee_code' => trim((string) $this->input('employee_code')),
            'name' => trim((string) $this->input('name')),
        ]);
    }

    public function rules(): array
    {
        $user = $this->route('user');
        $currentDepartment = $user?->department_id;

        return [
            'name' => ['required', 'string', 'max:150'],
            'employee_code' => ['required', 'string', 'max:50', 'regex:/^[A-Za-z0-9._\-\/]+$/', Rule::unique('users', 'employee_code')->ignore($user?->getKey())],
            'email' => ['required', 'string', 'email', 'max:190', Rule::unique('users', 'email')->ignore($user?->getKey())],
            'phone' => ['nullable', 'string', 'max:30'],
            // an inactive department may stay on someone who already has it, but cannot be newly assigned
            'department_id' => ['nullable', 'integer', Rule::exists('departments', 'id')->where(
                fn ($q) => $q->where(fn ($w) => $w->where('is_active', 1)->when($currentDepartment, fn ($x) => $x->orWhere('id', $currentDepartment)))
            )],
            'role_id' => ['required', 'integer', Rule::exists('roles', 'id')],
        ];
    }

    public function validatedData(): array
    {
        return $this->safe()->only(['name', 'employee_code', 'email', 'phone', 'department_id', 'role_id']);
    }
}
