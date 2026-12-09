<?php

namespace App\Console\Commands;

use App\Enums\UserStatus;
use App\Models\Role;
use App\Models\User;
use App\Services\AuditLogger;
use App\Support\PasswordRules;
use App\Support\Permissions;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * Controlled first-Admin provisioning. There is no default admin and no
 * hardcoded password anywhere: the password is typed at the prompt (hidden).
 */
class CreateAdmin extends Command
{
    protected $signature = 'admin:create
        {--name= : Full name}
        {--email= : Email address}
        {--employee-code= : Employee ID}';

    protected $description = 'Create an active Admin account (password is asked interactively)';

    public function handle(AuditLogger $audit): int
    {
        $name = $this->option('name') ?: $this->ask('Full name');
        $email = strtolower(trim((string) ($this->option('email') ?: $this->ask('Email'))));
        $code = trim((string) ($this->option('employee-code') ?: $this->ask('Employee ID')));

        if (! $this->input->isInteractive()) {
            $this->error('This command needs an interactive terminal so the password is never put on a command line.');

            return self::FAILURE;
        }

        $password = $this->secret('Password (hidden)');
        if ($password !== $this->secret('Repeat password')) {
            $this->error('Passwords do not match.');

            return self::FAILURE;
        }

        $validator = Validator::make(
            ['name' => $name, 'email' => $email, 'employee_code' => $code, 'password' => $password],
            [
                'name' => ['required', 'string', 'max:150'],
                'email' => ['required', 'email', 'max:190', Rule::unique('users', 'email')],
                'employee_code' => ['required', 'string', 'max:50', Rule::unique('users', 'employee_code')],
                'password' => ['required', 'string', PasswordRules::make()],
            ]
        );

        if ($validator->fails()) {
            foreach ($validator->errors()->all() as $message) {
                $this->error($message);
            }

            return self::FAILURE;
        }

        $user = DB::transaction(function () use ($name, $email, $code, $password, $audit) {
            $user = new User();
            $user->forceFill([
                'name' => $name, 'email' => $email, 'employee_code' => $code, 'password' => $password,
                'role_id' => Role::query()->where('name', Permissions::ROLE_ADMIN)->firstOrFail()->getKey(),
                'status' => UserStatus::Active->value,
                'registered_via' => 'admin',
                'status_changed_at' => now()->utc(),
            ])->save();

            $audit->log('user.created', 'user', $user->getKey(), null, ['status' => 'active', 'role' => 'admin', 'via' => 'cli'], 'system');

            return $user;
        });

        $this->info("Admin created: {$user->email}");

        return self::SUCCESS;
    }
}
