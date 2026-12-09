import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { adminBackend, asAdmin, fail, makeUser, meta, mockBackend, ok, ROLES, renderApp } from './utils';

describe('Admin: pending approvals queue', () => {
  it('lists pending registrations with a status badge in text, and the nav shows the waiting count', async () => {
    adminBackend();
    renderApp('/admin/users?status=pending');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'Karim Hossain' })).toHaveAttribute('href', '/admin/users/5');
    expect(within(table).getAllByText('Pending approval')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /Pending approvals/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Employees' })).not.toHaveAttribute('aria-current');
    await waitFor(() => expect(screen.getByRole('link', { name: /Pending approvals/ })).toHaveTextContent('2'));
  });

  it('sends the filters, sort and page to the server', async () => {
    const backend = adminBackend();
    renderApp('/admin/users?status=pending');
    await screen.findByRole('table');

    const list = backend.find('GET', '/api/v1/admin/users').find((c) => c.search.includes('sort='))!;
    const q = new URLSearchParams(list.search);
    expect(q.get('status')).toBe('pending');
    expect(q.get('sort')).toBe('created_at');
    expect(q.get('direction')).toBe('desc');
    expect(q.get('page')).toBe('1');
  });

  it('shows a friendly empty state', async () => {
    adminBackend({ 'GET /api/v1/admin/users': ok([], meta(0, { last_page: 1 })) });
    renderApp('/admin/users?status=pending');
    expect(await screen.findByText('No registrations are waiting for approval')).toBeInTheDocument();
  });

  it('shows a load error with a retry', async () => {
    let fails = true;
    adminBackend({
      'GET /api/v1/admin/users': (c) =>
        c.search.includes('per_page=1') && !c.search.includes('sort')
          ? ok([], meta(0))
          : fails ? fail(500, 'server_error', 'x') : ok([makeUser({ id: 5, name: 'Karim Hossain', status: 'pending', role: ROLES[2] })], meta(1)),
    });
    renderApp('/admin/users?status=pending');

    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem');
    fails = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Karim Hossain' })).toBeInTheDocument();
  });

  it('activates a user after confirmation, sending the optional reason', async () => {
    const backend = adminBackend({
      'POST /api/v1/admin/users/5/activate': ok(makeUser({ id: 5, name: 'Karim Hossain', status: 'active' })),
    });
    renderApp('/admin/users?status=pending');

    await userEvent.click(await screen.findByRole('button', { name: 'Activate Karim Hossain' }));

    const dialog = await screen.findByRole('dialog', { name: 'Activate this account?' });
    expect(dialog).toHaveTextContent('Karim Hossain will be able to sign in');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Verified with HR');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Activate account' }));

    expect(await screen.findByText('Karim Hossain was activated and can now sign in.')).toBeInTheDocument();
    const post = backend.find('POST', '/api/v1/admin/users/5/activate')[0];
    expect(post.body).toEqual({ reason: 'Verified with HR' });
    expect(post.headers['x-xsrf-token']).toBe('csrf-test-token');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends no reason when none is typed', async () => {
    const backend = adminBackend({ 'POST /api/v1/admin/users/6/reject': ok(makeUser({ id: 6, status: 'rejected' })) });
    renderApp('/admin/users?status=pending');

    await userEvent.click(await screen.findByRole('button', { name: 'Reject Nadia Islam' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this registration?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject registration' }));

    await waitFor(() => expect(backend.find('POST', '/api/v1/admin/users/6/reject')).toHaveLength(1));
    expect(backend.find('POST', '/api/v1/admin/users/6/reject')[0].body).toEqual({});
  });

  it('Cancel closes the dialog without calling the server', async () => {
    const backend = adminBackend();
    renderApp('/admin/users?status=pending');

    await userEvent.click(await screen.findByRole('button', { name: 'Activate Karim Hossain' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(backend.find('POST', '/api/v1/admin/users/5/activate')).toHaveLength(0);
  });

  it('Escape closes the dialog and focus returns to the button that opened it', async () => {
    adminBackend();
    renderApp('/admin/users?status=pending');

    const opener = await screen.findByRole('button', { name: 'Activate Karim Hossain' });
    await userEvent.click(opener);
    fireEvent(await screen.findByRole('dialog'), new Event('cancel', { cancelable: true }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it('shows a server refusal inside the dialog and keeps it open', async () => {
    adminBackend({
      'POST /api/v1/admin/users/5/activate': fail(409, 'invalid_status_transition', "This account cannot be changed from 'active' to 'active'."),
    });
    renderApp('/admin/users?status=pending');

    await userEvent.click(await screen.findByRole('button', { name: 'Activate Karim Hossain' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Activate account' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('cannot be changed');
    expect(dialog).toBeInTheDocument();
  });

  it('does not offer Activate/Reject to someone who may only view', async () => {
    adminBackend({
      'GET /api/v1/auth/me': ok({ ...asAdmin(), permissions: ['user.view'] }),
    });
    renderApp('/admin/users?status=pending');

    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: /Activate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add employee' })).not.toBeInTheDocument();
  });

  it('status filter buttons expose their state and change the query', async () => {
    const backend = adminBackend();
    renderApp('/admin/users?status=pending');
    await screen.findByRole('table');

    expect(screen.getByRole('button', { name: 'Pending approval' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Active' }));

    await waitFor(() =>
      expect(backend.find('GET', '/api/v1/admin/users').some((c) => c.search.includes('status=active'))).toBe(true),
    );
    expect(screen.getByRole('button', { name: 'Active' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sorting exposes aria-sort', async () => {
    adminBackend();
    renderApp('/admin/users');
    await screen.findByRole('table');

    expect(screen.getByRole('columnheader', { name: /Registered/ })).toHaveAttribute('aria-sort', 'descending');
    await userEvent.click(screen.getByRole('button', { name: /^Name/ }));
    await waitFor(() => expect(screen.getByRole('columnheader', { name: /^Name/ })).toHaveAttribute('aria-sort', 'ascending'));
  });

  it('paginates', async () => {
    const backend = adminBackend({
      'GET /api/v1/admin/users': (c) =>
        c.search.includes('sort')
          ? ok([makeUser({ id: 5, name: 'Karim Hossain', status: 'pending', role: ROLES[2] })], meta(45, { page: Number(new URLSearchParams(c.search).get('page')), last_page: 3 }))
          : ok([], meta(45, { per_page: 1 })),
    });
    renderApp('/admin/users');

    expect(await screen.findByText('Page 1 of 3 (45 in total)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 3 (45 in total)')).toBeInTheDocument();
    expect(backend.find('GET', '/api/v1/admin/users').some((c) => c.search.includes('page=2'))).toBe(true);
  });
});

describe('Admin: employee detail', () => {
  const detail = (status: 'pending' | 'active' | 'rejected' | 'inactive') =>
    adminBackend({
      'GET /api/v1/admin/users/5': ok(makeUser({
        id: 5, name: 'Karim Hossain', status, status_reason: 'Checked by HR',
        status_changed_by: { id: 99, name: 'Admin Person' }, status_changed_at: '2026-11-21T09:00:00Z',
        department: { id: 7, name: 'Finance' },
      })),
    });

  it('shows the details, who changed the status and why', async () => {
    detail('pending');
    renderApp('/admin/users/5');

    expect(await screen.findByRole('heading', { level: 1, name: 'Karim Hossain' })).toBeInTheDocument();
    expect(screen.getByText('Finance')).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByText('Admin Person')).toBeInTheDocument();
    expect(screen.getByText('Checked by HR')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Karim Hossain - Office Lunch Management'));
  });

  it.each([
    ['pending', ['Activate account', 'Reject registration']],
    ['active', ['Deactivate account']],
    ['rejected', ['Activate account']],
    ['inactive', ['Activate account']],
  ] as const)('offers the right actions for a %s account', async (status, expected) => {
    detail(status);
    renderApp('/admin/users/5');
    await screen.findByRole('heading', { level: 1, name: 'Karim Hossain' });

    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    for (const label of expected) expect(buttons).toContain(label);
    const all = ['Activate account', 'Reject registration', 'Deactivate account'];
    for (const label of all.filter((l) => !(expected as readonly string[]).includes(l))) expect(buttons).not.toContain(label);
  });

  it('deactivation explains the consequences before confirming', async () => {
    const backend = adminBackend({
      'GET /api/v1/admin/users/5': ok(makeUser({ id: 5, name: 'Karim Hossain', status: 'active' })),
      'POST /api/v1/admin/users/5/deactivate': ok(makeUser({ id: 5, name: 'Karim Hossain', status: 'inactive' })),
    });
    renderApp('/admin/users/5');

    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate this account?' });
    expect(dialog).toHaveTextContent('signed out on every device');
    expect(dialog).toHaveTextContent('future lunch selections are cancelled');
    expect(dialog).toHaveTextContent('Past lunch records are kept');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));

    expect(await screen.findByText(/was deactivated and signed out everywhere/)).toBeInTheDocument();
    expect(backend.find('POST', '/api/v1/admin/users/5/deactivate')).toHaveLength(1);
  });

  it('handles an unknown employee', async () => {
    adminBackend({ 'GET /api/v1/admin/users/5': fail(404, 'not_found', 'x') });
    renderApp('/admin/users/5');
    expect(await screen.findByRole('heading', { name: 'Employee not found' })).toBeInTheDocument();
  });
});

describe('Admin: add employee', () => {
  it('defaults to the least-privileged role and creates the account', async () => {
    const backend = adminBackend({
      'POST /api/v1/admin/users': ok(makeUser({ id: 50, name: 'Salma Akter' }), undefined, 201),
      'GET /api/v1/admin/users/50': ok(makeUser({ id: 50, name: 'Salma Akter' })),
    });
    renderApp('/admin/users/new');

    await waitFor(() => expect(screen.getByLabelText(/^Role/)).toHaveDisplayValue('Employee'));
    await userEvent.type(screen.getByLabelText(/Full name/), 'Salma Akter');
    await userEvent.type(screen.getByLabelText(/Employee ID/), 'EMP-50');
    await userEvent.type(screen.getByLabelText(/^Email/), 'salma@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add employee' }));

    expect(await screen.findByText(/Salma Akter was added\. A set-password link was emailed/)).toBeInTheDocument();
    const body = backend.find('POST', '/api/v1/admin/users')[0].body;
    expect(body).toMatchObject({ name: 'Salma Akter', employee_code: 'EMP-50', role_id: 3, status: 'active', password: null });
  });

  it('validates required fields and shows server errors per field', async () => {
    adminBackend({
      'POST /api/v1/admin/users': fail(422, 'validation_failed', 'x', { email: ['The email has already been taken.'] }),
    });
    renderApp('/admin/users/new');

    await userEvent.click(await screen.findByRole('button', { name: 'Add employee' }));
    expect((await screen.findAllByText('Enter the full name.')).length).toBeGreaterThan(0);

    await userEvent.type(screen.getByLabelText(/Full name/), 'A B');
    await userEvent.type(screen.getByLabelText(/Employee ID/), 'E1');
    await userEvent.type(screen.getByLabelText(/^Email/), 'a@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add employee' }));
    expect((await screen.findAllByText('The email has already been taken.')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('is not reachable without the create permission', async () => {
    adminBackend({ 'GET /api/v1/auth/me': ok({ ...asAdmin(), permissions: ['user.view'] }) });
    renderApp('/admin/users/new');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
  });
});

describe('Home', () => {
  it('shows the admin approvals card with the waiting count', async () => {
    adminBackend();
    renderApp('/');
    expect(await screen.findByText('2 registrations are waiting for approval.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the pending approvals' })).toHaveAttribute('href', '/admin/users?status=pending');
  });

  it('does not show approvals to an employee', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(makeUser({ permissions: ['meal.view_own'] })) });
    renderApp('/');
    await screen.findByRole('heading', { name: /Welcome/ });
    expect(screen.queryByText('Account approvals')).not.toBeInTheDocument();
  });
});
