# Phase 4 (backend part) — Full schema migrations, authentication and approval workflow

Status: backend DONE and tested. **The Phase 4 frontend screens are NOT built yet** (see section 9).

## 1. One command builds everything
```
cd backend
copy .env.example .env      (then set DB_* for the target SQL Server)
php artisan key:generate
php artisan migrate
```
`migrate` alone creates all tables, constraints, indexes, the audit trigger, and installs the reference data the app cannot run without (19 permissions, 3 roles with their permissions, 16 default settings). The reference-data step never overwrites rows an Admin already edited, so re-running or upgrading is safe.
First Admin (no default admin exists, no password in code): `php artisan admin:create` (asks for the password at a hidden prompt; refuses to run non-interactively).

## 2. Tables created (25 = 18 designed + Laravel infrastructure)
Designed (docs/02): roles, permissions, role_permissions, departments, users, password_reset_tokens, sessions, settings, calendar_days, restaurants, meal_prices, meal_selections, meal_selection_events, orders, order_status_history, order_adjustments, notifications, audit_logs.
Laravel: cache, cache_locks, jobs, job_batches, failed_jobs, personal_access_tokens (only for the token fallback), migrations.
Database-level rules (all verified by tests): CHECK constraints on every status/source column; unique email and employee code; unique (user_id, meal_date); unique (order_date, restaurant_id, version); filtered unique index allowing one default restaurant; unique global price per date; `rowversion` on meal_selections and orders; covering index for daily counts; all foreign keys are NO ACTION (a user with meal history cannot be hard-deleted); `audit_logs` has an INSTEAD OF UPDATE/DELETE trigger that always throws.
Migrations are reversible (`migrate:rollback` + `migrate` tested).

## 3. API contract for the React app (all under `/api/v1`, JSON)
Cookie auth: call `GET /sanctum/csrf-cookie` first, then send credentials (`withCredentials`) and the `X-XSRF-TOKEN` header on every POST/PUT. Requests must come from the configured frontend origin.
Envelope: success `{data, meta?}`; error `{error:{code,message,details?,request_id}}`.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /departments | public | active departments for the register form |
| POST | /auth/register | public, throttled | body: name, employee_code, email, phone?, department_id?, password, password_confirmation. 201 `{status:"pending"}`. Always Pending Employee; role/status in the body are ignored |
| POST | /auth/login | public, throttled | email, password. 200 user + `permissions[]`; 401 `invalid_credentials`; 403 `account_not_active` (identical for pending/rejected/inactive) |
| POST | /auth/logout | logged in | 204 |
| GET | /auth/me | logged in | user + role + permissions |
| PUT | /auth/profile | logged in | name, phone only |
| PUT | /auth/password | logged in | current_password, password, password_confirmation; other sessions are signed out |
| POST | /auth/forgot-password | public, throttled | always 202 with the same text |
| POST | /auth/reset-password | public, throttled | token, email, password(+confirmation); 422 `invalid_reset_token` |
| GET | /admin/roles | `user.view` | for forms |
| GET | /admin/users | `user.view` | filters: status, department_id, role_id, q; sort (name,email,employee_code,status,created_at) + direction; page, per_page. Pending queue = `?status=pending` |
| GET | /admin/users/{id} | `user.view` | detail incl. who changed the status and why |
| POST | /admin/users | `user.create` | name, employee_code, email, phone?, department_id?, role_id, status? (active/pending), password? (omit = emailed set-password link) |
| POST | /admin/users/{id}/activate | `user.approve` | optional `reason`; from pending/rejected/inactive |
| POST | /admin/users/{id}/reject | `user.approve` | from pending only |
| POST | /admin/users/{id}/deactivate | `user.deactivate` | from active only |
Other codes the client should handle: 401 `unauthenticated`, 403 `forbidden`, 403 `account_not_active` (a live session of a user who was deactivated; send them to login), 409 `invalid_status_transition` / `cannot_deactivate_self` / `last_admin`, 422 `validation_failed`, 429 `too_many_requests` (+`Retry-After`).

## 4. Security behaviour
- Only `active` accounts authenticate. `active.user` middleware re-reads the status from the database on every protected request, so deactivation takes effect immediately; deactivation/rejection also deletes the user's session rows and reset tokens.
- Mass assignment: `User::$fillable = [name, phone]`; role, status, password, registered_via and status_* are set only by AccountService.
- Wrong password and unknown email give the same answer, and a hash check always runs (timing). Non-active accounts get one identical message that names no status.
- Password reset: tokens expire (setting `auth.reset_token_minutes`), are stored hashed, work once, only for active accounts, and sign out every device.
- Rate limits (settings `ratelimit.*`, per minute): register 5/IP, login 5/email+IP, password reset 5/IP.
- Approval/rejection/deactivation run in one transaction with a row lock and write an audit row (actor, reason, before/after). The last active Admin and your own account cannot be deactivated.
- Deactivation cancels future "selected" meals (source `system`, one event per meal); past meals and all rows are kept.
- Admin-editable (no redeploy): rate limits, password minimum length, reset-link lifetime, pagination sizes (plus every Phase 1 setting). Permission-to-role mapping is data in `role_permissions`.

## 5. Tests (exact results)
- `php artisan test` -> **96 passed (360 assertions)**, ~10 s, SQL Server `OfficeMeal_test`, run on a freshly migrated database.
- The 8 required security tests: pending / rejected / inactive cannot log in; active can; employee gets 403 on every admin endpoint; public registration cannot create an Admin or set status; a deactivated user's existing session is rejected on the next request; duplicate registration (validator and database race) is handled safely.
- Also covered: schema/constraints/trigger existence, reference data, migration reversibility, password reset (single-use, expiry, enumeration), profile over-posting, filtering/search/pagination, rate limits.
- Real HTTP smoke test (`php artisan serve`, cookie jar, CSRF, DB `OfficeMeal_test`): 16/16 steps OK: register, duplicate, pending login blocked, admin login, pending queue, activate, employee login, employee blocked from admin API (403), deactivate, old session rejected (401), login blocked (403), logout, `/me` 401.
- Audit trigger checked directly in SQL Server (insert OK, UPDATE rejected with the trigger message, rolled back).

## 6. Incident during verification (recorded for honesty)
Leftover `artisan serve` child processes from earlier runs kept port 8000 and pointed at `OfficeMeal_dev`, so the first smoke runs wrote one test user into the dev database. I found it by the "email already taken" result, stopped all those servers, rebuilt `OfficeMeal_dev` with `migrate:fresh` (it held only that smoke user and one audit row) and re-ran the smoke test against `OfficeMeal_test`. Dev is empty (0 users).

## 7. Deviations / decisions
- The first-Admin CLI (planned for Phase 5) was built now because nobody could approve anyone without it.
- Reference data is installed by a migration (not only a seeder) so `migrate` alone gives a working system.
- Holiday data is NOT seeded: Bangladesh government holidays (especially the Islamic-calendar ones) change every year and I will not invent dates. Admin enters them (Phase 10 settings screen); the table and rules exist.
- Approval/rejection notifications to the user are Phase 10 (notifications), not sent yet.

## 8. Known limitations
- `SESSION_SECURE_COOKIE`, `SESSION_DOMAIN` and HTTPS are production settings, to be set in Phase 13.
- Email goes to the `log` mailer in development; a real mail server is a Phase 10/13 decision.
- Frontend origin is `http://localhost:5173` in `.env`; production origin/domain is unknown.
- `admin:create` was verified only for registration and its non-interactive refusal, not typed through an interactive prompt.

## 9. Remaining for Phase 4 (frontend) and next step
Not built yet: React project (Vite/TypeScript/Tailwind with the Midnight Fern palette), login page, self-registration page, pending-approval confirmation, pending-user queue with detail view and Activate/Reject (with confirmation and optional reason), admin-created employee form, status badges and account list. Accessibility (WCAG 2.2 AA) applies from the first component.
Recommended next: build that frontend as the second half of Phase 4, using the contract in section 3; then Phase 5 (role/permission matrix tests and employee administration).
