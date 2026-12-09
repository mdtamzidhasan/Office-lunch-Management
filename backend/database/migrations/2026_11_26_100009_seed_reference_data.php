<?php

use App\Support\Permissions;
use App\Support\SettingDefaults;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Reference data the system cannot run without: permission catalogue, the three
 * built-in roles with their first-install permissions, and default settings.
 * Idempotent and non-destructive: existing rows (and Admin edits) are never overwritten.
 * Lives in a migration so a plain `php artisan migrate` gives a working system.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now()->utc()->format('Y-m-d H:i:s.v');

        foreach (Permissions::catalogue() as $key => [$group, $description]) {
            if (! DB::table('permissions')->where('key', $key)->exists()) {
                DB::table('permissions')->insert([
                    'key' => $key, 'group' => $group, 'description' => $description,
                    'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }

        foreach (Permissions::defaultRoleMap() as $name => [$label, $keys]) {
            $role = DB::table('roles')->where('name', $name)->first();
            if ($role) {
                continue; // role exists: leave its permissions as the Admin configured them
            }
            $roleId = DB::table('roles')->insertGetId([
                'name' => $name, 'label' => $label, 'is_system' => true,
                'created_at' => $now, 'updated_at' => $now,
            ]);
            $permissionIds = DB::table('permissions')->whereIn('key', $keys)->pluck('id');
            foreach ($permissionIds as $permissionId) {
                DB::table('role_permissions')->insert(['role_id' => $roleId, 'permission_id' => $permissionId]);
            }
        }

        foreach (SettingDefaults::all() as $key => [$value, $type, $group, $label, $description]) {
            if (! DB::table('settings')->where('key', $key)->exists()) {
                DB::table('settings')->insert([
                    'key' => $key, 'value' => json_encode($value), 'type' => $type, 'group' => $group,
                    'label' => $label, 'description' => $description,
                    'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        // Reference data is removed together with its tables by the earlier migrations' down().
    }
};
