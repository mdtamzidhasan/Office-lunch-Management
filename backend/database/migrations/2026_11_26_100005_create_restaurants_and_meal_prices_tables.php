<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.10 and 3.11 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('restaurants', function (Blueprint $table) {
            $table->id();
            $table->string('name', 150);
            $table->string('contact_person', 150)->nullable();
            $table->string('phone', 30)->nullable();
            $table->string('address', 300)->nullable();
            $table->string('notes', 1000)->nullable();
            $table->string('status', 20)->default('active');
            $table->boolean('is_default')->default(false);
            $table->timestamps(3);
            $table->index('status');
        });

        DB::statement("ALTER TABLE restaurants ADD CONSTRAINT ck_restaurants_status CHECK (status IN ('active','inactive'))");
        // At most one default restaurant (filtered unique index).
        DB::statement('CREATE UNIQUE INDEX uq_restaurants_single_default ON restaurants (is_default) WHERE is_default = 1');

        Schema::create('meal_prices', function (Blueprint $table) {
            $table->id();
            $table->foreignId('restaurant_id')->nullable()->constrained('restaurants'); // NULL = global default price
            $table->decimal('unit_price', 10, 2);
            $table->date('effective_from');
            $table->date('effective_to')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users');
            $table->timestamps(3);
            // SQL Server treats NULLs as equal in a unique index, so this also stops two global prices on one date.
            $table->unique(['restaurant_id', 'effective_from']);
        });

        DB::statement('ALTER TABLE meal_prices ADD CONSTRAINT ck_meal_prices_amount CHECK (unit_price >= 0)');
    }

    public function down(): void
    {
        Schema::dropIfExists('meal_prices');
        Schema::dropIfExists('restaurants');
    }
};
