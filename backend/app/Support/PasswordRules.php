<?php

namespace App\Support;

use App\Services\SettingsService;
use Illuminate\Validation\Rules\Password;

final class PasswordRules
{
    /** Minimum length is an Admin setting (auth.password_min_length). */
    public static function make(): Password
    {
        $min = max(8, app(SettingsService::class)->int('auth.password_min_length', 8));

        return Password::min($min)->letters()->numbers();
    }
}
