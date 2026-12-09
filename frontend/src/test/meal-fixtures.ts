import type { MealCalendarData, MealDay, SheetData } from '../lib/meals';

/** A December 2026 calendar as the server would send it for "now = Mon 30 Nov 2026, 09:00 in Dhaka". */
export const NOW_ISO = '2026-11-30T03:00:00+00:00'; // 09:00 Asia/Dhaka
export const TODAY = '2026-11-30';

const pad = (n: number) => String(n).padStart(2, '0');

export function makeCalendar(month = '2026-12', over: Record<string, Partial<MealDay>> = {}, canOverride = false): MealCalendarData {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days: MealDay[] = [];
  for (let d = 1; d <= count; d++) {
    const date = `${y}-${pad(m)}-${pad(d)}`;
    const iso = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1; // 1 = Mon ... 7 = Sun
    let state: MealDay['state'] = 'open';
    let reason: MealDay['reason'] = null;
    if (iso === 5 || iso === 6) {
      state = 'unavailable';
      reason = 'weekend';
    } else if (date < TODAY) state = 'past';
    else if (date === TODAY) state = 'open';
    else if (date > '2026-12-30') state = 'beyond_horizon';
    const day: MealDay = {
      date, weekday: iso, state, selected: false, reason, holiday_name: null,
      cutoff_at: `${date}T04:30:00+00:00`,
      can_edit: false, can_override: false,
      ...over[date],
    };
    // the server derives the flags from the final state, so do the same after any override
    day.can_edit = day.state === 'open';
    day.can_override = canOverride && day.state === 'locked';
    days.push(day);
  }
  return {
    month, timezone: 'Asia/Dhaka', today: TODAY, now: NOW_ISO, cutoff_time: '10:30', cutoff_day_offset: 0,
    horizon_end: '2026-12-30', selected_count: days.filter((d) => d.selected).length, days,
  };
}

export function makeSheet(over: Partial<SheetData> = {}): SheetData {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  const weekday = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return {
    range: { from: dates[0], to: dates[dates.length - 1] },
    timezone: 'Asia/Dhaka',
    days: dates.map((d) => ({
      date: d, weekday: weekday(d),
      state: weekday(d) === 5 || weekday(d) === 6 ? 'unavailable' : 'open',
      reason: weekday(d) === 5 || weekday(d) === 6 ? 'weekend' : null, holiday_name: null,
      total: d === '2026-12-01' ? 2 : 0,
    })),
    rows: [
      { user: { id: 11, name: 'Anika Rahman', employee_code: 'EMP-11', status: 'active', department: 'Finance' }, selected: ['2026-12-01'], total: 1 },
      { user: { id: 12, name: 'Bilal Khan', employee_code: 'EMP-12', status: 'active', department: 'HR' }, selected: ['2026-12-01'], total: 1 },
      { user: { id: 13, name: 'Chandra Das', employee_code: 'EMP-13', status: 'inactive', department: null }, selected: [], total: 0 },
    ],
    grand_total: 2,
    ...over,
  };
}
