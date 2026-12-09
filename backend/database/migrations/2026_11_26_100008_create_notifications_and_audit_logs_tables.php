<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** docs/02 sections 3.17 and 3.18 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('notifications', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users');
            $table->string('type', 60);
            $table->string('title', 200);
            $table->string('body', 1000)->nullable();
            $table->text('data')->nullable();                        // JSON
            $table->timestamp('read_at', 3)->nullable();
            $table->timestamps(3);
            $table->index(['user_id', 'read_at', 'created_at']);
        });

        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id();
            $table->timestamp('occurred_at', 3);                     // set by the app in UTC
            $table->foreignId('actor_id')->nullable()->constrained('users'); // NULL = system
            $table->string('source', 20);
            $table->string('action', 80);
            $table->string('entity_type', 60);
            $table->unsignedBigInteger('entity_id')->nullable();
            $table->text('before')->nullable();                      // JSON, secrets redacted
            $table->text('after')->nullable();
            $table->string('ip_address', 45)->nullable();
            $table->string('request_id', 64)->nullable();

            $table->index(['entity_type', 'entity_id']);
            $table->index(['actor_id', 'occurred_at']);
            $table->index('occurred_at');
        });

        DB::statement("ALTER TABLE audit_logs ADD CONSTRAINT ck_audit_logs_source CHECK (source IN ('employee','admin','manager','system'))");

        // Append-only: any UPDATE or DELETE is rejected, whoever runs it.
        DB::unprepared(<<<'SQL'
CREATE TRIGGER trg_audit_logs_append_only ON audit_logs
INSTEAD OF UPDATE, DELETE
AS
BEGIN
    THROW 50001, 'audit_logs is append-only: UPDATE and DELETE are not allowed.', 1;
END
SQL);
    }

    public function down(): void
    {
        DB::unprepared('DROP TRIGGER IF EXISTS trg_audit_logs_append_only');
        Schema::dropIfExists('audit_logs');
        Schema::dropIfExists('notifications');
    }
};
