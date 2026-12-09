<?php

namespace Tests\Feature\Admin;

use App\Models\Department;
use App\Models\Role;
use App\Models\User;
use App\Support\Permissions;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * The permission matrix, executed. Every admin endpoint is listed once with the permission it
 * needs (docs/06). The tests then prove, for every endpoint x every role:
 *   - guests get 401,
 *   - a role may call it if and only if it holds that permission,
 *   - the decision follows the PERMISSION, not the role's name (a custom role with just that permission works),
 *   - a deactivated account is refused everywhere,
 * and a coverage test fails if anyone adds an admin route without listing it here.
 */
class PermissionMatrixTest extends TestCase
{
    use RefreshDatabase;

    /** [method, uri template, required permission] */
    private const ENDPOINTS = [
        ['GET', 'admin/roles', 'user.view'],
        ['GET', 'admin/users', 'user.view'],
        ['GET', 'admin/users/{user}', 'user.view'],
        ['POST', 'admin/users', 'user.create'],
        ['PUT', 'admin/users/{user}', 'user.update'],
        ['POST', 'admin/users/{user}/activate', 'user.approve'],
        ['POST', 'admin/users/{user}/reject', 'user.approve'],
        ['POST', 'admin/users/{user}/deactivate', 'user.deactivate'],
        ['GET', 'admin/departments', 'department.manage'],
        ['POST', 'admin/departments', 'department.manage'],
        ['PUT', 'admin/departments/{department}', 'department.manage'],
        ['GET', 'admin/access', 'role.manage'],
        ['PUT', 'admin/roles/{role}/permissions', 'role.manage'],
        ['GET', 'admin/settings', 'settings.manage'],
        ['PUT', 'admin/settings', 'settings.manage'],
        ['GET', 'admin/calendar/days', 'calendar.manage'],
        ['PUT', 'admin/calendar/days/{date}', 'calendar.manage'],
        ['DELETE', 'admin/calendar/days/{date}', 'calendar.manage'],
        ['POST', 'admin/calendar/fixed-holidays', 'calendar.manage'],
        // the lunch service itself
        ['GET', 'meals/calendar', 'meal.view_own'],
        ['POST', 'meals/bulk', 'meal.manage_own'],
        ['PUT', 'meals/{date}', 'meal.manage_own'],
        ['GET', 'meals/sheet', 'meal.view_all'],
        ['GET', 'meals/sheet/export', 'meal.view_all'],
        ['GET', 'meals/dashboard', 'meal.view_all'],
        ['PUT', 'meals/users/{user}/{date}', 'meal.manage_for_others'],
        // restaurants, prices and orders
        ['GET', 'admin/restaurants', 'restaurant.manage'],
        ['POST', 'admin/restaurants', 'restaurant.manage'],
        ['PUT', 'admin/restaurants/{restaurant}', 'restaurant.manage'],
        ['GET', 'admin/prices', 'restaurant.manage'],
        ['POST', 'admin/prices', 'restaurant.manage'],
        ['GET', 'orders', 'order.manage'],
        ['POST', 'orders', 'order.manage'],
        ['GET', 'orders/options', 'order.manage'],
        ['GET', 'orders/preview', 'order.manage'],
        ['GET', 'orders/{order}', 'order.manage'],
        ['POST', 'orders/{order}/status', 'order.manage'],
        ['PUT', 'orders/{order}/actual', 'order.manage'],
        ['POST', 'orders/{order}/recount', 'order.manage'],
        ['POST', 'orders/{order}/adjustments/{adjustment}/resolve', 'order.manage'],
        // audit log (read-only)
        ['GET', 'admin/audit', 'audit.view'],
        ['GET', 'admin/audit/options', 'audit.view'],
        ['GET', 'admin/audit/export', 'audit.view'],
        // reports
        ['GET', 'reports/options', 'report.view'],
        ['GET', 'reports/employees', 'report.view'],
        ['GET', 'reports/{type}', 'report.view'],
        ['GET', 'reports/export/{type}', 'report.export'],
    ];

    public static function endpoints(): array
    {
        $cases = [];
        foreach (self::ENDPOINTS as [$method, $uri, $permission]) {
            $cases["{$method} /{$uri}"] = [$method, $uri, $permission];
        }

        return $cases;
    }

    public static function endpointsByRole(): array
    {
        $cases = [];
        foreach (self::ENDPOINTS as [$method, $uri, $permission]) {
            foreach (array_keys(Permissions::defaultRoleMap()) as $role) {
                $cases["{$role}: {$method} /{$uri}"] = [$role, $method, $uri, $permission];
            }
        }

        return $cases;
    }

    private function resolveUrl(string $uri): string
    {
        $target = User::factory()->pending()->create();
        $department = Department::query()->create(['name' => 'Dept '.uniqid(), 'is_active' => true]);
        $role = Role::query()->where('name', 'employee')->first();

        return '/api/v1/'.str_replace(
            ['{user}', '{department}', '{role}', '{date}', '{restaurant}', '{order}', '{adjustment}', '{type}'],
            [(string) $target->id, (string) $department->id, (string) $role->id, '2099-01-05', '1', '1', '1', 'summary'],
            $uri,
        );
    }

    private function userWithRole(string $roleName): User
    {
        return User::factory()->role($roleName)->create();
    }

    private function callAs(string $method, string $uri, ?User $as)
    {
        $client = $as ? $this->actingAs($as, 'web') : $this;

        return $client->json($method, $this->resolveUrl($uri), []);
    }

    /** No admin or lunch route may exist without being in the matrix, and none may be unprotected. */
    public function test_every_admin_route_is_in_the_matrix_with_the_right_permission(): void
    {
        $actual = [];
        foreach (Route::getRoutes() as $route) {
            if (! str_starts_with($route->uri(), 'api/v1/admin/') && ! str_starts_with($route->uri(), 'api/v1/meals/')
                && $route->uri() !== 'api/v1/orders' && ! str_starts_with($route->uri(), 'api/v1/orders/')
                && ! str_starts_with($route->uri(), 'api/v1/reports/')) {
                continue;
            }
            $permission = collect($route->gatherMiddleware())->first(fn ($m) => is_string($m) && str_starts_with($m, 'permission:'));
            $this->assertNotNull($permission, "{$route->uri()} has no permission middleware");

            foreach (array_diff($route->methods(), ['HEAD']) as $method) {
                $actual[] = $method.' '.substr($route->uri(), strlen('api/v1/')).' '.substr($permission, strlen('permission:'));
            }
        }

        $expected = array_map(fn ($e) => "{$e[0]} {$e[1]} {$e[2]}", self::ENDPOINTS);
        $this->assertEqualsCanonicalizing($expected, $actual, 'The permission matrix and the real routes differ. Update ENDPOINTS and docs/06-permission-matrix.md.');
    }

    public function test_every_route_permission_exists_in_the_catalogue(): void
    {
        foreach (self::ENDPOINTS as [, , $permission]) {
            $this->assertArrayHasKey($permission, Permissions::catalogue());
        }
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('endpoints')]
    public function test_guests_get_401(string $method, string $uri): void
    {
        $this->callAs($method, $uri, null)->assertStatus(401);
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('endpointsByRole')]
    public function test_each_default_role_may_call_an_endpoint_only_if_it_holds_the_permission(string $role, string $method, string $uri, string $permission): void
    {
        $granted = in_array($permission, Permissions::defaultRoleMap()[$role][1], true);

        $response = $this->callAs($method, $uri, $this->userWithRole($role));

        if ($granted) {
            $this->assertNotContains($response->getStatusCode(), [401, 403], "{$role} should be allowed {$method} /{$uri}");
        } else {
            $response->assertStatus(403)->assertJsonPath('error.code', 'forbidden');
        }
    }

    /** The check follows the permission, not the role's name. */
    #[\PHPUnit\Framework\Attributes\DataProvider('endpoints')]
    public function test_a_custom_role_with_only_that_permission_is_allowed_and_nothing_else(string $method, string $uri, string $permission): void
    {
        $roleId = DB::table('roles')->insertGetId(['name' => 'custom_'.uniqid(), 'label' => 'Custom', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('role_permissions')->insert(['role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('key', $permission)->value('id')]);
        $user = User::factory()->create(['role_id' => $roleId]);

        $this->assertNotContains($this->callAs($method, $uri, $user)->getStatusCode(), [401, 403], 'allowed on its own permission');

        foreach (self::ENDPOINTS as [$otherMethod, $otherUri, $otherPermission]) {
            if ($otherPermission !== $permission) {
                $this->callAs($otherMethod, $otherUri, $user)->assertStatus(403);
            }
        }
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('endpoints')]
    public function test_a_deactivated_admin_is_refused_everywhere(string $method, string $uri): void
    {
        $admin = User::factory()->admin()->inactive()->create();

        $this->callAs($method, $uri, $admin)->assertStatus(403)->assertJsonPath('error.code', 'account_not_active');
    }

    public function test_a_role_with_no_permissions_can_use_the_app_but_no_admin_endpoint(): void
    {
        $roleId = DB::table('roles')->insertGetId(['name' => 'empty_role', 'label' => 'Empty', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);
        $user = User::factory()->create(['role_id' => $roleId]);

        $this->actingAs($user, 'web')->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.permissions', []);
        foreach (self::ENDPOINTS as [$method, $uri]) {
            $this->callAs($method, $uri, $user)->assertStatus(403);
        }
    }

    public function test_default_role_permissions_match_the_documented_matrix(): void
    {
        $map = Permissions::defaultRoleMap();

        $this->assertEqualsCanonicalizing(array_keys(Permissions::catalogue()), $map['admin'][1], 'Admin holds everything');
        $this->assertEqualsCanonicalizing(['meal.view_own', 'meal.manage_own'], $map['employee'][1]);
        // Manager is explicit and limited: operations only, never users, roles, settings, calendar or audit.
        $this->assertEqualsCanonicalizing([
            'meal.view_own', 'meal.manage_own', 'meal.view_all', 'meal.manage_for_others', 'meal.override',
            'order.manage', 'report.view', 'report.export',
        ], $map['meal_manager'][1]);
        foreach (['user.view', 'user.create', 'user.update', 'user.approve', 'user.deactivate', 'role.manage',
            'department.manage', 'settings.manage', 'calendar.manage', 'audit.view', 'restaurant.manage'] as $forbidden) {
            $this->assertNotContains($forbidden, $map['meal_manager'][1]);
        }
    }
}
