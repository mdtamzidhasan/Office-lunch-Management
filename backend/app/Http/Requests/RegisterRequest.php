<?php

namespace App\Http\Requests;

use App\Support\PasswordRules;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/** Public self-registration. Anything not listed here (role, status, ...) is ignored. */
class RegisterRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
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
        return [
            'name' => ['required', 'string', 'max:150'],
            'employee_code' => ['required', 'string', 'max:50', 'regex:/^[A-Za-z0-9._\-\/]+$/', Rule::unique('users', 'employee_code')],
            'email' => ['required', 'string', 'email', 'max:190', Rule::unique('users', 'email')],
            'phone' => ['nullable', 'string', 'max:30'],
            'department_id' => ['nullable', 'integer', Rule::exists('departments', 'id')->where('is_active', 1)],
            'password' => ['required', 'string', 'confirmed', PasswordRules::make()],
        ];
    }

    /** Only these keys can ever leave the request. */
    public function validatedData(): array
    {
        return $this->safe()->only(['name', 'employee_code', 'email', 'phone', 'department_id', 'password']);
    }
}
