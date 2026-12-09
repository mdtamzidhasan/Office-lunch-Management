import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeHit, ReportData } from '../lib/reports';
import { DEPARTMENTS, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

const asManager = (perms = ['meal.view_own', 'meal.view_all', 'report.view', 'report.export']) =>
  ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: perms }));

const OPTIONS = { today: '2026-11-30', timezone: 'Asia/Dhaka', max_days: 366 };

const SUMMARY: ReportData = {
  report: 'summary', title: 'Lunch summary by day',
  range: { from: '2026-12-01', to: '2026-12-06' }, timezone: 'Asia/Dhaka', generated_at: '2026-11-30T03:00:00+00:00', generated_by: 'Mina Manager',
  note: 'Only selected lunches are counted. A day with no choice is not a confirmed absence.',
  filters: [['Grouped by', 'day'], ['Department', 'All departments']],
  columns: ['Day', 'Lunch service days', 'Lunches', 'Average per service day'],
  numeric: [false, true, true, true],
  rows: [
    { cells: ['2026-12-01 Tue', 1, 2, 2], muted: false },
    { cells: ['2026-12-04 Fri - no lunch service (weekend)', 0, 0, null], muted: true },
    { cells: ['2026-12-06 Sun', 1, 1, 1], muted: false },
  ],
  totals: ['Total', 2, 3, 1.5],
  stats: [['People who had at least one lunch', 2], ['Busiest day', '2026-12-01 (2 lunches)']],
};

const HITS: EmployeeHit[] = [
  { id: 11, name: 'Anika Rahman', employee_code: 'EMP-11', status: 'active', department: 'Finance' },
  { id: 12, name: 'Bilal Khan', employee_code: 'EMP-12', status: 'inactive', department: null },
];

const EMPLOYEE: ReportData = {
  ...SUMMARY, report: 'employee', title: 'Lunch history of Anika Rahman', filters: [['Employee', 'Anika Rahman (EMP-11)']],
  columns: ['Day', 'Lunch', 'Set by', 'Reason'], numeric: [false, false, false, false],
  rows: [{ cells: ['2026-12-01 Tue', 'Lunch', 'Employee', ''], muted: false }, { cells: ['2026-12-02 Wed', 'No choice made', '', ''], muted: true }],
  totals: ['Total lunches', 1, '', ''], stats: [['Days with a lunch', 1]],
};

const backend = (extra = {}, me = asManager()) =>
  mockBackend({
    'GET /api/v1/auth/me': me,
    'GET /api/v1/reports/options': ok(OPTIONS),
    'GET /api/v1/departments': ok(DEPARTMENTS),
    'GET /api/v1/reports/summary': ok(SUMMARY),
    ...extra,
  });

const show = async () => userEvent.click(await screen.findByRole('button', { name: 'Show the report' }));

afterEach(() => vi.restoreAllMocks());

describe('Lunch reports', () => {
  it('starts on the 1st of this month in the office timezone and shows the summary with totals and plain-language notes', async () => {
    const b = backend();
    renderApp('/reports');

    await waitFor(() => expect(screen.getByLabelText(/^From/)).toHaveValue('2026-11-01'));
    expect(screen.getByLabelText(/^To/)).toHaveValue('2026-11-30');
    await show();

    const table = await screen.findByRole('table', { name: /Lunch summary by day/ });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(5); // header, 3 days, totals
    expect(within(rows[2]).getByRole('rowheader')).toHaveTextContent('no lunch service (weekend)');
    expect(within(rows[4]).getByRole('rowheader')).toHaveTextContent('Total');
    expect(within(rows[4]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '3', '1.5']);
    expect(screen.getByText('People who had at least one lunch').nextElementSibling).toHaveTextContent('2');
    // the note is one click away, not always on screen
    const aboutFigures = screen.getByRole('button', { name: 'About these figures' });
    expect(aboutFigures).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(aboutFigures);
    expect(aboutFigures).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText(/not a confirmed absence/).some((el) => el.checkVisibility?.() !== false && !el.closest('[hidden]'))).toBe(true);
    expect(new URLSearchParams(b.find('GET', '/api/v1/reports/summary')[0].search).get('group')).toBe('day');
  });

  it('sends the chosen grouping, department and dates', async () => {
    const b = backend();
    renderApp('/reports');
    await screen.findByLabelText('Group by');

    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'week');
    await userEvent.selectOptions(screen.getByLabelText('Department'), String(DEPARTMENTS[0].id));
    await userEvent.clear(screen.getByLabelText(/^From/));
    await userEvent.type(screen.getByLabelText(/^From/), '2026-12-01');
    await userEvent.clear(screen.getByLabelText(/^To/));
    await userEvent.type(screen.getByLabelText(/^To/), '2026-12-31');
    await show();

    await screen.findByRole('table');
    const q = new URLSearchParams(b.find('GET', '/api/v1/reports/summary')[0].search);
    expect([q.get('group'), q.get('department_id'), q.get('from'), q.get('to')]).toEqual(['week', String(DEPARTMENTS[0].id), '2026-12-01', '2026-12-31']);
  });

  it('checks the dates before asking the server', async () => {
    const b = backend();
    renderApp('/reports');
    await waitFor(() => expect(screen.getByLabelText(/^From/)).toHaveValue('2026-11-01'));

    await userEvent.clear(screen.getByLabelText(/^To/));
    await userEvent.type(screen.getByLabelText(/^To/), '2026-10-01');
    await show();

    expect(await screen.findByText('The last day cannot be before the first day.')).toBeInTheDocument();
    expect(b.find('GET', '/api/v1/reports/summary')).toHaveLength(0);
  });

  it('shows the server message when the range is too long', async () => {
    backend({ 'GET /api/v1/reports/summary': fail(422, 'range_too_large', 'A report can cover at most 366 days; this range is 800 days.') });
    renderApp('/reports');
    await show();

    expect(await screen.findByRole('alert')).toHaveTextContent('at most 366 days');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says so when there is nothing to show', async () => {
    backend({ 'GET /api/v1/reports/summary': ok({ ...SUMMARY, rows: [], totals: null }) });
    renderApp('/reports');
    await show();

    expect(await screen.findByText('Nothing to show')).toBeInTheDocument();
  });

  it('the department report has no group box and works as a table', async () => {
    const dept: ReportData = { ...SUMMARY, report: 'departments', title: 'Lunches by department', columns: ['Department', 'Active employees now', 'People who had a lunch', 'Lunches', 'Average lunches per person'], numeric: [false, true, true, true, true], rows: [{ cells: ['Finance', 2, 2, 3, 1.5], muted: false }], totals: ['Total', 2, 2, 3, 1.5], stats: [] };
    backend({ 'GET /api/v1/reports/departments': ok(dept) });
    renderApp('/reports');

    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'departments');
    expect(screen.queryByLabelText('Group by')).not.toBeInTheDocument();
    await show();

    const table = await screen.findByRole('table', { name: /Lunches by department/ });
    expect(within(table).getByRole('row', { name: /Finance/ })).toHaveTextContent('1.5');
  });

  it('finds an employee, shows their history and lets you change the choice', async () => {
    const b = backend({ 'GET /api/v1/reports/employees': ok(HITS), 'GET /api/v1/reports/employee': ok(EMPLOYEE) });
    renderApp('/reports');
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'employee');

    await show();
    expect(await screen.findByText('Find and choose an employee.')).toBeInTheDocument();
    expect(b.find('GET', '/api/v1/reports/employee')).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/Search by name or employee ID/), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await userEvent.click(await screen.findByRole('button', { name: /Bilal Khan.*deactivated/ }));
    expect(screen.getByText(/Selected:/)).toHaveTextContent('Bilal Khan');

    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByLabelText(/Search by name or employee ID/), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await userEvent.click(await screen.findByRole('button', { name: /Anika Rahman/ }));
    await show();

    const table = await screen.findByRole('table', { name: /Lunch history of Anika Rahman/ });
    expect(within(table).getByRole('row', { name: /No choice made/ })).toBeInTheDocument();
    expect(new URLSearchParams(b.find('GET', '/api/v1/reports/employee')[0].search).get('user_id')).toBe('11');
  });

  it('says when a search finds nobody', async () => {
    backend({ 'GET /api/v1/reports/employees': ok([]) });
    renderApp('/reports');
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'employee');

    await userEvent.type(screen.getByLabelText(/Search by name or employee ID/), 'zzz{Enter}');

    expect(await screen.findByText('Nobody matches that search.')).toBeInTheDocument();
  });

  it('switching the report clears the one on screen so it never shows under the wrong filters', async () => {
    backend();
    renderApp('/reports');
    await show();
    await screen.findByRole('table');

    await userEvent.selectOptions(screen.getByLabelText('Report'), 'departments');

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  describe('Excel and print', () => {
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

    it('downloads the Excel file for the same filters as the screen', async () => {
      const file = new Response('PK', { status: 200, headers: { 'Content-Disposition': 'attachment; filename=lunch-summary_2026-11-01_to_2026-11-30.xlsx' } });
      const b = backend({ 'GET /api/v1/reports/export/summary': file });
      renderApp('/reports');
      await userEvent.selectOptions(await screen.findByLabelText('Group by'), 'month');
      await show();
      await screen.findByRole('table');

      await userEvent.click(screen.getByRole('button', { name: 'Export to Excel' }));

      expect(await screen.findByText('Downloaded lunch-summary_2026-11-01_to_2026-11-30.xlsx.')).toBeInTheDocument();
      expect(new URLSearchParams(b.find('GET', '/api/v1/reports/export/summary')[0].search).get('group')).toBe('month');
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    });

    it('shows the server reason when the export is refused', async () => {
      backend({ 'GET /api/v1/reports/export/summary': fail(422, 'range_too_large', 'A report can cover at most 10 days; this range is 30 days.') });
      renderApp('/reports');
      await show();
      await screen.findByRole('table');

      await userEvent.click(screen.getByRole('button', { name: 'Export to Excel' }));

      expect(await screen.findByText(/at most 10 days/)).toBeInTheDocument();
    });

    it('someone who may view but not export has no Excel button, but can still print', async () => {
      const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      backend({}, asManager(['meal.view_own', 'report.view']));
      renderApp('/reports');
      await show();
      await screen.findByRole('table');

      expect(screen.queryByRole('button', { name: 'Export to Excel' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
      expect(print).toHaveBeenCalledTimes(1);
    });
  });

  it('an employee has no access', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(makeUser({ permissions: ['meal.view_own', 'meal.manage_own'] })) });
    renderApp('/reports');
    expect(await screen.findByRole('heading', { name: /do not have access/ })).toBeInTheDocument();
  });

  it('has no accessibility violations (form and report)', async () => {
    backend();
    const { container } = renderApp('/reports');
    await screen.findByLabelText('Report');
    await expectNoViolations(container);
    await show();
    await screen.findByRole('table');
    await expectNoViolations(container);
  });
});
