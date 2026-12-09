<?php

use App\Support\Permissions;
use App\Support\SettingDefaults;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The product says "lunch" instead of "meal". Settings labels/descriptions and permission descriptions are
 * not Admin-editable, so they are refreshed from the code. A role label is only changed when it still has the
 * old built-in text, so a label an Admin chose is never overwritten. Setting VALUES are never touched.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (SettingDefaults::all() as $key => [, , , $label, $description]) {
            DB::table('settings')->where('key', $key)->update(['label' => $label, 'description' => $description]);
        }
        foreach (Permissions::catalogue() as $key => [, $description]) {
            DB::table('permissions')->where('key', $key)->update(['description' => $description]);
        }
        DB::table('roles')->where('name', 'meal_manager')->where('label', 'Meal Manager')->update(['label' => 'Lunch Manager']);
    }

    public function down(): void
    {
        // wording only; nothing to undo
    }
};
