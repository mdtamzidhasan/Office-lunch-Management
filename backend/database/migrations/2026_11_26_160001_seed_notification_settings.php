<?php

use App\Support\SettingDefaults;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Phase 10 added the notification and audit settings. Inserts any default that is still missing and
 * never touches a value an Admin has already set.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now()->utc()->format('Y-m-d H:i:s.v');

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
        // Settings rows are removed with the table by the earlier migration's down().
    }
};
