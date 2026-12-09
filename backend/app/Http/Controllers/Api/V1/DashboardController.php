<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Services\MealCalendar;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use App\Support\AuditPresenter;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Manager / Admin dashboard. Every number is computed in SQL, on OFFICE-timezone dates, from
 * 'selected' lunches only (Not Selected is never a lunch, and "not selected yet" is never called an absence).
 *
 * The caller needs meal.view_all. Two sections are further restricted so the dashboard never shows
 * more than the person could already open elsewhere:
 *   pending_registrations  needs user.view   (otherwise null)
 *   recent_activity        needs audit.view  (otherwise null)
 */
class DashboardController extends Controller
{
    public function __construct(private readonly MealCalendar $calendar, private readonly SettingsService $settings)
    {
    }

    public function show(Request $request): JsonResponse
    {
        $user = $request->user();
        $now = $this->calendar->now();
        $today = $this->calendar->today();
        $tomorrow = $today->addDay();
        $monthStart = $today->startOfMonth();
        $monthEnd = $today->endOfMonth()->startOfDay();

        // calendar rows for everything we look at: today ... the look-ahead window (one query)
        $lookahead = max(1, $this->settings->int('dashboard.lookahead_days', 14));
        $windowEnd = $today->addDays($lookahead);
        $calRows = $this->calendar->rows($today->format('Y-m-d'), $windowEnd->format('Y-m-d'));

        // selected lunches per date: this month plus tomorrow (which may fall in next month), one query
        $countsTo = $monthEnd > $tomorrow ? $monthEnd : $tomorrow;
        $perDate = DB::table('meal_selections')->where('status', 'selected')
            ->whereBetween('meal_date', [$monthStart->format('Y-m-d'), $countsTo->format('Y-m-d')])
            ->selectRaw('meal_date, COUNT(*) as n')->groupBy('meal_date')->pluck('n', 'meal_date');
        $monthTotal = 0;
        foreach ($perDate as $date => $n) {
            if ($date <= $monthEnd->format('Y-m-d')) {
                $monthTotal += (int) $n;
            }
        }

        $activeEmployees = (int) DB::table('users')->where('status', 'active')->whereNull('deleted_at')->count();

        // "not selected yet" for a date = active employees with NO selected lunch on it (a count of
        // people who have not chosen, not of people who are absent)
        $notSelected = function (string $date) use ($activeEmployees): int {
            $chosen = (int) DB::table('meal_selections as m')->join('users as u', 'u.id', '=', 'm.user_id')
                ->where('m.meal_date', $date)->where('m.status', 'selected')
                ->where('u.status', 'active')->whereNull('u.deleted_at')->count();

            return max(0, $activeEmployees - $chosen);
        };

        $describe = function (CarbonImmutable $day) use ($calRows, $now, $perDate, $notSelected): array {
            $key = $day->format('Y-m-d');
            $info = $this->calendar->state($day, $calRows->get($key), $now);
            $service = $info['state'] !== MealCalendar::STATE_UNAVAILABLE;

            return [
                'date' => $key,
                'selected' => (int) ($perDate[$key] ?? 0),
                'service' => $service,
                'reason' => $info['reason'],
                'holiday_name' => $info['holiday_name'],
                'state' => $info['state'],
                'locked' => $info['state'] === MealCalendar::STATE_LOCKED || $info['state'] === MealCalendar::STATE_PAST,
                'cutoff_at' => $service ? $info['cutoff_at']->toIso8601String() : null,
                'not_selected' => $service ? $notSelected($key) : null,
            ];
        };

        $todayInfo = $describe($today);
        $tomorrowInfo = $describe($tomorrow);

        // the "relevant" date: today if there is a lunch service today, otherwise the next day that has one
        $relevant = null;
        for ($d = $today; $d <= $windowEnd; $d = $d->addDay()) {
            $key = $d->format('Y-m-d');
            if ($this->calendar->state($d, $calRows->get($key), $now)['state'] !== MealCalendar::STATE_UNAVAILABLE) {
                $relevant = match ($key) {
                    $todayInfo['date'] => $todayInfo,
                    $tomorrowInfo['date'] => $tomorrowInfo,
                    default => $describe($d),
                };
                break;
            }
        }

        return ApiResponse::success([
            'generated_at' => $now->toIso8601String(),
            'timezone' => $this->calendar->timezone(),
            'today' => $today->format('Y-m-d'),
            'employees' => ['active' => $activeEmployees],
            'meals' => [
                'today' => $todayInfo,
                'tomorrow' => $tomorrowInfo,
                'month' => ['month' => $monthStart->format('Y-m'), 'total' => $monthTotal],
            ],
            'not_selected' => $relevant === null ? null : [
                'date' => $relevant['date'], 'count' => $relevant['not_selected'], 'locked' => $relevant['locked'], 'cutoff_at' => $relevant['cutoff_at'],
            ],
            'pending_registrations' => $user->hasPermission('user.view')
                ? (int) DB::table('users')->where('status', 'pending')->whereNull('deleted_at')->count() : null,
            'recent_activity' => $user->hasPermission('audit.view') ? $this->recentActivity() : null,
        ]);
    }

    /** Last administrative actions (not employees' own sign-ups), newest first, with readable names. */
    private function recentActivity(): array
    {
        $limit = min(50, max(1, $this->settings->int('dashboard.recent_activity_limit', 10)));
        $rows = DB::table('audit_logs')->whereIn('source', ['admin', 'manager', 'system'])
            ->orderByDesc('id')->limit($limit)->get();

        return AuditPresenter::present($rows);
    }
}