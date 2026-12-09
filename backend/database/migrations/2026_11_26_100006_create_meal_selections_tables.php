<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.12 and 3.13 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meal_selections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users');      // NO ACTION: history survives deactivation
            $table->date('meal_date');
            $table->string('status', 20)->default('selected');
            $table->string('source', 20)->default('employee');
            $table->foreignId('changed_by')->constrained('users');
            $table->string('override_reason', 500)->nullable();
            $table->timestamps(3);

            $table->unique(['user_id', 'meal_date']);                // one row per employee per date
        });

        // Optimistic-concurrency token (SQL Server rowversion).
        DB::statement('ALTER TABLE meal_selections ADD row_version rowversion');
        DB::statement("ALTER TABLE meal_selections ADD CONSTRAINT ck_meal_selections_status CHECK (status IN ('selected','cancelled'))");
        DB::statement("ALTER TABLE meal_selections ADD CONSTRAINT ck_meal_selections_source CHECK (source IN ('employee','admin','manager','system'))");
        // Daily counts: covered index so totals never touch the table.
        DB::statement('CREATE INDEX ix_meal_selections_date_status ON meal_selections (meal_date, status) INCLUDE (user_id)');

        Schema::create('meal_selection_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('meal_selection_id')->constrained('meal_selections');
            $table->foreignId('user_id')->constrained('users');
            $table->date('meal_date');
            $table->string('from_status', 20)->nullable();
            $table->string('to_status', 20);
            $table->foreignId('actor_id')->nullable()->constrained('users'); // NULL = system
            $table->string('source', 20);
            $table->string('reason', 500)->nullable();
            $table->timestamp('created_at', 3);

            $table->index('meal_selection_id');
            $table->index('meal_date');
            $table->index(['user_id', 'meal_date']);
        });

        DB::statement("ALTER TABLE meal_selection_events ADD CONSTRAINT ck_meal_events_source CHECK (source IN ('employee','admin','manager','system'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('meal_selection_events');
        Schema::dropIfExists('meal_selections');
    }
};
