# 09 - Phase 8: Restaurant orders, restaurants and prices (and "lunch" wording)

Status: built and tested. Real-browser check NOT run (port 8000 held by the running dev backend).

## 1. What was added

| Area | What |
|---|---|
| `admin/restaurants` (GET, POST, PUT) | Restaurants: name, contact, phone, address, notes, active/inactive, one default. Permission `restaurant.manage` |
| `admin/prices` (GET, POST) | Price history per restaurant, or the global default price. Permission `restaurant.manage` |
| `orders` (list, options, preview, generate, detail, status, actual, recount, resolve adjustment) | Daily restaurant orders. Permission `order.manage` |
| Pages | Restaurant orders (list and "Make an order"), order detail (status steps, actual quantity, adjustments, printable and copyable summary), Restaurants and prices |
| Settings | `order.require_cutoff_passed` (default on), `office.currency` (default BDT) |

## 2. Rules (all verified by tests)

- **Generate:** counts the SELECTED lunches of one day, snapshots the unit price, quantity and total. A price or selection change later never rewrites an existing order.
- **Cannot generate** (preview lists every reason; the server re-checks): restaurant missing/inactive, weekend or holiday, day already over, cut-off not reached yet (rule is an Admin setting), nobody chose a lunch, no price set, or a live order already exists for that day and restaurant (409).
- **Versions:** one live (not cancelled) order per day and restaurant. After a cancellation a new one gets `version + 1`; the unique index (date, restaurant, version) is the backstop.
- **Status machine:** prepared, placed, confirmed, delivered; cancelled from any non-final state with a mandatory reason. No skipping or going back. Each change is guarded on the status it started from, so two people cannot both move the same order (409 `order_changed`). Every step writes a history row and an audit row; the stamps placed/confirmed/delivered are kept.
- **Estimated vs actual** are separate columns. Actual quantity can be recorded once placed (explicit, audited); the estimate is untouched.
- **Adjustments:** when a lunch is added or removed (including by an override or by deactivating an employee) while a day's order is placed or confirmed, an adjustment row (+1/-1, who, why) is recorded and shown for review. The order's own figures are never changed silently. A prepared order can be recounted explicitly (audited); delivered/cancelled orders record nothing.
- **Prices:** a new price starts on its date and ends the previous one the day before; inserting between two prices fits exactly; two prices cannot start on the same day. The restaurant's own price beats the global default.
- **Restaurants:** never deleted. The first one becomes the default; the default cannot be deactivated or unset without choosing another.
- **Permissions:** managers hold `order.manage`; only Admin holds `restaurant.manage`. All new routes are in the permission matrix test (guest 401, each role by permission, custom role, deactivated account).
- **Print/copy:** the summary (day, restaurant, contact, total, by department, names) can be printed (sidebar hidden in print) or copied as plain text.

## 3. "Lunch" instead of "meal"

All visible wording now says lunch/lunches: screens, messages from the server, the Excel file, permission and setting descriptions, the role label "Lunch Manager". Unchanged on purpose: URLs and API paths, permission keys (`meal.view_all`), database names, error codes, and the product name "Office Meal Management". Migration `2026_11_26_140001` refreshes the wording already stored in the database (setting labels/descriptions, permission descriptions, the built-in manager role label) without touching any setting value or a role label an Admin chose. The Excel download is now `lunch-sheet_{from}_to_{to}.xlsx`.

## 4. Tests

- Backend: `tests/Feature/Orders` (`OrderTest`, `RestaurantTest`; 39 tests), matrix extended. Full suite: **526 passed**.
- Frontend: `orders.test.tsx` (28, includes axe on all three pages). Full suite **318 passed**, `npm run a11y` 112 passed, build OK.

## 5. Not done / open

- No real-browser check (stop your `php artisan serve` first if you want me to run one).
- Reports and PDF/Excel for orders come with the reports phase; notifications with the notifications phase.
- Single restaurant per order (docs/01 Q8 default); several restaurants on the same day are supported as separate orders.
- Currency is a three-letter code shown with Intl formatting; amounts are 2-decimal.
- Still open: where to `git init`; confirmation of docs/01 Q4/5/7/8.
