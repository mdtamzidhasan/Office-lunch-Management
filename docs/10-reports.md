# 10 - Phase 9: Lunch reports

Status: built and tested. Real-browser check NOT run (port 8000 held by the running dev backend).
Restaurant and cost reports are left out on purpose (the owner said restaurant work is not needed for now).

## 1. What was added

| Area | What |
|---|---|
| `GET /api/v1/reports/{summary,departments,employee}` | A report as one generic shape (columns, rows, totals, filters, stats). Permission `report.view` |
| `GET /api/v1/reports/export/{type}` | The same report as an Excel file. Permission `report.export` |
| `GET /api/v1/reports/options`, `/reports/employees?q=` | Today and limits for the form; employee search for the history report (`report.view`) |
| Page "Lunch reports" | Filters, table, Export to Excel, Print or save as PDF |
| Setting | `report.max_days` (default 366, 1..1096) |

## 2. The reports

1. **Lunch summary** by day, week (Monday to Sunday) or month. Per period: lunch service days, lunches, average per service day. Optional department. Days without service are shown and explained (weekend, holiday with its name, closed). Stats: people who had at least one lunch, busiest day. Partial weeks and months at the ends of the range are clipped and labelled.
2. **Lunches by department**: active employees now, people who had a lunch, lunches, average per person; "No department" and inactive departments are shown; an empty department is left out.
3. **Lunch history of one employee**: every service day as Lunch or "No choice made", who set it (employee, or manager/admin with name) and the reason; weekends only if a lunch exists. Works for deactivated people.

## 3. Rules

- Only `selected` lunches are counted. "No choice made" is never called an absence (a note says so on screen and in the file).
- History is complete: deactivated people's past lunches stay in every total.
- Dates are office-timezone calendar dates; the range must have both ends and be at most `report.max_days`.
- Screen, Excel and print are built from the same data, so they always agree. The Excel file has title, range, applied filters, timezone, generated at/by, a note, stats, a header row (frozen), the rows and a bold totals row; text is stored as text (no formulas), Bangla is kept.
- A role may hold `report.view` without `report.export`: it gets the screen and print but no Excel button and the server refuses the file (403).
- The number of queries does not grow with the range or the data (tested).

## 4. PDF

The PDF is the browser's own "Print, save as PDF" from the report page (sidebar and form hidden). This keeps Bangla names correct, which a server-side PDF without a font library could not. A branded server-made PDF can be added later if wanted.

## 5. Tests

Backend `tests/Feature/Reports/ReportTest.php` (22) plus the permission matrix (4 new routes): full suite **572 passed**. Frontend `reports.test.tsx` (14, with axe on the form and the report; it caught and fixed an invalid `<dl>` structure): full suite **332 passed**, `npm run a11y` 112 passed, build OK.

## 6. Not done / open

- No real-browser check; audit-log report and screen, notifications and reminders belong to Phase 10.
- Restaurant order history, estimated vs actual and monthly cost reports (RPT-01) are deferred with the restaurant work.
- Still open: where to `git init`; docs/01 Q4/5/7/8.
