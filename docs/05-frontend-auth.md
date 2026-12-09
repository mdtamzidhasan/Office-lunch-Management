# Phase 4 (frontend part) - Login, registration and approval screens

Status: DONE and tested by automated checks. **Not yet checked by a person in a real browser, on a phone, or with a screen reader** (see section 6). Together with docs/04 this completes Phase 4.

## 1. Run it
```
# terminal 1 - API
cd backend ; php artisan migrate ; php artisan serve
# terminal 2 - web app
cd frontend ; npm install ; npm run dev        ->  http://localhost:5173
php artisan admin:create    (once, in backend/, to make the first Admin)
```
Dev: the browser talks only to Vite (port 5173); Vite forwards `/api` and `/sanctum` to Laravel (`VITE_PROXY_TARGET`, default http://127.0.0.1:8000). Same origin = first-party Sanctum cookie, no CORS. Production will serve the built files and the API behind one reverse proxy (Phase 13).
Commands: `npm test` (all), `npm run a11y` (axe + colour contrast), `npm run typecheck`, `npm run build`.
Stack: React 19, TypeScript, Vite 8, Tailwind 4, React Router 7, Vitest 5, Testing Library, jest-axe. No UI library, no state library (small fetch client).

## 2. Screens
| Address | Screen | Who |
|---|---|---|
| /login | Sign in (field errors, neutral "account not active" message, throttle wait time) | signed out |
| /register | Self-registration, optional department, client + server validation | signed out |
| /register/pending | "Registration received - waiting for approval" confirmation | anyone |
| /forgot-password, /reset-password | Request and complete a password reset (link from the email) | anyone |
| / | Home; admins see the waiting-approvals card | signed in |
| /admin/users?status=pending | Pending approvals queue: filters, search, sort, pagination, Activate / Reject with confirmation + optional reason | `user.view` (+ `user.approve` for the buttons) |
| /admin/users | Employee list (all statuses) | `user.view` |
| /admin/users/:id | Detail: fields, status history (who/when/why), Activate / Reject / Deactivate with confirmation | `user.view` |
| /admin/users/new | Admin-created employee (default role Employee; empty password = emailed set-password link) | `user.create` |
UI guards only choose what to show; the server enforces every permission (an employee opening /admin/users sees "no access" and no admin request is sent).
Session handling: if a signed-in user's session dies (expiry, or an admin deactivates the account) the next request sends them to /login with "Your session ended".

## 3. Theme
Midnight Fern tokens live in `src/index.css`. Used as: header fern-900, primary button fern-700, links fern-700, borders fern-500, focus ring fern-700 (fern-300 on the dark header), light surfaces fern-100. fern-500 is never used for small text on light surfaces (3.9:1). Status/error colours (danger, warning, neutral) are added outside the palette and contrast-checked.

## 4. Accessibility built in (WCAG 2.2 AA)
- Landmarks: skip link, `<header>`, `<nav aria-label="Main">`, `<main>`; one `<h1>` per screen that receives focus when the screen opens; unique `<title>` per screen.
- Forms: every control has a visible label; required fields marked in text and to screen readers; errors are text + icon (never colour alone), linked with `aria-describedby`, `aria-invalid`; a form-level error summary takes focus and links to each field; `autocomplete` attributes; password rules stated up front.
- Status badges are text + icon. Active navigation uses `aria-current`, bold and underline (not colour alone); the pending count has a screen-reader label.
- Confirmation uses the native `<dialog>` (focus trapped, Escape closes, focus returns to the opener) and explains the consequences (e.g. deactivation: signed out everywhere, future meals cancelled, past records kept).
- Tables: caption, `scope`, `aria-sort`, keyboard-focusable scroll region; row actions name the person ("Activate Karim Hossain").
- Buttons and inputs are at least 44 px high (WCAG 2.2 target size); visible 3 px focus ring; reduced-motion respected.
- A real bug was found by the tests while building this: visually-hidden text with a leading space produced the accessible name "ActivateKarim Hossain". Fixed (spaces moved outside the hidden span).

## 5. Verification (exact results)
- `npm test`: **104 passed** in 5 files (API client, auth pages, admin pages, axe, contrast). `npm run a11y`: **48 passed** (22 axe runs over every screen and key states incl. errors and the open dialog, 26 contrast pairs). `tsc --noEmit`: clean. `npm run build`: OK, JS 93 kB gzip, CSS 4.4 kB gzip.
- Behaviour covered: validation and focus on the error summary, sign-in/out, neutral inactive message (asserted to contain no status word), throttling message, registration never sending role/status, duplicate-email mapping, reset flow, route guards, session-lost redirect, queue filters/sort/pagination, activate/reject/deactivate with and without a reason, Cancel/Escape/focus return, server refusal shown inside the dialog, view-only users without action buttons.
- Real HTTP check (Vite dev server + `artisan serve` + SQL Server `OfficeMeal_test`, browser-style cookie jar and CSRF, through the Vite proxy): 16/16 steps OK (register, duplicate, pending login blocked, admin login, queue, activate, employee login, employee 403 on admin API, deactivate, old session 401, login blocked, logout). Test database and servers were cleaned up afterwards; `OfficeMeal_dev` has 0 users.
- Backend suite re-run on the fresh test database: 96 passed.

## 6. What was NOT verified (please do these once)
1. **Look at it in a browser** (Chrome/Edge): nothing has been visually inspected and no screenshots were taken; layout is built responsive (wrapping header, scrollable table) but not checked on a phone width.
2. **Screen reader pass** (NVDA on Windows) and **keyboard-only pass**: Tab through login, register, the queue and the dialog; check that errors are announced and focus lands where expected. Automated axe finds only part of the problems.
3. Colour contrast is verified from the token values, not by rendering.
Manual checklist: zoom to 200% and 400% (no horizontal scroll except the table region); Windows High Contrast; Tab order matches reading order; no keyboard trap in the dialog; Escape closes it; error summary is announced on submit.

## 7. Known limitations / decisions
- English only (Q12 in docs/01 is still open); dates show in the browser's timezone because the office timezone is not exposed to the frontend yet (settings endpoint comes in Phase 10).
- No self-service "my profile / change password" screen yet (the API exists, docs/04); not required by the Phase 4 list.
- Password hint says "at least 8 characters, letters and numbers"; the server is authoritative if an Admin raises the minimum (the error is shown from the server).
- Pending-count badge refreshes on mount and after actions in this tab, not live across tabs.
- No `git init` decision yet (still open).

## 8. Next
Phase 5 - Roles, permissions and employee administration: edit employee, role and department assignment, department management, the full permission matrix with tests for every role/action pair.

---

## 9. Design refresh (owner reference image: split card with paper-cut leaves)
Applied to every signed-out page (sign in, register, forgot/reset password, "registration received") through the shared `PublicLayout`; buttons and inputs became pill-shaped and cards rounder across the whole app, so admin pages match.
- **Desktop (>= 768 px):** one large rounded card. Form on the white left side (vertically centred, heading centred), layered paper-cut sheets with a wavy edge on the right, in front of dark fern foliage. Drawn in code as SVG in the Midnight Fern colours (`components/PaperLeaves.tsx`), so there is no image to ship; the foliage is a stylised approximation, not the photographic paper-cut of the reference. To use a licensed image later, replace the two `<PaperLeaves>` elements in `components/Layout.tsx`.
- **Mobile (< 768 px):** the foliage fills the card and the form sits in a frosted-glass panel (white at 90% + backdrop blur). The panel is the same markup that the future mobile app can reuse; colours, radii and spacing are tokens in `src/index.css`.
- **Password eye button:** every password field has a real button (keyboard reachable, name "Show password" / "Hide password", `aria-pressed`, never submits the form).
- Not included on purpose: Google / Office sign-in buttons (the backend has no social login); the field is "Email" because phone-number sign-in does not exist.
- Accessibility: artwork is `aria-hidden`, not focusable; glass panel contrast is tested at its worst case (white 90% over the darkest leaf colour); headings that only receive focus from code show no focus ring, all real controls keep theirs.
- **Tests:** `npm test` -> 118 passed; `npm run a11y` -> 54 passed (adds glass-panel contrast, eye button, artwork hidden from assistive tech); `tsc` clean; build OK (JS 95 kB gzip, CSS 5 kB gzip).
- **Looked at for real:** headless Edge screenshots of /login (1280 px and 500 px wide) and /register (1280 px) were inspected and two defects fixed (focus box around the heading; form not centred). The admin pages (queue, detail, add employee) were NOT screenshotted because they need a signed-in session; they only changed to rounder corners/pills. Edge cannot render narrower than about 500 px in headless mode, so 360-390 px phones are untested.

### 9.1 Artwork pass 2 (reference: owner's Pinterest "paper-cut leaves" image)
The reference image is another artist's work, so it is NOT copied into the project; it was only studied. The SVG in `components/PaperLeaves.tsx` was redrawn from what it shows: six stacked paper sheets with a grey shaded rim and soft cast shadows, a deep cavity (darker toward the bottom), spiky palm fronds, broad blade leaves and monstera leaves with holes, all in Midnight Fern greens. Compared with the first version the paper stack is narrower (bigger cavity) and the leaf types are richer. It is still a stylised vector, not the photographic quality of the reference. Checked by headless-Edge screenshots (login 1280 px / 500 px, register 1280 px); `npm test` 118 passed, `tsc` clean, build OK.

---

## 10. Sidebar navigation (replaces the top bar for signed-in pages)
Owner reference image: a vertical menu whose current item is a tab that curves into the page. Built as: **green sidebar** (`fern-700`), icon + label per entry, **the current page as a WHITE tab** that runs into the white page area with concave curves above and below it (CSS in `src/index.css`, class `.side-link`, `aria-current="page"` drives it). Bottom of the sidebar: profile (initials, name, role), Sign out, and a Collapse/Expand button.
- Wide screens (>= 768 px): expanded (icons + words) or collapsed to icons only; the choice is remembered in the browser (`office-meal.sidebar-expanded`, optional: works without storage). Phones: always the narrow icon rail; the collapse button is hidden.
- Links follow permissions exactly as before (employee: Home, My meals; manager adds Meal sheet; admin adds the admin links). "Pending approvals" shows the waiting count; it shares a path with "Employees", so aria-current is set by hand and only one is ever current.
- Accessibility: one `<nav aria-label="Main">` inside `<aside>`, placed before `<main>` so keyboard order is menu then content; icons are `aria-hidden`; when collapsed the labels stay in the accessibility tree as visually hidden text (names do not change); focus ring is white on the green and dark green inside the white tab (both >= 3:1, in `contrast.test.ts`); current page is also bold (not colour alone).
- Tests: `src/test/sidebar.test.tsx` (structure, order, permissions, aria-current, count, collapse and persistence, blocked storage, sign-out, axe expanded/collapsed). Frontend total **278 passed**; `npm run a11y` **112 passed**; build OK.
- Real browser (headless Edge): 9/9 sidebar steps (green background and white tab verified from computed styles, tab moves on click, shared-path links, collapse + reload remembered, real Tab key focus ring, employee short menu, 500 px rail with no sideways scroll) and the full 19-step meal run on the new layout still passes.

Update: the account area (profile, Sign out, Collapse) now sits INSIDE the sidebar's scroll area, below the menu and separated from it by a single line, so on a short screen the whole menu scrolls as one. Checked in the real browser at 1280x520 (everything inside one scroller, exactly one divider, Sign out reachable and working) and 1280x900 (no scrollbar needed).

Update 2: the "Office Meal Management" title at the top of the sidebar was removed. The top now shows the profile (initials, name, role; opens My profile) with the collapse/expand icon beside it (stacked under the avatar when the sidebar is collapsed; hidden on phones). The bottom of the sidebar keeps only Sign out, below a single divider line, inside the same scroll area. Frontend 278 tests pass; real-browser check 7/7 (title gone, icon in the same row as the profile, bottom has only Sign out, collapsed rail layout, phone, short-screen scrolling).
