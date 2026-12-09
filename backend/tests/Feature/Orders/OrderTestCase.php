<?php

namespace Tests\Feature\Orders;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Meals\MealTestCase;

/** Same fixed world as the lunch tests (Mon 2026-11-30 09:00 Dhaka, cut-off 10:30), plus restaurants and prices. */
abstract class OrderTestCase extends MealTestCase
{
    protected function restaurant(string $name = 'Green Kitchen', bool $default = false, string $status = 'active'): int
    {
        return DB::table('restaurants')->insertGetId([
            'name' => $name, 'status' => $status, 'is_default' => $default ? 1 : 0, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    protected function price(?int $restaurantId, float $amount, string $from = '2026-01-01', ?string $to = null): int
    {
        return DB::table('meal_prices')->insertGetId([
            'restaurant_id' => $restaurantId, 'unit_price' => $amount, 'effective_from' => $from, 'effective_to' => $to,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** n employees with a selected lunch on $date. */
    protected function lunches(string $date, int $n, ?int $departmentId = null): array
    {
        $users = [];
        for ($i = 0; $i < $n; $i++) {
            $u = $this->employee($departmentId ? ['department_id' => $departmentId] : []);
            $this->select($u, $date);
            $users[] = $u;
        }

        return $users;
    }

    protected function api(string $method, string $uri, array $data = [], ?User $as = null)
    {
        return $this->actingAs($as ?? $this->manager(), 'web')->json($method, '/api/v1/'.$uri, $data);
    }

    /** A prepared order for today, generated after the cut-off. Returns [order id, manager]. */
    protected function orderToday(int $meals = 3, float $price = 100.0): array
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, $price);
        $this->lunches(self::TODAY, $meals);
        $this->at('2026-11-30 11:00');
        $mgr = $this->manager();
        $id = (int) $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid], $mgr)->assertCreated()->json('data.id');

        return [$id, $mgr, $rid];
    }

    /** Remove every order, children first (the foreign keys never cascade). */
    protected function wipeOrders(): void
    {
        DB::table('order_adjustments')->delete();
        DB::table('order_status_history')->delete();
        DB::table('orders')->delete();
    }

    protected function setStatus(int $id, string $to, ?User $as = null, array $extra = [])
    {
        return $this->api('POST', "orders/{$id}/status", ['to' => $to] + $extra, $as);
    }
}
