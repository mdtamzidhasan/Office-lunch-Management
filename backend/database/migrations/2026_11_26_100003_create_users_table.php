<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.5 and 3.6 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->string('employee_code', 50);
            $table->string('name', 150);
            $table->string('email', 190);
            $table->string('phone', 30)->nullable();
            $table->string('password', 255);
            $table->foreignId('role_id')->constrained('roles');
            $table->foreignId('department_id')->nullable()->constrained('departments');
            $table->string('status', 20)->default('pending');
            $table->string('status_reason', 500)->nullable();
            $table->unsignedBigInteger('status_changed_by')->nullable();
            $table->timestamp('status_changed_at', 3)->nullable();
            $table->string('registered_via', 20)->default('self');
            $table->timestamp('last_login_at', 3)->nullable();
            $table->rememberToken();
            $table->softDeletes('deleted_at', 3);
            $table->timestamps(3);

            $table->foreign('status_changed_by')->references('id')->on('users');
            $table->unique('email');
            $table->unique('employee_code');
            $table->index(['status', 'department_id']);
            $table->index('role_id');
            $table->index('department_id');
        });

        // Only an explicit status value is ever stored; a typo can never make an account "active".
        DB::statement("ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('pending','active','rejected','inactive'))");
        DB::statement("ALTER TABLE users ADD CONSTRAINT ck_users_registered_via CHECK (registered_via IN ('self','admin'))");

        Schema::create('password_reset_tokens', function (Blueprint $table) {
            $table->string('email', 190)->primary();
            $table->string('token', 255);
            $table->timestamp('created_at', 3)->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('password_reset_tokens');
        Schema::dropIfExists('users');
    }
};
