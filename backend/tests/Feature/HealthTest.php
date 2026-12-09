<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class HealthTest extends TestCase
{
    public function test_liveness_returns_ok_in_api_envelope(): void
    {
        $this->getJson('/api/v1/health')
            ->assertOk()
            ->assertExactJson(['data' => ['status' => 'ok']]);
    }

    public function test_readiness_checks_the_sql_server_connection(): void
    {
        $this->getJson('/api/v1/health/ready')
            ->assertOk()
            ->assertExactJson(['data' => ['status' => 'ready', 'checks' => ['database' => 'ok']]]);

        $this->assertSame('sqlsrv', DB::getDriverName(), 'Tests must run against SQL Server, not sqlite.');
        $this->assertSame('OfficeMeal_test', DB::getDatabaseName());
    }

    public function test_readiness_failure_returns_503_without_leaking_internals(): void
    {
        DB::shouldReceive('select')->andThrow(new \RuntimeException("Login failed for user 'secret' on host SQL01"));

        $response = $this->getJson('/api/v1/health/ready')->assertStatus(503);

        $response->assertJsonPath('error.code', 'service_unavailable');
        $body = $response->getContent();
        $this->assertStringNotContainsString('secret', $body);
        $this->assertStringNotContainsString('SQL01', $body);
        $this->assertStringNotContainsString('Login failed', $body);
    }
}
