import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardData, SettingItem } from '../lib/meals';
import { makeSheet } from './meal-fixtures';
import { asEmployee, DEPARTMENTS, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

const MGR = ['meal.view_own', 'meal.manage_own', 'meal.view_all', 'meal.manage_for_others'];
const asManager = (perms = MGR) => ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: perms }));

const dash = (over: Partial<DashboardData> = {}): DashboardData => ({
  generated_at: '2026-11-30T03:00:00+00:00',
  timezone: 'Asia/Dhaka',
  today: '2026-11-30',
  employees: { active: 42 },
  meals: {
    today: { date: '2026-11-30', selected: 30, service: true, reason: null, holiday_name: null, state: 'open', locked: false, cutoff_at: '2026-11-30T04:30:00+00:00', not_selected: 12 },
    tomorrow: { date: '2026-12-01', selected: 25, service: true, reason: null, holiday_name: null, state: 'open', locked: false, cutoff_at: '2026-12-01T04:30:00+00:00', not_selected: 17 },
    month: { month: '2026-11', total: 410 },
  },
  not_selected: { date: '2026-11-30', count: 12, locked: false, cutoff_at: '2026-11-30T04:30:00+00:00' },
  pending_registrations: 3,
  recent_activity: [
    { id: 2, occurred_at: '2026-11-30T02:00:00+00:00', actor: 'Admin Person', source: 'admin', action: 'user.activated', label: 'Activated an account', target: 'Karim Hossain', detail: null },
    { id: 1, occurred_at: '2026-11-29T10:00:00+00:00', actor: 'System', source: 'system', action: 'settings.changed', label: 'Changed settings', target: null, detail: 'meal.cutoff_time' },
  ],
  ...over,
});

describe('Dashboard on Home', () => {
  it('shows the numbers, the pending count and recent activity in the office timezone', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(['meal.view_all', 'user.view', 'audit.view']), 'GET /api/v1/meals/dashboard': ok(dash()) });
    renderApp('/');

    const region = await screen.findByRole('region', { name: 'Today at a glance' }).catch(() => null);
    expect(region ?? (await screen.findByRole('heading', { name: 'Today at a glance' }))).toBeTruthy();
    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.getByText('410')).toBeInTheDocument();
    expect(screen.getByText('Registrations waiting').nextElementSibling).toHaveTextContent('3');
    expect(screen.getAllByText(/Choices close at 10:30 AM/)).toHaveLength(2); // today and tomorrow
    expect(screen.getByRole('link', { name: 'Open the pending approvals' })).toHaveAttribute('href', '/admin/users?status=pending');

    const list = within(screen.getByRole('heading', { name: 'Recent administrative activity' }).closest('section')!);
    const items = list.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Activated an account - Karim Hossain');
    expect(items[0]).toHaveTextContent('Admin Person');
    expect(items[0]).toHaveTextContent('8:00 am'); // 02:00 UTC is 08:00 in Dhaka
  });

  it('says "not selected yet" is not an absence and links to that day on the sheet', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/meals/dashboard': ok(dash()) });
    renderApp('/');

    expect(await screen.findByText(/not a confirmed absence/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See who, on the lunch sheet' })).toHaveAttribute('href', '/meals/sheet?view=day&date=2026-11-30');
  });

  it('hides the sections the person has no permission for (server sends null)', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/meals/dashboard': ok(dash({ pending_registrations: null, recent_activity: null })) });
    renderApp('/');

    await screen.findByText('42');
    expect(screen.queryByText('Registrations waiting')).not.toBeInTheDocument();
    expect(screen.queryByText('Recent administrative activity')).not.toBeInTheDocument();
  });

  it('a day with no lunch service says so instead of showing zero', async () => {
    const d = dash();
    d.meals.tomorrow = { ...d.meals.tomorrow, service: false, reason: 'holiday', holiday_name: 'Victory Day', selected: 0, not_selected: null, cutoff_at: null };
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/meals/dashboard': ok(d) });
    renderApp('/');

    expect(await screen.findByText('No lunch service: Victory Day')).toBeInTheDocument();
  });

  it('with no upcoming service day, the not-selected card says so', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/meals/dashboard': ok(dash({ not_selected: null })) });
    renderApp('/');

    expect(await screen.findByText('No day with a lunch service is coming up soon.')).toBeInTheDocument();
  });

  it('shows an error with a retry, and refresh loads again', async () => {
    let n = 0;
    const b = mockBackend({
      'GET /api/v1/auth/me': asManager(),
      'GET /api/v1/meals/dashboard': () => (++n === 1 ? fail(500, 'server_error', 'The dashboard could not be loaded.') : ok(dash())),
    });
    renderApp('/');

    expect(await screen.findByText(/The server had a problem/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('42')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Refresh the dashboard' }));
    await waitFor(() => expect(b.find('GET', '/api/v1/meals/dashboard')).toHaveLength(3));
  });

  it('an employee never requests or sees the dashboard', async () => {
    const b = mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    renderApp('/');

    await screen.findByText(/Welcome/);
    expect(screen.queryByText('Today at a glance')).not.toBeInTheDocument();
    expect(b.find('GET', '/api/v1/meals/dashboard')).toHaveLength(0);
  });

  it('has no accessibility violations', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(['meal.view_all', 'user.view', 'audit.view']), 'GET /api/v1/meals/dashboard': ok(dash()) });
    const { container } = renderApp('/');
    await screen.findByText('42');
    await expectNoViolations(container);
  });
});

describe('Lunch sheet export', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });

  const routes = (extra = {}) => ({
    'GET /api/v1/auth/me': asManager(),
    'GET /api/v1/departments': ok(DEPARTMENTS),
    'GET /api/v1/meals/sheet': ok(makeSheet(), { page: 1, per_page: 20, total: 3, last_page: 1 }),
    ...extra,
  });

  it('downloads the Excel file for exactly the month and filters on screen', async () => {
    const csv = new Response('﻿Lunch sheet\n', { status: 200, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename=lunch-sheet_2026-12-01_to_2026-12-31.xlsx' } });
    const b = mockBackend(routes({ 'GET /api/v1/meals/sheet/export': csv }));
    renderApp('/meals/sheet?month=2026-12&q=anika');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));

    expect(await screen.findByText('Downloaded lunch-sheet_2026-12-01_to_2026-12-31.xlsx.')).toBeInTheDocument();
    const call = b.find('GET', '/api/v1/meals/sheet/export')[0];
    expect(new URLSearchParams(call.search).get('month')).toBe('2026-12');
    expect(new URLSearchParams(call.search).get('q')).toBe('anika');
    expect(new URLSearchParams(call.search).get('format')).toBe('xlsx');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  it('in the one-day view it exports just that day', async () => {
    const b = mockBackend(routes({ 'GET /api/v1/meals/sheet/export': new Response('x', { status: 200, headers: { 'Content-Disposition': 'attachment; filename=a.xlsx' } }) }));
    renderApp('/meals/sheet?view=day&date=2026-12-02');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));

    await waitFor(() => expect(b.find('GET', '/api/v1/meals/sheet/export')).toHaveLength(1));
    const q = new URLSearchParams(b.find('GET', '/api/v1/meals/sheet/export')[0].search);
    expect([q.get('from'), q.get('to')]).toEqual(['2026-12-02', '2026-12-02']);
  });

  it('shows the server reason when the export is refused', async () => {
    mockBackend(routes({ 'GET /api/v1/meals/sheet/export': fail(422, 'export_too_large', 'This export has 5 people; the limit is 3. Narrow it with a department or search.') }));
    renderApp('/meals/sheet?month=2026-12');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));

    expect(await screen.findByText(/the limit is 3/)).toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe('Dashboard settings', () => {
  const item = (key: string, value: unknown, label: string): SettingItem => ({ key, group: 'meal', type: 'integer', label, description: `${label} hint`, value });

  it('shows the new limits, and saves only what changed', async () => {
    const base: SettingItem[] = [
      item('meal.cutoff_time', '10:30', 'Cut-off time'),
      item('meal.cutoff_day_offset', 0, 'Offset'),
      item('meal.booking_horizon_value', 1, 'Horizon'),
      item('meal.booking_horizon_unit', 'month', 'Unit'),
      item('calendar.weekend_days', [5, 6], 'Weekend'),
      item('office.name', 'Office', 'Name'),
      item('office.timezone', 'Asia/Dhaka', 'Timezone'),
      item('meal.override_allow_past', false, 'Past'),
      item('meal.bulk_max_dates', 31, 'Bulk'),
      item('meal.sheet_max_days', 31, 'Sheet'),
      item('meal.export_max_employees', 2000, 'Export'),
      item('dashboard.recent_activity_limit', 10, 'Activity'),
      item('dashboard.lookahead_days', 14, 'Lookahead'),
    ];
    const b = mockBackend({
      'GET /api/v1/auth/me': ok(makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: ['settings.manage'] })),
      'GET /api/v1/admin/settings': ok(base),
      'PUT /api/v1/admin/settings': ok(base),
    });
    renderApp('/admin/settings');

    const activity = await screen.findByLabelText(/Recent activity entries/);
    expect(screen.getByLabelText(/Most people in one export/)).toHaveValue(2000);
    expect(screen.getByLabelText(/Look-ahead/)).toHaveValue(14);

    await userEvent.clear(activity);
    await userEvent.type(activity, '5');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/settings')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/settings')[0].body).toEqual({ settings: { 'dashboard.recent_activity_limit': 5 } });
  });
});

