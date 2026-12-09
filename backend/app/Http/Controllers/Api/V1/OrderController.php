<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Services\MealCalendar;
use App\Services\OrderService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Restaurant orders for managers and admins (permission order.manage on every route).
 * Ids are looked up inside the actions (not route-model-bound) so the permission check always runs first.
 */
class OrderController extends Controller
{
    private const STATUSES = ['prepared', 'placed', 'confirmed', 'delivered', 'cancelled'];

    public function __construct(
        private readonly OrderService $orders,
        private readonly MealCalendar $calendar,
        private readonly SettingsService $settings,
    ) {
    }

    /** What the "generate order" form needs: active restaurants, which one is the default, and today's date. */
    public function options(): JsonResponse
    {
        $today = $this->calendar->today()->format('Y-m-d');

        return ApiResponse::success([
            'today' => $today,
            'timezone' => $this->calendar->timezone(),
            'currency' => $this->settings->string('office.currency', 'BDT'),
            'require_cutoff_passed' => $this->settings->bool('order.require_cutoff_passed', true),
            'restaurants' => DB::table('restaurants')->where('status', 'active')->orderByDesc('is_default')->orderBy('name')->get()
                ->map(fn ($r) => ['id' => (int) $r->id, 'name' => $r->name, 'is_default' => (bool) $r->is_default])->values(),
        ]);
    }

    public function preview(Request $request): JsonResponse
    {
        $q = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'restaurant_id' => ['required', 'integer'],
        ]);

        return ApiResponse::success($this->orders->preview($q['date'], (int) $q['restaurant_id']));
    }

    public function index(Request $request): JsonResponse
    {
        $q = $request->validate([
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'restaurant_id' => ['nullable', 'integer'],
            'per_page' => ['nullable', 'integer', 'min:1'],
        ]);

        $query = DB::table('orders as o')->join('restaurants as r', 'r.id', '=', 'o.restaurant_id')
            ->when($q['from'] ?? null, fn ($b, $v) => $b->where('o.order_date', '>=', $v))
            ->when($q['to'] ?? null, fn ($b, $v) => $b->where('o.order_date', '<=', $v))
            ->when($q['status'] ?? null, fn ($b, $v) => $b->where('o.status', $v))
            ->when($q['restaurant_id'] ?? null, fn ($b, $v) => $b->where('o.restaurant_id', $v))
            ->select('o.*', 'r.name as restaurant_name');

        $perPage = min((int) ($q['per_page'] ?? $this->settings->int('pagination.default_per_page', 20)), $this->settings->int('pagination.max_per_page', 100));
        $page = $query->orderByDesc('o.order_date')->orderByDesc('o.id')->paginate($perPage);

        $pending = DB::table('order_adjustments')->whereIn('order_id', $page->pluck('id'))->whereNull('resolved_at')
            ->selectRaw('order_id, COUNT(*) as n')->groupBy('order_id')->pluck('n', 'order_id');

        return ApiResponse::success(
            $page->getCollection()->map(fn ($o) => $this->summary($o, (int) ($pending[$o->id] ?? 0)))->values(),
            200,
            ['page' => $page->currentPage(), 'per_page' => $page->perPage(), 'total' => $page->total(), 'last_page' => $page->lastPage()],
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'order_date' => ['required', 'date_format:Y-m-d'],
            'restaurant_id' => ['required', 'integer'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        $id = $this->orders->generate($request->user(), $data['order_date'], (int) $data['restaurant_id'], $data['notes'] ?? null);

        return ApiResponse::success($this->detail($id), 201);
    }

    public function show(int $order): JsonResponse
    {
        return ApiResponse::success($this->detail($order));
    }

    public function status(Request $request, int $order): JsonResponse
    {
        $data = $request->validate([
            'to' => ['required', Rule::in(self::STATUSES)],
            'note' => ['nullable', 'string', 'max:500'],
            'actual_qty' => ['nullable', 'integer', 'min:0', 'max:1000000'],
        ]);
        $this->exists($order);

        $this->orders->transition($request->user(), $order, $data['to'], $data['note'] ?? null, isset($data['actual_qty']) ? (int) $data['actual_qty'] : null);

        return ApiResponse::success($this->detail($order));
    }

    public function actual(Request $request, int $order): JsonResponse
    {
        $data = $request->validate(['actual_qty' => ['required', 'integer', 'min:0', 'max:1000000']]);
        $this->exists($order);

        $this->orders->setActual($request->user(), $order, (int) $data['actual_qty']);

        return ApiResponse::success($this->detail($order));
    }

    public function recount(Request $request, int $order): JsonResponse
    {
        $this->exists($order);
        $result = $this->orders->recount($request->user(), $order);

        return ApiResponse::success($this->detail($order) + ['recounted' => $result['changed']]);
    }

    public function resolveAdjustment(Request $request, int $order, int $adjustment): JsonResponse
    {
        $this->exists($order);
        $this->orders->resolveAdjustment($request->user(), $order, $adjustment);

        return ApiResponse::success($this->detail($order));
    }

    /* ---------------------------------------------------------------- shaping */

    private function exists(int $id): void
    {
        if (! DB::table('orders')->where('id', $id)->exists()) {
            throw new ApiException('not_found', 'That order does not exist.', 404);
        }
    }

    private function iso(?string $utc): ?string
    {
        return $utc === null ? null : CarbonImmutable::parse($utc, 'UTC')->toIso8601String();
    }

    private function summary(object $o, int $pending): array
    {
        return [
            'id' => (int) $o->id, 'order_date' => $o->order_date, 'version' => (int) $o->version, 'status' => $o->status,
            'restaurant' => ['id' => (int) $o->restaurant_id, 'name' => $o->restaurant_name],
            'estimated_qty' => (int) $o->estimated_qty, 'unit_price' => (float) $o->unit_price, 'estimated_total' => (float) $o->estimated_total,
            'actual_qty' => $o->actual_qty === null ? null : (int) $o->actual_qty,
            'actual_total' => $o->actual_total === null ? null : (float) $o->actual_total,
            'pending_adjustments' => $pending,
        ];
    }

    private function detail(int $id): array
    {
        $o = DB::table('orders as o')->join('restaurants as r', 'r.id', '=', 'o.restaurant_id')
            ->where('o.id', $id)->select('o.*', 'r.name as restaurant_name', 'r.contact_person', 'r.phone', 'r.address')->first();
        if (! $o) {
            throw new ApiException('not_found', 'That order does not exist.', 404);
        }

        $history = DB::table('order_status_history as h')->leftJoin('users as u', 'u.id', '=', 'h.actor_id')
            ->where('h.order_id', $id)->orderBy('h.id')->get(['h.from_status', 'h.to_status', 'h.note', 'h.created_at', 'u.name as actor']);

        $adjustments = DB::table('order_adjustments as a')->leftJoin('users as u', 'u.id', '=', 'a.user_id')->leftJoin('users as c', 'c.id', '=', 'a.created_by')
            ->where('a.order_id', $id)->orderBy('a.id')
            ->get(['a.id', 'a.delta_qty', 'a.meal_date', 'a.reason', 'a.resolved_at', 'a.created_at', 'u.name as employee', 'c.name as changed_by']);

        // who is on the kitchen list right now (the live selections), grouped for the restaurant
        $people = DB::table('meal_selections as m')->join('users as u', 'u.id', '=', 'm.user_id')->leftJoin('departments as d', 'd.id', '=', 'u.department_id')
            ->where('m.meal_date', $o->order_date)->where('m.status', 'selected')->orderBy('u.name')->orderBy('u.id')
            ->get(['u.name', 'u.employee_code', 'd.name as department']);
        $departments = $people->groupBy(fn ($p) => $p->department ?? 'No department')->map(fn ($g, $name) => ['department' => $name, 'quantity' => $g->count()])->sortBy('department')->values();

        $pendingNet = (int) $adjustments->whereNull('resolved_at')->sum('delta_qty');
        $next = OrderService::TRANSITIONS[$o->status] ?? [];

        // array_merge, not "+": the detail's fuller `restaurant` must replace the summary's short one
        return array_merge($this->summary($o, $adjustments->whereNull('resolved_at')->count()), [
            'notes' => $o->notes,
            'restaurant' => ['id' => (int) $o->restaurant_id, 'name' => $o->restaurant_name, 'contact_person' => $o->contact_person, 'phone' => $o->phone, 'address' => $o->address],
            'created_at' => $this->iso($o->created_at), 'placed_at' => $this->iso($o->placed_at),
            'confirmed_at' => $this->iso($o->confirmed_at), 'delivered_at' => $this->iso($o->delivered_at),
            'timezone' => $this->calendar->timezone(),
            'currency' => $this->settings->string('office.currency', 'BDT'),
            'current_qty' => $people->count(),
            'differs_from_selections' => $people->count() !== (int) $o->estimated_qty,
            'pending_adjustment_net' => $pendingNet,
            'next_statuses' => array_values($next),
            'can_recount' => $o->status === 'prepared',
            'can_set_actual' => in_array($o->status, ['placed', 'confirmed', 'delivered'], true),
            'departments' => $departments,
            'employees' => $people->map(fn ($p) => ['name' => $p->name, 'employee_code' => $p->employee_code, 'department' => $p->department])->values(),
            'history' => $history->map(fn ($h) => [
                'from' => $h->from_status, 'to' => $h->to_status, 'note' => $h->note, 'actor' => $h->actor, 'at' => $this->iso($h->created_at),
            ])->values(),
            'adjustments' => $adjustments->map(fn ($a) => [
                'id' => (int) $a->id, 'delta' => (int) $a->delta_qty, 'meal_date' => $a->meal_date, 'employee' => $a->employee, 'changed_by' => $a->changed_by,
                'reason' => $a->reason, 'resolved' => $a->resolved_at !== null, 'at' => $this->iso($a->created_at),
            ])->values(),
        ]);
    }
}
