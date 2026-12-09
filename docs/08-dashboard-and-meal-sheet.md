# 08 - Phase 7: Admin dashboard and daily meal sheet

Status: built and tested. Real-browser check NOT run (see section 6).

## 1. What was added

| Area | What |
|---|---|
| `GET /api/v1/meals/dashboard` | Manager/Admin overview (permission `meal.view_all`) |
| `GET /api/v1/meals/sheet/export` | Whole sheet, unpaged. JSON by default, `format=xlsx` for an Excel download (permission `meal.view_all`) |
| Home page | Dashboard for anyone with `meal.view_all` |
| Meal sheet page | "Export to Excel" button (exports the month/day and filters currently shown) |
| Settings page | New fields: export limit, dashboard activity length, dashboard look-ahead |

## 2. Dashboard rules

- Every figure is computed in SQL on **office-timezone** dates (not UTC, not the browser's clock).
- Only `selected` meals are counted. "Not selected" is never a meal and is never called an absence.
- Cards: active employees, meals today, meals tomorrow (with weekend/holiday reason instead of a misleading 0), meals this month (history of deactivated people stays in the month total), pending registrations, "Not selected yet".
- "Not selected yet" = active employees with no selected meal on the relevant day. The relevant day is today if there is a meal service, otherwise the next service day within `dashboard.lookahead_days`. It links to the day view of the sheet.
- Pending registrations need `user.view`; recent activity needs `audit.view`. Without the permission the server sends `null` and the card is not drawn.
- Recent activity lists administrative actions only (sources admin/manager/system, not employees' own sign-ups), newest first, readable labels and names, no raw before/after values, no contact data.
- Query count is constant (does not grow with the number of employees).

## 3. Export rules

- Same people, same filters, same range cap and same permission as the on-screen sheet. A deactivated person appears only if they have a selected meal in the range.
- Capped by `meal.export_max_employees` (default 2000): over the limit returns 422 `export_too_large` with advice to narrow it.
- Excel (.xlsx, one sheet "Meal sheet"): 6 metadata rows (title, range, timezone, generated at/by, note), a blank row, a header row (Employee ID, Name, Department, Status, <dates>, Total) with frozen header and first four columns, then 1 / empty cell per day (real numbers, so Excel can sum them) and a bold totals row. Filename `meal-sheet_{from}_to_{to}.xlsx`, `Cache-Control: no-store`. Built by `App\Support\XlsxWriter` (ZipArchive, no extra library).
- **Formula safety:** text is stored as a text cell, never as a formula, so a name like `=1+1` stays plain text and is not altered. Characters XML forbids are dropped so Excel never reports a damaged file. CSV is no longer offered.

## 4. New admin-editable settings (migration `2026_11_26_120001`)

`meal.export_max_employees` (2000, 1..20000), `dashboard.recent_activity_limit` (10, 1..50), `dashboard.lookahead_days` (14, 1..60). The migration only inserts missing rows and never overwrites an Admin's value. Already applied to `OfficeMeal_dev`.

## 5. Tests

- Backend: `DashboardTest` (19) and `SheetExportTest` (13, reads the .xlsx back by unzipping it); the permission matrix now lists both new routes. Full suite: **403 passed**.
- Frontend: `dashboard.test.tsx` (12, includes an axe check). Full suite **290 passed**, `npm run a11y` 112 passed, `npm run build` OK.
- Accessibility: stat cards are plain text with real headings/lists; the export button has an accessible name; errors use the shared alert with a retry.

## 6. Not done / open

- Real-browser E2E of the dashboard and export was skipped: port 8000 was occupied by the running dev backend, and the safety rule is not to touch it. To check it by hand, sign in as a manager and open Home and Meal sheet, then press Export to Excel.
- Decisions still open from earlier: where to `git init`; confirmation of docs/01 Q4/5/7/8 (defaults in use).
