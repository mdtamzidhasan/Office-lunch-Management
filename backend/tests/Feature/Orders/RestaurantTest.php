<?php

namespace Tests\Feature\Orders;

use Illuminate\Support\Facades\DB;

class RestaurantTest extends OrderTestCase
{
    public function test_the_first_restaurant_becomes_the_default_and_later_ones_do_not(): void
    {
        $admin = $this->admin();

        $first = $this->api('POST', 'admin/restaurants', ['name' => 'Green Kitchen', 'phone' => '01700000000'], $admin)->assertCreated();
        $second = $this->api('POST', 'admin/restaurants', ['name' => 'Blue Spoon'], $admin)->assertCreated();

        $this->assertTrue($first->json('data.is_default'));
        $this->assertFalse($second->json('data.is_default'));
        $this->assertSame('active', $second->json('data.status'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'restaurant.created', 'entity_id' => $first->json('data.id')]);
    }

    public function test_names_are_unique_and_required(): void
    {
        $admin = $this->admin();
        $this->restaurant('Green Kitchen');

        $this->api('POST', 'admin/restaurants', ['name' => 'Green Kitchen'], $admin)->assertStatus(422);
        $this->api('POST', 'admin/restaurants', ['name' => ''], $admin)->assertStatus(422);
    }

    public function test_making_another_restaurant_the_default_moves_the_flag(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);
        $b = $this->restaurant('B');

        $this->api('PUT', "admin/restaurants/{$b}", ['name' => 'B', 'status' => 'active', 'is_default' => true], $admin)->assertOk();

        $this->assertSame(1, DB::table('restaurants')->where('is_default', 1)->count());
        $this->assertSame(1, (int) DB::table('restaurants')->where('id', $b)->value('is_default'));
        $this->assertSame(0, (int) DB::table('restaurants')->where('id', $a)->value('is_default'));
    }

    public function test_the_default_cannot_be_deactivated_or_unset_without_choosing_another(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);

        $this->api('PUT', "admin/restaurants/{$a}", ['name' => 'A', 'status' => 'inactive', 'is_default' => false], $admin)->assertStatus(422);
        $this->api('PUT', "admin/restaurants/{$a}", ['name' => 'A', 'status' => 'inactive', 'is_default' => true], $admin)->assertStatus(422)->assertJsonPath('error.code', 'default_must_be_active');
        $this->api('PUT', "admin/restaurants/{$a}", ['name' => 'A', 'status' => 'active', 'is_default' => false], $admin)->assertStatus(422)->assertJsonPath('error.code', 'default_required');
        $this->assertSame('active', DB::table('restaurants')->where('id', $a)->value('status'));
    }

    public function test_a_non_default_restaurant_can_be_deactivated_and_the_change_is_audited(): void
    {
        $admin = $this->admin();
        $this->restaurant('A', true);
        $b = $this->restaurant('B');

        $this->api('PUT', "admin/restaurants/{$b}", ['name' => 'B', 'status' => 'inactive', 'is_default' => false, 'notes' => 'closed for renovation'], $admin)->assertOk();

        $this->assertSame('inactive', DB::table('restaurants')->where('id', $b)->value('status'));
        $log = DB::table('audit_logs')->where('action', 'restaurant.updated')->latest('id')->first();
        $this->assertSame($b, (int) $log->entity_id);
        $this->assertStringContainsString('inactive', $log->after);
        $this->assertStringContainsString('active', $log->before);
    }

    public function test_an_unknown_restaurant_is_a_404_and_nothing_changes_without_edits(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);

        $this->api('PUT', 'admin/restaurants/9999', ['name' => 'X', 'status' => 'active', 'is_default' => false], $admin)->assertNotFound();
        $before = DB::table('audit_logs')->count();
        $this->api('PUT', "admin/restaurants/{$a}", ['name' => 'A', 'status' => 'active', 'is_default' => true], $admin)->assertOk();
        $this->assertSame($before, DB::table('audit_logs')->count(), 'an unchanged save writes no audit row');
    }

    public function test_the_list_shows_the_price_in_force_and_how_many_orders_it_has(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);
        $b = $this->restaurant('B');
        $this->price(null, 90);
        $this->price($b, 120);

        $rows = collect($this->api('GET', 'admin/restaurants', [], $admin)->assertOk()->json('data'))->keyBy('id');

        $this->assertEquals(90.0, $rows[$a]['current_price']);
        $this->assertSame('global', $rows[$a]['price_source']);
        $this->assertEquals(120.0, $rows[$b]['current_price']);
        $this->assertSame('restaurant', $rows[$b]['price_source']);
        $this->assertSame(0, $rows[$a]['orders_count']);
    }

    /* ---------------------------------------------------------------- prices */

    public function test_a_new_price_closes_the_previous_one_the_day_before(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);

        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 100, 'effective_from' => '2026-01-01'], $admin)->assertCreated();
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 120.5, 'effective_from' => '2026-12-01'], $admin)->assertCreated();

        $list = $this->api('GET', "admin/prices?restaurant_id={$a}", [], $admin)->assertOk()->json('data');
        $this->assertSame(['2026-12-01', '2026-01-01'], array_column($list, 'effective_from'), 'newest first');
        $this->assertNull($list[0]['effective_to']);
        $this->assertSame('2026-11-30', $list[1]['effective_to']);
        $this->assertSame(120.5, $list[0]['unit_price']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'price.added']);
    }

    public function test_a_price_inserted_between_two_others_fits_exactly_between_them(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 100, 'effective_from' => '2026-01-01'], $admin)->assertCreated();
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 140, 'effective_from' => '2026-09-01'], $admin)->assertCreated();
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 120, 'effective_from' => '2026-05-01'], $admin)->assertCreated();

        $rows = collect($this->api('GET', "admin/prices?restaurant_id={$a}", [], $admin)->json('data'))->keyBy('effective_from');

        $this->assertSame('2026-04-30', $rows['2026-01-01']['effective_to']);
        $this->assertSame('2026-08-31', $rows['2026-05-01']['effective_to']);
        $this->assertNull($rows['2026-09-01']['effective_to']);
    }

    public function test_two_prices_cannot_start_on_the_same_day_and_values_are_validated(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);
        $this->price($a, 100, '2026-01-01');

        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 110, 'effective_from' => '2026-01-01'], $admin)
            ->assertStatus(422)->assertJsonPath('error.code', 'price_exists_for_date');
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => -1, 'effective_from' => '2026-02-01'], $admin)->assertStatus(422);
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 10.999, 'effective_from' => '2026-02-01'], $admin)->assertStatus(422);
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 'abc', 'effective_from' => '2026-02-01'], $admin)->assertStatus(422);
        $this->api('POST', 'admin/prices', ['restaurant_id' => 9999, 'unit_price' => 10, 'effective_from' => '2026-02-01'], $admin)->assertStatus(422);
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 10, 'effective_from' => 'tomorrow'], $admin)->assertStatus(422);
    }

    public function test_the_global_default_price_has_its_own_history_apart_from_restaurants(): void
    {
        $admin = $this->admin();
        $a = $this->restaurant('A', true);
        $this->price($a, 200, '2026-01-01');

        $this->api('POST', 'admin/prices', ['unit_price' => 95, 'effective_from' => '2026-01-01'], $admin)->assertCreated();

        $global = $this->api('GET', 'admin/prices', [], $admin)->assertOk()->json('data');
        $this->assertCount(1, $global);
        $this->assertNull($global[0]['restaurant_id']);
        $this->assertCount(1, $this->api('GET', "admin/prices?restaurant_id={$a}", [], $admin)->json('data'));
    }

    public function test_a_manager_without_restaurant_permission_cannot_change_restaurants_or_prices(): void
    {
        $mgr = $this->manager();
        $a = $this->restaurant('A', true);

        $this->api('POST', 'admin/restaurants', ['name' => 'Sneaky'], $mgr)->assertForbidden();
        $this->api('POST', 'admin/prices', ['restaurant_id' => $a, 'unit_price' => 1, 'effective_from' => '2026-01-01'], $mgr)->assertForbidden();
        $this->assertSame(1, DB::table('restaurants')->count());
    }

    public function test_the_price_lookup_prefers_the_restaurant_then_the_global_price_and_respects_dates(): void
    {
        $a = $this->restaurant('A');
        $b = $this->restaurant('B');
        $this->price(null, 90, '2026-01-01');
        $this->price($a, 110, '2026-06-01');
        $svc = app(\App\Services\OrderService::class);

        $this->assertSame(['unit_price' => 110.0, 'source' => 'restaurant'], $svc->priceFor($a, '2026-12-01'));
        $this->assertSame(['unit_price' => 90.0, 'source' => 'global'], $svc->priceFor($a, '2026-05-31'), 'before the restaurant price starts');
        $this->assertSame(['unit_price' => 90.0, 'source' => 'global'], $svc->priceFor($b, '2026-12-01'));
        $this->assertNull($svc->priceFor($b, '2025-12-31'), 'before any price exists');
    }
}
