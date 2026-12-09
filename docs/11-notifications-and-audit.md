# 11 - Phase 10: Notifications, cut-off reminders and the audit log

Status: built and tested. Real-browser check NOT run (port 8000 held by the running dev backend).

## 1. What was added

| Area | What |
|---|---|
| `GET /api/v1/notifications`, `/unread-count`, `POST /{id}/read`, `/read-all` | A person's OWN notifications (any signed-in active account) |
| `php artisan lunch:send-reminders` | "Choose your lunch" reminders before the cut-off (scheduled every minute) |
| `php artisan notifications:purge` | Deletes read notifications older than the keep period (scheduled nightly at 03:00) |
| `GET /api/v1/admin/audit`, `/options`, `/export` | The audit log, read-only, with filters and an Excel export. Permission `audit.view` |
| Pages | Notifications (with an unread badge in the menu) and Audit log |
| Settings | `notify.reminders_enabled`, `notify.reminder_minutes_before_cutoff` (now editable), `notify.keep_read_days` (90), `audit.export_max_rows` (20000) |

## 2. Notifications

- Created by: an approval or re-activation ("Your account was approved / activated again"); a manager or admin adding or cancelling someone's lunch (with who and the reason); and the cut-off reminder.
- Not created: a person's own change (the screen already confirms it), a repeat that changes nothing, a rejection or deactivation (those people can never sign in to read it).
- Privacy: every query is limited to the signed-in person. Someone else's id is "not found"; marking read is idempotent and keeps the first read time.
- The menu badge refreshes every minute and straight after reading; a failed count never breaks a page.
- Wording is plain and says lunch, e.g. "Choose your lunch for Mon 30 Nov. Choices close at 10:30 AM (Asia/Dhaka). You have not chosen a lunch for this day yet."

## 3. Reminders

For every day whose cut-off falls in the next N minutes (N = `notify.reminder_minutes_before_cutoff`, default 30), each ACTIVE person who may choose lunches and has NOT selected that day gets one reminder. A cancelled lunch counts as not chosen. Skipped: weekends, holidays, closed days, days not open for choosing, and the cut-off moment itself. Running again never sends a second one for the same person and day (checked in the database), so a missed or repeated run is harmless. Works with a cut-off set days before the lunch day. An Admin can switch reminders off or change the lead time without a deployment.

**The scheduler must be running:** `php artisan schedule:work` in a terminal (development) or one cron entry that runs `php artisan schedule:run` every minute (production). Without it no reminders are sent and old notifications are not purged.

## 4. Audit log

- Read-only: there is no route that changes or deletes an entry (PUT/PATCH/DELETE/POST all refused), and the table has a database trigger that refuses UPDATE and DELETE.
- Filters: dates (office days, not UTC days), what happened, who did it (source), the person's name (wildcards are literal). Newest first, paged. Each entry shows who, what, about whom, a key detail, and expands to the code, IP address and the raw before/after. Secrets were redacted when written ("[redacted]").
- Excel export with the applied filters, timezone, who made it and when, one row per entry; refused with advice above `audit.export_max_rows`.
- The dashboard's recent activity now uses the same readable names (shared `AuditPresenter`, including the restaurant, price and order actions).

## 5. Tests

Backend: `AuditLogTest` (12), `NotificationTest` (13), `ReminderTest` (11) plus 3 audit routes in the permission matrix: full suite **626 passed**. Frontend: `notifications-audit.test.tsx` (19, with axe on both pages): full suite **351 passed**, `npm run a11y` 112 passed, build OK. The database's own UPDATE/DELETE refusal cannot be asserted inside the test transaction (it dooms it), so the tests check the trigger exists and the API refuses.

## 6. Not done / open

- No real-browser check; the scheduler was not run for real (the command was run once by hand and sent 0 because it was not near a cut-off).
- Email/SMS and push are out of scope (docs/01: optional later).
- Still open: where to `git init`; docs/01 Q4/5/7/8.
