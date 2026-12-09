<?php

use App\Http\Controllers\Api\V1\Admin\AccessController;
use App\Http\Controllers\Api\V1\Admin\CalendarDayController;
use App\Http\Controllers\Api\V1\Admin\RestaurantController;
use App\Http\Controllers\Api\V1\NotificationController;
use App\Http\Controllers\Api\V1\OrderController;
use App\Http\Controllers\Api\V1\Admin\AuditController;
use App\Http\Controllers\Api\V1\ReportController;
use App\Http\Controllers\Api\V1\Admin\SettingsController as AdminSettingsController;
use App\Http\Controllers\Api\V1\DashboardController;
use App\Http\Controllers\Api\V1\MealController;
use App\Http\Controllers\Api\V1\MealSheetController;
use App\Http\Controllers\Api\V1\Admin\DepartmentController as AdminDepartmentController;
use App\Http\Controllers\Api\V1\Admin\UserController as AdminUserController;
use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\HealthController;
use App\Http\Controllers\Api\V1\LookupController;
use App\Http\Controllers\Api\V1\PasswordResetController;
use App\Http\Controllers\Api\V1\ProfileController;
use Illuminate\Support\Facades\Route;

/*
| All routes here are served under /api/v1 (prefix set in bootstrap/app.php).
| Protected routes always use BOTH auth:sanctum and active.user, and admin
| routes add permission:<key>. The UI hiding a button is never the security.
*/

Route::get('health', [HealthController::class, 'live']);
Route::get('health/ready', [HealthController::class, 'ready']);

Route::get('departments', [LookupController::class, 'departments']);

Route::prefix('auth')->group(function () {
    Route::post('register', [AuthController::class, 'register'])->middleware('throttle:register');
    Route::post('login', [AuthController::class, 'login'])->middleware('throttle:login');
    Route::post('forgot-password', [PasswordResetController::class, 'forgot'])->middleware('throttle:password-reset');
    Route::post('reset-password', [PasswordResetController::class, 'reset'])->middleware('throttle:password-reset');

    Route::middleware(['auth:sanctum', 'active.user'])->group(function () {
        Route::post('logout', [AuthController::class, 'logout']);
        Route::get('me', [AuthController::class, 'me']);
        Route::put('profile', [ProfileController::class, 'update']);
        Route::put('password', [ProfileController::class, 'changePassword']);
    });
});

/*
| Lunches. A person's own calendar and changes (meal.view_own / meal.manage_own), the manager sheet and
| changes on someone's behalf. The cut-off, holidays and horizon are decided by the server, never the client.
*/
Route::prefix('meals')->middleware(['auth:sanctum', 'active.user'])->group(function () {
    $date = '[0-9]{4}-[0-9]{2}-[0-9]{2}';

    Route::get('calendar', [MealController::class, 'calendar'])->middleware('permission:meal.view_own');
    Route::post('bulk', [MealController::class, 'bulk'])->middleware('permission:meal.manage_own');
    Route::get('sheet', [MealSheetController::class, 'show'])->middleware('permission:meal.view_all');
    Route::get('sheet/export', [MealSheetController::class, 'export'])->middleware('permission:meal.view_all');
    Route::get('dashboard', [DashboardController::class, 'show'])->middleware('permission:meal.view_all');
    Route::put('users/{user}/{date}', [MealController::class, 'setForUser'])->where('date', $date)->middleware('permission:meal.manage_for_others');
    Route::put('{date}', [MealController::class, 'set'])->where('date', $date)->middleware('permission:meal.manage_own');
});

/*
| Restaurant orders (order.manage). Ids are looked up in the controller so the permission check always runs first.
*/
Route::prefix('orders')->middleware(['auth:sanctum', 'active.user', 'permission:order.manage'])->group(function () {
    Route::get('options', [OrderController::class, 'options']);
    Route::get('preview', [OrderController::class, 'preview']);
    Route::get('/', [OrderController::class, 'index']);
    Route::post('/', [OrderController::class, 'store']);
    Route::get('{order}', [OrderController::class, 'show'])->whereNumber('order');
    Route::post('{order}/status', [OrderController::class, 'status'])->whereNumber('order');
    Route::put('{order}/actual', [OrderController::class, 'actual'])->whereNumber('order');
    Route::post('{order}/recount', [OrderController::class, 'recount'])->whereNumber('order');
    Route::post('{order}/adjustments/{adjustment}/resolve', [OrderController::class, 'resolveAdjustment'])->whereNumber(['order', 'adjustment']);
});

/*
| Reports. Viewing needs report.view, the Excel file needs report.export; both use the same filters.
*/
Route::prefix('reports')->middleware(['auth:sanctum', 'active.user'])->group(function () {
    Route::get('options', [ReportController::class, 'options'])->middleware('permission:report.view');
    Route::get('employees', [ReportController::class, 'employees'])->middleware('permission:report.view');
    Route::get('export/{type}', [ReportController::class, 'export'])->middleware('permission:report.export');
    Route::get('{type}', [ReportController::class, 'show'])->middleware('permission:report.view');
});

/*
| A person's own notifications (any signed-in active account; every query is limited to that person).
*/
Route::prefix('notifications')->middleware(['auth:sanctum', 'active.user'])->group(function () {
    Route::get('/', [NotificationController::class, 'index']);
    Route::get('unread-count', [NotificationController::class, 'unreadCount']);
    Route::post('read-all', [NotificationController::class, 'readAll']);
    Route::post('{notification}/read', [NotificationController::class, 'read'])->whereNumber('notification');
});

Route::prefix('admin')->middleware(['auth:sanctum', 'active.user'])->group(function () {
    Route::get('audit/options', [AuditController::class, 'options'])->middleware('permission:audit.view');
    Route::get('audit/export', [AuditController::class, 'export'])->middleware('permission:audit.view');
    Route::get('audit', [AuditController::class, 'index'])->middleware('permission:audit.view');
    Route::get('restaurants', [RestaurantController::class, 'index'])->middleware('permission:restaurant.manage');
    Route::post('restaurants', [RestaurantController::class, 'store'])->middleware('permission:restaurant.manage');
    Route::put('restaurants/{restaurant}', [RestaurantController::class, 'update'])->whereNumber('restaurant')->middleware('permission:restaurant.manage');
    Route::get('prices', [RestaurantController::class, 'prices'])->middleware('permission:restaurant.manage');
    Route::post('prices', [RestaurantController::class, 'addPrice'])->middleware('permission:restaurant.manage');

    Route::get('settings', [AdminSettingsController::class, 'index'])->middleware('permission:settings.manage');
    Route::put('settings', [AdminSettingsController::class, 'update'])->middleware('permission:settings.manage');

    Route::get('calendar/days', [CalendarDayController::class, 'index'])->middleware('permission:calendar.manage');
    Route::post('calendar/fixed-holidays', [CalendarDayController::class, 'addFixedHolidays'])->middleware('permission:calendar.manage');
    Route::put('calendar/days/{date}', [CalendarDayController::class, 'upsert'])->middleware('permission:calendar.manage');
    Route::delete('calendar/days/{date}', [CalendarDayController::class, 'destroy'])->middleware('permission:calendar.manage');

    Route::get('roles', [LookupController::class, 'roles'])->middleware('permission:user.view');

    Route::get('users', [AdminUserController::class, 'index'])->middleware('permission:user.view');
    Route::get('users/{user}', [AdminUserController::class, 'show'])->middleware('permission:user.view');
    Route::post('users', [AdminUserController::class, 'store'])->middleware('permission:user.create');
    Route::put('users/{user}', [AdminUserController::class, 'update'])->middleware('permission:user.update');

    Route::get('departments', [AdminDepartmentController::class, 'index'])->middleware('permission:department.manage');
    Route::post('departments', [AdminDepartmentController::class, 'store'])->middleware('permission:department.manage');
    Route::put('departments/{department}', [AdminDepartmentController::class, 'update'])->middleware('permission:department.manage');

    Route::get('access', [AccessController::class, 'index'])->middleware('permission:role.manage');
    Route::put('roles/{role}/permissions', [AccessController::class, 'syncPermissions'])->middleware('permission:role.manage');
    Route::post('users/{user}/activate', [AdminUserController::class, 'activate'])->middleware('permission:user.approve');
    Route::post('users/{user}/reject', [AdminUserController::class, 'reject'])->middleware('permission:user.approve');
    Route::post('users/{user}/deactivate', [AdminUserController::class, 'deactivate'])->middleware('permission:user.deactivate');
});
