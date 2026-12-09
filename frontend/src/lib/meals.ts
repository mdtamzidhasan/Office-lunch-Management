/** Types and date helpers for the lunch screens. Dates are plain office-local YYYY-MM-DD strings; maths is done in UTC so the browser's own timezone can never shift a day. */

export type DayState = 'open' | 'locked' | 'past' | 'unavailable' | 'beyond_horizon' | 'not_open_yet';

export interface MealDay {
  date: string;
  weekday: number; // ISO: 1 = Monday ... 7 = Sunday
  state: DayState;
  selected: boolean;
  reason: 'weekend' | 'holiday' | 'closed' | null;
  holiday_name: string | null;
  cutoff_at: string | null;
  can_edit: boolean;
  can_override: boolean;
}

export interface MealCalendarData {
  month: string;
  timezone: string;
  today: string;
  now: string; // the SERVER clock
  cutoff_time: string;
  cutoff_day_offset: number;
  horizon_end: string;
  selected_count: number;
  days: MealDay[];
}

export interface BulkResult {
  date: string;
  ok: boolean;
  changed?: boolean;
  override?: boolean;
  status?: string;
  code?: string;
  message?: string;
}

export interface SheetDay {
  date: string;
  weekday: number;
  state: DayState;
  reason: 'weekend' | 'holiday' | 'closed' | null;
  holiday_name: string | null;
  total: number;
}

export interface SheetRow {
  user: { id: number; name: string; employee_code: string; status: string; department: string | null };
  selected: string[];
  total: number;
}

export interface SheetData {
  range: { from: string; to: string };
  timezone: string;
  days: SheetDay[];
  rows: SheetRow[];
  grand_total: number;
}

export interface DashboardDay {
  date: string;
  selected: number;
  service: boolean;
  reason: 'weekend' | 'holiday' | 'closed' | null;
  holiday_name: string | null;
  state: DayState;
  locked: boolean;
  cutoff_at: string | null;
  not_selected: number | null;
}

export interface ActivityItem {
  id: number;
  occurred_at: string;
  actor: string | null;
  source: string;
  action: string;
  label: string;
  target: string | null;
  detail: string | null;
}

export interface DashboardData {
  generated_at: string;
  timezone: string;
  today: string;
  employees: { active: number };
  meals: { today: DashboardDay; tomorrow: DashboardDay; month: { month: string; total: number } };
  not_selected: { date: string; count: number; locked: boolean; cutoff_at: string | null } | null;
  pending_registrations: number | null;
  recent_activity: ActivityItem[] | null;
}

export interface CalendarDayRow {
  date: string;
  kind: 'holiday' | 'weekend_enabled' | 'workday_override';
  name: string | null;
  meals_enabled: boolean;
  source: string;
  selected_meals: number;
}

export interface SettingItem {
  key: string;
  group: string;
  type: string;
  label: string;
  description: string;
  value: unknown;
}

const utc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(date: string, n: number): string {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function formatDay(date: string, style: 'long' | 'short' = 'long'): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: style === 'long' ? 'long' : 'short',
    day: 'numeric',
    month: style === 'long' ? 'long' : 'short',
    timeZone: 'UTC',
  }).format(utc(date));
}

export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(`${month}-01`));
}

export const weekdayShort = (iso: number) => ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][iso];
export const weekdayLong = (iso: number) => ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][iso];

/** "10:30 AM" for an instant, shown in the office timezone. */
export function formatClock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(new Date(iso));
}

/** "10:30" (HH:MM, 24 h) to "10:30 AM". */
export function formatCutoff(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "1 h 20 min", "45 min", "less than a minute". */
export function formatRemaining(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'less than a minute';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** What a day shows and says: one text used both on screen and in the accessible name. */
export function dayLabel(d: MealDay): { icon: string; text: string } {
  switch (d.state) {
    case 'open':
      return d.selected ? { icon: '✓', text: 'Lunch selected' } : { icon: '○', text: 'Not selected' };
    case 'locked':
      return { icon: '\u{1F512}', text: d.selected ? 'Selected, locked' : 'Locked' };
    case 'past':
      return d.selected ? { icon: '✓', text: 'Had a lunch' } : { icon: '', text: 'Past' };
    case 'unavailable':
      return {
        icon: '⊘',
        text: d.reason === 'holiday' ? d.holiday_name || 'Holiday' : d.reason === 'weekend' ? 'Weekend' : 'Lunches closed',
      };
    case 'beyond_horizon':
      return { icon: '', text: 'Not open yet' };
    case 'not_open_yet':
      return { icon: '', text: 'Opens later' };
  }
}

/** Why a day cannot be changed, in a sentence (for the screen-reader announcement). */
export function whyNotEditable(d: MealDay): string {
  const when = formatDay(d.date);
  switch (d.state) {
    case 'locked':
      return `${when} is locked because the cut-off has passed.`;
    case 'past':
      return `${when} is already over.`;
    case 'unavailable':
      return `${when}: ${d.reason === 'weekend' ? 'weekend, no lunches' : d.reason === 'holiday' ? `${d.holiday_name || 'holiday'}, no lunches` : 'lunches are closed'}.`;
    case 'beyond_horizon':
      return `${when} is further ahead than lunches can be booked.`;
    case 'not_open_yet':
      return `Selection for ${when} has not opened yet.`;
    default:
      return '';
  }
}
