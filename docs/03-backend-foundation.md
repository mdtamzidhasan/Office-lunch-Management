# Phase 3 — Backend foundation and SQL Server connection (handoff report)

Status: DONE, awaiting review. No business modules were built.

## 1. Scope
Laravel API skeleton in `backend/`, SQL Server connection, `/api/v1` convention, response/error envelope, request correlation ID, health endpoints, CORS + Sanctum (cookie SPA) configuration, a database safety guard, logging, and a baseline test suite that runs against real SQL Server.

## 2. Versions
Laravel 12.74.0 · PHP 8.2.12 (XAMPP, ZTS) · Composer 2.10.3 · SQL Server 2019 (15.0.2000) · ODBC Driver 17/18 · pdo_sqlsrv 5.11.0-beta1 · Sanctum (installed via `install:api`).

## 3. Databases (local only)
| Database | Purpose |
|---|---|
| `OfficeMeal_dev` | development (created in this phase, `READ_COMMITTED_SNAPSHOT ON`) |
| `OfficeMeal_test` | automated tests (same settings) |

The existing `HRPack`, `Membership`, `BCSHRS_idp` (and `_test` copies) were not touched. Authentication is **Windows Authentication** (empty `DB_USERNAME`/`DB_PASSWORD`) because the local server is in Windows-only mode; changing it would be a server-wide change and was not done. A least-privilege SQL login belongs to Phase 13 (production).

## 4. Files created / changed (inside `backend/`)
- `app/Support/ApiResponse.php` — success/error envelope.
- `app/Http/Middleware/AssignRequestId.php` — `X-Request-Id` (client value reused only if it matches `^[A-Za-z0-9._-]{8,64}$`, otherwise a UUID; added to log context and response).
- `app/Http/Controllers/Api/V1/HealthController.php` — liveness and readiness.
- `app/Database/SqlServerCompatConnector.php` — see deviations.
- `app/Database/DatabaseSafetyGuard.php` + wiring in `app/Providers/AppServiceProvider.php`.
- `bootstrap/app.php` — `/api/v1` prefix, request-id middleware, `statefulApi()`, JSON error rendering.
- `routes/api.php`, `config/cors.php`, `config/database.php` (sqlsrv options + `safety` block), `.env.example`, `phpunit.xml`.
- Migrations: Laravel cache/jobs tables, Sanctum `personal_access_tokens` (only used if the token fallback from docs/02 is ever chosen), `sessions`.
- Tests: `tests/Feature/HealthTest.php`, `tests/Feature/ApiConventionsTest.php`, `tests/Unit/DatabaseSafetyGuardTest.php`.

## 5. API delivered
| Method | Path | Result |
|---|---|---|
| GET | `/api/v1/health` | `{"data":{"status":"ok"}}` |
| GET | `/api/v1/health/ready` | `{"data":{"status":"ready","checks":{"database":"ok"}}}`; on failure 503 `service_unavailable`, no host/db/driver text |
| GET | `/sanctum/csrf-cookie` | 204 + `XSRF-TOKEN` cookie; CORS allows the configured frontend origin with credentials |

Error envelope for every `/api/*` failure: `{"error":{"code","message","details"?,"request_id"}}` with codes `validation_failed` (422), `unauthenticated` (401), `forbidden` (403), `not_found` (404), `method_not_allowed` (405), `too_many_requests` (429), `service_unavailable` (503), `server_error` (500, generic text only).

## 6. Deviations and decisions (please review)
1. **`laravel/pint` removed** from dev dependencies. Its download failed repeatedly ("Permission denied" writing the zip, even after a Defender exclusion). It is only a code-style tool. It can be re-added later with `composer require --dev laravel/pint`.
2. **Custom SQL Server connector.** pdo_sqlsrv 5.11.0-beta1 rejects `PDO::ATTR_STRINGIFY_FETCHES` (any value) with `SQLSTATE[IMSSP] invalid attribute`, and Laravel always sends it. `SqlServerCompatConnector` drops that one option. Consequence: numeric columns arrive as strings, so models must cast ints/decimals/bools explicitly. Installing a stable pdo_sqlsrv would let this class be deleted.
3. **`DB_TRUST_SERVER_CERTIFICATE=1`** (the driver does not accept `yes`). Dev only; production must use a trusted certificate and `0`.
4. **Default `users` migration deleted** because it conflicts with the Phase 2 design (no `status`, `role_id`, etc.). The `users` table is created in Phase 4. A standalone `sessions` migration was added now because the CSRF-cookie endpoint needs it (it first returned 500: `Invalid object name 'sessions'`).
5. **Safety guard:** in `local`/`testing`, `migrate*`, `db:wipe`, `db:seed` refuse to run unless host is in `DB_SAFE_HOSTS` and the database name matches `DB_SAFE_NAME_PATTERN` (default `_dev` / `_test`). Both are env-configurable. Verified: a fake remote host is refused; unit test confirms `HRPack`, `Membership`, `BCSHRS_idp` are refused.
6. Logging switched to the `daily` channel (14 days, configurable). Sensitive-field redaction is scheduled for Phase 10 (audit/logging).

## 7. SQL Server prerequisites and connection test
1. SQL Server running (service `MSSQLSERVER`) and reachable on TCP 1433.
2. PHP extensions `sqlsrv` and `pdo_sqlsrv` enabled (check: `php -m`).
3. Microsoft ODBC Driver 17 or 18 installed.
4. Create the databases (once): `CREATE DATABASE OfficeMeal_dev; CREATE DATABASE OfficeMeal_test;` and `ALTER DATABASE ... SET READ_COMMITTED_SNAPSHOT ON`.
5. `cd backend`, `composer install`, copy `.env.example` to `.env`, `php artisan key:generate`.
6. Connection test (read-only): `php artisan db:show` must show database `OfficeMeal_dev`, host `localhost`.
7. `php artisan migrate`, then `php artisan test`.
8. Run the API: `php artisan serve`, then open `http://127.0.0.1:8000/api/v1/health/ready`.

## 8. Tests run and results
- `php artisan test` → **19 passed (58 assertions)**, ~1 s, against SQL Server `OfficeMeal_test`.
- `php artisan migrate --force` on `OfficeMeal_dev` → cache, jobs, personal_access_tokens, sessions created; 8 tables total including `migrations`.
- Manual HTTP smoke test with `php artisan serve`: `/api/v1/health` 200, `/api/v1/health/ready` 200 with `X-Request-Id`, `/sanctum/csrf-cookie` 204 with CORS headers.
- Guard check: `migrate` with `DB_HOST=sql-prod.example.invalid` → `RuntimeException` (refused).
- Not tested: browser-level cookie login (no login exists yet), HTTPS, production settings.

## 9. Known limitations / unresolved
- Windows Authentication only on this machine; no SQL login exists.
- pdo_sqlsrv is a beta build (see deviation 2).
- No rate limiter, auth routes or users yet (Phase 4).
- Cache and queue drivers are `database`; the queue worker is not run yet.

## 10. Recommended next phase
Phase 4 — Authentication and registration approval workflow (creates `roles`, `permissions`, `departments`, `users` per docs/02, then register/login/approval APIs and screens). Before it starts, please decide whether to run `git init` inside `OfficeMealManagement/` or keep using the parent BCSHRS-SQLServer repository.
