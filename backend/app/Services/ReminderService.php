<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * "Choose your lunch" reminders shortly before the cut-off (NOT-01).
 *
 * Run every minute by the scheduler. For every day whose cut-off falls inside the next
 * `notify.reminder_minutes_before_cutoff` minutes, each ACTIVE person who may choose lunches and has NOT
 * selected that day gets one notification. Running again never sends a second one (checked per person and day),
 * so a missed or repeated run is harmless. Weekends, holidays and days that are not open for choosing are skipped.
 * Everything comes from Admin-editable settings (on/off switch, lead time, cut-off rule).
 */
class ReminderService
{
    public function __construct(
        private readonly MealCalendar $calendar,
        private readonly SettingsService $settings,
        private readonly NotificationService $notifications,
    ) {
    }

    /** @return int how many reminders were created */
    public function run(): int
    {
        if (! $this->settings->bool('notify.reminders_enabled', true)) {
            return 0;
        }

        $lead = max(1, $this->settings->int('notify.reminder_minutes_before_cutoff', 30));
        $now = $this->calendar->now();
        $today = $this->calendar->today();
        $offset = max(0, $this->settings->int('meal.cutoff_day_offset', 0));
        $tz = $this->calendar->timezone();
        $sent = 0;

        $last = $today->addDays($offset + 1)->format('Y-m-d');
        $calendar = $this->calendar->rows($today->format('Y-m-d'), $last);

        for ($day = $today; $day->format('Y-m-d') <= $last; $day = $day->addDay()) {
            $date = $day->format('Y-m-d');
            $info = $this->calendar->state($day, $calendar->get($date), $now);
            $cutoff = $info['cutoff_at'];

            // only days people can still choose, whose cut-off is within the lead time and still ahead
            if ($info['state'] !== MealCalendar::STATE_OPEN || $now >= $cutoff || $now < $cutoff->subMinutes($lead)) {
                continue;
            }

            $sent += $this->remindFor($date, $day, $cutoff, $tz);
        }

        return $sent;
    }

    private function remindFor(string $date, CarbonImmutable $day, CarbonImmutable $cutoff, string $tz): int
    {
        $people = DB::table('users as u')
            ->where('u.status', 'active')->whereNull('u.deleted_at')
            ->whereIn('u.role_id', fn ($q) => $q->select('rp.role_id')->from('role_permissions as rp')
                ->join('permissions as p', 'p.id', '=', 'rp.permission_id')->where('p.key', 'meal.manage_own'))
            ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('meal_selections as m')
                ->whereColumn('m.user_id', 'u.id')->where('m.meal_date', $date)->where('m.status', 'selected'))
            ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('notifications as n')
                ->whereColumn('n.user_id', 'u.id')->where('n.type', 'cutoff_reminder')->whereRaw("JSON_VALUE(n.data, '$.date') = ?", [$date]))
            ->pluck('u.id');

        $title = 'Choose your lunch for '.$day->format('D j M');
        $body = 'Choices close at '.$cutoff->setTimezone($tz)->format('g:i A')." ({$tz}). You have not chosen a lunch for this day yet.";
        $data = json_encode(['date' => $date, 'cutoff_at' => $cutoff->toIso8601String()]);
        $now = now()->utc()->format('Y-m-d H:i:s.v');

        foreach ($people->chunk(200) as $chunk) {
            DB::table('notifications')->insert($chunk->map(fn ($id) => [
                'user_id' => $id, 'type' => 'cutoff_reminder', 'title' => $title, 'body' => $body, 'data' => $data,
                'created_at' => $now, 'updated_at' => $now,
            ])->all());
        }

        return $people->count();
    }
}
