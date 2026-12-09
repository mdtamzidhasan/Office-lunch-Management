import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '../lib/notifications';
import { asEmployee, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

const N = (over: Partial<AppNotification> = {}): AppNotification => ({
  id: 1, type: 'cutoff_reminder', title: 'Choose your lunch for Mon 30 Nov',
  body: 'Choices close at 10:30 AM (Asia/Dhaka). You have not chosen a lunch for this day yet.',
  data: { date: '2026-11-30' }, read: false, created_at: '2026-11-30T04:00:00+00:00', ...over,
});

const PAGE = { page: 1, per_page: 20, total: 2, last_page: 1 };

afterEach(() => vi.restoreAllMocks());

describe('Notifications', () => {
  const backend = (extra = {}, unread = 2) =>
    mockBackend({
      'GET /api/v1/auth/me': ok(asEmployee()),
      'GET /api/v1/notifications/unread-count': ok({ unread }),
      'GET /api/v1/notifications': ok([N(), N({ id: 2, title: 'Your account was approved', body: null, read: true })], PAGE),
      ...extra,
    });

  it('shows an unread badge in the menu and says how many in words', async () => {
    backend();
    renderApp('/');

    const link = await screen.findByRole('link', { name: /Notifications/ });
    await waitFor(() => expect(link).toHaveTextContent('2'));
    expect(link).toHaveTextContent('unread'); // the hidden text a screen reader hears
  });

  it('no badge when everything is read', async () => {
    backend({}, 0);
    renderApp('/');

    const link = await screen.findByRole('link', { name: /Notifications/ });
    await waitFor(() => expect(link).toHaveAttribute('href', '/notifications'));
    expect(link).not.toHaveTextContent('unread');
  });

  it('the page never breaks when the count cannot be loaded', async () => {
    backend({ 'GET /api/v1/notifications/unread-count': fail(500, 'server_error', 'x') });
    renderApp('/');

    expect(await screen.findByRole('heading', { name: /Welcome/ })).toBeInTheDocument();
  });

  it('lists notifications in words, with unread ones marked and the time in office time', async () => {
    backend();
    renderApp('/notifications');

    expect(await screen.findByRole('heading', { name: /^Choose your lunch for Mon 30 Nov/ })).toBeInTheDocument();
    const items = within(screen.getByRole('main')).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Unread');
    expect(items[0]).toHaveTextContent('Choices close at 10:30 AM');
    expect(items[0]).toHaveTextContent('10:00 am'); // 04:00 UTC is 10:00 in Dhaka
    expect(items[1]).not.toHaveTextContent('Unread');
    expect(within(items[1]).queryByRole('button')).not.toBeInTheDocument();
  });

  it('marks one as read and updates the badge', async () => {
    const b = backend({ 'POST /api/v1/notifications/1/read': ok({ unread: 1 }) });
    renderApp('/notifications');

    await userEvent.click(await screen.findByRole('button', { name: /Mark as read: Choose your lunch/ }));

    expect(await screen.findByText('Marked as read: Choose your lunch for Mon 30 Nov')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/notifications/1/read')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Mark as read: Choose/ })).not.toBeInTheDocument();
    await waitFor(() => expect(b.find('GET', '/api/v1/notifications/unread-count').length).toBeGreaterThan(1)); // badge refreshed
  });

  it('marks all as read and reloads the list', async () => {
    let read = false;
    const b = backend({
      'POST /api/v1/notifications/read-all': () => { read = true; return ok({ unread: 0 }); },
      'GET /api/v1/notifications': () => ok([N({ read })], { ...PAGE, total: 1 }),
    });
    renderApp('/notifications');

    await userEvent.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    expect(await screen.findByText('All notifications are marked as read.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/notifications/read-all')).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled());
  });

  it('the unread filter asks the server and an empty list explains itself', async () => {
    const b = backend({ 'GET /api/v1/notifications': ok([], { ...PAGE, total: 0 }) });
    renderApp('/notifications');
    await screen.findByText('No notifications yet');

    await userEvent.click(screen.getByRole('button', { name: 'Unread only' }));

    expect(await screen.findByText('No unread notifications')).toBeInTheDocument();
    expect(b.find('GET', '/api/v1/notifications').some((c) => c.search.includes('unread=1'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Unread only' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an error with a retry', async () => {
    let n = 0;
    backend({ 'GET /api/v1/notifications': () => (++n === 1 ? fail(500, 'server_error', 'x') : ok([N()], { ...PAGE, total: 1 })) });
    renderApp('/notifications');

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: /^Choose your lunch for Mon 30 Nov/ })).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    backend();
    const { container } = renderApp('/notifications');
    await screen.findByRole('heading', { name: /^Choose your lunch for Mon 30 Nov/ });
    await expectNoViolations(container);
  });
});

/* ================================================================== audit log */

const asAuditor = (perms = ['audit.view', 'meal.view_own']) => ok(makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: perms }));

const ENTRY = (over = {}) => ({
  id: 5, occurred_at: '2026-11-30T02:00:00+00:00', actor: 'Admin Person', source: 'admin', action: 'user.activated', label: 'Activated an account',
  target: 'Karim Hossain', detail: null, entity_type: 'user', entity_id: 7, before: { status: 'pending' }, after: { status: 'active' },
  ip_address: '10.0.0.5', request_id: 'r1', ...over,
});

const OPTIONS = {
  timezone: 'Asia/Dhaka', today: '2026-11-30', sources: ['employee', 'manager', 'admin', 'system'],
  actions: [{ action: 'settings.changed', label: 'Changed settings' }, { action: 'user.activated', label: 'Activated an account' }],
};

describe('Audit log', () => {
  const backend = (extra = {}) =>
    mockBackend({
      'GET /api/v1/auth/me': asAuditor(),
      'GET /api/v1/admin/audit/options': ok(OPTIONS),
      'GET /api/v1/admin/audit': ok([ENTRY(), ENTRY({ id: 4, actor: null, source: 'system', label: 'Changed settings', action: 'settings.changed', target: null, detail: 'meal.cutoff_time', before: null, after: { 'meal.cutoff_time': '11:00' }, entity_type: 'settings', entity_id: null, ip_address: null })], { page: 1, per_page: 20, total: 2, last_page: 1 }),
      ...extra,
    });

  it('lists entries newest first with who, what, about whom and the time in office time', async () => {
    backend();
    renderApp('/admin/audit');

    const table = await screen.findByRole('table', { name: /Audit log entries/ });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('Activated an account');
    expect(rows[1]).toHaveTextContent('Karim Hossain');
    expect(rows[1]).toHaveTextContent('Admin Person');
    expect(rows[1]).toHaveTextContent('8:00 am'); // 02:00 UTC = 08:00 Dhaka
    expect(rows[2]).toHaveTextContent('Unknown'); // an entry with no known person
    expect(rows[2]).toHaveTextContent('meal.cutoff_time');
    expect(screen.getByText(/can never be changed or deleted/)).toBeInTheDocument();
  });

  it('has no way to edit or delete an entry', async () => {
    backend();
    renderApp('/admin/audit');
    await screen.findByRole('table');

    expect(screen.queryByRole('button', { name: /delete|remove|edit/i })).not.toBeInTheDocument();
  });

  it('shows the before and after inside a details toggle', async () => {
    backend();
    renderApp('/admin/audit');
    const summary = (await screen.findAllByText(/Show details/))[0];

    await userEvent.click(summary);

    const details = summary.closest('details')!;
    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('"status": "pending"');
    expect(details).toHaveTextContent('"status": "active"');
    expect(details).toHaveTextContent('10.0.0.5');
  });

  it('sends the chosen filters, and checks the dates first', async () => {
    const b = backend();
    renderApp('/admin/audit');
    await screen.findByRole('table');

    await userEvent.type(screen.getByLabelText('From'), '2026-12-05');
    await userEvent.type(screen.getByLabelText('To'), '2026-12-01');
    await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText('The last day cannot be before the first day.')).toBeInTheDocument();
    const before = b.find('GET', '/api/v1/admin/audit').length;

    await userEvent.clear(screen.getByLabelText('To'));
    await userEvent.type(screen.getByLabelText('To'), '2026-12-31');
    await userEvent.selectOptions(screen.getByLabelText('What happened'), 'settings.changed');
    await userEvent.selectOptions(screen.getByLabelText('Done by'), 'system');
    await userEvent.type(screen.getByLabelText(/Person's name/), 'alice');
    await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    await waitFor(() => expect(b.find('GET', '/api/v1/admin/audit').length).toBe(before + 1));
    const q = new URLSearchParams(b.find('GET', '/api/v1/admin/audit').at(-1)!.search);
    expect([q.get('from'), q.get('to'), q.get('action'), q.get('source'), q.get('q'), q.get('page')]).toEqual(['2026-12-05', '2026-12-31', 'settings.changed', 'system', 'alice', '1']);
  });

  describe('export', () => {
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

    it('downloads the Excel file with the applied filters', async () => {
      const file = new Response('PK', { status: 200, headers: { 'Content-Disposition': 'attachment; filename=audit-log_2026-11-30.xlsx' } });
      const b = backend({ 'GET /api/v1/admin/audit/export': file });
      renderApp('/admin/audit');
      await screen.findByRole('table');

      await userEvent.selectOptions(screen.getByLabelText('Done by'), 'admin');
      await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
      await userEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));

      expect(await screen.findByText('Downloaded audit-log_2026-11-30.xlsx.')).toBeInTheDocument();
      expect(new URLSearchParams(b.find('GET', '/api/v1/admin/audit/export')[0].search).get('source')).toBe('admin');
    });

    it('shows the server reason when the export is too large', async () => {
      backend({ 'GET /api/v1/admin/audit/export': fail(422, 'export_too_large', 'This export would have 30000 entries; the limit is 20000. Narrow it with dates or a filter.') });
      renderApp('/admin/audit');
      await screen.findByRole('table');

      await userEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));

      expect(await screen.findByText(/the limit is 20000/)).toBeInTheDocument();
    });
  });

  it('says when nothing matches', async () => {
    backend({ 'GET /api/v1/admin/audit': ok([], { page: 1, per_page: 20, total: 0, last_page: 1 }) });
    renderApp('/admin/audit');
    expect(await screen.findByText('No entries found')).toBeInTheDocument();
  });

  it('is for people with the audit permission only, and shows in their menu', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(makeUser({ permissions: ['meal.view_own', 'report.view'] })) });
    renderApp('/admin/audit');
    expect(await screen.findByRole('heading', { name: /do not have access/ })).toBeInTheDocument();
  });

  it('has the Audit log link in the menu for an auditor', async () => {
    backend();
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Audit log' })).toHaveAttribute('href', '/admin/audit');
  });

  it('has no accessibility violations', async () => {
    backend();
    const { container } = renderApp('/admin/audit');
    await screen.findByRole('table');
    await expectNoViolations(container);
  });
});
