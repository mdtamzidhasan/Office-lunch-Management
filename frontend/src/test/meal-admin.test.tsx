import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CalendarDayRow, SettingItem } from '../lib/meals';
import { asEmployee, DEPARTMENTS, fail, makeUser, mockBackend, ok, renderApp } from './utils';
import { makeSheet } from './meal-fixtures';

const MGR = ['meal.view_own', 'meal.manage_own', 'meal.view_all', 'meal.manage_for_others', 'meal.override'];
const asManager = (perms = MGR) => ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: perms }));
const asAdmin = (perms: string[]) => ok(makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: perms }));

/* ================================================================== lunch sheet */

describe('Lunch sheet', () => {
  const backend = (me = asManager(), extra = {}, sheet = makeSheet()) =>
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/meals/sheet': ok(sheet, { page: 1, per_page: 20, total: 3, last_page: 1 }),
      ...extra,
    });

  it('shows employees down and days across, with totals per day and in all', async () => {
    backend();
    renderApp('/meals/sheet?month=2026-12');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: /Tuesday 1 Dec/ })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: /Friday 4 Dec, weekend/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Lunches per day/ })).toHaveTextContent('2');
    expect(screen.getByText(/2 lunches selected in December 2026/)).toBeInTheDocument();
    expect(screen.getByText(/3 people listed/)).toBeInTheDocument();
  });

  it('says in words who has and has not chosen (not colour or symbol alone) and that Not selected is not a lunch', async () => {
    backend();
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    expect(screen.getByText(/Not selected/, { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText(/not counted as a lunch and is not a confirmed absence/)).toBeInTheDocument();
    // a manager who can edit hears the state in each button's name
    const anika = screen.getByRole('row', { name: /Anika Rahman/ });
    expect(within(anika).getByRole('button', { name: /Tuesday 1 December: lunch selected/ })).toBeInTheDocument();
    expect(within(anika).getByRole('button', { name: /Wednesday 2 December: not selected/ })).toBeInTheDocument();
  });

  it('marks deactivated employees', async () => {
    backend();
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');
    expect(screen.getByRole('row', { name: /Chandra Das/ })).toHaveTextContent('Deactivated');
  });

  it('a manager adds a lunch for someone with a confirmation, sending only what is needed', async () => {
    const b = backend(asManager(), { 'PUT /api/v1/meals/users/13/2026-12-02': ok({ status: 'selected', changed: true }) });
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Chandra Das, Wednesday 2 December: not selected. Add lunch/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a lunch for Chandra Das?' });
    expect(dialog).toHaveTextContent('on their behalf');
    expect(within(dialog).getByLabelText(/Reason \(optional\)/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add lunch' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/meals/users/13/2026-12-02')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/meals/users/13/2026-12-02')[0].body).toEqual({ selected: true });
    expect(await screen.findByText('Chandra Das: lunch added for Wednesday 2 December.')).toBeInTheDocument();
  });

  it('removing an existing lunch is a remove action', async () => {
    const b = backend(asManager(), { 'PUT /api/v1/meals/users/11/2026-12-01': ok({ status: 'not_selected', changed: true }) });
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Anika Rahman, Tuesday 1 December: lunch selected. Remove lunch/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove lunch' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/meals/users/11/2026-12-01')[0].body).toEqual({ selected: false }));
  });

  it('a locked day needs a reason, and only people who may override can change it', async () => {
    const locked = makeSheet();
    locked.days[1] = { ...locked.days[1], state: 'locked' }; // Wed 2 Dec
    const b = backend(asManager(), { 'PUT /api/v1/meals/users/13/2026-12-02': ok({ status: 'selected', changed: true, override: true }) }, locked);
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Chandra Das, Wednesday 2 December: not selected. Add lunch/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('override and a reason is required');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add lunch' }));
    expect(await within(dialog).findByText('Enter a reason.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/meals/users/13/2026-12-02')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Phoned in');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add lunch' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/meals/users/13/2026-12-02')[0].body).toEqual({ selected: true, reason: 'Phoned in' }));
  });

  it('without the override permission a locked day cannot be changed at all', async () => {
    const locked = makeSheet();
    locked.days[1] = { ...locked.days[1], state: 'locked' };
    backend(asManager(['meal.view_own', 'meal.view_all', 'meal.manage_for_others']), {}, locked);
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    expect(screen.queryByRole('button', { name: /Chandra Das, Wednesday 2 December/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chandra Das, Tuesday 1 December: not selected/ })).toBeInTheDocument();
  });

  it('weekend days and past days have no edit buttons', async () => {
    const withPast = makeSheet();
    withPast.days[0] = { ...withPast.days[0], state: 'past' };
    backend(asManager(), {}, withPast);
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    expect(screen.queryByRole('button', { name: /Friday 4 December/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tuesday 1 December/ })).not.toBeInTheDocument();
  });

  it('someone who can only view sees the sheet without any edit buttons, with the state as text', async () => {
    backend(asManager(['meal.view_own', 'meal.view_all']));
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');
    expect(within(screen.getByRole('table')).queryAllByRole('button')).toHaveLength(0);
    const anika = screen.getByRole('row', { name: /Anika Rahman/ });
    expect(within(anika).getAllByText('Selected', { selector: '.sr-only' })).toHaveLength(1);
    expect(within(anika).getAllByText('Not selected', { selector: '.sr-only' }).length).toBeGreaterThan(0);
  });

  it('the one-day view lists everyone for that date with a clear Add/Remove action', async () => {
    const day = makeSheet({ range: { from: '2026-12-01', to: '2026-12-01' }, grand_total: 2 });
    day.days = [day.days[0]];
    const b = backend(asManager(), { 'PUT /api/v1/meals/users/12/2026-12-01': ok({ status: 'not_selected', changed: true }) }, day);
    renderApp('/meals/sheet?view=day&date=2026-12-01');

    expect(await screen.findByText('2 lunches selected for Tuesday 1 December (3 people listed)')).toBeInTheDocument();
    expect(b.find('GET', '/api/v1/meals/sheet')[0].search).toContain('from=2026-12-01');
    expect(b.find('GET', '/api/v1/meals/sheet')[0].search).toContain('to=2026-12-01');
    const bilal = screen.getByRole('row', { name: /Bilal Khan/ });
    expect(bilal).toHaveTextContent('Selected');
    await userEvent.click(within(bilal).getByRole('button', { name: 'Remove lunch for Bilal Khan' }));
    expect(await screen.findByRole('dialog', { name: 'Remove a lunch for Bilal Khan?' })).toBeInTheDocument();
  });

  it('the view toggle exposes its state, and day navigation moves the date', async () => {
    const b = backend();
    renderApp('/meals/sheet?view=day&date=2026-12-01');
    await screen.findByRole('table');

    expect(screen.getByRole('button', { name: 'One day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Whole month' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitFor(() => expect(b.find('GET', '/api/v1/meals/sheet').some((c) => c.search.includes('from=2026-12-02'))).toBe(true));
  });

  it('sends the department and search filters to the server', async () => {
    const b = backend();
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    await userEvent.selectOptions(screen.getByLabelText(/Department/), 'Finance');
    await waitFor(() => expect(b.find('GET', '/api/v1/meals/sheet').some((c) => c.search.includes('department_id=7'))).toBe(true));

    await userEvent.type(screen.getByLabelText(/^Search/), 'anika');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(b.find('GET', '/api/v1/meals/sheet').some((c) => c.search.includes('q=anika'))).toBe(true));
  });

  it('shows an empty state, and a retry on error', async () => {
    let n = 0;
    mockBackend({
      'GET /api/v1/auth/me': asManager(),
      'GET /api/v1/departments': ok([]),
      'GET /api/v1/meals/sheet': () => (n++ === 0 ? fail(500, 'server_error', 'x') : ok(makeSheet({ rows: [], grand_total: 0 }), { page: 1, per_page: 20, total: 0, last_page: 1 })),
    });
    renderApp('/meals/sheet?month=2026-12');

    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nobody matches these filters')).toBeInTheDocument();
  });

  it('is for managers and admins only, and an employee never sees the link', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok({ ...asEmployee(), permissions: ['meal.view_own', 'meal.manage_own'] }) });
    renderApp('/meals/sheet');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Lunch sheet' })).not.toBeInTheDocument();
  });
});

/* ================================================================== holidays / special dates */

describe('Holidays and special dates', () => {
  const rows: CalendarDayRow[] = [
    { date: '2026-12-16', kind: 'holiday', name: 'Victory Day', meals_enabled: false, source: 'admin', selected_meals: 0 },
    { date: '2026-12-18', kind: 'weekend_enabled', name: null, meals_enabled: true, source: 'admin', selected_meals: 4 },
  ];
  const backend = (extra = {}, list = rows) =>
    mockBackend({
      'GET /api/v1/auth/me': asAdmin(['calendar.manage', 'meal.view_own']),
      'GET /api/v1/admin/calendar/days': ok(list, { year: 2026, weekend_days: [5, 6] }),
      ...extra,
    });

  it('lists the special dates in words and explains the weekend rule', async () => {
    backend();
    renderApp('/admin/calendar?year=2026');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /Wednesday 16 December Holiday: no lunches Victory Day/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Friday 18 December Open lunches on this weekend\/holiday date/ })).toHaveTextContent('4');
    expect(screen.getByText(/Weekend days are/)).toHaveTextContent('Friday and Saturday');
  });

  it('adds a holiday', async () => {
    const b = backend({ 'PUT /api/v1/admin/calendar/days/2026-12-25': ok({ date: '2026-12-25' }) });
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a date' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add a special date' });
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2026-12-25');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Christmas Day');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-25')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-25')[0].body).toEqual({ kind: 'holiday', name: 'Christmas Day', meals_enabled: false });
    expect(await screen.findByText('Friday 25 December was saved.')).toBeInTheDocument();
  });

  it.each([
    ['Holiday, but lunches are served', { kind: 'holiday', meals_enabled: true }],
    ['Open lunches on this weekend/holiday date', { kind: 'weekend_enabled', meals_enabled: true }],
    ['Close lunches on this working day', { kind: 'workday_override', meals_enabled: false }],
  ])('"%s" is sent as the right kind', async (label, expected) => {
    const b = backend({ 'PUT /api/v1/admin/calendar/days/2026-12-20': ok({}) });
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a date' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2026-12-20');
    await userEvent.selectOptions(within(dialog).getByLabelText(/What happens/), label);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-20')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-20')[0].body).toMatchObject(expected);
  });

  it('requires a date', async () => {
    const b = backend();
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a date' }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText('Choose a date.')).toBeInTheDocument();
    expect(b.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  /** No silent cancellation: the Admin has to say yes. */
  it('asks before cancelling lunches that people already chose, then resends with the confirmation', async () => {
    let attempt = 0;
    const b = backend({
      'PUT /api/v1/admin/calendar/days/2026-12-17': () => (++attempt === 1
        ? new Response(JSON.stringify({ error: { code: 'date_has_selections', message: 'x', details: { count: 3 }, request_id: 'r' } }), { status: 409, headers: { 'Content-Type': 'application/json' } })
        : ok({ date: '2026-12-17', cancelled_meals: 3 })),
    });
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a date' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2026-12-17');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    dialog = await screen.findByRole('dialog', { name: 'People have already chosen a lunch on this date' });
    expect(dialog).toHaveTextContent('3 people have a lunch selected');
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-17')).toHaveLength(1);
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-17')[0].body).not.toHaveProperty('cancel_existing');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel their lunches and save' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-17')).toHaveLength(2));
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-17')[1].body).toMatchObject({ cancel_existing: true });
    expect(await screen.findByText(/the lunches on it were cancelled/)).toBeInTheDocument();
  });

  it('declining the cancellation changes nothing', async () => {
    const b = backend({
      'PUT /api/v1/admin/calendar/days/2026-12-17': new Response(JSON.stringify({ error: { code: 'date_has_selections', message: 'x', details: { count: 1 }, request_id: 'r' } }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
    });
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a date' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2026-12-17');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    dialog = await screen.findByRole('dialog', { name: 'People have already chosen a lunch on this date' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-17')).toHaveLength(1);
  });

  it('removes a special date after confirmation', async () => {
    const b = backend({ 'DELETE /api/v1/admin/calendar/days/2026-12-16': ok({ date: '2026-12-16', cancelled_meals: 0 }) });
    renderApp('/admin/calendar?year=2026');

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Wednesday 16 December' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this special date?' });
    expect(dialog).toHaveTextContent('goes back to the normal rule');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(b.find('DELETE', '/api/v1/admin/calendar/days/2026-12-16')).toHaveLength(1));
    expect(await screen.findByText('Wednesday 16 December is back to the normal rule.')).toBeInTheDocument();
  });

  it('edits an existing date with the date locked', async () => {
    const b = backend({ 'PUT /api/v1/admin/calendar/days/2026-12-16': ok({}) });
    renderApp('/admin/calendar?year=2026');

    await userEvent.click(await screen.findByRole('button', { name: 'Edit Wednesday 16 December' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit special date' });
    expect(within(dialog).getByLabelText(/^Date/)).toHaveAttribute('readonly');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Victory Day');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/calendar/days/2026-12-16')).toHaveLength(1));
  });

  it('adds the fixed national days only after explaining exactly what will be added', async () => {
    const b = backend({
      'POST /api/v1/admin/calendar/fixed-holidays': ok({ year: 2026, added: [{ date: '2026-02-21' }, { date: '2026-03-26' }, { date: '2026-04-14' }, { date: '2026-05-01' }, { date: '2026-12-25' }], skipped: [{ date: '2026-12-16', name: 'Victory Day', why: 'already_set' }] }),
    });
    renderApp('/admin/calendar?year=2026');

    await userEvent.click(await screen.findByRole('button', { name: 'Add fixed national days for 2026' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add the fixed national days for 2026?' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(6);
    expect(dialog).toHaveTextContent('Independence Day');
    expect(dialog).toHaveTextContent('Eid, Buddha Purnima, Durga Puja and others) are not included');
    expect(b.find('POST', '/api/v1/admin/calendar/fixed-holidays')).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add these days' }));
    await waitFor(() => expect(b.find('POST', '/api/v1/admin/calendar/fixed-holidays')).toHaveLength(1));
    expect(b.find('POST', '/api/v1/admin/calendar/fixed-holidays')[0].body).toEqual({ year: 2026 });
    expect(await screen.findByText(/Added 5 fixed national days for 2026\. 1 already had a setting/)).toBeInTheDocument();
  });

  it('reports the days it could not add because people already chose lunches on them', async () => {
    backend({
      'POST /api/v1/admin/calendar/fixed-holidays': ok({ year: 2026, added: [], skipped: [{ date: '2026-12-16', name: 'Victory Day', why: 'has_selected_meals' }] }),
    });
    renderApp('/admin/calendar?year=2026');
    await userEvent.click(await screen.findByRole('button', { name: 'Add fixed national days for 2026' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add these days' }));

    expect(await screen.findByText(/people have already chosen lunches on them: Wednesday 16 December/)).toBeInTheDocument();
  });

  it('moves between years and shows an empty state', async () => {
    const b = backend({}, []);
    renderApp('/admin/calendar?year=2026');

    expect(await screen.findByText('No special dates for 2026')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /2027/ }));
    await waitFor(() => expect(b.find('GET', '/api/v1/admin/calendar/days').some((c) => c.search.includes('year=2027'))).toBe(true));
  });

  it('is only for people with calendar.manage', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager() });
    renderApp('/admin/calendar');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
  });
});

/* ================================================================== settings */

describe('Lunch settings', () => {
  const items = (): SettingItem[] => [
    { key: 'office.name', group: 'office', type: 'string', label: 'Office name', description: 'Shown in the app.', value: 'Office' },
    { key: 'office.timezone', group: 'office', type: 'string', label: 'Office timezone', description: 'IANA timezone.', value: 'Asia/Dhaka' },
    { key: 'calendar.weekend_days', group: 'calendar', type: 'json', label: 'Weekend days', description: 'ISO weekday numbers.', value: [5, 6] },
    { key: 'meal.cutoff_time', group: 'meal', type: 'time', label: 'Cut-off time', description: 'Local time after which employees cannot change a lunch.', value: '10:30' },
    { key: 'meal.cutoff_day_offset', group: 'meal', type: 'int', label: 'Cut-off day offset', description: 'Days before.', value: 0 },
    { key: 'meal.booking_horizon_value', group: 'meal', type: 'int', label: 'Horizon', description: 'x', value: 1 },
    { key: 'meal.booking_horizon_unit', group: 'meal', type: 'string', label: 'Unit', description: 'x', value: 'month' },
    { key: 'meal.opening_window_days_before', group: 'meal', type: 'int', label: 'Opening window', description: 'Days before the lunch date selection opens.', value: null },
    { key: 'meal.override_allow_past', group: 'meal', type: 'bool', label: 'Overrides on past dates', description: 'If on, past days can be overridden.', value: false },
    { key: 'meal.bulk_max_dates', group: 'meal', type: 'int', label: 'Bulk max', description: 'x', value: 62 },
    { key: 'meal.sheet_max_days', group: 'meal', type: 'int', label: 'Sheet max', description: 'x', value: 31 },
  ];
  const backend = (extra = {}) =>
    mockBackend({ 'GET /api/v1/auth/me': asAdmin(['settings.manage']), 'GET /api/v1/admin/settings': ok(items()), ...extra });

  it('shows the current values, and Save is off until something changes', async () => {
    backend();
    renderApp('/admin/settings');

    expect(await screen.findByLabelText(/^Cut-off time/)).toHaveValue('10:30');
    expect(screen.getByLabelText(/^Days before the lunch date/)).toHaveValue(0);
    expect(screen.getByRole('checkbox', { name: 'Friday' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Saturday' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Sunday' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
    expect(screen.getByText('No changes')).toBeInTheDocument();
  });

  it('sends only the settings that changed, and applies the answer', async () => {
    const saved = items();
    saved[3] = { ...saved[3], value: '11:00' };
    const b = backend({ 'PUT /api/v1/admin/settings': ok(saved) });
    renderApp('/admin/settings');

    const cutoff = await screen.findByLabelText(/^Cut-off time/);
    await userEvent.clear(cutoff);
    await userEvent.type(cutoff, '11:00');
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/settings')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/settings')[0].body).toEqual({ settings: { 'meal.cutoff_time': '11:00' } });
    expect(await screen.findByText('Settings saved. They apply to everyone straight away.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  });

  it('weekend days can be ticked and unticked', async () => {
    const b = backend({ 'PUT /api/v1/admin/settings': ok(items()) });
    renderApp('/admin/settings');

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Friday' })); // untick
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sunday' }));         // tick
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/settings')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/settings')[0].body).toEqual({ settings: { 'calendar.weekend_days': [6, 7] } });
  });

  it('an empty optional number is sent as null, and the override switch as true', async () => {
    const b = backend({ 'PUT /api/v1/admin/settings': ok(items()) });
    renderApp('/admin/settings');

    await userEvent.type(await screen.findByLabelText(/^Selection opens/), '3');
    await userEvent.click(screen.getByRole('checkbox', { name: /Allow overrides on days that are already over/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/settings')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/settings')[0].body).toEqual({ settings: { 'meal.opening_window_days_before': 3, 'meal.override_allow_past': true } });
  });

  it('shows the server\'s validation message on the right field', async () => {
    backend({
      'PUT /api/v1/admin/settings': fail(422, 'validation_failed', 'x', { 'settings.meal.cutoff_day_offset': ['The value must be between 0 and 14.'] }),
    });
    renderApp('/admin/settings');

    const offset = await screen.findByLabelText(/^Days before the lunch date/);
    await userEvent.clear(offset);
    await userEvent.type(offset, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(offset).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getAllByText('The value must be between 0 and 14.').length).toBeGreaterThan(0);
  });

  it('is only for people with settings.manage', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager() });
    renderApp('/admin/settings');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
  });
});

/* ================================================================== navigation */

describe('Navigation for the lunch screens', () => {
  const links = async (perms: string[]) => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(perms), 'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }) });
    renderApp('/');
    await screen.findByRole('heading', { name: /Welcome/ });
    return within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link').map((a) => a.textContent?.replace(/\s+/g, ' ').trim());
  };

  it('a manager sees My lunches and Lunch sheet but not Holidays or Settings', async () => {
    const l = await links(MGR);
    expect(l).toEqual(expect.arrayContaining(['Home', 'My lunches', 'Lunch sheet']));
    expect(l).not.toContain('Holidays');
    expect(l).not.toContain('Settings');
  });

  it('an administrator with the permissions sees Holidays and Settings', async () => {
    const l = await links([...MGR, 'calendar.manage', 'settings.manage']);
    expect(l).toEqual(expect.arrayContaining(['Holidays', 'Settings']));
  });
});
