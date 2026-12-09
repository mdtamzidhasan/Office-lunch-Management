<?php

namespace Tests\Feature\Audit;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Meals\MealTestCase;
use Tests\Support\ReadsXlsx;

class AuditLogTest extends MealTestCase
{
    use ReadsXlsx;

    private function entry(string $action, string $source = 'admin', ?int $actorId = null, ?int $entityId = null, string $entityType = 'user', ?array $before = null, ?array $after = null, ?string $at = null): int
    {
        return DB::table('audit_logs')->insertGetId([
            'occurred_at' => $at ?? now()->utc()->format('Y-m-d H:i:s.v'), 'actor_id' => $actorId, 'source' => $source, 'action' => $action,
            'entity_type' => $entityType, 'entity_id' => $entityId,
            'before' => $before === null ? null : json_encode($before), 'after' => $after === null ? null : json_encode($after),
            'ip_address' => '10.0.0.5', 'request_id' => 'req-1',
        ]);
    }

    private function audit(array $q = [], ?User $as = null)
    {
        return $this->actingAs($as ?? $this->admin(), 'web')->getJson('/api/v1/admin/audit?'.http_build_query($q));
    }

    public function test_the_log_lists_newest_first_with_readable_names_and_the_raw_before_and_after(): void
    {
        $admin = $this->admin();
        $emp = $this->employee(['name' => 'Karim Hossain']);
        $a = $this->entry('user.activated', 'admin', $admin->id, $emp->id, 'user', ['status' => 'pending'], ['status' => 'active']);
        $b = $this->entry('settings.changed', 'admin', $admin->id, null, 'settings', ['meal.cutoff_time' => '10:30'], ['meal.cutoff_time' => '11:00']);

        $res = $this->audit(['per_page' => 2], $admin)->assertOk();
        $rows = $res->json('data');

        $this->assertSame([$b, $a], array_column($rows, 'id'));
        $this->assertSame('Changed settings', $rows[0]['label']);
        $this->assertSame('meal.cutoff_time', $rows[0]['detail']);
        $this->assertSame(['meal.cutoff_time' => '10:30'], $rows[0]['before']);
        $this->assertSame('Activated an account', $rows[1]['label']);
        $this->assertSame('Karim Hossain', $rows[1]['target']);
        $this->assertSame($admin->name, $rows[1]['actor']);
        $this->assertSame('10.0.0.5', $rows[1]['ip_address']);
        $this->assertSame('user', $rows[1]['entity_type']);
        $this->assertSame(2, $res->json('meta.per_page'));
        $this->assertGreaterThanOrEqual(2, $res->json('meta.total'));
    }

    public function test_a_missing_actor_is_shown_as_system_and_unknown_actions_get_a_readable_label(): void
    {
        $this->entry('something.brand_new', 'system');

        $row = $this->audit(['action' => 'something.brand_new'])->json('data.0');

        $this->assertSame('System', $row['actor']);
        $this->assertSame('Something brand new', $row['label']);
    }

    public function test_dates_are_office_days_not_utc_days(): void
    {
        // 18:30 UTC on 1 Dec is 00:30 on 2 Dec in Dhaka
        $id = $this->entry('test.boundary', 'system', null, null, 'user', null, null, '2026-12-01 18:30:00.000');

        $ids = fn ($q) => array_column($this->audit($q + ['action' => 'test.boundary'])->json('data'), 'id');

        $this->assertSame([$id], $ids(['from' => '2026-12-02', 'to' => '2026-12-02']));
        $this->assertSame([], $ids(['from' => '2026-12-01', 'to' => '2026-12-01']), 'not part of the office day of 1 December');
        $this->assertSame([$id], $ids(['to' => '2026-12-02']));
        $this->assertSame([], $ids(['from' => '2026-12-03']));
    }

    public function test_it_filters_by_action_source_and_person_and_treats_wildcards_literally(): void
    {
        $alice = User::factory()->admin()->create(['name' => 'Alice Admin']);
        $bob = User::factory()->manager()->create(['name' => 'Bob Manager']);
        $a = $this->entry('test.one', 'admin', $alice->id);
        $b = $this->entry('test.two', 'manager', $bob->id);
        $c = $this->entry('test.one', 'system', null);

        $ids = fn ($q) => array_column($this->audit($q + ['per_page' => 100])->json('data'), 'id');

        $this->assertEqualsCanonicalizing([$a, $c], array_intersect($ids(['action' => 'test.one']), [$a, $b, $c]));
        $this->assertSame([$b], array_values(array_intersect($ids(['source' => 'manager']), [$a, $b, $c])));
        $this->assertSame([$a], array_values(array_intersect($ids(['q' => 'alice']), [$a, $b, $c])));
        $this->assertSame([], $ids(['q' => '%']), 'a percent sign matches nothing special');
        $this->audit(['source' => 'hacker'])->assertStatus(422);
        $this->audit(['from' => '2026-12-05', 'to' => '2026-12-01'])->assertStatus(422);
    }

    public function test_secrets_are_redacted_before_they_ever_reach_the_log(): void
    {
        $admin = $this->admin();
        app(\App\Services\AuditLogger::class)->log('user.updated', 'user', $admin->id, null, ['email' => 'x@example.com', 'password' => 'Secret123!', 'nested' => ['token' => 'abc']], 'admin', $admin);

        $body = $this->audit(['action' => 'user.updated'], $admin)->getContent();

        $this->assertStringNotContainsString('Secret123!', $body);
        $this->assertStringNotContainsString('"abc"', $body);
        $this->assertStringContainsString('[redacted]', $body);
    }

    public function test_there_is_no_way_to_change_or_delete_an_entry(): void
    {
        $admin = $this->admin();
        $id = $this->entry('test.immutable');

        foreach (['put', 'patch', 'delete', 'post'] as $verb) {
            $this->actingAs($admin, 'web')->json($verb, "/api/v1/admin/audit/{$id}")->assertStatus(404);
            $this->actingAs($admin, 'web')->json($verb, '/api/v1/admin/audit')->assertStatus(405);
        }

        // and the database itself refuses UPDATE and DELETE through a trigger (the refusal dooms the surrounding
        // test transaction, so only its presence is asserted here; docs/04 records the direct check)
        $this->assertNotNull(DB::selectOne("SELECT name FROM sys.triggers WHERE name = 'trg_audit_logs_append_only' AND parent_id = OBJECT_ID('audit_logs')"));
        $this->assertSame('test.immutable', DB::table('audit_logs')->where('id', $id)->value('action'));
    }

    public function test_only_people_with_audit_permission_can_read_it(): void
    {
        $this->audit([], $this->manager())->assertForbidden();
        $this->audit([], $this->employee())->assertForbidden();
        $this->actingAs($this->manager(), 'web')->getJson('/api/v1/admin/audit/export')->assertForbidden();
        $this->actingAs($this->manager(), 'web')->getJson('/api/v1/admin/audit/options')->assertForbidden();
    }

    public function test_options_list_the_actions_that_exist_with_readable_names(): void
    {
        $this->entry('user.activated');
        $this->entry('order.generated', 'manager');

        $o = $this->actingAs($this->admin(), 'web')->getJson('/api/v1/admin/audit/options')->assertOk()->json('data');
        $labels = array_column($o['actions'], 'label', 'action');

        $this->assertSame('Activated an account', $labels['user.activated']);
        $this->assertSame('Made a restaurant order', $labels['order.generated']);
        $this->assertSame(['employee', 'manager', 'admin', 'system'], $o['sources']);
        $this->assertSame('Asia/Dhaka', $o['timezone']);
        $sorted = array_column($o['actions'], 'label');
        $this->assertSame($sorted, collect($sorted)->sort()->values()->all(), 'sorted by label');
    }

    public function test_the_order_and_restaurant_entries_name_what_they_are_about(): void
    {
        $rid = DB::table('restaurants')->insertGetId(['name' => 'Green Kitchen', 'status' => 'active', 'is_default' => 1, 'created_at' => now(), 'updated_at' => now()]);
        $oid = DB::table('orders')->insertGetId([
            'order_date' => '2026-12-01', 'restaurant_id' => $rid, 'version' => 1, 'status' => 'placed', 'estimated_qty' => 3, 'unit_price' => 100,
            'estimated_total' => 300, 'created_by' => $this->admin()->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->entry('order.status_changed', 'manager', null, $oid, 'order', ['status' => 'prepared'], ['status' => 'placed', 'note' => 'sent']);
        $this->entry('restaurant.updated', 'admin', null, $rid, 'restaurant', ['phone' => null], ['phone' => '017']);

        $rows = collect($this->audit(['per_page' => 2])->json('data'))->keyBy('action');

        $this->assertSame('Order for 2026-12-01 (Green Kitchen)', $rows['order.status_changed']['target']);
        $this->assertSame('prepared to placed, sent', $rows['order.status_changed']['detail']);
        $this->assertSame('Green Kitchen', $rows['restaurant.updated']['target']);
        $this->assertSame('phone', $rows['restaurant.updated']['detail']);
    }

    public function test_the_excel_export_has_the_metadata_filters_and_one_row_per_entry(): void
    {
        $admin = $this->admin();
        $emp = $this->employee(['name' => 'Karim Hossain']);
        $this->entry('test.export', 'admin', $admin->id, $emp->id, 'user', ['status' => 'pending'], ['status' => 'active']);
        $this->entry('test.export', 'system', null);

        $res = $this->actingAs($admin, 'web')->get('/api/v1/admin/audit/export?'.http_build_query(['action' => 'test.export', 'from' => '2026-11-30']));
        $res->assertOk();
        $x = $this->readXlsx($res);
        $rows = $x['rows'];

        $this->assertSame('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $res->headers->get('Content-Type'));
        $this->assertStringContainsString('attachment; filename=audit-log_2026-11-30.xlsx', $res->headers->get('Content-Disposition'));
        $this->assertSame(['Audit log'], $rows[1]);
        $this->assertSame(['Range', '2026-11-30', 'now'], $rows[2]);
        $this->assertSame(['Action', 'test.export'], $rows[3]);
        $this->assertSame(['Timezone', 'Asia/Dhaka'], $rows[4]);
        $this->assertSame(['Generated by', $admin->name], $rows[6]);
        $this->assertSame(['Entries', 2], $rows[7]);
        $header = collect($rows)->search(fn ($r) => ($r[0] ?? null) === 'Time');
        $this->assertSame(['Time', 'Who', 'Source', 'What', 'About', 'Detail', 'Action code', 'Before', 'After', 'IP address'], $rows[$header]);
        $data = array_values(array_filter($rows, fn ($k) => $k > $header, ARRAY_FILTER_USE_KEY));
        $this->assertCount(2, $data);
        $this->assertSame('System', $data[0][1], 'newest first: the system entry');
        $this->assertSame('Karim Hossain', $data[1][4]);
        $this->assertSame('{"status":"pending"}', $data[1][7]);
        $this->assertSame('2026-11-30 09:00:00', $data[0][0], 'times are office-local');
    }

    public function test_an_export_that_is_too_large_is_refused_with_advice(): void
    {
        $this->entry('test.big');
        $this->entry('test.big');
        $this->setting('audit.export_max_rows', 1);

        $this->actingAs($this->admin(), 'web')->getJson('/api/v1/admin/audit/export?action=test.big')
            ->assertStatus(422)->assertJsonPath('error.code', 'export_too_large')->assertJsonPath('error.details.limit', 1);
    }

    public function test_the_dashboard_activity_still_uses_the_same_names(): void
    {
        $admin = $this->admin();
        $emp = $this->employee(['name' => 'Karim Hossain']);
        $this->entry('user.activated', 'admin', $admin->id, $emp->id);

        $row = $this->actingAs($admin, 'web')->getJson('/api/v1/meals/dashboard')->json('data.recent_activity.0');

        $this->assertSame('Activated an account', $row['label']);
        $this->assertSame('Karim Hossain', $row['target']);
        $this->assertArrayNotHasKey('before', $row, 'the dashboard never carries raw before/after');
    }
}
