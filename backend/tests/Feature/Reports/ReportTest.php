<?php

namespace Tests\Feature\Reports;

use App\Models\Department;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Meals\MealTestCase;
use Tests\Support\ReadsXlsx;

/** Fixed world: now = Mon 2026-11-30 09:00 Dhaka; weekend = Fri + Sat (Dec 4/5, 11/12, 18/19, 25/26). */
class ReportTest extends MealTestCase
{
    use ReadsXlsx;

    private function rep(string $type, array $q = [], ?User $as = null)
    {
        return $this->actingAs($as ?? $this->manager(), 'web')->getJson("/api/v1/reports/{$type}?".http_build_query($q));
    }

    private function dept(string $name): Department
    {
        return Department::create(['name' => $name, 'is_active' => true]);
    }

    private function cells(array $report): array
    {
        return array_column($report['rows'], 'cells');
    }

    /* ---------------------------------------------------------------- summary by day / week / month */

    public function test_the_daily_summary_counts_selected_lunches_and_explains_days_without_service(): void
    {
        [$a, $b] = [$this->employee(), $this->employee()];
        $this->select($a, self::TUE);
        $this->select($b, self::TUE);
        $this->select($a, self::SUN);
        $this->select($b, '2026-12-02', 'cancelled'); // cancelled: not a lunch

        $r = $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-06'])->assertOk()->json('data');

        $rows = $this->cells($r);
        $this->assertCount(6, $rows);
        $this->assertSame(['2026-12-01 Tue', 1, 2], array_slice($rows[0], 0, 3));
        $this->assertSame(['2026-12-02 Wed', 1, 0], array_slice($rows[1], 0, 3), 'cancelled is not counted');
        $this->assertSame('2026-12-04 Fri - no lunch service (weekend)', $rows[3][0]);
        $this->assertSame(0, $rows[3][1]);
        $this->assertSame(0, $rows[3][2]);
        $this->assertNull($rows[3][3], 'no average for a day without service');
        $this->assertTrue($r['rows'][3]['muted']);
        $this->assertFalse($r['rows'][0]['muted']);
        $this->assertSame(['2026-12-06 Sun', 1, 1], array_slice($rows[5], 0, 3));

        $this->assertSame('Total', $r['totals'][0]);
        $this->assertSame(4, $r['totals'][1], 'four service days: Tue, Wed, Thu, Sun');
        $this->assertSame(3, $r['totals'][2]);
        $this->assertEquals(0.8, $r['totals'][3]);
        $this->assertSame('People who had at least one lunch', $r['stats'][0][0]);
        $this->assertSame(2, $r['stats'][0][1]);
        $this->assertSame('2026-12-01 (2 lunches)', $r['stats'][1][1]);
        $this->assertStringContainsString('not a confirmed absence', $r['note']);
    }

    public function test_a_holiday_is_explained_by_its_name_and_a_closed_workday_by_closed(): void
    {
        $this->holiday('2026-12-02', 'Test Holiday');
        DB::table('calendar_days')->insert(['date' => '2026-12-03', 'kind' => 'workday_override', 'name' => null, 'meals_enabled' => 0, 'source' => 'admin', 'created_at' => now(), 'updated_at' => now()]);

        $rows = $this->cells($this->rep('summary', ['from' => '2026-12-02', 'to' => '2026-12-03'])->json('data'));

        $this->assertSame('2026-12-02 Wed - no lunch service (holiday: Test Holiday)', $rows[0][0]);
        $this->assertSame('2026-12-03 Thu - no lunch service (closed)', $rows[1][0]);
    }

    public function test_deactivated_people_keep_their_history_and_dates_outside_the_range_are_ignored(): void
    {
        $gone = User::factory()->inactive()->create();
        $this->select($gone, '2026-12-02');
        $this->select($this->employee(), '2026-12-07'); // after the range
        $this->select($this->employee(), '2026-11-30'); // before the range

        $r = $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-03'])->json('data');

        $this->assertSame(1, $r['totals'][2]);
        $this->assertSame(1, $r['stats'][0][1]);
    }

    public function test_the_weekly_summary_groups_monday_to_sunday_and_clips_the_ends_of_the_range(): void
    {
        $e = $this->employee();
        $this->select($e, '2026-12-02');
        $this->select($e, '2026-12-08');
        $this->select($this->employee(), '2026-12-08');

        $rows = $this->cells($this->rep('summary', ['from' => '2026-12-02', 'to' => '2026-12-09', 'group' => 'week'])->json('data'));

        $this->assertCount(2, $rows);
        $this->assertSame('2 Dec 2026 to 6 Dec 2026', $rows[0][0]);
        $this->assertSame(3, $rows[0][1], 'Wed, Thu, Sun are service days (Fri, Sat are weekend)');
        $this->assertSame(1, $rows[0][2]);
        $this->assertSame('7 Dec 2026 to 9 Dec 2026', $rows[1][0]);
        $this->assertSame(3, $rows[1][1]);
        $this->assertSame(2, $rows[1][2]);
        $this->assertEquals(0.7, $rows[1][3]);
    }

    public function test_the_monthly_summary_splits_at_the_month_boundary(): void
    {
        $e = $this->employee();
        $this->select($e, '2026-11-30');
        $this->select($e, '2026-12-01');
        $this->select($this->employee(), '2026-12-01');

        $r = $this->rep('summary', ['from' => '2026-11-15', 'to' => '2026-12-15', 'group' => 'month'])->json('data');
        $rows = $this->cells($r);

        $this->assertCount(2, $rows);
        $this->assertSame('November 2026 (15-30)', $rows[0][0]);
        $this->assertSame(1, $rows[0][2]);
        $this->assertSame('December 2026 (1-15)', $rows[1][0]);
        $this->assertSame(2, $rows[1][2]);
        $this->assertSame(3, $r['totals'][2]);
        $this->assertSame('Month', $r['columns'][0]);
    }

    public function test_a_whole_calendar_month_is_labelled_without_a_day_range(): void
    {
        $rows = $this->cells($this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-31', 'group' => 'month'])->json('data'));

        $this->assertSame('December 2026', $rows[0][0]);
    }

    public function test_the_summary_can_be_limited_to_one_department(): void
    {
        $fin = $this->dept('Finance');
        $hr = $this->dept('HR');
        $this->select($this->employee(['department_id' => $fin->id]), self::TUE);
        $this->select($this->employee(['department_id' => $fin->id]), self::TUE);
        $this->select($this->employee(['department_id' => $hr->id]), self::TUE);

        $r = $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-01', 'department_id' => $fin->id])->json('data');

        $this->assertSame(2, $r['totals'][2]);
        $this->assertSame(['Department', 'Finance'], $r['filters'][1]);
    }

    /* ---------------------------------------------------------------- departments */

    public function test_the_department_report_counts_lunches_and_people_and_lists_everyone_without_a_department(): void
    {
        $fin = $this->dept('Finance');
        $hr = $this->dept('HR');
        $this->dept('Empty Dept');
        $a = $this->employee(['department_id' => $fin->id]);
        $b = $this->employee(['department_id' => $fin->id]);
        $c = $this->employee(['department_id' => $hr->id]);
        $d = $this->employee();
        $this->employee(['department_id' => $hr->id]); // no lunches
        $this->select($a, '2026-12-01');
        $this->select($a, '2026-12-02');
        $this->select($b, '2026-12-01');
        $this->select($d, '2026-12-01');
        $this->select($c, '2026-12-01', 'cancelled');

        $r = $this->rep('departments', ['from' => '2026-12-01', 'to' => '2026-12-31'])->assertOk()->json('data');
        $by = collect($this->cells($r))->keyBy(0);

        $this->assertEquals(['Finance', 2, 2, 3, 1.5], $by['Finance']);
        $this->assertEquals(['HR', 2, 0, 0, null], $by['HR']);
        $this->assertEquals(['No department', 2, 1, 1, 1.0], $by['No department'], 'the manager viewing counts as an active person without a department');
        $this->assertFalse($by->has('Empty Dept'), 'a department with nobody and no lunches is left out');
        $this->assertSame(4, $r['totals'][3]);
        $this->assertSame(3, $r['totals'][2]);
    }

    public function test_the_department_report_can_be_narrowed_and_marks_inactive_departments(): void
    {
        $fin = $this->dept('Finance');
        $old = Department::create(['name' => 'Old Team', 'is_active' => false]);
        $this->select($this->employee(['department_id' => $fin->id]), self::TUE);
        $this->select($this->employee(['department_id' => $old->id]), self::TUE);

        $all = collect($this->cells($this->rep('departments', ['from' => '2026-12-01', 'to' => '2026-12-31'])->json('data')))->pluck(0);
        $this->assertTrue($all->contains('Old Team (inactive)'));

        $one = $this->cells($this->rep('departments', ['from' => '2026-12-01', 'to' => '2026-12-31', 'department_id' => $fin->id])->json('data'));
        $this->assertSame(['Finance'], array_column($one, 0));
    }

    /* ---------------------------------------------------------------- employee history */

    public function test_the_employee_history_lists_service_days_with_lunch_or_no_choice_and_who_set_it(): void
    {
        $emp = $this->employee(['name' => 'Karim Hossain', 'employee_code' => 'EMP-9']);
        $this->select($emp, '2026-12-01');
        DB::table('meal_selections')->insert([
            'user_id' => $emp->id, 'meal_date' => '2026-12-03', 'status' => 'selected', 'source' => 'manager',
            'changed_by' => $this->manager()->id, 'override_reason' => 'forgot', 'created_at' => now(), 'updated_at' => now(),
        ]);

        $r = $this->rep('employee', ['from' => '2026-12-01', 'to' => '2026-12-06', 'user_id' => $emp->id])->assertOk()->json('data');
        $rows = $this->cells($r);

        $this->assertSame('Lunch history of Karim Hossain', $r['title']);
        $this->assertSame(['2026-12-01 Tue', 'Lunch', 'Employee', ''], $rows[0]);
        $this->assertSame(['2026-12-02 Wed', 'No choice made', '', ''], $rows[1]);
        $this->assertSame('2026-12-03 Thu', $rows[2][0]);
        $this->assertStringStartsWith('Manager: ', $rows[2][2]);
        $this->assertSame('forgot', $rows[2][3]);
        $this->assertSame('2026-12-06 Sun', $rows[3][0], 'Friday and Saturday are not listed');
        $this->assertCount(4, $rows);
        $this->assertSame(['Total lunches', 2, '', ''], $r['totals']);
        $this->assertSame(['Lunch service days in the range', 4], $r['stats'][0]);
        $this->assertSame(['Days with a lunch', 2], $r['stats'][1]);
        $this->assertSame(['Service days with no choice made', 2], $r['stats'][2]);
        $this->assertSame('EMP-9', $r['person']['employee_code']);
    }

    public function test_a_lunch_on_a_weekend_the_admin_opened_is_still_listed_and_a_deactivated_person_can_be_reported(): void
    {
        $gone = User::factory()->inactive()->create(['name' => 'Left Person']);
        $this->select($gone, self::FRI);

        $r = $this->rep('employee', ['from' => '2026-12-04', 'to' => '2026-12-05', 'user_id' => $gone->id])->assertOk()->json('data');

        $this->assertSame(['2026-12-04 Fri', 'Lunch', 'Employee', ''], $this->cells($r)[0]);
        $this->assertSame(['Account', 'Deactivated'], $r['filters'][2]);
    }

    public function test_the_employee_history_needs_a_real_employee(): void
    {
        $this->rep('employee', ['from' => '2026-12-01', 'to' => '2026-12-06'])->assertStatus(422)->assertJsonPath('error.details.user_id.0', 'Choose an employee.');
        $this->rep('employee', ['from' => '2026-12-01', 'to' => '2026-12-06', 'user_id' => 99999])->assertStatus(422);
        $this->rep('employee', ['from' => '2026-12-01', 'to' => '2026-12-06', 'user_id' => 'abc'])->assertStatus(422);
    }

    public function test_employee_lookup_finds_by_name_or_code_excludes_unapproved_people_and_treats_wildcards_literally(): void
    {
        $this->employee(['name' => 'Anika Rahman', 'employee_code' => 'EMP-1']);
        $this->employee(['name' => 'Bilal Khan', 'employee_code' => 'EMP-2']);
        User::factory()->inactive()->create(['name' => 'Anika Old', 'employee_code' => 'EMP-3']);
        User::factory()->pending()->create(['name' => 'Anika Pending']);
        User::factory()->rejected()->create(['name' => 'Anika Rejected']);

        $names = fn ($q) => collect($this->actingAs($this->manager(), 'web')->getJson('/api/v1/reports/employees?q='.urlencode($q))->assertOk()->json('data'))->pluck('name')->all();

        $this->assertSame(['Anika Old', 'Anika Rahman'], $names('anika'));
        $this->assertSame(['Bilal Khan'], $names('EMP-2'));
        $this->assertSame([], $names('%'), 'a percent sign is not a wildcard');
        $this->assertSame([], $names('_'));
        $this->assertGreaterThanOrEqual(3, count($names('')), 'no search lists the first people');
    }

    /* ---------------------------------------------------------------- validation, limits, permissions */

    public function test_the_range_is_required_ordered_and_capped_by_an_admin_setting(): void
    {
        $this->rep('summary')->assertStatus(422);
        $this->rep('summary', ['from' => '2026-12-05', 'to' => '2026-12-01'])->assertStatus(422);
        $this->rep('summary', ['from' => 'x', 'to' => '2026-12-01'])->assertStatus(422);

        $this->rep('summary', ['from' => '2026-01-01', 'to' => '2026-12-31'])->assertOk();
        $this->rep('summary', ['from' => '2026-01-01', 'to' => '2027-01-31'])->assertStatus(422)->assertJsonPath('error.code', 'range_too_large');

        $this->setting('report.max_days', 10);
        $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-11'])->assertStatus(422)->assertJsonPath('error.details.max_days', 10);
        $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-10'])->assertOk();
    }

    public function test_unknown_report_group_and_department_are_rejected(): void
    {
        $this->rep('profit', ['from' => '2026-12-01', 'to' => '2026-12-02'])->assertNotFound();
        $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-02', 'group' => 'year'])->assertStatus(422);
        $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-02', 'department_id' => 99999])->assertStatus(422);
        $this->rep('summary', ['from' => '2026-12-01', 'to' => '2026-12-02', 'department_id' => 'x'])->assertStatus(422);
    }

    public function test_options_give_today_the_timezone_and_the_cap(): void
    {
        $o = $this->actingAs($this->manager(), 'web')->getJson('/api/v1/reports/options')->assertOk()->json('data');

        $this->assertSame(['today' => '2026-11-30', 'timezone' => 'Asia/Dhaka', 'max_days' => 366], $o);
    }

    public function test_employees_cannot_see_or_export_reports(): void
    {
        $emp = $this->employee();
        $q = ['from' => '2026-12-01', 'to' => '2026-12-02'];

        $this->rep('summary', $q, $emp)->assertForbidden();
        $this->actingAs($emp, 'web')->getJson('/api/v1/reports/export/summary?'.http_build_query($q))->assertForbidden();
        $this->actingAs($emp, 'web')->getJson('/api/v1/reports/employees')->assertForbidden();
    }

    public function test_a_role_that_may_view_but_not_export_gets_the_screen_and_no_file(): void
    {
        $roleId = DB::table('roles')->insertGetId(['name' => 'viewer', 'label' => 'Viewer', 'is_system' => false, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('role_permissions')->insert(['role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('key', 'report.view')->value('id')]);
        $viewer = User::factory()->create(['role_id' => $roleId]);
        $q = ['from' => '2026-12-01', 'to' => '2026-12-02'];

        $this->rep('summary', $q, $viewer)->assertOk();
        $this->actingAs($viewer, 'web')->getJson('/api/v1/reports/export/summary?'.http_build_query($q))->assertForbidden();
    }

    public function test_the_number_of_queries_does_not_grow_with_the_range_or_the_data(): void
    {
        $mgr = $this->manager();
        $count = function (array $q) use ($mgr) {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->rep('summary', $q, $mgr)->assertOk();
            $n = count(DB::getQueryLog());
            DB::disableQueryLog();

            return $n;
        };
        $count(['from' => '2026-12-01', 'to' => '2026-12-03']); // warm-up (settings cache)
        $few = $count(['from' => '2026-12-01', 'to' => '2026-12-03']);

        foreach (range(1, 30) as $i) {
            $this->select($this->employee(), '2026-12-'.str_pad((string) (($i % 28) + 1), 2, '0', STR_PAD_LEFT));
        }
        $many = $count(['from' => '2026-01-01', 'to' => '2026-12-31', 'group' => 'day']);

        $this->assertSame($few, $many, "query count grew from {$few} to {$many}");
    }

    /* ---------------------------------------------------------------- Excel */

    public function test_the_excel_file_has_the_metadata_filters_header_rows_and_totals_of_the_screen(): void
    {
        $fin = $this->dept('Finance');
        $a = $this->employee(['department_id' => $fin->id]);
        $this->select($a, '2026-12-01');
        $this->select($a, '2026-12-06');
        $mgr = $this->manager();
        $q = ['from' => '2026-12-01', 'to' => '2026-12-06', 'department_id' => $fin->id];

        $screen = $this->rep('summary', $q, $mgr)->json('data');
        $res = $this->actingAs($mgr, 'web')->get('/api/v1/reports/export/summary?'.http_build_query($q));
        $res->assertOk();
        $x = $this->readXlsx($res);
        $rows = $x['rows'];

        $this->assertSame('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $res->headers->get('Content-Type'));
        $this->assertStringContainsString('attachment; filename=lunch-summary_2026-12-01_to_2026-12-06.xlsx', $res->headers->get('Content-Disposition'));
        $this->assertStringContainsString('no-store', $res->headers->get('Cache-Control'));
        $this->assertSame(['Lunch summary by day'], $rows[1]);
        $this->assertSame(['Range', '2026-12-01', '2026-12-06'], $rows[2]);
        $this->assertSame(['Grouped by', 'day'], $rows[3]);
        $this->assertSame(['Department', 'Finance'], $rows[4]);
        $this->assertSame(['Timezone', 'Asia/Dhaka'], $rows[5]);
        $this->assertSame('Generated at', $rows[6][0]);
        $this->assertSame(['Generated by', $mgr->name], $rows[7]);
        $this->assertSame('Note', $rows[8][0]);
        $this->assertSame(['People who had at least one lunch', 1], $rows[9]);

        $headerRow = collect($rows)->search(fn ($r) => ($r[0] ?? null) === 'Day');
        $this->assertSame($screen['columns'], $rows[$headerRow]);
        $this->assertSame(['2026-12-01 Tue', 1, 1, 1], array_slice($rows[$headerRow + 1], 0, 4));
        $last = $rows[max(array_keys($rows))];
        $this->assertSame(['Total', 4, 2], array_slice($last, 0, 3));
        $this->assertEquals(0.5, $last[3]);
        $this->assertCount(6 + 1, array_filter(array_keys($rows), fn ($n) => $n > $headerRow), 'one row per day, plus the totals row');
    }

    public function test_each_report_type_exports_and_names_its_file(): void
    {
        $emp = $this->employee(['employee_code' => 'EMP-77']);
        $mgr = $this->manager();
        $base = ['from' => '2026-12-01', 'to' => '2026-12-03'];

        foreach ([['departments', $base, 'lunch-departments_2026-12-01_to_2026-12-03.xlsx'], ['employee', $base + ['user_id' => $emp->id], 'lunch-employee-EMP-77_2026-12-01_to_2026-12-03.xlsx']] as [$type, $q, $file]) {
            $res = $this->actingAs($mgr, 'web')->get("/api/v1/reports/export/{$type}?".http_build_query($q));
            $res->assertOk();
            $this->assertStringContainsString("filename={$file}", $res->headers->get('Content-Disposition'));
            $this->assertNotEmpty($this->readXlsx($res)['rows']);
        }
    }

    public function test_excel_keeps_formula_looking_names_as_text_and_the_export_follows_the_same_limits(): void
    {
        Department::create(['name' => '=HYPERLINK("http://evil.example","x")', 'is_active' => true]);
        $e = $this->employee(['department_id' => Department::query()->first()->id]);
        $this->select($e, self::TUE);
        $mgr = $this->manager();

        $res = $this->actingAs($mgr, 'web')->get('/api/v1/reports/export/departments?from=2026-12-01&to=2026-12-02');
        $x = $this->readXlsx($res);

        $this->assertStringNotContainsString('<f>', $x['xml']);
        $this->assertContains('=HYPERLINK("http://evil.example","x")', array_column($x['rows'], 0));

        $this->actingAs($mgr, 'web')->getJson('/api/v1/reports/export/departments?from=2026-01-01&to=2028-12-31')->assertStatus(422)->assertJsonPath('error.code', 'range_too_large');
        $this->actingAs($mgr, 'web')->getJson('/api/v1/reports/export/employee?from=2026-12-01&to=2026-12-02')->assertStatus(422);
        $this->actingAs($mgr, 'web')->getJson('/api/v1/reports/export/nothing?from=2026-12-01&to=2026-12-02')->assertNotFound();
    }
}
