<?php

namespace Tests\Feature\Orders;

use App\Models\Department;
use Illuminate\Support\Facades\DB;

class OrderTest extends OrderTestCase
{
    /* ---------------------------------------------------------------- generation */

    public function test_an_order_counts_selected_lunches_only_and_snapshots_the_price(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, 95.5);
        $this->lunches(self::TODAY, 3);
        $this->select($this->employee(), self::TODAY, 'cancelled');   // cancelled: not a lunch
        $this->select($this->employee(), self::TUE);                  // another day
        $this->at('2026-11-30 11:00');

        $res = $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid, 'notes' => ' by 12:30 please '])->assertCreated();

        $this->assertSame('prepared', $res->json('data.status'));
        $this->assertSame(3, $res->json('data.estimated_qty'));
        $this->assertSame(95.5, $res->json('data.unit_price'));
        $this->assertSame(286.5, $res->json('data.estimated_total'));
        $this->assertNull($res->json('data.actual_qty'));
        $this->assertSame(1, $res->json('data.version'));
        $this->assertSame('by 12:30 please', $res->json('data.notes'));

        $id = $res->json('data.id');
        $this->assertDatabaseHas('order_status_history', ['order_id' => $id, 'from_status' => null, 'to_status' => 'prepared']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'order.generated', 'entity_id' => $id]);
    }

    public function test_a_later_price_change_does_not_rewrite_an_existing_order(): void
    {
        [$id] = $this->orderToday(3, 100.0);

        $this->api('POST', 'admin/prices', ['unit_price' => 500, 'effective_from' => '2026-11-30'], $this->admin())->assertCreated();

        $this->assertEquals(100.0, $this->api('GET', "orders/{$id}")->json('data.unit_price'));
        $this->assertEquals(300.0, $this->api('GET', "orders/{$id}")->json('data.estimated_total'));
    }

    public function test_the_restaurants_own_price_beats_the_global_one(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, 90);
        $this->price($rid, 130);
        $this->lunches(self::TODAY, 2);
        $this->at('2026-11-30 11:00');

        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])->assertCreated()->assertJsonPath('data.estimated_total', 260);
    }

    public function test_it_cannot_be_generated_before_the_cutoff_unless_an_admin_turns_that_rule_off(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, 100);
        $this->lunches(self::TODAY, 2); // now is 09:00, cut-off 10:30

        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])
            ->assertStatus(422)->assertJsonPath('error.code', 'cutoff_not_reached');

        $this->setting('order.require_cutoff_passed', false);
        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])->assertCreated();
    }

    public function test_it_cannot_be_generated_for_a_weekend_a_holiday_or_a_past_day(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, 100);
        $this->setting('order.require_cutoff_passed', false);
        $this->holiday('2026-12-02');
        $this->lunches(self::FRI, 1);

        $this->api('POST', 'orders', ['order_date' => self::FRI, 'restaurant_id' => $rid])->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable');
        $this->api('POST', 'orders', ['order_date' => '2026-12-02', 'restaurant_id' => $rid])->assertStatus(422)->assertJsonPath('error.code', 'date_unavailable');
        $this->api('POST', 'orders', ['order_date' => '2026-11-29', 'restaurant_id' => $rid])->assertStatus(422);
        $this->assertSame(0, DB::table('orders')->count());
    }

    public function test_it_needs_at_least_one_lunch_a_price_and_an_active_restaurant(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $off = $this->restaurant('Closed Place', false, 'inactive');
        $this->setting('order.require_cutoff_passed', false);

        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])->assertStatus(422)->assertJsonPath('error.code', 'no_meals');

        $this->lunches(self::TODAY, 2);
        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])->assertStatus(422)->assertJsonPath('error.code', 'no_price');

        $this->price(null, 100);
        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $off])->assertStatus(422)->assertJsonPath('error.code', 'restaurant_not_active');
        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => 9999])->assertStatus(422)->assertJsonPath('error.code', 'restaurant_not_found');
        $this->assertSame(0, DB::table('orders')->count());
    }

    public function test_a_second_order_for_the_same_day_and_restaurant_is_refused_until_the_first_is_cancelled(): void
    {
        [$id, $mgr, $rid] = $this->orderToday();

        $dup = $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid], $mgr)->assertStatus(409);
        $this->assertSame('order_exists', $dup->json('error.code'));
        $this->assertSame($id, $dup->json('error.details.order_id'));

        $this->setStatus($id, 'cancelled', $mgr, ['note' => 'wrong day'])->assertOk();
        $again = $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid], $mgr)->assertCreated();

        $this->assertSame(2, $again->json('data.version'));
        $this->assertSame(2, DB::table('orders')->count(), 'the cancelled one is kept as history');
    }

    public function test_a_different_restaurant_can_have_its_own_order_for_the_same_day(): void
    {
        [, $mgr] = $this->orderToday();
        $other = $this->restaurant('Blue Spoon');

        $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $other], $mgr)->assertCreated();
    }

    public function test_the_database_itself_rejects_a_duplicate_version(): void
    {
        [$id] = $this->orderToday();
        $row = (array) DB::table('orders')->where('id', $id)->first();
        unset($row['id'], $row['row_version']);

        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('orders')->insert($row);
    }

    public function test_preview_shows_the_numbers_and_every_reason_it_would_be_refused(): void
    {
        $rid = $this->restaurant('Green Kitchen', true);
        $this->price(null, 100);
        $this->lunches(self::TODAY, 2);

        $p = $this->api('GET', 'orders/preview?'.http_build_query(['date' => self::TODAY, 'restaurant_id' => $rid]))->assertOk()->json('data');

        $this->assertSame(2, $p['quantity']);
        $this->assertEquals(200.0, $p['estimated_total']);
        $this->assertFalse($p['cutoff_reached']);
        $this->assertSame(['cutoff_not_reached'], array_column($p['blockers'], 'code'));

        $this->at('2026-11-30 11:00');
        $this->assertSame([], $this->api('GET', 'orders/preview?'.http_build_query(['date' => self::TODAY, 'restaurant_id' => $rid]))->json('data.blockers'));
        $this->assertSame(0, DB::table('orders')->count(), 'a preview never creates anything');
    }

    public function test_options_lists_active_restaurants_with_the_default_first(): void
    {
        $this->restaurant('Zeta');
        $this->restaurant('Alpha', true);
        $this->restaurant('Hidden', false, 'inactive');

        $res = $this->api('GET', 'orders/options')->assertOk();

        $this->assertSame(['Alpha', 'Zeta'], array_column($res->json('data.restaurants'), 'name'));
        $this->assertSame('2026-11-30', $res->json('data.today'));
        $this->assertTrue($res->json('data.require_cutoff_passed'));
    }

    /* ---------------------------------------------------------------- status machine */

    public function test_an_order_moves_prepared_placed_confirmed_delivered_with_history_and_stamps(): void
    {
        [$id, $mgr] = $this->orderToday();

        $this->setStatus($id, 'placed', $mgr)->assertOk()->assertJsonPath('data.status', 'placed');
        $this->setStatus($id, 'confirmed', $mgr, ['note' => 'confirmed by phone'])->assertOk();
        $res = $this->setStatus($id, 'delivered', $mgr, ['actual_qty' => 3])->assertOk();

        $this->assertSame('delivered', $res->json('data.status'));
        $this->assertNotNull($res->json('data.placed_at'));
        $this->assertNotNull($res->json('data.confirmed_at'));
        $this->assertNotNull($res->json('data.delivered_at'));
        $this->assertSame(3, $res->json('data.actual_qty'));
        $this->assertEquals(300.0, $res->json('data.actual_total'));
        $this->assertSame([[null, 'prepared'], ['prepared', 'placed'], ['placed', 'confirmed'], ['confirmed', 'delivered']],
            array_map(fn ($h) => [$h['from'], $h['to']], $res->json('data.history')));
        $this->assertSame('confirmed by phone', $res->json('data.history.2.note'));
        $this->assertSame(3, DB::table('audit_logs')->where('action', 'order.status_changed')->count());
        $this->assertSame([], $res->json('data.next_statuses'));
    }

    public function test_steps_cannot_be_skipped_or_reversed(): void
    {
        [$id, $mgr] = $this->orderToday();

        foreach (['confirmed', 'delivered', 'prepared'] as $bad) {
            $this->setStatus($id, $bad, $mgr)->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        }
        $this->setStatus($id, 'placed', $mgr)->assertOk();
        $this->setStatus($id, 'prepared', $mgr)->assertStatus(409);
        $this->setStatus($id, 'delivered', $mgr)->assertStatus(409);
        $this->setStatus($id, 'placed', $mgr)->assertStatus(409);
        $this->assertSame('placed', DB::table('orders')->where('id', $id)->value('status'));
    }

    public function test_cancel_is_allowed_from_every_non_final_state_but_needs_a_reason(): void
    {
        foreach (['prepared', 'placed', 'confirmed'] as $stage) {
            $this->wipeOrders();
            [$id, $mgr] = $this->freshOrder($stage);

            $this->setStatus($id, 'cancelled', $mgr)->assertStatus(422)->assertJsonPath('error.code', 'reason_required');
            $this->setStatus($id, 'cancelled', $mgr, ['note' => '   '])->assertStatus(422);
            $this->setStatus($id, 'cancelled', $mgr, ['note' => 'restaurant closed'])->assertOk()->assertJsonPath('data.status', 'cancelled');
        }
    }

    public function test_delivered_and_cancelled_are_final(): void
    {
        [$id, $mgr] = $this->orderToday();
        $this->setStatus($id, 'cancelled', $mgr, ['note' => 'x'])->assertOk();
        foreach (['prepared', 'placed', 'confirmed', 'delivered', 'cancelled'] as $to) {
            $this->setStatus($id, $to, $mgr, ['note' => 'x'])->assertStatus(409);
        }
        $this->api('PUT', "orders/{$id}/actual", ['actual_qty' => 2], $mgr)->assertStatus(409);
    }

    public function test_unknown_statuses_and_orders_are_rejected(): void
    {
        [$id, $mgr] = $this->orderToday();

        $this->setStatus($id, 'shipped', $mgr)->assertStatus(422);
        $this->setStatus(9999, 'placed', $mgr)->assertNotFound();
        $this->api('GET', 'orders/9999', [], $mgr)->assertNotFound();
    }

    /* ---------------------------------------------------------------- actual vs estimated */

    public function test_actual_quantity_is_kept_apart_from_the_estimate_and_only_after_placing(): void
    {
        [$id, $mgr] = $this->orderToday(3, 100.0);

        $this->api('PUT', "orders/{$id}/actual", ['actual_qty' => 3], $mgr)->assertStatus(409)->assertJsonPath('error.code', 'order_not_editable');

        $this->setStatus($id, 'placed', $mgr)->assertOk();
        $res = $this->api('PUT', "orders/{$id}/actual", ['actual_qty' => 2], $mgr)->assertOk();

        $this->assertSame(2, $res->json('data.actual_qty'));
        $this->assertEquals(200.0, $res->json('data.actual_total'));
        $this->assertSame(3, $res->json('data.estimated_qty'), 'the estimate stays');
        $this->assertEquals(300.0, $res->json('data.estimated_total'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'order.actual_set', 'entity_id' => $id]);

        $this->api('PUT', "orders/{$id}/actual", ['actual_qty' => -1], $mgr)->assertStatus(422);
        $this->api('PUT', "orders/{$id}/actual", ['actual_qty' => 1.5], $mgr)->assertStatus(422);
    }

    /* ---------------------------------------------------------------- adjustments */

    public function test_a_change_after_placing_records_an_adjustment_and_leaves_the_order_alone(): void
    {
        [$id, $mgr] = $this->orderToday(3, 100.0);
        $this->setStatus($id, 'placed', $mgr)->assertOk();
        $late = $this->employee(['name' => 'Late Larry']);

        // a manager adds a lunch after the cut-off (override, reason required)
        $this->api('PUT', "meals/users/{$late->id}/".self::TODAY, ['selected' => true, 'reason' => 'forgot to choose'], $mgr)->assertOk();

        $order = $this->api('GET', "orders/{$id}", [], $mgr)->json('data');
        $this->assertSame(3, $order['estimated_qty'], 'never silently rewritten');
        $this->assertEquals(300.0, $order['estimated_total']);
        $this->assertSame(4, $order['current_qty']);
        $this->assertTrue($order['differs_from_selections']);
        $this->assertSame(1, $order['pending_adjustments']);
        $this->assertSame(1, $order['pending_adjustment_net']);
        $this->assertSame(1, $order['adjustments'][0]['delta']);
        $this->assertSame('Late Larry', $order['adjustments'][0]['employee']);
        $this->assertSame('forgot to choose', $order['adjustments'][0]['reason']);
        $this->assertFalse($order['adjustments'][0]['resolved']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'order.adjustment_recorded', 'entity_id' => $id]);
    }

    public function test_removing_a_lunch_after_placing_is_a_minus_one_adjustment_and_a_repeat_changes_nothing(): void
    {
        [$id, $mgr] = $this->orderToday(2);
        $this->setStatus($id, 'placed', $mgr)->assertOk();
        $victim = \App\Models\User::query()->whereKey(DB::table('meal_selections')->where('meal_date', self::TODAY)->value('user_id'))->first();

        $this->api('PUT', "meals/users/{$victim->id}/".self::TODAY, ['selected' => false, 'reason' => 'on leave'], $mgr)->assertOk();
        $this->api('PUT', "meals/users/{$victim->id}/".self::TODAY, ['selected' => false, 'reason' => 'on leave'], $mgr)->assertOk();

        $order = $this->api('GET', "orders/{$id}", [], $mgr)->json('data');
        $this->assertSame(1, $order['pending_adjustments'], 'the second, identical request changed nothing');
        $this->assertSame(-1, $order['pending_adjustment_net']);
    }

    public function test_no_adjustment_while_prepared_after_delivery_or_for_a_cancelled_order_or_another_day(): void
    {
        [$id, $mgr] = $this->orderToday(1);
        $a = $this->employee();
        $b = $this->employee();
        $c = $this->employee();
        $d = $this->employee();
        $put = fn ($u, $date) => $this->api('PUT', "meals/users/{$u->id}/{$date}", ['selected' => true, 'reason' => 'late'], $mgr)->assertOk();

        $put($a, self::TODAY);                                   // prepared
        $this->assertSame(0, DB::table('order_adjustments')->count());

        $this->setStatus($id, 'placed', $mgr);
        $this->setStatus($id, 'confirmed', $mgr);
        $this->setStatus($id, 'delivered', $mgr);
        $put($b, self::TODAY);                                   // delivered
        $this->assertSame(0, DB::table('order_adjustments')->count());

        $this->wipeOrders();
        $this->setting('order.require_cutoff_passed', false);
        $rid = (int) DB::table('restaurants')->value('id');
        $id2 = (int) $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid], $mgr)->assertCreated()->json('data.id');
        $this->setStatus($id2, 'cancelled', $mgr, ['note' => 'x']);
        $put($c, self::TODAY);                                   // cancelled
        $put($d, self::TUE);                                     // a different day
        $this->assertSame(0, DB::table('order_adjustments')->count());
    }

    public function test_deactivating_an_employee_with_an_ordered_lunch_records_an_adjustment(): void
    {
        [$id, $mgr] = $this->orderToday(2);
        $this->setStatus($id, 'placed', $mgr)->assertOk();
        $userId = (int) DB::table('meal_selections')->where('meal_date', self::TODAY)->value('user_id');

        $this->api('POST', "admin/users/{$userId}/deactivate", ['reason' => 'left the company'], $this->admin())->assertOk();

        $order = $this->api('GET', "orders/{$id}", [], $mgr)->json('data');
        $this->assertSame(2, $order['estimated_qty']);
        $this->assertSame(1, $order['current_qty']);
        $this->assertSame(-1, $order['pending_adjustment_net']);
        $this->assertSame('Account deactivated', $order['adjustments'][0]['reason']);
    }

    public function test_adjustments_can_be_resolved_once_and_resolving_again_is_harmless(): void
    {
        [$id, $mgr] = $this->orderToday(1);
        $this->setStatus($id, 'placed', $mgr);
        $late = $this->employee();
        $this->api('PUT', "meals/users/{$late->id}/".self::TODAY, ['selected' => true, 'reason' => 'late'], $mgr)->assertOk();
        $adj = (int) DB::table('order_adjustments')->value('id');

        $res = $this->api('POST', "orders/{$id}/adjustments/{$adj}/resolve", [], $mgr)->assertOk();
        $this->assertSame(0, $res->json('data.pending_adjustments'));
        $this->assertTrue($res->json('data.adjustments.0.resolved'));
        $this->api('POST', "orders/{$id}/adjustments/{$adj}/resolve", [], $mgr)->assertOk();

        $this->assertSame(1, DB::table('audit_logs')->where('action', 'order.adjustment_resolved')->count());
        $this->api('POST', "orders/{$id}/adjustments/9999/resolve", [], $mgr)->assertNotFound();
    }

    public function test_recount_updates_a_prepared_order_only_and_is_audited(): void
    {
        [$id, $mgr] = $this->orderToday(2, 100.0);
        $this->setting('order.require_cutoff_passed', false);
        $late = $this->employee();
        $this->api('PUT', "meals/users/{$late->id}/".self::TODAY, ['selected' => true, 'reason' => 'late'], $mgr)->assertOk();

        $res = $this->api('POST', "orders/{$id}/recount", [], $mgr)->assertOk();
        $this->assertTrue($res->json('data.recounted'));
        $this->assertSame(3, $res->json('data.estimated_qty'));
        $this->assertEquals(300.0, $res->json('data.estimated_total'));
        $this->assertFalse($this->api('POST', "orders/{$id}/recount", [], $mgr)->json('data.recounted'), 'nothing to change the second time');
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'order.recounted')->count());

        $this->setStatus($id, 'placed', $mgr);
        $this->api('POST', "orders/{$id}/recount", [], $mgr)->assertStatus(409)->assertJsonPath('error.code', 'order_not_editable');
    }

    /* ---------------------------------------------------------------- detail and list */

    public function test_the_detail_gives_the_restaurant_a_summary_by_department_and_a_name_list(): void
    {
        $fin = Department::create(['name' => 'Finance', 'is_active' => true]);
        $hr = Department::create(['name' => 'HR', 'is_active' => true]);
        $rid = $this->restaurant('Green Kitchen', true);
        DB::table('restaurants')->where('id', $rid)->update(['phone' => '01711111111', 'contact_person' => 'Rafi']);
        $this->price(null, 100);
        $this->lunches(self::TODAY, 2, $fin->id);
        $this->lunches(self::TODAY, 1, $hr->id);
        $this->lunches(self::TODAY, 1);
        $this->at('2026-11-30 11:00');
        $id = (int) $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid])->assertCreated()->json('data.id');

        $d = $this->api('GET', "orders/{$id}")->assertOk()->json('data');

        $this->assertSame(
            [['department' => 'Finance', 'quantity' => 2], ['department' => 'HR', 'quantity' => 1], ['department' => 'No department', 'quantity' => 1]],
            $d['departments']);
        $this->assertCount(4, $d['employees']);
        $this->assertSame(array_column($d['employees'], 'name'), collect($d['employees'])->pluck('name')->sort()->values()->all(), 'names in order');
        $this->assertSame('Rafi', $d['restaurant']['contact_person']);
        $this->assertSame('01711111111', $d['restaurant']['phone']);
        $this->assertSame(['placed', 'cancelled'], $d['next_statuses']);
        $this->assertTrue($d['can_recount']);
        $this->assertFalse($d['can_set_actual']);
        $this->assertFalse($d['differs_from_selections']);
    }

    public function test_the_list_filters_by_date_status_and_restaurant_and_counts_pending_adjustments(): void
    {
        [$id, $mgr, $rid] = $this->orderToday(1);
        $other = $this->restaurant('Blue Spoon');
        $this->setStatus($id, 'placed', $mgr);
        $late = $this->employee();
        $this->api('PUT', "meals/users/{$late->id}/".self::TODAY, ['selected' => true, 'reason' => 'late'], $mgr)->assertOk();
        $this->setting('order.require_cutoff_passed', false);
        $this->lunches(self::TUE, 2);
        $tue = (int) $this->api('POST', 'orders', ['order_date' => self::TUE, 'restaurant_id' => $other], $mgr)->assertCreated()->json('data.id');

        $all = $this->api('GET', 'orders', [], $mgr)->assertOk();
        $this->assertSame([$tue, $id], array_column($all->json('data'), 'id'), 'newest date first');
        $this->assertSame(2, $all->json('meta.total'));
        $this->assertSame([1, 0], array_column($all->json('data'), 'pending_adjustments') === [0, 1] ? [1, 0] : [0, 1]);

        $this->assertSame([$id], array_column($this->api('GET', 'orders?status=placed', [], $mgr)->json('data'), 'id'));
        $this->assertSame([$tue], array_column($this->api('GET', "orders?restaurant_id={$other}", [], $mgr)->json('data'), 'id'));
        $this->assertSame([$tue], array_column($this->api('GET', 'orders?from=2026-12-01&to=2026-12-31', [], $mgr)->json('data'), 'id'));
        $this->api('GET', 'orders?status=bogus', [], $mgr)->assertStatus(422);
        $this->api('GET', 'orders?from=2026-12-05&to=2026-12-01', [], $mgr)->assertStatus(422);
        $this->assertNotNull($rid);
    }

    public function test_employees_cannot_touch_orders(): void
    {
        [$id] = $this->orderToday();
        $emp = $this->employee();

        $this->api('GET', 'orders', [], $emp)->assertForbidden();
        $this->api('GET', "orders/{$id}", [], $emp)->assertForbidden();
        $this->setStatus($id, 'placed', $emp)->assertForbidden();
        $this->assertSame('prepared', DB::table('orders')->where('id', $id)->value('status'));
    }

    /** An order moved to $stage, plus a manager. */
    private function freshOrder(string $stage): array
    {
        $rid = (int) (DB::table('restaurants')->value('id') ?: $this->restaurant('Green Kitchen', true));
        if (! DB::table('meal_prices')->exists()) {
            $this->price(null, 100);
        }
        if (! DB::table('meal_selections')->where('meal_date', self::TODAY)->exists()) {
            $this->lunches(self::TODAY, 2);
        }
        $this->at('2026-11-30 11:00');
        $mgr = $this->manager();
        $id = (int) $this->api('POST', 'orders', ['order_date' => self::TODAY, 'restaurant_id' => $rid], $mgr)->assertCreated()->json('data.id');
        foreach (['prepared' => [], 'placed' => ['placed'], 'confirmed' => ['placed', 'confirmed']][$stage] as $to) {
            $this->setStatus($id, $to, $mgr)->assertOk();
        }

        return [$id, $mgr];
    }
}
