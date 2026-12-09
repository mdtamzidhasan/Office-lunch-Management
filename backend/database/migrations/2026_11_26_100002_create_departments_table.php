<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** docs/02 section 3.4 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('departments', function (Blueprint $table) {
            $table->id();
            $table->string('name', 120)->unique();
            $table->string('code', 30)->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps(3);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('departments');
    }
};
