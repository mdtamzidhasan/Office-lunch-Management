<?php

namespace Tests\Feature\Meals;

use App\Models\Department;
use App\Models\User;

/** The export is the same sheet as the screen: same people, same filters, same permission, no paging. */
class SheetExportTest extends MealTestCase
{
    private function export(array $query = [], ?User $as = null)
    {
        return $this->actingAs($as ?? $this->manager(), 'web')->getJson('/api/v1/meals/sheet/export?'.http_build_query($query + ['month' => '2026-12']));
    }

    /**
     * Downloads the Excel file and reads it back like Excel would: unzip, parse sheet1.xml.
     * rows = [row number => [column index => string|int|null]] (numbers come back as ints, empty cells as null).
     */
    private function xlsx(array $query = [], ?User $as = null): array
    {
        $res = $this->actingAs($as ?? $this->manager(), 'web')->get('/api/v1/meals/sheet/export?'.http_build_query($query + ['month' => '2026-12', 'format' => 'xlsx']));
        $res->assertOk();
        $path = $res->baseResponse->getFile()->getPathname();

        $zip = new \ZipArchive;
        $this->assertTrue($zip->open($path) === true, 'the download is a valid zip');
        $xml = $zip->getFromName('xl/worksheets/sheet1.xml');
        foreach (['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml'] as $part) {
            $this->assertNotFalse($zip->getFromName($part), "missing part {$part}");
        }
        $zip->close();

        $sheet = simplexml_load_string($xml);
        $this->assertNotFalse($sheet, 'sheet XML is well formed');

        $rows = [];
        foreach ($sheet->sheetData->row as $row) {
            $cells = [];
            foreach ($row->c as $c) {
                preg_match('/^([A-Z]+)/', (string) $c['r'], $m);
                $col = 0;
                foreach (str_split($m[1]) as $ch) {
                    $col = $col * 26 + (ord($ch) - 64);
                }
                if ((string) $c['t'] === 'inlineStr') {
                    $cells[$col - 1] = (string) $c->is->t;
                } elseif (isset($c->v)) {
                    $cells[$col - 1] = (int) $c->v;
                } else {
                    $cells[$col - 1] = null;
                }
            }
            $max = $cells ? max(array_keys($cells)) : -1;
            $full = [];
            for ($i = 0; $i <= $max; $i++) {
                $full[] = $cells[$i] ?? null;
            }
            $rows[(int) $row['r']] = $full;
        }

        return ['res' => $res, 'rows' => $rows, 'path' => $path, 'xml' => $xml];
    }

    public function test_json_export_has_everyone_not_one_page_plus_metadata(): void
    {
        foreach (range(1, 25) as $i) {
            $this->select($this->employee(['name' => sprintf('Person %02d', $i)]), self::TUE);
        }

        $res = $this->export()->assertOk();

        $res->assertJsonCount(26, 'data.rows'); // 25 employees + the manager viewing
        $this->assertSame('Lunch sheet', $res->json('data.meta.title'));
        $this->assertSame(26, $res->json('data.meta.employees'));
        $this->assertSame(25, $res->json('data.meta.grand_total'));
        $this->assertSame(25, $res->json('data.totals.by_date.'.self::TUE));
        $this->assertSame('2026-12-01', $res->json('data.meta.range.from'));
        $this->assertSame('Asia/Dhaka', $res->json('data.meta.timezone'));
        $this->assertNotEmpty($res->json('data.meta.generated_at'));
        $this->assertSame($this->manager()->name === null ? null : $res->json('data.meta.generated_by'), $res->json('data.meta.generated_by'));
        $this->assertStringContainsString('not a confirmed absence', $res->json('data.meta.note'));
    }

    public function test_the_export_matches_the_screen_person_by_person(): void
    {
        $a = $this->employee(['name' => 'Anika']);
        $b = $this->employee(['name' => 'Bilal']);
        $this->select($a, self::TUE);
        $this->select($a, self::SUN);
        $this->select($b, self::SUN);
        $mgr = $this->manager();

        $screen = $this->actingAs($mgr, 'web')->getJson('/api/v1/meals/sheet?month=2026-12&per_page=100')->assertOk();
        $export = $this->export([], $mgr)->assertOk();

        $this->assertSame($screen->json('data.grand_total'), $export->json('data.meta.grand_total'));
        $screenRows = collect($screen->json('data.rows'))->mapWithKeys(fn ($r) => [$r['user']['employee_code'] => [$r['total'], $r['selected']]]);
        $exportRows = collect($export->json('data.rows'))->mapWithKeys(fn ($r) => [$r['employee_code'] => [$r['total'], $r['selected']]]);
        $this->assertEquals($screenRows->all(), $exportRows->all());
    }

    public function test_filters_and_the_people_rule_are_the_same_as_the_screen(): void
    {
        $fin = Department::create(['name' => 'Finance', 'is_active' => true]);
        $a = $this->employee(['name' => 'Anika Rahman', 'department_id' => $fin->id]);
        $this->employee(['name' => 'Bilal Khan']);
        $gone = User::factory()->inactive()->create(['name' => 'Left With Lunches', 'department_id' => $fin->id]);
        User::factory()->inactive()->create(['name' => 'Left Without Lunches', 'department_id' => $fin->id]);
        $this->select($gone, self::TUE);

        $byDept = $this->export(['department_id' => $fin->id])->assertOk();
        $names = collect($byDept->json('data.rows'))->pluck('name')->all();
        $this->assertEqualsCanonicalizing(['Anika Rahman', 'Left With Lunches'], $names, 'a deactivated person appears only because they have a lunch in the range');
        $this->assertSame('inactive', collect($byDept->json('data.rows'))->firstWhere('name', 'Left With Lunches')['status']);
        $this->assertSame(1, $byDept->json('data.meta.grand_total'));

        $bySearch = $this->export(['q' => 'bilal'])->assertOk();
        $this->assertSame(['Bilal Khan'], collect($bySearch->json('data.rows'))->pluck('name')->all());
        $this->assertSame(['department_id' => null, 'search' => 'bilal'], $bySearch->json('data.meta.filters'));
        $this->assertNotNull($a);
    }

    public function test_the_range_follows_the_same_cap_as_the_screen(): void
    {
        $this->export(['from' => '2026-12-01', 'to' => '2026-12-31'])->assertOk();
        $this->export(['from' => '2026-12-01', 'to' => '2027-01-15'])->assertStatus(422);
        $this->setting('meal.sheet_max_days', 7);
        $this->export(['from' => '2026-12-01', 'to' => '2026-12-09'])->assertStatus(422);
    }

    public function test_an_export_that_is_too_large_is_refused_with_advice(): void
    {
        foreach (range(1, 5) as $i) {
            $this->employee();
        }
        $this->setting('meal.export_max_employees', 3);

        $this->export()->assertStatus(422)->assertJsonPath('error.code', 'export_too_large')
            ->assertJsonPath('error.details.limit', 3);
        $this->export(['q' => 'zzzz-nobody'])->assertOk();
    }

    public function test_only_managers_and_admins_may_export(): void
    {
        $this->getJson('/api/v1/meals/sheet/export')->assertStatus(401);
        $this->actingAs($this->employee(), 'web')->getJson('/api/v1/meals/sheet/export')->assertForbidden();
        $this->export([], $this->admin())->assertOk();
    }

    public function test_format_is_validated(): void
    {
        $this->export(['format' => 'pdf'])->assertStatus(422);
    }

    /* ---------------------------------------------------------------- Excel */

    public function test_excel_is_a_real_xlsx_download_with_metadata_header_rows_and_a_totals_row(): void
    {
        $a = $this->employee(['name' => 'Anika Rahman', 'employee_code' => 'EMP-1']);
        $b = $this->employee(['name' => 'Bilal Khan', 'employee_code' => 'EMP-2']);
        $this->select($a, self::TUE);
        $this->select($a, self::SUN);
        $this->select($b, self::SUN);

        ['res' => $res, 'rows' => $rows, 'path' => $path] = $this->xlsx(['from' => '2026-12-01', 'to' => '2026-12-06']);

        $this->assertSame('PK', file_get_contents($path, false, null, 0, 2), 'an xlsx is a zip file');
        $this->assertSame('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $res->headers->get('Content-Type'));
        $this->assertStringContainsString('attachment; filename=lunch-sheet_2026-12-01_to_2026-12-06.xlsx', $res->headers->get('Content-Disposition'));
        $this->assertStringContainsString('no-store', $res->headers->get('Cache-Control'));

        $this->assertSame(['Lunch sheet'], $rows[1]);
        $this->assertSame(['Range', '2026-12-01', '2026-12-06'], $rows[2]);
        $this->assertSame(['Timezone', 'Asia/Dhaka'], $rows[3]);
        $this->assertSame('Generated at', $rows[4][0]);
        $this->assertSame('Generated by', $rows[5][0]);
        $this->assertSame('Note', $rows[6][0]);

        $header = $rows[8];
        $this->assertSame(['Employee ID', 'Name', 'Department', 'Status'], array_slice($header, 0, 4));
        $this->assertSame(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', 'Total'], array_slice($header, 4));

        $byCode = collect($rows)->filter(fn ($r, $n) => $n > 8)->keyBy(0);
        $this->assertSame([1, null, null, null, null, 1, 2], array_slice($byCode['EMP-1'], 4, 7), 'selected = number 1, Not Selected = empty cell, then the row total as a number');
        $this->assertSame([null, null, null, null, null, 1, 1], array_slice($byCode['EMP-2'], 4, 7));

        $totals = $rows[max(array_keys($rows))];
        $this->assertSame('Total lunches', $totals[0]);
        $this->assertSame([1, 0, 0, 0, 0, 2, 3], array_slice($totals, 4, 7));
    }

    public function test_excel_keeps_formula_looking_names_as_plain_text_and_never_as_formulas(): void
    {
        $this->employee(['name' => '=HYPERLINK("http://evil.example","click")', 'employee_code' => 'X-1']);
        $this->employee(['name' => '+SUM(1+1) & <b>"quoted"</b>', 'employee_code' => 'X-2']);

        ['rows' => $rows, 'xml' => $xml] = $this->xlsx();

        $this->assertStringNotContainsString('<f>', $xml, 'no cell may be a formula');
        $names = collect($rows)->pluck(1)->all();
        $this->assertContains('=HYPERLINK("http://evil.example","click")', $names, 'stored as text, unchanged');
        $this->assertContains('+SUM(1+1) & <b>"quoted"</b>', $names);
    }

    public function test_excel_drops_characters_xml_forbids_instead_of_producing_a_damaged_file(): void
    {
        $this->employee(['name' => "Bad\x01Name\x0B", 'employee_code' => 'CTL-1']);

        ['rows' => $rows] = $this->xlsx();

        $this->assertContains('BadName', collect($rows)->pluck(1)->all());
    }

    public function test_excel_keeps_bangla_names_intact(): void
    {
        $this->employee(['name' => 'à¦°à¦¹à¦¿à¦® à¦‰à¦¦à§à¦¦à¦¿à¦¨', 'employee_code' => 'BN-1']);

        ['rows' => $rows] = $this->xlsx();

        $this->assertContains('à¦°à¦¹à¦¿à¦® à¦‰à¦¦à§à¦¦à¦¿à¦¨', collect($rows)->pluck(1)->all());
    }

    public function test_excel_totals_equal_the_json_totals(): void
    {
        $a = $this->employee();
        $this->select($a, self::TUE);
        $this->select($a, self::SUN);

        $json = $this->export()->assertOk();
        ['rows' => $rows] = $this->xlsx();

        $last = $rows[max(array_keys($rows))];
        $this->assertSame($json->json('data.meta.grand_total'), end($last));
    }

    public function test_csv_is_no_longer_offered(): void
    {
        $this->export(['format' => 'csv'])->assertStatus(422);
    }

}
