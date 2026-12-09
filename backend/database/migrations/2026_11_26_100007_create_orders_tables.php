<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.14 - 3.16 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('orders', function (Blueprint $table) {
            $table->id();
            $table->date('order_date');
            $table->foreignId('restaurant_id')->constrained('restaurants');
            $table->unsignedInteger('version')->default(1);
            $table->string('status', 20)->default('prepared');
            $table->unsignedInteger('estimated_qty');
            $table->decimal('unit_price', 10, 2);                    // price snapshot at generation time
            $table->decimal('estimated_total', 12, 2);
            $table->unsignedInteger('actual_qty')->nullable();
            $table->decimal('actual_total', 12, 2)->nullable();
            $table->string('notes', 1000)->nullable();
            $table->foreignId('created_by')->constrained('users');
            $table->timestamp('placed_at', 3)->nullable();
            $table->timestamp('confirmed_at', 3)->nullable();
            $table->timestamp('delivered_at', 3)->nullable();
            $table->timestamps(3);

            // Prevents duplicate order generation for the same date/restaurant/version.
            $table->unique(['order_date', 'restaurant_id', 'version']);
            $table->index(['order_date', 'status']);
            $table->index('restaurant_id');
        });

        DB::statement('ALTER TABLE orders ADD row_version rowversion');
        DB::statement("ALTER TABLE orders ADD CONSTRAINT ck_orders_status CHECK (status IN ('prepared','placed','confirmed','delivered','cancelled'))");

        Schema::create('order_status_history', function (Blueprint $table) {
            $table->id();
            $table->foreignId('order_id')->constrained('orders');
            $table->string('from_status', 20)->nullable();
            $table->string('to_status', 20);
            $table->foreignId('actor_id')->constrained('users');
            $table->string('note', 500)->nullable();
            $table->timestamp('created_at', 3);
            $table->index('order_id');
        });

        Schema::create('order_adjustments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('order_id')->constrained('orders');
            $table->foreignId('user_id')->constrained('users');
            $table->date('meal_date');
            $table->integer('delta_qty');                            // +1 / -1
            $table->string('reason', 500)->nullable();
            $table->foreignId('created_by')->constrained('users');
            $table->timestamp('resolved_at', 3)->nullable();
            $table->timestamp('created_at', 3);
            $table->index('order_id');
            $table->index('user_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('order_adjustments');
        Schema::dropIfExists('order_status_history');
        Schema::dropIfExists('orders');
    }
};
