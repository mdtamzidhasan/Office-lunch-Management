<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\MealCalendar;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use App\Support\XlsxWriter;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * The paper sheet, digitally: employees as rows, dates as columns, totals computed in SQL.
 * Only 'selected' lunches are counted; Not Selected is never a lunch and never a confirmed absence.
 *
 * WHO APPEARS (the rule for historical reports versus current operational lists):
 *  - every ACTIVE matching employee is listed (so a manager can see who has not chosen yet);
 *  - a DEACTIVATED employee is listed only if they have at least one selected lunch inside the range,
 *    so past totals and exports stay correct, and is labelled by status;
 *  - a deactivated employee with no lunches in the range is not listed.
 * The export uses exactly the same rule, filters and permission as the screen.
 */
class MealSheetController extends Controller
{
    public function __construct(private readonly MealCalendar $calendar, private readonly SettingsService $settings)
    {
    }

    public function show(Request $request): JsonResponse
    {
        $ctx = $this->resolve($request);
        $base = $ctx['base'];
        [$f, $t] = [$ctx['from'], $ctx['to']];

        $perPage = min(
            (int) ($ctx['q']['per_page'] ?? $this->settings->int('pagination.default_per_page', 20)),
            $this->settings->int('pagination.max_per_page', 100),
        );
        $page = (clone $base)->with('department')->orderBy('name')->orderBy('id')->paginate($perPage);

        // one query for the rows on this page, one for the totals over EVERYONE who matches
        $selectedByUser = $this->selectedFor($page->getCollection()->pluck('id'), $f, $t);
        $totals = $this->totals($base, $f, $t);

        return ApiResponse::success([
            'range' => ['from' => $f, 'to' => $t],
            'timezone' => $this->calendar->timezone(),
            'days' => $this->days($ctx['fromDate'], $ctx['toDate'], $totals),
            'rows' => $page->getCollection()->map(fn (User $u) => $this->row($u, $selectedByUser))->values(),
            'grand_total' => (int) $totals->sum(),
        ], 200, [
            'page' => $page->currentPage(), 'per_page' => $page->perPage(), 'total' => $page->total(), 'last_page' => $page->lastPage(),
        ]);
    }

    /**
     * Export-ready data: the same sheet without paging. JSON by default, or `format=xlsx`, a real Excel
     * file (text is stored as text, never as a formula, so nothing a user typed can run in Excel; Bangla
     * names are kept). PDF/branded reports come with the reports phase.
     */
    public function export(Request $request): JsonResponse|BinaryFileResponse
    {
        $request->validate(['format' => ['nullable', 'in:json,xlsx']]);
        $ctx = $this->resolve($request);
        $base = $ctx['base'];
        [$f, $t] = [$ctx['from'], $ctx['to']];

        $max = $this->settings->int('meal.export_max_employees', 2000);
        $count = (clone $base)->count();
        if ($count > $max) {
            throw new ApiException('export_too_large',
                "This export would list {$count} employees; the limit is {$max}. Narrow it with a department or a search.", 422,
                ['count' => $count, 'limit' => $max]);
        }

        $users = (clone $base)->with('department')->orderBy('name')->orderBy('id')->get();
        $selectedByUser = $this->selectedFor($users->pluck('id'), $f, $t);
        $totals = $this->totals($base, $f, $t);
        $days = $this->days($ctx['fromDate'], $ctx['toDate'], $totals);
        $rows = $users->map(fn (User $u) => $this->row($u, $selectedByUser))->values();

        $meta = [
            'title' => 'Lunch sheet',
            'generated_at' => $this->calendar->now()->toIso8601String(),
            'generated_by' => $request->user()->name,
            'timezone' => $this->calendar->timezone(),
            'range' => ['from' => $f, 'to' => $t],
            'filters' => ['department_id' => $ctx['q']['department_id'] ?? null, 'search' => $ctx['q']['q'] ?? null],
            'employees' => $rows->count(),
            'grand_total' => (int) $totals->sum(),
            'note' => 'Only selected lunches are counted. An empty cell means no choice was made; it is not a confirmed absence.',
        ];

        if (($request->query('format') ?? 'json') !== 'xlsx') {
            return ApiResponse::success([
                'meta' => $meta,
                'days' => $days,
                'rows' => $rows->map(fn ($r) => [
                    'employee_code' => $r['user']['employee_code'], 'name' => $r['user']['name'],
                    'department' => $r['user']['department'], 'status' => $r['user']['status'],
                    'selected' => $r['selected'], 'total' => $r['total'],
                ])->values(),
                'totals' => ['by_date' => collect($days)->pluck('total', 'date'), 'grand' => $meta['grand_total']],
            ]);
        }

        $xlsx = new XlsxWriter('Lunch sheet');
        $xlsx->addRow([$meta['title']], XlsxWriter::STYLE_BOLD);
        $xlsx->addRow(['Range', $meta['range']['from'], $meta['range']['to']]);
        $xlsx->addRow(['Timezone', $meta['timezone']]);
        $xlsx->addRow(['Generated at', $meta['generated_at']]);
        $xlsx->addRow(['Generated by', $meta['generated_by']]);
        $xlsx->addRow(['Note', $meta['note']]);
        $xlsx->addRow([]);
        $headerRow = $xlsx->addRow(array_merge(['Employee ID', 'Name', 'Department', 'Status'], array_column($days, 'date'), ['Total']), XlsxWriter::STYLE_HEADER);
        foreach ($rows as $r) {
            $set = array_flip($r['selected']->all());
            $xlsx->addRow(array_merge(
                [$r['user']['employee_code'], $r['user']['name'], $r['user']['department'] ?? '', $r['user']['status']],
                array_map(fn ($d) => isset($set[$d['date']]) ? ['v' => 1, 's' => XlsxWriter::STYLE_CENTER] : null, $days),
                [['v' => (int) $r['total'], 's' => XlsxWriter::STYLE_CENTER]],
            ));
        }
        $xlsx->addRow(array_merge(['Total lunches', '', '', ''], array_map('intval', array_column($days, 'total')), [(int) $meta['grand_total']]), XlsxWriter::STYLE_TOTAL);
        $xlsx->freeze(4, $headerRow)->widths(array_merge([14, 28, 20, 11], array_fill(0, count($days), 11), [9]));

        $path = $xlsx->save();
        $filename = "lunch-sheet_{$f}_to_{$t}.xlsx";

        return response()->download($path, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Cache-Control' => 'no-store',
        ])->deleteFileAfterSend(true);
    }

    /* ---------------------------------------------------------------- shared by show() and export() */

    /** @return array{q:array, from:string, to:string, fromDate:CarbonImmutable, toDate:CarbonImmutable, base:Builder} */
    private function resolve(Request $request): array
    {
        $q = $request->validate([
            'month' => ['nullable', 'date_format:Y-m'],
            'from' => ['nullable', 'date_format:Y-m-d', 'required_with:to'],
            'to' => ['nullable', 'date_format:Y-m-d', 'required_with:from', 'after_or_equal:from'],
            'department_id' => ['nullable', 'integer'],
            'q' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1'],
        ]);

        $tz = $this->calendar->timezone();
        if (isset($q['from'])) {
            $from = $this->calendar->parseDate($q['from']);
            $to = $this->calendar->parseDate($q['to']);
        } else {
            $first = isset($q['month']) ? CarbonImmutable::createFromFormat('!Y-m', $q['month'], $tz) : $this->calendar->today()->startOfMonth();
            $from = $first;
            $to = $first->endOfMonth()->startOfDay();
        }

        $maxDays = $this->settings->int('meal.sheet_max_days', 31);
        if ($from->diffInDays($to) + 1 > $maxDays) {
            throw ValidationException::withMessages(['to' => ["The range may cover at most {$maxDays} days."]]);
        }
        $f = $from->format('Y-m-d');
        $t = $to->format('Y-m-d');

        $base = User::query()
            ->when($q['department_id'] ?? null, fn ($b, $v) => $b->where('department_id', $v))
            ->when($q['q'] ?? null, function ($b, $term) {
                $like = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $term).'%';
                $b->where(fn ($w) => $w->whereRaw("name LIKE ? ESCAPE '\\'", [$like])->orWhereRaw("employee_code LIKE ? ESCAPE '\\'", [$like]));
            })
            ->where(fn ($w) => $w->where('status', 'active')->orWhereExists(
                fn ($s) => $s->select(DB::raw(1))->from('meal_selections as h')
                    ->whereColumn('h.user_id', 'users.id')->where('h.status', 'selected')->whereBetween('h.meal_date', [$f, $t])
            ));

        return ['q' => $q, 'from' => $f, 'to' => $t, 'fromDate' => $from, 'toDate' => $to, 'base' => $base];
    }

    private function selectedFor($userIds, string $f, string $t)
    {
        return DB::table('meal_selections')->whereIn('user_id', $userIds)->where('status', 'selected')
            ->whereBetween('meal_date', [$f, $t])->get(['user_id', 'meal_date'])->groupBy('user_id');
    }

    /** meal_date => number of selected lunches, over everyone the filters match (not just one page). */
    private function totals(Builder $base, string $f, string $t)
    {
        return DB::table('meal_selections')->where('status', 'selected')->whereBetween('meal_date', [$f, $t])
            ->whereIn('user_id', (clone $base)->select('users.id'))
            ->selectRaw('meal_date, COUNT(*) as n')->groupBy('meal_date')->pluck('n', 'meal_date');
    }

    private function days(CarbonImmutable $from, CarbonImmutable $to, $totals): array
    {
        $rowsCal = $this->calendar->rows($from->format('Y-m-d'), $to->format('Y-m-d'));
        $now = $this->calendar->now();
        $days = [];
        for ($d = $from; $d <= $to; $d = $d->addDay()) {
            $key = $d->format('Y-m-d');
            $info = $this->calendar->state($d, $rowsCal->get($key), $now);
            $days[] = [
                'date' => $key, 'weekday' => $d->dayOfWeekIso, 'state' => $info['state'],
                'reason' => $info['reason'], 'holiday_name' => $info['holiday_name'],
                'total' => (int) ($totals[$key] ?? 0),
            ];
        }

        return $days;
    }

    private function row(User $u, $selectedByUser): array
    {
        $dates = ($selectedByUser[$u->id] ?? collect())->pluck('meal_date')->values();

        return [
            'user' => [
                'id' => $u->id, 'name' => $u->name, 'employee_code' => $u->employee_code,
                'status' => $u->status->value, 'department' => $u->department?->name,
            ],
            'selected' => $dates,
            'total' => $dates->count(),
        ];
    }
}
