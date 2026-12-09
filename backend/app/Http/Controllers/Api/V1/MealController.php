<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\MealCalendar;
use App\Services\SelectionService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class MealController extends Controller
{
    public function __construct(
        private readonly MealCalendar $calendar,
        private readonly SelectionService $selections,
        private readonly SettingsService $settings,
    ) {
    }

    /** The signed-in person's month: one entry per day with its state. Always their own data. */
    public function calendar(Request $request): JsonResponse
    {
        $data = $request->validate(['month' => ['nullable', 'date_format:Y-m']]);
        $user = $request->user();
        $tz = $this->calendar->timezone();

        $first = isset($data['month'])
            ? CarbonImmutable::createFromFormat('!Y-m', $data['month'], $tz)
            : $this->calendar->today()->startOfMonth();

        $today = $this->calendar->today();
        if ($first < $today->subMonths(36) || $first > $today->addMonths(36)) {
            throw ValidationException::withMessages(['month' => ['That month is out of range.']]);
        }

        $last = $first->endOfMonth()->startOfDay();
        $rows = $this->calendar->rows($first->format('Y-m-d'), $last->format('Y-m-d'));
        $mine = DB::table('meal_selections')->where('user_id', $user->getKey())
            ->whereBetween('meal_date', [$first->format('Y-m-d'), $last->format('Y-m-d')])
            ->pluck('status', 'meal_date');

        $canOverride = $user->hasPermission('meal.override');
        $allowPast = $this->settings->bool('meal.override_allow_past');
        $now = $this->calendar->now();

        $days = [];
        $selectedCount = 0;
        for ($d = $first; $d <= $last; $d = $d->addDay()) {
            $key = $d->format('Y-m-d');
            $info = $this->calendar->state($d, $rows->get($key), $now);
            $selected = ($mine[$key] ?? null) === 'selected';
            $selectedCount += $selected ? 1 : 0;

            $days[] = [
                'date' => $key,
                'weekday' => $d->dayOfWeekIso,
                'state' => $info['state'],
                'selected' => $selected,
                'reason' => $info['reason'],
                'holiday_name' => $info['holiday_name'],
                'cutoff_at' => in_array($info['state'], [MealCalendar::STATE_OPEN, MealCalendar::STATE_LOCKED], true)
                    ? $info['cutoff_at']->toIso8601String() : null,
                'can_edit' => $info['state'] === MealCalendar::STATE_OPEN,
                'can_override' => $canOverride && ($info['state'] === MealCalendar::STATE_LOCKED
                    || ($info['state'] === MealCalendar::STATE_PAST && $allowPast)),
            ];
        }

        return ApiResponse::success([
            'month' => $first->format('Y-m'),
            'timezone' => $tz,
            'today' => $today->format('Y-m-d'),
            'now' => $now->toIso8601String(),          // the SERVER clock, for the on-screen countdown
            'cutoff_time' => $this->settings->string('meal.cutoff_time', '10:30'),
            'cutoff_day_offset' => $this->settings->int('meal.cutoff_day_offset', 0),
            'horizon_end' => $this->calendar->horizonEnd($today)->format('Y-m-d'),
            'selected_count' => $selectedCount,
            'days' => $days,
        ]);
    }

    /** Select (true) or cancel (false) the signed-in person's own lunch for one date. Idempotent. */
    public function set(Request $request, string $date): JsonResponse
    {
        $this->assertRealDate($date);
        $body = $request->validate(['selected' => ['required', 'boolean'], 'reason' => ['nullable', 'string', 'max:500']]);

        $result = $this->selections->change($request->user(), $date, (bool) $body['selected'], $request->user(), $body['reason'] ?? null);

        return ApiResponse::success($result);
    }

    public function bulk(Request $request): JsonResponse
    {
        $max = $this->settings->int('meal.bulk_max_dates', 62);
        $body = $request->validate([
            'dates' => ['required', 'array', 'min:1', "max:{$max}"],
            'dates.*' => ['required', 'date_format:Y-m-d'],
            'selected' => ['required', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        foreach ($body['dates'] as $date) {
            $this->assertRealDate($date, 'dates');
        }

        $out = $this->selections->bulk($request->user(), $body['dates'], (bool) $body['selected'], $request->user(), $body['reason'] ?? null);

        // 200 even when some dates failed: the per-date results say exactly what happened.
        return ApiResponse::success($out['results'], 200, ['summary' => $out['summary']]);
    }

    /** A Lunch Manager / Admin sets one employee's lunch. After the cut-off this is an override (reason required). */
    public function setForUser(Request $request, User $user, string $date): JsonResponse
    {
        $this->assertRealDate($date);
        $body = $request->validate(['selected' => ['required', 'boolean'], 'reason' => ['nullable', 'string', 'max:500']]);

        $result = $this->selections->change($user, $date, (bool) $body['selected'], $request->user(), $body['reason'] ?? null);

        return ApiResponse::success($result);
    }

    private function assertRealDate(string $date, string $field = 'date'): void
    {
        if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || ! checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) {
            throw ValidationException::withMessages([$field => ['That is not a real date (use YYYY-MM-DD).']]);
        }
    }
}
