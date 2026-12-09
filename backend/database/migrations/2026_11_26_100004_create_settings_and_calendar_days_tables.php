<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.8 and 3.9 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('settings', function (Blueprint $table) {
            $table->string('key', 120)->primary();
            $table->text('value')->nullable();           // JSON-encoded
            $table->string('type', 20)->default('string');
            $table->string('group', 60);
            $table->string('label', 150);
            $table->string('description', 500)->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users');
            $table->timestamps(3);
            $table->index('group');
        });

        Schema::create('calendar_days', function (Blueprint $table) {
            $table->id();
            $table->date('date')->unique();
            $table->string('kind', 20);
            $table->string('name', 150)->nullable();
            $table->boolean('meals_enabled')->default(false);
            $table->string('source', 20)->default('admin');
            $table->foreignId('created_by')->nullable()->constrained('users');
            $table->timestamps(3);
        });

        DB::statement("ALTER TABLE calendar_days ADD CONSTRAINT ck_calendar_days_kind CHECK (kind IN ('holiday','workday_override','weekend_enabled'))");
        DB::statement("ALTER TABLE calendar_days ADD CONSTRAINT ck_calendar_days_source CHECK (source IN ('seed','admin'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('calendar_days');
        Schema::dropIfExists('settings');
    }
};
