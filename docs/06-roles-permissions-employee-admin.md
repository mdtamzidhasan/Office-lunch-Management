# Phase 5 - Roles, permissions and employee administration (handoff report)

Status: DONE and tested. Backend 205 tests, frontend 164 tests (66 of them accessibility/contrast), plus a 16-step run in a real browser against the real stack.

## 1. What was delivered
**Backend (`/api/v1/admin/...`, every route needs `auth:sanctum` + `active.user` + a `permission:` check)**
- Edit an employee: name, employee ID, email, phone, department, role (`PUT /admin/users/{id}`). Status is not editable here (activate/reject/deactivate keep their own audited flow). Only fields that really changed are written and audited; a role change gets a second, separate audit row.
- Departments: list with employee counts, add, rename, deactivate/activate. No delete (users and history refer to them).
- Roles and access: `GET /admin/access` (roles with their permissions + the permission catalogue) and `PUT /admin/roles/{id}/permissions` (set a role's permissions). The Admin role is locked.
- First-Admin CLI `php artisan admin:create` (built in Phase 4).
**Frontend**
- Edit employee page with role and department controls and a confirmation before a role change.
- Departments page, Roles and access page (checkbox matrix, change summary, confirmation).
- My profile page for everyone (name, phone, change password); header link.
- Navigation and route guards follow permissions (UI convenience only; the server is the gate).

## 2. The permission matrix
Permissions are a code catalogue (only code knows which actions exist); **which role holds which permission is data** the Admin edits on the Roles and access page. Defaults installed by `migrate`:

| Permission | Admin | Meal Manager | Employee |
|---|:-:|:-:|:-:|
| user.view / user.create / user.update / user.approve / user.deactivate | yes | no | no |
| role.manage, department.manage | yes | no | no |
| settings.manage, calendar.manage, restaurant.manage, audit.view | yes | no | no |
| meal.view_own, meal.manage_own | yes | yes | yes |
| meal.view_all, meal.manage_for_others, meal.override | yes | yes | no |
| order.manage, report.view, report.export | yes | yes | no |

Admin endpoints (13), the permission each needs, and who may call them by default:

| Endpoint | Permission | Guest | Employee | Meal Manager | Admin |
|---|---|:-:|:-:|:-:|:-:|
| GET /admin/roles | user.view | 401 | 403 | 403 | ok |
| GET /admin/users, GET /admin/users/{id} | user.view | 401 | 403 | 403 | ok |
| POST /admin/users | user.create (+ role.manage for any role above Employee) | 401 | 403 | 403 | ok |
| PUT /admin/users/{id} | user.update (+ role.manage to change the role) | 401 | 403 | 403 | ok |
| POST /admin/users/{id}/activate, /reject | user.approve | 401 | 403 | 403 | ok |
| POST /admin/users/{id}/deactivate | user.deactivate | 401 | 403 | 403 | ok |
| GET/POST /admin/departments, PUT /admin/departments/{id} | department.manage | 401 | 403 | 403 | ok |
| GET /admin/access, PUT /admin/roles/{id}/permissions | role.manage | 401 | 403 | 403 | ok |

Own-data endpoints (`/auth/me`, `/auth/profile`, `/auth/password`, `/auth/logout`) work for every signed-in active user and only ever touch that user's own record. An employee cannot see or change anyone else's data: there is no non-admin endpoint that takes another user's ID.

## 3. Safety rules (all enforced on the server and tested)
- **No privilege escalation:** `user.update` alone cannot change a role, and `user.create` alone can create only Employees; both additionally need `role.manage`.
- **No lock-out:** you cannot change your own role; the last active Admin cannot be moved to another role or deactivated; the Admin role cannot be edited, so it always holds every permission.
- Role and permission changes take effect on the **next request** (permissions are read from the database every time, no re-login needed).
- Every sensitive change is audited with actor, before/after: `user.updated` (changed fields only), `user.role_changed`, `department.created/updated`, `role.permissions_changed` (added/removed), plus the Phase 4 ones. No-op saves write nothing.
- Over-posting is ignored (status, password, registered_via in an edit are not applied); a deactivated department stays on people who already have it but cannot be newly assigned; changing an email invalidates reset links sent to the old address.

## 4. Tests and verification (exact results)
- Backend `php artisan test` -> **205 passed (790 assertions)** on SQL Server `OfficeMeal_test` (fresh database).
  - `PermissionMatrixTest` executes the matrix: for each of the 13 endpoints x each default role the exact allowed/denied outcome; guests 401; a **custom role holding only that one permission** is allowed there and refused everywhere else (proves the check follows the permission, not the role name); a deactivated Admin is refused everywhere; a role with no permissions can use the app but no admin endpoint; **a coverage test fails if any admin route exists that is not in the matrix or has no permission middleware**, so a future route cannot ship unprotected.
  - `UserEditTest`, `DepartmentAndAccessTest`: edits, audit contents, uniqueness, over-posting, role-change rules, escalation rules, department rules, permission editing and its immediate effect.
- Frontend `npm test` -> **164 passed**; `npm run a11y` -> **66 passed** (axe on every screen and state incl. open dialogs, locked role, error states, plus colour contrast); `tsc` clean; build OK (JS 100 kB gzip, CSS 5 kB gzip).
- **Real browser run** (headless Edge driven over the DevTools protocol; Vite -> Laravel -> SQL Server `OfficeMeal_test`): **16/16 steps** - sign in; admin navigation; employee list; prefilled edit form; role change asks for confirmation and saves nothing until confirmed; saved + shown; add department; duplicate department refused with a message; toggle a permission, review, save; Admin role locked; profile; sign out; the promoted person signs in and sees only "Home"; opening an admin URL shows "no access" in the UI **and the API answers 403**; a 500 px page has no sideways scroll. The browser session wrote exactly the expected audit rows (`user.updated`, `user.role_changed`, `department.created`, `role.permissions_changed`). Screenshots were inspected; the test database and all servers were cleaned up afterwards; `OfficeMeal_dev` has 0 users.

## 5. Problems found and fixed while building
- `permissionKeys()` returned permissions in an undefined order; it is now sorted (stable API and tests).
- A server refusal (e.g. "last Admin") closed the role-change confirmation, so the reason was not shown where the person was looking; it now stays in the dialog.
- Dialog forms used the browser's own validation bubble instead of the accessible error messages; they now use ours (`noValidate`).
- The department dialog stayed "busy" while the list reloaded after a save; fixed.
- Header showed "NameRole" without a space (flex layout swallowed it); fixed.
- Test infrastructure: Sanctum's request guard caches the first user within one test; `TestCase::actingAs()` now resets it (a real server never has this problem).

## 6. Not done / limitations
- Custom roles (creating a brand-new role, renaming) are not offered: only the three built-in roles' permissions are editable. The data model supports custom roles; the screen does not.
- The audit log has no viewing screen yet (`audit.view` exists; the screen belongs with Phase 10).
- Employees cannot yet upload a photo, and there is no bulk import/deactivation (Phase 11).
- Permission labels on the Roles and access page show the technical key plus a plain description; wording can be refined after you try it.
- Browser checks used headless Edge at 1280 px and 500 px only; no real phone, no screen reader, no Firefox/Safari.
- `git init` decision is still open.

## 7. Next
Phase 6 - Meal calendar, selection and cut-off rules (the core: monthly calendar, single and bulk selection, 10:30 cut-off from settings, holidays/weekends, Admin/Manager override with audit). Before it starts I need the Bangladesh holiday dates for the current year (or confirmation that Admin will enter them) and answers to docs/01 Q4, Q5, Q7, Q8 if you want something other than the suggested defaults.
