<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class ApiConventionsTest extends TestCase
{
    public function test_unknown_api_route_returns_404_error_envelope(): void
    {
        $this->getJson('/api/v1/does-not-exist')
            ->assertNotFound()
            ->assertJsonPath('error.code', 'not_found')
            ->assertJsonStructure(['error' => ['code', 'message', 'request_id']]);
    }

    public function test_unknown_api_route_returns_json_even_without_accept_header(): void
    {
        $response = $this->call('GET', '/api/v1/does-not-exist');

        $response->assertNotFound();
        $this->assertStringContainsString('application/json', $response->headers->get('Content-Type'));
    }

    public function test_wrong_method_returns_405_envelope(): void
    {
        $this->postJson('/api/v1/health')
            ->assertStatus(405)
            ->assertJsonPath('error.code', 'method_not_allowed');
    }

    public function test_validation_errors_use_the_422_envelope_with_field_details(): void
    {
        Route::post('/api/v1/_test/validate', fn () => request()->validate(['name' => 'required']));

        $this->postJson('/api/v1/_test/validate', [])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation_failed')
            ->assertJsonStructure(['error' => ['code', 'message', 'details' => ['name'], 'request_id']]);
    }

    public function test_protected_route_without_login_returns_401_envelope(): void
    {
        Route::get('/api/v1/_test/private', fn () => 'x')->middleware('auth:sanctum');

        $this->getJson('/api/v1/_test/private')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'unauthenticated');
    }

    public function test_unexpected_exception_returns_generic_500_without_internals(): void
    {
        Route::get('/api/v1/_test/boom', fn () => throw new \RuntimeException('database password is hunter2'));

        $response = $this->getJson('/api/v1/_test/boom')->assertStatus(500);

        $response->assertJsonPath('error.code', 'server_error');
        $this->assertStringNotContainsString('hunter2', $response->getContent());
        $this->assertStringNotContainsString('RuntimeException', $response->getContent());
    }

    public function test_every_response_carries_a_request_id_and_it_matches_the_error_body(): void
    {
        $response = $this->getJson('/api/v1/does-not-exist');

        $headerId = $response->headers->get('X-Request-Id');
        $this->assertNotEmpty($headerId);
        $this->assertSame($headerId, $response->json('error.request_id'));
    }

    public function test_a_safe_client_request_id_is_reused(): void
    {
        $this->getJson('/api/v1/health', ['X-Request-Id' => 'client-req-12345'])
            ->assertHeader('X-Request-Id', 'client-req-12345');
    }

    public function test_an_unsafe_client_request_id_is_replaced(): void
    {
        $response = $this->getJson('/api/v1/health', ['X-Request-Id' => "bad id\nwith newline"]);

        $this->assertNotSame("bad id\nwith newline", $response->headers->get('X-Request-Id'));
        $this->assertMatchesRegularExpression('/^[0-9a-f-]{36}$/', $response->headers->get('X-Request-Id'));
    }

    public function test_cors_allows_the_configured_frontend_origin_with_credentials(): void
    {
        $origin = config('cors.allowed_origins')[0];

        $this->call('OPTIONS', '/api/v1/health', [], [], [], [
            'HTTP_ORIGIN' => $origin,
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'GET',
        ])
            ->assertHeader('Access-Control-Allow-Origin', $origin)
            ->assertHeader('Access-Control-Allow-Credentials', 'true');
    }

    public function test_cors_does_not_allow_an_unknown_origin(): void
    {
        $response = $this->call('OPTIONS', '/api/v1/health', [], [], [], [
            'HTTP_ORIGIN' => 'https://evil.example',
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'GET',
        ]);

        $this->assertNotSame('https://evil.example', $response->headers->get('Access-Control-Allow-Origin'));
        $this->assertNotSame('*', $response->headers->get('Access-Control-Allow-Origin'));
    }
}
