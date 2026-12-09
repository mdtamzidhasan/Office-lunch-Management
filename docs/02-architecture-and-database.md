# Phase 2 — Architecture and Database Design

Status: DRAFT for approval. Design only, no code or migrations yet.
Builds on `01-requirements.md` (v2). Target: Laravel REST API + React + Microsoft SQL Server 2019 (local dev DB: a **new** database, e.g. `OfficeMeal_dev`; the existing BCSHRS/HRPack/Membership databases are never touched).

## 1. Architecture

```
React SPA (Vite, TS)  --HTTPS/JSON-->  Laravel API (/api/v1)  --pdo_sqlsrv-->  SQL Server
```
- Only Laravel connects to SQL Server. React never does.
- Laravel version: latest supported release compatible with the installed PHP 8.2 (expected Laravel 12; verified at install in Phase 3).
- One API, versioned under `/api/v1`. Controllers are thin; business rules live in service classes (SelectionService, CutoffPolicy, OrderService, ...), so rules are unit-testable.

### 1.1 Authentication approach
**Recommendation: Laravel Sanctum cookie-based SPA authentication** (session cookie, CSRF token via `/sanctum/csrf-cookie`).
- Why: first-party React client; HttpOnly cookies are not readable by JavaScript (no token in localStorage to steal); logout and deactivation can destroy server-side sessions immediately.
- Requirement: React and API on the same registrable domain (e.g. `meal.office.local` and `api.meal.office.local`, or same host with `/api` proxy). If deployment ends up on unrelated domains, fall back to Sanctum personal access tokens with short expiry (decided in Phase 13 once infra is known).
- Session driver: `database` (so an Admin deactivation can delete that user's session rows).
- Every protected route uses middleware `auth:sanctum` + `active.user`. `active.user` re-reads `users.status` on each request, so a deactivated user's existing session stops working immediately (AUTH-03).

### 1.2 API conventions
- Base `/api/v1`. Breaking changes -> `/api/v2`.
- Success: `{ "data": ..., "meta": {...} }`. Lists add `meta: { page, per_page, total, last_page }` and `links`.
- Error: `{ "error": { "code": "selection_locked", "message": "...", "details": { "field": ["..."] }, "request_id": "..." } }`.
- Status codes: 200/201/204, 401 unauthenticated, 403 forbidden, 404, 409 conflict (concurrency/duplicate), 422 validation/business rule, 429 rate limit.
- Pagination: offset pagination (`page`, `per_page`, capped by a setting). Always with a deterministic `ORDER BY` (SQL Server `OFFSET ... FETCH` requires it).
- Validation: Laravel Form Requests. Authorization: Policies + permission checks (never the client).
- Request ID header (`X-Request-Id`) logged and returned.
- Filtering/sorting via whitelisted query params only.

### 1.3 Authorization (RBAC)
Dynamic as requested, with one honest boundary: *permissions* are the actions the code can perform (e.g. `meal.override`, `user.approve`), so they are a fixed catalogue seeded from code. *Roles* and the *role -> permission mapping* are data, editable by Admin. Built-in roles seeded: Admin, Meal Manager, Employee. The Admin role's permissions and the last active Admin cannot be removed (safety rule). Own-data rules (employee sees only own records) are enforced in policies, independent of permissions.

### 1.4 What is configuration vs. logic
Configuration (DB, Admin-editable, never hardcoded): everything listed in requirements section "Nothing is hardcoded". Logic (code): workflow state machines (account statuses, order statuses) because transitions are behaviour, not values. Status *labels* shown in the UI are still editable text.

## 2. Timezone strategy
- All timestamps are stored as `datetime2(3)` in **UTC** (Laravel `app.timezone = UTC`).
- Meal dates are stored as SQL `date` (office-local calendar date, no time part).
- The office timezone is a setting (`office.timezone`, default `Asia/Dhaka`). Cut-off for meal date D = D (+ configured day offset) at the configured local time, converted with the timezone database to UTC and compared with server `now()`. Browser clock is never used.
- Because timezone rules come from the tz database, a future DST change needs no code change.

## 3. Tables

Conventions: `bigint identity` primary keys (`id`), `created_at`/`updated_at datetime2(3)` on all tables unless stated, `nvarchar` for human text (Bangla-safe), FKs use **NO ACTION** (no cascade deletes anywhere on history; also avoids SQL Server "multiple cascade paths" errors), soft delete only where stated.

### 3.1 `roles`
Purpose: named roles. Columns: `id`, `name nvarchar(60)` UNIQUE, `label nvarchar(100)`, `is_system bit` (built-ins can't be deleted), timestamps. Index: unique(name).

### 3.2 `permissions`
Purpose: catalogue of code-defined actions. `id`, `key nvarchar(100)` UNIQUE (e.g. `meal.override`), `group nvarchar(60)`, `description nvarchar(255)`.

### 3.3 `role_permissions`
`role_id` FK, `permission_id` FK, PK(role_id, permission_id). Index on permission_id. Many-to-many.

### 3.4 `departments`
`id`, `name nvarchar(120)` UNIQUE, `code nvarchar(30)` NULL, `is_active bit default 1`, timestamps. Soft policy: deactivate, never delete if referenced.

### 3.5 `users` (employees)
Purpose: login + employee profile (single table for MVP).
| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| employee_code | nvarchar(50) | unique (see filtered-index note) |
| name | nvarchar(150) | |
| email | nvarchar(190) | unique, stored lowercase |
| phone | nvarchar(30) NULL | |
| password | nvarchar(255) | bcrypt/argon hash |
| role_id | bigint FK roles | set only server-side |
| department_id | bigint FK NULL | |
| status | varchar(20) | `pending|active|rejected|inactive`, CHECK constraint, default `pending` |
| status_reason | nvarchar(500) NULL | |
| status_changed_by | bigint FK users NULL | |
| status_changed_at | datetime2(3) NULL | |
| registered_via | varchar(20) | `self|admin` |
| last_login_at | datetime2(3) NULL | |
| remember_token | nvarchar(100) NULL | |
| deleted_at | datetime2(3) NULL | soft delete, rarely used |
Indexes: unique(email), unique(employee_code), index(status, department_id) for the pending queue and filters, index(role_id).
**SQL Server note:** a plain UNIQUE index allows only one NULL. Required-unique columns are NOT NULL, so no issue; any optional-unique column (e.g. phone if made unique later) must use a *filtered* unique index `WHERE col IS NOT NULL`.
Registration metadata (approval/rejection) lives in the `status_*` columns plus audit log, so no separate table is needed (justified simplification).

### 3.6 `password_reset_tokens`
`email` PK, `token` (hashed), `created_at`. Expiry from setting `auth.reset_token_minutes`. Single use: row deleted on success.

### 3.7 `sessions`
Laravel standard: `id`, `user_id` (indexed), `ip_address`, `user_agent`, `payload`, `last_activity` (indexed). Admin deactivation deletes by `user_id`.

### 3.8 `settings`
Purpose: all dynamic configuration. `key nvarchar(120)` PK/unique, `value nvarchar(max)` (JSON-encoded), `type varchar(20)` (`string|int|bool|time|json`), `group nvarchar(60)`, `label`, `description`, `updated_by` FK NULL, timestamps. Seeded keys (defaults only): `office.name`, `office.timezone=Asia/Dhaka`, `calendar.weekend_days=[5,6]` (Fri, Sat), `meal.cutoff_time=10:30`, `meal.cutoff_day_offset=0`, `meal.booking_horizon_value=1`, `meal.booking_horizon_unit=month`, `meal.opening_window`, `notify.reminder_minutes_before_cutoff`, `auth.reset_token_minutes`, `ratelimit.*`, `pagination.max_per_page`. Reads are cached; cache is flushed on update. Every update is audited.

### 3.9 `calendar_days`
Purpose: holidays and per-date overrides.
`id`, `date` (date) UNIQUE, `kind varchar(20)` (`holiday|workday_override|weekend_enabled`), `name nvarchar(150)` NULL, `meals_enabled bit` (Admin can turn meals ON for a weekend/holiday date, or OFF for a normal day), `source varchar(20)` (`seed|admin`), `created_by` FK NULL, timestamps.
Effective rule for a date: if a `calendar_days` row exists, its `meals_enabled` wins; else if date's weekday is in `calendar.weekend_days` -> off; else on. Bangladesh government holidays are seeded as editable rows; Islamic-calendar dates are flagged "tentative" and confirmed by Admin each year. Index: unique(date).

### 3.10 `restaurants`
`id`, `name nvarchar(150)`, `contact_person`, `phone`, `address nvarchar(300)`, `notes nvarchar(1000)`, `status varchar(20)` (`active|inactive`), `is_default bit`, timestamps. Filtered unique index on `is_default = 1` (only one default). Never deleted when referenced.

### 3.11 `meal_prices`
Price history. `id`, `restaurant_id` FK NULL (NULL = global default), `unit_price decimal(10,2)`, `effective_from date`, `effective_to date NULL`, `created_by` FK. Unique(restaurant_id, effective_from) (filtered pair for NULL restaurant: unique index on effective_from WHERE restaurant_id IS NULL). Lookup: latest row with `effective_from <= date`. Application prevents overlapping ranges inside a transaction.

### 3.12 `meal_selections`
Purpose: the core record. **Design decision:** store one row per employee per date *only once the employee has made a choice*, with a status column (`selected|cancelled`). Absence of a row = Not Selected (default, never counted). Keeping a `cancelled` row (instead of deleting) preserves history and makes concurrency simple. All counts use `status = 'selected'` only.
Columns: `id`, `user_id` FK users, `meal_date date`, `status varchar(20)`, `source varchar(20)` (`employee|admin|manager|system`), `changed_by` FK users, `override_reason nvarchar(500)` NULL, `row_version rowversion` (optimistic concurrency), `created_at`, `updated_at`.
Constraints/indexes: **UNIQUE(user_id, meal_date)** (prevents duplicates, makes upserts idempotent); index(meal_date, status) INCLUDE(user_id) for daily counts; index(user_id, meal_date) for calendar load. Phase 11 multi-meal-type would extend the key to (user_id, meal_date, meal_type_id).
Deactivation never deletes rows (no cascade). Future `selected` rows get status `cancelled`, source `system`.

### 3.13 `meal_selection_events`
Append-only change history for selections: `id`, `meal_selection_id` FK, `user_id`, `meal_date`, `from_status` NULL, `to_status`, `actor_id` FK, `source`, `reason` NULL, `created_at`. Index(meal_selection_id), index(meal_date). Answers "who changed a meal and was it an employee or an override".

### 3.14 `orders`
Daily restaurant order. `id`, `order_date date`, `restaurant_id` FK, `version int default 1`, `status varchar(20)` (`prepared|placed|confirmed|delivered|cancelled`), `estimated_qty int`, `unit_price decimal(10,2)` (snapshot), `estimated_total decimal(12,2)`, `actual_qty int NULL`, `actual_total decimal(12,2) NULL`, `notes`, `created_by` FK, `placed_at`, `confirmed_at`, `delivered_at` NULL, timestamps, `row_version rowversion`. **UNIQUE(order_date, restaurant_id, version)** prevents duplicate generation. Index(order_date, status).
Single office in MVP, so no `office_id`; adding it in Phase 11 is an additive migration.

### 3.15 `order_status_history`
`id`, `order_id` FK, `from_status`, `to_status`, `actor_id` FK, `note`, `created_at`. Append-only.

### 3.16 `order_adjustments`
Created when a selection changes after an order is `placed`: `id`, `order_id` FK, `user_id`, `meal_date`, `delta_qty int` (+1/-1), `reason`, `created_by` FK, `resolved_at NULL`, `created_at`. The order's own figures are never silently rewritten; managers see pending adjustments and correct actual quantity explicitly (audited).

### 3.17 `notifications`
`id`, `user_id` FK (indexed with `read_at`), `type varchar(60)`, `title nvarchar(200)`, `body nvarchar(1000)`, `data nvarchar(max)` JSON, `read_at NULL`, `created_at`. Index(user_id, read_at, created_at). Email/SMS are optional channels configured via env later.

### 3.18 `audit_logs`
Append-only. `id`, `occurred_at datetime2(3)`, `actor_id` FK NULL (NULL = system), `source varchar(20)` (`employee|admin|manager|system`), `action varchar(80)`, `entity_type varchar(60)`, `entity_id bigint NULL`, `before nvarchar(max)` JSON, `after nvarchar(max)` JSON, `ip_address`, `request_id`. Indexes: (entity_type, entity_id), (actor_id, occurred_at), (occurred_at). Immutability: the application DB login gets INSERT/SELECT only on this table, plus a trigger that rejects UPDATE/DELETE. Passwords, tokens and reset links are redacted before writing.

### 3.19 Laravel infrastructure tables
`jobs`, `failed_jobs`, `job_batches`, `cache`, `cache_locks`, `personal_access_tokens` (only if token fallback is chosen), `migrations`.

## 4. ERD

```mermaid
erDiagram
  roles ||--o{ users : has
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : in
  departments ||--o{ users : groups
  users ||--o{ meal_selections : makes
  meal_selections ||--o{ meal_selection_events : history
  users ||--o{ meal_selection_events : acts
  restaurants ||--o{ orders : receives
  restaurants ||--o{ meal_prices : priced
  orders ||--o{ order_status_history : tracks
  orders ||--o{ order_adjustments : adjusts
  users ||--o{ notifications : gets
  users ||--o{ audit_logs : acts
  users ||--o{ orders : creates
  users ||--o{ sessions : has
  settings }o--o| users : updated_by
  calendar_days }o--o| users : created_by
```

## 5. Migration dependency order
1 roles, permissions, role_permissions -> 2 departments -> 3 users (+ self FK) -> 4 password_reset_tokens, sessions -> 5 settings, calendar_days -> 6 restaurants, meal_prices -> 7 meal_selections, meal_selection_events -> 8 orders, order_status_history, order_adjustments -> 9 notifications -> 10 audit_logs (+ immutability trigger) -> 11 jobs/cache tables. Seeders (after migrations): permissions, roles + mappings, default settings, Bangladesh holiday calendar, then the CLI-provisioned first Admin.

## 6. Transaction boundaries
- Registration approve/reject/deactivate: one transaction = update user + delete sessions + cancel future selections + audit row.
- Single/bulk selection: bulk runs per-date inside one transaction per request with per-date results; a locked/invalid date is reported, valid dates commit (partial success is explicit in the response). Upsert uses the unique key; on a race the loser retries once, and `row_version` mismatch returns 409.
- Override: selection change + event + audit in one transaction.
- Order generation: count Selected rows, snapshot price, insert order under the unique key, all in one transaction (isolation `READ COMMITTED SNAPSHOT` advisable; verify DB option in Phase 3).
- Order status change: row_version check + history row.
- Settings update: update + cache flush + audit.

## 7. Data retention
- Meal selections, events, orders, adjustments, audit logs: retained indefinitely by default; retention period is a setting for later archival (no automatic purge in MVP).
- Users: never hard-deleted when they have history; deactivated instead. Rejected pending registrations may be purged by Admin after a configurable period (default off).
- Notifications: purge read items after a configurable number of days.
- Sessions/reset tokens: expire automatically.
- Backups: Phase 13.

## 8. SQL Server-specific points
- No cascade deletes (multiple-cascade-path restriction and history safety).
- Filtered unique indexes for optional-unique columns and single-default rows.
- `rowversion` for optimistic concurrency instead of manual counters.
- `OFFSET/FETCH` needs a stable `ORDER BY`.
- `nvarchar` for Bangla text; `datetime2(3)` rather than legacy `datetime`.
- CHECK constraints for statuses; avoid `nvarchar(max)` in indexed columns.
- Case-insensitive default collation: emails still lowercased on write.
- Verify in Phase 3: ODBC Driver 18 `TrustServerCertificate` setting for local dev, `READ_COMMITTED_SNAPSHOT`, Laravel's SQL Server grammar support for filtered indexes (may need raw SQL in migrations).

## 9. Decisions needing your approval
1. Sanctum **cookie** auth (same-domain deployment) as the default. OK?
2. Store a `cancelled` row instead of deleting a cancelled selection (keeps history). OK?
3. Single office, lunch only, one restaurant per order for MVP (schema extends later). OK?
4. Roles and role-permission mapping editable by Admin; the permission catalogue itself stays in code. OK?
5. Local database name `OfficeMeal_dev` on the local SQL Server instance, with a dedicated least-privilege login created by you or by me with your approval. OK?
