<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Turns raw audit_logs rows into readable entries (who, what, to whom, the key detail) with one batch of
 * name look-ups for the whole list. Presentation only: the rows themselves are never changed.
 * Used by the dashboard's recent activity and by the audit log screen and export.
 */
final class AuditPresenter
{
    /** Plain-language label for each audit action. */
    public const ACTIONS = [
        'user.registered' => 'Signed up (waiting for approval)',
        'user.created' => 'Created an account',
        'user.updated' => 'Edited an employee',
        'user.role_changed' => 'Changed a role',
        'user.activated' => 'Activated an account',
        'user.rejected' => 'Rejected a registration',
        'user.deactivated' => 'Deactivated an account',
        'department.created' => 'Added a department',
        'department.updated' => 'Edited a department',
        'role.permissions_changed' => 'Changed role permissions',
        'settings.changed' => 'Changed settings',
        'calendar.day_set' => 'Set a special date',
        'calendar.day_removed' => 'Removed a special date',
        'calendar.fixed_holidays_added' => 'Added the fixed national days',
        'meal.override' => 'Changed a lunch after the cut-off',
        'meal.set_for_other' => 'Set a lunch for an employee',
        'restaurant.created' => 'Added a restaurant',
        'restaurant.updated' => 'Edited a restaurant',
        'price.added' => 'Added a lunch price',
        'order.generated' => 'Made a restaurant order',
        'order.recounted' => 'Recounted a restaurant order',
        'order.status_changed' => 'Changed the status of an order',
        'order.actual_set' => 'Recorded the actual quantity of an order',
        'order.adjustment_recorded' => 'A lunch changed after an order was placed',
        'order.adjustment_resolved' => 'Reviewed a change to an order',
    ];

    public static function label(string $action): string
    {
        return self::ACTIONS[$action] ?? ucfirst(str_replace(['.', '_'], ' ', $action));
    }

    /**
     * @param  Collection<int, object>  $rows  audit_logs rows
     * @return list<array<string, mixed>>
     */
    public static function present(Collection $rows, bool $withRaw = false): array
    {
        $rows = $rows->values();
        $before = $rows->map(fn ($r) => $r->before ? (json_decode($r->before, true) ?: []) : []);
        $after = $rows->map(fn ($r) => $r->after ? (json_decode($r->after, true) ?: []) : []);

        $ids = fn (string $type) => $rows->filter(fn ($r) => $r->entity_type === $type)->pluck('entity_id')->filter()->unique()->values();
        $userIds = $rows->pluck('actor_id')->merge($ids('user'))->merge($after->pluck('user_id'))->filter()->unique()->values();

        $names = DB::table('users')->whereIn('id', $userIds)->pluck('name', 'id');
        $departments = DB::table('departments')->whereIn('id', $ids('department'))->pluck('name', 'id');
        $roles = DB::table('roles')->whereIn('id', $ids('role'))->pluck('label', 'id');
        $restaurants = DB::table('restaurants')->whereIn('id', $ids('restaurant'))->pluck('name', 'id');
        $orders = DB::table('orders as o')->join('restaurants as r', 'r.id', '=', 'o.restaurant_id')->whereIn('o.id', $ids('order'))
            ->get(['o.id', 'o.order_date', 'r.name'])->keyBy('id');

        return $rows->map(function ($r, $i) use ($before, $after, $names, $departments, $roles, $restaurants, $orders, $withRaw) {
            $b = $before[$i];
            $a = $after[$i];
            $target = match ($r->entity_type) {
                'user' => $names[$r->entity_id] ?? null,
                'department' => $departments[$r->entity_id] ?? null,
                'role' => $roles[$r->entity_id] ?? null,
                'restaurant' => $restaurants[$r->entity_id] ?? null,
                'order' => isset($orders[$r->entity_id]) ? "Order for {$orders[$r->entity_id]->order_date} ({$orders[$r->entity_id]->name})" : null,
                'meal_selection' => isset($a['user_id']) ? ($names[$a['user_id']] ?? null) : null,
                default => null,
            };
            if ($r->action === 'order.adjustment_recorded' && isset($a['user_id'])) {
                $target = ($target ? $target.': ' : '').($names[$a['user_id']] ?? 'an employee');
            }

            $detail = match ($r->action) {
                'meal.override', 'meal.set_for_other' => isset($a['date']) ? "{$a['date']} ({$a['status']})" : null,
                'settings.changed' => implode(', ', array_keys($a)),
                'user.updated', 'department.updated', 'restaurant.updated' => $a ? implode(', ', array_keys($a)) : null,
                'user.role_changed' => isset($a['role']) ? "now {$a['role']}" : null,
                'role.permissions_changed' => 'added '.count($a['added'] ?? []).', removed '.count($b['removed'] ?? []),
                'order.status_changed' => isset($b['status'], $a['status']) ? "{$b['status']} to {$a['status']}".(! empty($a['note']) ? ', '.$a['note'] : '') : null,
                'order.adjustment_recorded' => isset($a['delta']) ? (($a['delta'] > 0 ? '+' : '').$a['delta'].' lunch on '.($a['date'] ?? '')) : null,
                'order.generated' => isset($a['quantity']) ? "{$a['quantity']} lunches for ".($a['date'] ?? '') : null,
                'price.added' => isset($a['unit_price']) ? "{$a['unit_price']} from ".($a['effective_from'] ?? '') : null,
                'user.deactivated' => isset($a['future_meals_cancelled']) ? "{$a['future_meals_cancelled']} future lunches cancelled" : null,
                default => null,
            };

            $entry = [
                'id' => (int) $r->id,
                'occurred_at' => CarbonImmutable::parse($r->occurred_at, 'UTC')->toIso8601String(),
                'actor' => $r->actor_id ? ($names[$r->actor_id] ?? null) : 'System',
                'source' => $r->source,
                'action' => $r->action,
                'label' => self::label($r->action),
                'target' => $target,
                'detail' => $detail,
            ];

            return $withRaw ? $entry + [
                'entity_type' => $r->entity_type, 'entity_id' => $r->entity_id === null ? null : (int) $r->entity_id,
                'before' => $b ?: null, 'after' => $a ?: null, 'ip_address' => $r->ip_address, 'request_id' => $r->request_id,
            ] : $entry;
        })->all();
    }
}
