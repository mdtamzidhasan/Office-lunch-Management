import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it } from 'vitest';
import { DEPARTMENTS, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';
import { makeCalendar, makeSheet } from './meal-fixtures';

/** axe-core on the lunch screens and their states (open dialogs, bulk mode, errors). Colour contrast: contrast.test.ts. */
const employee = () => ok(makeUser({ permissions: ['meal.view_own', 'meal.manage_own'] }));
const manager = () => ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: ['meal.view_own', 'meal.manage_own', 'meal.override', 'meal.view_all', 'meal.manage_for_others'] }));
const admin = (p: string[]) => ok(makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: p }));
const cal = (over = {}, canOverride = false) => (c: { search: string }) => ok(makeCalendar(new URLSearchParams(c.search).get('month') ?? '2026-12', over, canOverride));
const dayButton = (date: string) => document.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;

describe('axe: My lunches', () => {
  const lunches = async (over = {}, me = employee(), canOverride = false, routes = {}) => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/meals/calendar': cal(over, canOverride), ...routes });
    const r = renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');
    return r;
  };

  it('the calendar with selected, locked, holiday and weekend days', async () => {
    const { container } = await lunches({
      '2026-12-02': { selected: true },
      '2026-12-03': { state: 'locked', selected: true },
      '2026-12-16': { state: 'unavailable', reason: 'holiday', holiday_name: 'Victory Day' },
    });
    await expectNoViolations(container);
  });

  it('after a change, with the status message', async () => {
    const { container } = await lunches({}, employee(), false, { 'PUT /api/v1/meals/2026-12-01': ok({ status: 'selected', changed: true }) });
    await userEvent.click(dayButton('2026-12-01'));
    await screen.findByText('Tuesday 1 December: lunch selected.');
    await expectNoViolations(container);
  });

  it('in the several-days mode with days picked', async () => {
    const { container } = await lunches();
    await userEvent.click(screen.getByRole('button', { name: 'Choose several days' }));
    await userEvent.click(dayButton('2026-12-01'));
    await userEvent.click(dayButton('2026-12-02'));
    await expectNoViolations(container);
  });

  it('with the bulk confirmation open', async () => {
    const { container } = await lunches();
    await userEvent.click(screen.getByRole('button', { name: 'Choose several days' }));
    await userEvent.click(dayButton('2026-12-01'));
    await userEvent.click(screen.getByRole('button', { name: 'Add lunches for picked days' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('with the bulk result showing a partial failure', async () => {
    const { container } = await lunches({}, employee(), false, {
      'POST /api/v1/meals/bulk': ok([{ date: '2026-12-01', ok: true, changed: true }, { date: '2026-12-02', ok: false, code: 'selection_locked', message: 'Closed.' }]),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Choose several days' }));
    await userEvent.click(dayButton('2026-12-01'));
    await userEvent.click(dayButton('2026-12-02'));
    await userEvent.click(screen.getByRole('button', { name: 'Add lunches for picked days' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add 2 lunches' }));
    await screen.findByRole('region', { name: 'Result of the last bulk change' });
    await expectNoViolations(container);
  });

  it('with the override dialog open and its required-reason error', async () => {
    const { container } = await lunches({ '2026-12-03': { state: 'locked' } }, manager(), true);
    await userEvent.click(dayButton('2026-12-03'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select the lunch' }));
    await within(dialog).findByText('Enter a reason.');
    await expectNoViolations(container);
  });

  it('with a load error', async () => {
    mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': fail(500, 'server_error', 'x') });
    const { container } = renderApp('/meals?month=2026-12');
    await screen.findByRole('alert');
    await expectNoViolations(container);
  });
});

describe('axe: lunch sheet', () => {
  const sheet = async (path: string, over = {}, me = manager()) => {
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/meals/sheet': ok(makeSheet(over), { page: 1, per_page: 20, total: 3, last_page: 2 }),
    });
    const r = renderApp(path);
    await screen.findByRole('table');
    return r;
  };

  it('month view', async () => {
    const { container } = await sheet('/meals/sheet?month=2026-12');
    await expectNoViolations(container);
  });

  it('one-day view', async () => {
    const day = makeSheet();
    day.days = [day.days[0]];
    const { container } = await sheet('/meals/sheet?view=day&date=2026-12-01', { days: day.days, range: { from: '2026-12-01', to: '2026-12-01' } });
    await expectNoViolations(container);
  });

  it('with the on-behalf dialog open', async () => {
    const { container } = await sheet('/meals/sheet?month=2026-12');
    await userEvent.click(screen.getByRole('button', { name: /Chandra Das, Wednesday 2 December: not selected/ }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('view-only manager', async () => {
    const view = ok(makeUser({ id: 20, name: 'Mina Manager', permissions: ['meal.view_own', 'meal.view_all'] }));
    const { container } = await sheet('/meals/sheet?month=2026-12', {}, view);
    await expectNoViolations(container);
  });
});

describe('axe: holidays and settings', () => {
  const rows = [
    { date: '2026-12-16', kind: 'holiday', name: 'Victory Day', meals_enabled: false, source: 'admin', selected_meals: 0 },
    { date: '2026-12-18', kind: 'weekend_enabled', name: null, meals_enabled: true, source: 'admin', selected_meals: 4 },
  ];
  const calendar = async (list = rows) => {
    mockBackend({
      'GET /api/v1/auth/me': admin(['calendar.manage']),
      'GET /api/v1/admin/calendar/days': ok(list, { year: 2026, weekend_days: [5, 6] }),
    });
    const r = renderApp('/admin/calendar?year=2026');
    await screen.findByText(/Weekend days are/);
    return r;
  };

  it('holidays list', async () => {
    const { container } = await calendar();
    await screen.findByRole('table');
    await expectNoViolations(container);
  });

  it('holidays empty', async () => {
    const { container } = await calendar([]);
    await screen.findByText('No special dates for 2026');
    await expectNoViolations(container);
  });

  it('add-a-date dialog', async () => {
    const { container } = await calendar();
    await userEvent.click(screen.getByRole('button', { name: 'Add a date' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('settings form', async () => {
    mockBackend({
      'GET /api/v1/auth/me': admin(['settings.manage']),
      'GET /api/v1/admin/settings': ok([
        { key: 'office.name', group: 'office', type: 'string', label: 'Office name', description: 'x', value: 'Office' },
        { key: 'office.timezone', group: 'office', type: 'string', label: 'Office timezone', description: 'x', value: 'Asia/Dhaka' },
        { key: 'calendar.weekend_days', group: 'calendar', type: 'json', label: 'Weekend days', description: 'ISO weekdays', value: [5, 6] },
        { key: 'meal.cutoff_time', group: 'meal', type: 'time', label: 'Cut-off time', description: 'x', value: '10:30' },
        { key: 'meal.cutoff_day_offset', group: 'meal', type: 'int', label: 'Offset', description: 'x', value: 0 },
        { key: 'meal.booking_horizon_value', group: 'meal', type: 'int', label: 'H', description: 'x', value: 1 },
        { key: 'meal.booking_horizon_unit', group: 'meal', type: 'string', label: 'U', description: 'x', value: 'month' },
        { key: 'meal.opening_window_days_before', group: 'meal', type: 'int', label: 'W', description: 'x', value: null },
        { key: 'meal.override_allow_past', group: 'meal', type: 'bool', label: 'O', description: 'x', value: false },
        { key: 'meal.bulk_max_dates', group: 'meal', type: 'int', label: 'B', description: 'x', value: 62 },
        { key: 'meal.sheet_max_days', group: 'meal', type: 'int', label: 'S', description: 'x', value: 31 },
      ]),
    });
    const { container } = renderApp('/admin/settings');
    await screen.findByLabelText(/^Cut-off time/);
    await expectNoViolations(container);
  });
});
