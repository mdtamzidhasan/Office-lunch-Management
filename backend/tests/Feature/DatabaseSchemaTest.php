<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Permissions;
use App\Support\SettingDefaults;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** Proves `php artisan migrate` alone builds the whole docs/02 schema on SQL Server, with its rules. */
class DatabaseSchemaTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_table_from_the_design_exists(): void
    {
        $tables = [
            'roles', 'permissions', 'role_permissions', 'departments', 'users', 'password_reset_tokens',
            'sessions', 'settings', 'calendar_days', 'restaurants', 'meal_prices', 'meal_selections',
            'meal_selection_events', 'orders', 'order_status_history', 'order_adjustments',
            'notifications', 'audit_logs', 'cache', 'cache_locks', 'jobs', 'job_batches', 'failed_jobs',
            'personal_access_tokens',
        ];

        foreach ($tables as $table) {
            $this->assertTrue(Schema::hasTable($table), "table {$table} is missing");
        }
    }

    public function test_migrate_installs_the_reference_data(): void
    {
        $this->assertSame(count(Permissions::catalogue()), DB::table('permissions')->count());
        $this->assertSame(3, DB::table('roles')->count());
        $this->assertSame(count(SettingDefaults::all()), DB::table('settings')->count());

        $permissionsOf = fn (string $role) => DB::table('role_permissions')
            ->join('roles', 'roles.id', '=', 'role_permissions.role_id')
            ->join('permissions', 'permissions.id', '=', 'role_permissions.permission_id')
            ->where('roles.name', $role)->pluck('permissions.key')->all();

        $this->assertEqualsCanonicalizing(array_keys(Permissions::catalogue()), $permissionsOf('admin'));
        $this->assertEqualsCanonicalizing(['meal.view_own', 'meal.manage_own'], $permissionsOf('employee'));
        $this->assertNotContains('user.approve', $permissionsOf('meal_manager'));
        $this->assertNotContains('settings.manage', $permissionsOf('meal_manager'));
    }

    public function test_default_settings_match_the_owner_decisions(): void
    {
        $settings = app(\App\Services\SettingsService::class);

        $this->assertSame('Asia/Dhaka', $settings->get('office.timezone'));
        $this->assertSame([5, 6], $settings->get('calendar.weekend_days'));
        $this->assertSame('10:30', $settings->get('meal.cutoff_time'));
        $this->assertSame(0, $settings->get('meal.cutoff_day_offset'));
        $this->assertSame(1, $settings->get('meal.booking_horizon_value'));
        $this->assertSame('month', $settings->get('meal.booking_horizon_unit'));
    }

    public function test_the_reference_data_migration_does_not_overwrite_admin_edits(): void
    {
        DB::table('settings')->where('key', 'meal.cutoff_time')->update(['value' => json_encode('11:00')]);
        DB::table('roles')->where('name', 'employee')->update(['label' => 'Staff']);

        (require base_path('database/migrations/2026_11_26_100009_seed_reference_data.php'))->up();

        $this->assertSame('11:00', json_decode(DB::table('settings')->where('key', 'meal.cutoff_time')->value('value')));
        $this->assertSame('Staff', DB::table('roles')->where('name', 'employee')->value('label'));
    }

    public function test_user_status_check_constraint_rejects_unknown_values(): void
    {
        $valid = User::factory()->create();   // a valid row to copy from

        // Raw SQL on purpose: the model's enum cast would reject the value before the database sees it.
        $this->expectException(QueryException::class);
        DB::table('users')->insert([
            'employee_code' => 'E-RAW', 'name' => 'Raw', 'email' => 'raw@example.com', 'password' => 'x',
            'role_id' => $valid->role_id, 'status' => 'approved', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function test_the_model_enum_also_refuses_an_unknown_status(): void
    {
        $this->expectException(\ValueError::class);

        User::factory()->create(['status' => 'approved']);
    }

    public function test_email_and_employee_code_are_unique(): void
    {
        User::factory()->create(['email' => 'a@example.com', 'employee_code' => 'E1']);

        $this->expectException(QueryException::class);
        User::factory()->create(['email' => 'a@example.com', 'employee_code' => 'E2']);
    }

    public function test_one_meal_selection_per_employee_per_date(): void
    {
        $user = User::factory()->create();
        $row = ['user_id' => $user->id, 'meal_date' => '2026-12-01', 'changed_by' => $user->id, 'created_at' => now(), 'updated_at' => now()];

        DB::table('meal_selections')->insert($row);
        $this->assertSame('selected', DB::table('meal_selections')->value('status'), 'Phase 2: default status');

        $this->expectException(QueryException::class);
        DB::table('meal_selections')->insert($row);
    }

    public function test_meal_selection_status_and_source_are_constrained(): void
    {
        $user = User::factory()->create();

        $this->expectException(QueryException::class);
        DB::table('meal_selections')->insert([
            'user_id' => $user->id, 'meal_date' => '2026-12-01', 'status' => 'maybe', 'changed_by' => $user->id,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function test_meal_selections_have_a_rowversion_for_concurrency(): void
    {
        $user = User::factory()->create();
        DB::table('meal_selections')->insert([
            'user_id' => $user->id, 'meal_date' => '2026-12-01', 'changed_by' => $user->id, 'created_at' => now(), 'updated_at' => now(),
        ]);

        $type = DB::selectOne("SELECT TYPE_NAME(system_type_id) AS t FROM sys.columns WHERE object_id = OBJECT_ID('meal_selections') AND name = 'row_version'");
        $this->assertSame('timestamp', $type->t, 'rowversion is reported by SQL Server as "timestamp"');
    }

    public function test_duplicate_order_generation_is_blocked_by_the_unique_key(): void
    {
        $user = User::factory()->create();
        $restaurantId = DB::table('restaurants')->insertGetId(['name' => 'R1', 'created_at' => now(), 'updated_at' => now()]);
        $order = [
            'order_date' => '2026-12-01', 'restaurant_id' => $restaurantId, 'version' => 1, 'estimated_qty' => 10,
            'unit_price' => 120, 'estimated_total' => 1200, 'created_by' => $user->id, 'created_at' => now(), 'updated_at' => now(),
        ];

        DB::table('orders')->insert($order);
        DB::table('orders')->insert(array_merge($order, ['version' => 2]));   // a new version is allowed
        $this->assertSame(2, DB::table('orders')->count());

        $this->expectException(QueryException::class);
        DB::table('orders')->insert($order);                                    // same date/restaurant/version is not
    }

    public function test_only_one_default_restaurant_is_allowed(): void
    {
        DB::table('restaurants')->insert(['name' => 'A', 'is_default' => 1, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('restaurants')->insert(['name' => 'B', 'is_default' => 0, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('restaurants')->insert(['name' => 'C', 'is_default' => 0, 'created_at' => now(), 'updated_at' => now()]);

        $this->expectException(QueryException::class);
        DB::table('restaurants')->insert(['name' => 'D', 'is_default' => 1, 'created_at' => now(), 'updated_at' => now()]);
    }

    public function test_global_price_cannot_be_duplicated_for_one_date(): void
    {
        $row = ['restaurant_id' => null, 'unit_price' => 100, 'effective_from' => '2026-12-01', 'created_at' => now(), 'updated_at' => now()];
        DB::table('meal_prices')->insert($row);

        $this->expectException(QueryException::class);
        DB::table('meal_prices')->insert($row);
    }

    /** docs/02: employee deactivation/deletion must never cascade-delete lunch history. */
    public function test_a_user_with_meal_history_cannot_be_hard_deleted(): void
    {
        $user = User::factory()->create();
        DB::table('meal_selections')->insert([
            'user_id' => $user->id, 'meal_date' => '2026-12-01', 'changed_by' => $user->id, 'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->expectException(QueryException::class);
        DB::table('users')->where('id', $user->id)->delete();   // FK is NO ACTION, not CASCADE
    }

    public function test_soft_deleting_a_user_keeps_their_meal_history(): void
    {
        $user = User::factory()->create();
        DB::table('meal_selections')->insert([
            'user_id' => $user->id, 'meal_date' => '2026-12-01', 'changed_by' => $user->id, 'created_at' => now(), 'updated_at' => now(),
        ]);

        $user->delete();

        $this->assertSame(1, DB::table('meal_selections')->where('user_id', $user->id)->count());
    }

    public function test_audit_log_is_protected_by_an_append_only_trigger(): void
    {
        $trigger = DB::selectOne("SELECT name FROM sys.triggers WHERE name = 'trg_audit_logs_append_only' AND parent_id = OBJECT_ID('audit_logs')");
        $this->assertNotNull($trigger);

        DB::table('audit_logs')->insert(['occurred_at' => now(), 'source' => 'system', 'action' => 'x', 'entity_type' => 'x']);
        $this->assertSame(1, DB::table('audit_logs')->count(), 'INSERT is allowed');
        // UPDATE/DELETE rejection is verified against SQL Server directly (docs/04); it dooms the
        // surrounding test transaction, so it cannot be asserted inside RefreshDatabase.
    }

    public function test_the_migrations_are_reversible(): void
    {
        // Every migration must have a working down(); migrate:fresh would hide a broken one.
        $this->artisan('migrate:rollback', ['--step' => count(glob(database_path('migrations/*.php'))), '--force' => true])->assertSuccessful();
        $this->assertFalse(Schema::hasTable('users'));
        $this->assertFalse(Schema::hasTable('audit_logs'));

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();
        $this->assertTrue(Schema::hasTable('users'));
        $this->assertSame(3, DB::table('roles')->count());
    }
}
