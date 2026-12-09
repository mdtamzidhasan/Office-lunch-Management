# Phase 6 - Meal calendar, selection and cut-off rules (handoff report)

Status: DONE and tested. Backend 359 tests, frontend 256 tests (90 of them accessibility/contrast), a 19-step run in a real browser against the real stack, plus page-overflow probes at 1280 px and 500 px.

## 1. The rules (all decided by the SERVER from Admin-editable settings)
| Rule | How it works |
|---|---|
| Default | **Not Selected**. No row in `meal_selections` = no meal. Only `status = 'selected'` is ever counted. Cancelling keeps the row as `cancelled` (history). |
| One per day | UNIQUE(user_id, meal_date). A repeated request changes nothing (`changed:false`, no event). Two simultaneous first-time requests: the unique index stops one insert and a single retry applies it (tested). |
| Cut-off | Meal day at the configured time (default 10:30, `meal.cutoff_time`) in the office timezone (`office.timezone`, default Asia/Dhaka), optionally N days earlier (`meal.cutoff_day_offset`). Compared with the **server clock**. 10:29:59 = open, 10:30:00 = locked. DST-safe (timezone database; tested for New York). |
| Weekend / holiday | Weekend days from `calendar.weekend_days` (default Fri + Sat, ISO 5,6). A `calendar_days` row beats the weekend rule in both directions: Admin can open a weekend/holiday date, close a working day, or mark a holiday. |
| Past | Rejected for employees. Override of a past day is off unless the Admin switches on `meal.override_allow_past`, and still needs a reason. |
| Booking horizon | Default 1 month ahead (`meal.booking_horizon_value` + `_unit` day/week/month, month-end safe). Optional opening window (`meal.opening_window_days_before`). |
| After the cut-off | Only a holder of `meal.override` may change it, only with a **mandatory reason**; recorded as an event + audit row (`meal.override`, source admin/manager). An employee cannot bypass by anything they send (tested with `reason`, `override`, `force`, `now`, `user_id`...). |
| Override limits | Override never bypasses weekends/holidays/closed dates, the horizon or the opening window. Those are changed by the Admin in the calendar. |
| On behalf | Manager/Admin (`meal.manage_for_others`) set or cancel an employee's meal; audited (`meal.set_for_other`); after the cut-off it is an override (reason required); not for deactivated accounts. |
| Closing a day with meals | Making a date a holiday/closed when people already selected meals is **refused** (409 `date_has_selections`) until the Admin confirms cancelling them (`cancel_existing`); past days with meals can never be closed. Nothing is cancelled silently. |
| Deactivation | (Phase 4) future selected meals are cancelled, history kept. |

## 2. API (all under `/api/v1`, every route has `auth:sanctum` + `active.user` + `permission:`)
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /meals/calendar?month=YYYY-MM | meal.view_own | one entry per day: state, selected, reason/holiday name, cutoff_at, can_edit, can_override. Also the server `now` for the countdown. Always the caller's own data |
| PUT | /meals/{date} | meal.manage_own | body `selected` (+ optional `reason`). Idempotent |
| POST | /meals/bulk | meal.manage_own | `dates[]`, `selected`. 200 with a result per date + summary; valid dates are saved, invalid ones reported; de-duplicated; limit `meal.bulk_max_dates` |
| GET | /meals/sheet | meal.view_all | month or from/to (capped by `meal.sheet_max_days`), department, search, paging. Totals computed in SQL over everyone matching (not just the page); constant number of queries |
| PUT | /meals/users/{user}/{date} | meal.manage_for_others | set/cancel on behalf |
| GET/PUT | /admin/settings | settings.manage | the 11 meal/calendar/office settings, validated per key, audited, effective at once |
| GET | /admin/calendar/days?year= | calendar.manage | holidays and overrides with how many meals each holds |
| PUT/DELETE | /admin/calendar/days/{date} | calendar.manage | add/change/remove a special date |
| POST | /admin/calendar/fixed-holidays | calendar.manage | adds the fixed-date national days of a year (see 3) |
Error codes the client handles: `selection_locked`, `override_reason_required`, `date_in_past`, `date_unavailable` (reason weekend/holiday/closed), `beyond_booking_horizon`, `selection_not_open`, `employee_not_active`, `date_has_selections`, `history_locked`.

## 3. Holidays
Government holiday dates are **not** hardcoded. The Admin enters them on the Holidays screen. One explained button adds only the national days that fall on the same date every year: 21 Feb, 26 Mar, 14 Apr, 1 May, 16 Dec, 25 Dec. Festivals with moving dates (Eid, Buddha Purnima, Durga Puja, Ashura...) are never added by the program; the Admin enters them when the government announces them. The button never overwrites a date the Admin already set and skips (and reports) dates where meals are already selected.

## 4. Screens
- **My meals** (`/meals`, employee): month grid with arrow-key navigation (roving tabindex; Home/End = week; Page Up/Down = month; Enter/Space chooses). Each day says its state in words and icon (selected / not selected / locked / weekend / holiday name / past / not open yet). Panel with the cut-off, a countdown that follows the **server** clock, the number of meals selected and the booking limit. "Choose several days" mode: pick days, "Pick all open days", confirmation listing the dates, one bulk request, a result that names each day that failed and why. Override dialog (reason required) for those who may.
- **Meal sheet** (`/meals/sheet`, manager/admin): month grid or one-day list; employees down, dates across; per-day, per-employee and overall totals; weekend/holiday columns marked in words; department filter, search, paging; deactivated employees appear only if they have meals in the range and are labelled; click a cell to set a meal on someone's behalf (reason required after the cut-off). States are spoken ("..., meal selected. Remove meal"). States that "Not selected" is not a meal and not a confirmed absence.
- **Holidays** (`/admin/calendar`) and **Settings** (`/admin/settings`): add/edit/remove special dates with the explicit "cancel their meals?" confirmation; edit cut-off, offset, horizon, opening window, weekend days (tick boxes), timezone, override-past switch and limits, only the changed values are sent.

## 5. Tests (exact results)
- Backend `php artisan test` -> **359 passed (1809 assertions)** on SQL Server `OfficeMeal_test`. New: date rules incl. the exact cut-off boundary, UTC-vs-Dhaka midnight, month-end horizon, opening window, offset, DST; selection, idempotency, history rows/events; weekend/holiday/past/horizon; client-bypass attempts; override and on-behalf rules and audit; bulk partial failures, de-dup, limits; the sheet (only selected counted, totals over all matches, filters, inactive history, range cap, no private fields, **constant query count with 3 vs 43 employees**); calendar admin (consistency, no silent cancellation, history lock, audit); settings (every key's boundaries, unknown keys refused, audit, immediate effect); duplicate-insert race; the permission matrix extended to every meal and admin route (**the coverage test fails if any route is added without being listed**).
- Frontend `npm test` -> **256 passed**; `npm run a11y` -> **90 passed** (axe on every screen and state incl. bulk mode, open dialogs, errors; 35 contrast pairs incl. calendar cells); `tsc` clean; build OK (JS 110 kB gzip).
- **Real browser, 19/19 steps** (headless Edge over DevTools protocol; Vite -> Laravel -> SQL Server `OfficeMeal_test`, real server clock): Admin changes the cut-off in Settings; adds a holiday; adds the fixed national days; the employee sees the grid (7 headers, one tab stop, today marked, weekend/holiday in words); selects/cancels with the mouse; **real arrow/Enter key events**; picks three days and saves them in one request; bulk with a weekend and a holiday reports each failure; the server refuses a past day, a bypass attempt and an on-behalf call from an employee (422/403); Admin moves the cut-off and the day shows **Locked** while the **server refuses** the change; the manager overrides (reason mandatory); the sheet shows totals; one-day view; on-behalf change; mobile width fine. Audit rows written by the browser: `settings.changed` x2, `calendar.day_set`, `calendar.fixed_holidays_added`, `meal.override`, `meal.set_for_other`. Screenshots inspected.

## 6. Problems found and fixed while building
- **Page-wide sideways scroll (up to 814 px on a phone)** on every wide table: visually-hidden text inside cells escaped the scroll region. All scroll regions are now positioned (affects the Phase 4/5 lists too).
- Buttons announced "Nextmonth" (space lost inside hidden text) - fixed again in the new screens; the sheet's edit buttons now say the current state, not only the action.
- After "add meals for picked days" the cells stayed "Not selected" until the reload finished; the saved days now update at once.
- A save dialog kept the next dialog "busy" while the list reloaded (departments and holidays); fixed.
- Settings: an empty weekend list (no weekend) was wrongly rejected; fixed.
- The permission matrix coverage test caught the new routes missing from the matrix on first run (by design).

## 7. Decisions you may want to change (all are settings or one-line rules)
1. Booking opens at once (no opening window): `meal.opening_window_days_before` empty. (docs/01 Q4)
2. One meal type (lunch) and one restaurant per order (Q5, Q8).
3. Overrides on past dates are off (Q7); switch on in Settings if wanted.
4. Weeks start on Sunday in the calendar grid (the Bangladesh working week is Sun-Thu); fixed in the screen, not a setting yet.
5. A manager/admin is also an active person and appears in the sheet like anyone else.

## 8. Not done / limitations
- Orders and counts for the restaurant (Phase 8), reports/exports (Phase 9), notifications and reminders before the cut-off (Phase 10), a screen to view the audit log (Phase 10).
- The browser checks used headless Edge at 1280 px and 500 px; no real phone, screen reader, Firefox or Safari.
- The on-screen countdown refreshes every 15 s; the server is always the authority.
- `git init` decision still open.

## 9. Next
Phase 7 - Admin dashboard and the daily meal sheet (dashboard cards: active employees, today's/tomorrow's/month's selected meals, pending registrations, not-selected counts, recent admin activity; export-ready data endpoint). Much of the sheet already exists from this phase, so Phase 7 will be shorter.
