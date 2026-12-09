<?php

namespace Database\Factories;

use App\Enums\UserStatus;
use App\Models\Role;
use App\Models\User;
use App\Support\Permissions;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/** @extends Factory<User> */
class UserFactory extends Factory
{
    protected $model = User::class;

    private static ?string $password = null;

    public function definition(): array
    {
        return [
            'name' => fake()->name(),
            'employee_code' => 'E'.fake()->unique()->numerify('######'),
            'email' => fake()->unique()->safeEmail(),
            'phone' => null,
            'password' => self::$password ??= Hash::make('Password123'),
            'role_id' => fn () => Role::query()->where('name', Permissions::ROLE_EMPLOYEE)->value('id'),
            'status' => UserStatus::Active->value,
            'registered_via' => 'admin',
            'remember_token' => Str::random(10),
        ];
    }

    public function role(string $name): static
    {
        return $this->state(fn () => ['role_id' => Role::query()->where('name', $name)->value('id')]);
    }

    public function admin(): static
    {
        return $this->role(Permissions::ROLE_ADMIN);
    }

    public function manager(): static
    {
        return $this->role(Permissions::ROLE_MANAGER);
    }

    public function status(UserStatus $status): static
    {
        return $this->state(fn () => ['status' => $status->value]);
    }

    public function pending(): static
    {
        return $this->status(UserStatus::Pending);
    }

    public function rejected(): static
    {
        return $this->status(UserStatus::Rejected);
    }

    public function inactive(): static
    {
        return $this->status(UserStatus::Inactive);
    }
}
