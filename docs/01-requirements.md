# Office Meal Management System — Phase 1: Requirements (SRS)

Status: DRAFT v2 (owner answers on Q2, Q3, Q6 applied) for approval. No code is written in this phase.
Confirmed inputs from the owner:
- Office timezone: `Asia/Dhaka` (UTC+6, no DST).
- Weekend: Friday and Saturday.
- Holidays: Bangladesh government holidays, maintained as editable data.
- Weekend/holiday meals: not selectable by default; Admin can enable a specific day (see Q1 to confirm wording).
- Cut-off: same day as the meal, default 10:30 AM Asia/Dhaka. Admin-configurable.
- Booking horizon: default 1 month ahead. Admin-configurable.
- On deactivation, the employee's future Selected meals are auto-cancelled.
- **Nothing is hardcoded:** every business value (timezone, weekend days, holidays, cut-off, horizon, opening window, prices, restaurants, departments, status labels, rate limits, reminder lead time) lives in settings/tables managed by Admin. Code holds only the defaults used to seed first-run settings.

## 1. Actors and permissions

| Actor | Description | Can do |
|---|---|---|
| Guest | Not logged in | Register, log in, request password reset |
| Pending Employee | Registered, not approved (also Rejected / Inactive) | Nothing protected. Cannot log in. Sees a generic message only |
| Active Employee | Approved account | Own profile, own meal calendar, own history, own notifications |
| Meal Manager | Operational role | Daily counts, deadline/override, order summaries, operational reports, manual selection on behalf (all with audit) |
| Admin | Full control | Everything a Meal Manager can, plus user lifecycle, roles, departments, settings, holidays, restaurants, prices, audit log |

Account statuses: `Pending`, `Active`, `Rejected`, `Inactive` (deactivated). Only `Active` can authenticate or use protected APIs.

## 2. User journeys

**J1 Self-registration.** Guest submits name, employee ID, email, department (optional), password -> account created as `Pending` with role Employee (role is never taken from the request) -> confirmation page "Awaiting admin approval".
**J2 Admin-created employee.** Admin fills the form (incl. role, department) -> account created `Active` (or Pending if Admin chooses) -> employee gets a set-password link.
**J3 Approval lifecycle.** Admin opens pending queue -> views details -> Activate / Reject (optional reason). Active users can be Deactivated (optional reason). Each action records actor, time, reason. Deactivated users can be reactivated.
**J4 Login / logout / reset.** Login only if Active. Logout invalidates session. Password reset via expiring single-use token; response never reveals whether the email exists.
**J5 Single/bulk selection.** Employee opens month calendar -> toggles one day, or selects many days -> confirms bulk action -> each date becomes Selected / Not Selected.
**J6 Change/cancel before cut-off.** Employee toggles a Selected day back to Not Selected while the day is open.
**J7 Override after cut-off.** Admin/Manager picks employee + date, enters mandatory reason -> change saved with audit entry (actor, reason, before/after, source=override).
**J8 Daily count and order.** Manager views today/tomorrow count (from Selected only) -> generates restaurant order summary for a date -> status moves through the order workflow.
**J9 Monthly reports/exports.** Manager/Admin filters by date range, department, employee, restaurant -> views and exports Excel/PDF.

## 3. Functional requirements

IDs: AUTH, USR, CAL, SEL, DSH, ORD, RPT, SET, NOT, AUD.

**Authentication & registration**
- AUTH-01 Self-registration creates Pending Employee only.
- AUTH-02 Pending/Rejected/Inactive users cannot log in; message is generic.
- AUTH-03 Protected APIs re-check Active status on every request (a deactivated user's existing session/token stops working immediately).
- AUTH-04 Unique email and employee ID, enforced by DB constraint, safe under concurrent requests.
- AUTH-05 Rate limiting on register, login, password reset.
- AUTH-06 Password reset token: expiring, single-use, non-enumerating.
- AUTH-07 Profile edit and password change for own account.

**Users & roles**
- USR-01 Admin creates/edits/views employees; assigns department and role.
- USR-02 Admin activates, rejects, deactivates with optional reason.
- USR-03 Search, filter by status/department/role, sort, paginate.
- USR-04 Employees cannot see or edit others' data.
- USR-05 Deactivation never deletes meal history.
- USR-06 First Admin is provisioned by a CLI command, never a hardcoded password.

**Calendar & selection**
- CAL-01 Month calendar shows each day as Selected / Not Selected / Locked / Holiday / Weekend.
- CAL-02 Default is Not Selected; absence of a row is never counted as a meal.
- SEL-01 Create/update/cancel own selection per date. One selection per employee per date.
- SEL-02 Bulk select multiple dates with confirmation; per-date result reported (partial failures listed).
- SEL-03 Past dates and dates beyond the booking horizon are rejected.
- SEL-04 Weekends/holidays rejected unless Admin has enabled that date.
- SEL-05 After the configured cut-off (default: meal day 10:30 AM office time), employee changes rejected; Admin/Manager override requires a reason and is audited.
- SEL-06 Cut-off evaluated with server time in office timezone, never browser time.
- SEL-07 Repeating the same request is idempotent (same result, no duplicate).

**Dashboard & meal sheet**
- DSH-01 Cards: active employees, today, tomorrow, month total, pending registrations, "not selected" count, recent admin activity.
- DSH-02 Meal sheet: employee rows x date columns, totals per day and per employee, department filter, search, pagination.
- DSH-03 Totals computed server-side.
- DSH-04 Manager/Admin can set a selection on behalf of an employee (audited).

**Restaurant orders**
- ORD-01 Admin manages restaurants (name, contact, address, status, notes).
- ORD-02 Meal price with effective dates (history kept).
- ORD-03 Generate daily order from Selected meals; duplicate generation for same date/restaurant/version prevented.
- ORD-04 Status machine: Prepared -> Placed -> Confirmed -> Delivered; Cancelled allowed from non-final states.
- ORD-05 Estimated vs actual quantity/cost stored separately.
- ORD-06 Selection change after order Placed: warning plus adjustment record; order never silently rewritten.
- ORD-07 Printable/copyable restaurant-friendly summary.

**Reports**
- RPT-01 Daily, weekly, monthly summary; employee history; department count; restaurant order history; estimated vs actual; monthly cost; audit report.
- RPT-02 Filters: date range, employee, department, restaurant, order status.
- RPT-03 Excel and PDF export with applied filters and generation metadata, same permission scope as screen.
- RPT-04 Spreadsheet formula-injection protection.

**Settings, notifications, audit**
- SET-01 Admin-editable settings (stored in DB, not code): office name, timezone, weekend days, holidays, selection opening window, cut-off rule (day offset + time), booking horizon (value + unit), default restaurant, price, reminder lead time. Changes are audited and take effect without redeploy. Changing cut-off/horizon never rewrites past selections.
- SET-02 Holiday calendar pre-loaded with Bangladesh government holidays and editable by Admin each year (Islamic-calendar holidays shift yearly; they must be confirmed by Admin, not auto-assumed).
- SET-03 Admin can enable meals on a specific weekend/holiday date.
- NOT-01 In-app notifications with unread count; reminders before cut-off; approval/rejection notices; selection confirmation. Email/SMS optional later.
- AUD-01 Audit log records actor, action, entity, time, source (employee/admin/system), before/after. Append-only; secrets redacted.

## 4. Non-functional requirements

- **Security:** server-side authorization on every endpoint; hashed passwords; HTTPS; CSRF/CORS configured; mass-assignment protection; no secrets in repo.
- **Performance:** calendar and meal sheet respond < 1 s for 500 employees (target, to be confirmed); aggregates done in SQL with indexes.
- **Accessibility:** WCAG 2.2 AA; keyboard-operable calendar; status not conveyed by color alone.
- **Responsive:** desktop-first admin, mobile-friendly employee screens.
- **Auditability:** all privileged actions logged immutably.
- **Reliability:** transactions for state changes; unique constraints against duplicates.
- **Backup/recovery:** full + differential + log backups, tested restore (detailed in Phase 13).
- **Time:** timestamps stored in UTC; dates and cut-off interpreted in `Asia/Dhaka`.

## 5. Business rules and edge cases

| Case | Rule |
|---|---|
| Duplicate email/employee ID | Rejected with validation error; no second row; race handled by unique index |
| Inactive account login | Generic failure, no account details revealed |
| Deactivated after selecting meals | History kept. Future Selected meals are auto-cancelled (audited, source=system); past meals remain in reports |
| Weekend/holiday | Locked by default; Admin can enable a date |
| Timezone/DST | Bangladesh has no DST currently; implementation still uses timezone-aware logic, not fixed offsets |
| Past date | Rejected for employees; Admin override allowed only with reason (Q7) |
| Duplicate selection request | Idempotent, one row |
| Concurrent employee + admin edit | Last write wins only through a single transaction with row/version check; both audited |
| Change after order finalized | Blocked for employees; Admin adjustment creates an adjustment record, order untouched |
| No selection by cut-off | Counts as Not Selected, no meal; never treated as confirmed absence |

## 6. Acceptance criteria (samples; full matrix below)

API: `POST /api/v1/auth/register` returns 201 with status Pending; sending `role=admin` is ignored. `POST /api/v1/auth/login` for Pending returns 403/422 generic message. Selection after cut-off returns 422 `selection_locked` for Employee, 200 for Manager with reason.
UI: Calendar day shows text label plus icon for each state; bulk action shows a confirmation dialog listing the dates.

## 7. Unresolved questions (not assumed)

- Q1 (treated as confirmed unless you object) Wording check: "weekend and holiday te meal set kora jabe bt admin chaile on kore dite parbe" — I read this as *blocked by default, Admin can enable per day*. Confirm.
- ~~Q2~~ RESOLVED: same day 10:30 AM, configurable by Admin.
- ~~Q3~~ RESOLVED: default 1 month ahead, configurable by Admin.
- Q4 Selection opening window: can employees select any time before cut-off, or only from a certain day?
- Q5 Meal types: lunch only for MVP? (Suggested: yes.)
- ~~Q6~~ RESOLVED: yes, auto-cancelled.
- Q7 Can Admin override a past date, or only today/future?
- Q8 One restaurant per day, or several? (Suggested for MVP: one default restaurant per order.)
- Q9 Is meal cost paid by the office entirely (tracking only), or deducted from employees? (Payments are out of MVP.)
- Q10 Employee ID format and whether department is mandatory at registration.
- Q11 Should registration be restricted to the office email domain?
- Q12 Language: English UI only, or Bangla as well?
- Q13 Expected number of employees (for performance targets).

## 8. Traceability matrix (excerpt)

| Req | Role | Screen / API | Acceptance test |
|---|---|---|---|
| AUTH-01 | Guest | Register page / `POST /auth/register` | Registration creates Pending; role field ignored |
| AUTH-02/03 | Pending/Inactive | Login / `POST /auth/login`, any protected API | Pending login fails; deactivated token rejected |
| USR-02 | Admin | Pending queue / `POST /admin/users/{id}/activate` | Employee gets 403; Admin activates, user can log in |
| SEL-01/07 | Employee | Calendar / `PUT /meals/{date}` | Repeat request yields one row |
| SEL-02 | Employee | Bulk dialog / `POST /meals/bulk` | Partial failures returned per date |
| SEL-04 | Employee, Admin | Calendar / settings | Weekend rejected; enabled date accepted |
| SEL-05/06 | Employee, Manager | Calendar / override dialog | With cut-off 10:30, a 10:31 change by Employee gets 422; changing the setting to 11:00 allows it without a code change; Manager with reason 200 + audit row |
| CAL-02 | All | Dashboard / counts API | Not Selected never counted |
| DSH-03 | Manager | Dashboard / `GET /dashboard` | Totals equal sum of Selected rows |
| ORD-03 | Manager | Order page / `POST /orders` | Second generation for same key rejected |
| ORD-06 | Manager | Order detail | Post-placement change creates adjustment, order unchanged |
| RPT-03/04 | Manager/Admin | Reports / export endpoints | Export equals screen; `=cmd` cell escaped |
| AUD-01 | Admin | Audit page / `GET /admin/audit` | Entries cannot be edited or deleted via API |
