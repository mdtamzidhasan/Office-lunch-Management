import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { asAdmin, asEmployee, DEPARTMENTS, fail, mockBackend, ok, renderApp } from './utils';

const guest = { 'GET /api/v1/auth/me': fail(401, 'unauthenticated', 'Authentication is required.') };

describe('Login page', () => {
  it('shows field errors and an error summary, and sends nothing, when the form is empty', async () => {
    const backend = mockBackend({ ...guest });
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('There are 2 problems with this form')).toBeInTheDocument();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Password/)).toHaveAttribute('aria-invalid', 'true');
    expect(backend.find('POST', '/api/v1/auth/login')).toHaveLength(0);
  });

  it('moves focus to the error summary so it is announced', async () => {
    mockBackend({ ...guest });
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
  });

  it('signs in and lands on the home page, sending the CSRF token', async () => {
    const backend = mockBackend({
      ...guest,
      'POST /api/v1/auth/login': ok(asEmployee()),
    });
    renderApp('/login');

    await userEvent.type(await screen.findByLabelText(/Email/), 'salma@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Welcome, Salma Akter' })).toBeInTheDocument();
    const call = backend.find('POST', '/api/v1/auth/login')[0];
    expect(call.body).toEqual({ email: 'salma@example.com', password: 'Password123' });
    expect(call.headers['x-xsrf-token']).toBe('csrf-test-token');
  });

  it('says the same neutral thing for a pending, rejected or deactivated account', async () => {
    mockBackend({
      ...guest,
      'POST /api/v1/auth/login': fail(403, 'account_not_active',
        'Your account is not active. If you registered recently, please wait for administrator approval.'),
    });
    renderApp('/login');

    await userEvent.type(await screen.findByLabelText(/Email/), 'new@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Your account is not active');
    expect(status.textContent).not.toMatch(/pending|rejected|deactivated|inactive/i);
  });

  it('shows a wrong-password message', async () => {
    mockBackend({ ...guest, 'POST /api/v1/auth/login': fail(401, 'invalid_credentials', 'These credentials do not match our records.') });
    renderApp('/login');

    await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'wrong-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is not correct.');
  });

  it('tells the person how long to wait when throttled', async () => {
    mockBackend({
      ...guest,
      'POST /api/v1/auth/login': fail(429, 'too_many_requests', 'x', undefined, { 'Retry-After': '30' }),
    });
    renderApp('/login');

    await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'wrong-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('about 30 seconds');
  });

  it('sets the document title', async () => {
    mockBackend({ ...guest });
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    await waitFor(() => expect(document.title).toBe('Sign in - Office Lunch Management')); // the title is set by an effect after the heading appears
  });
});

describe('Registration', () => {
  const fill = async (over: Record<string, string> = {}) => {
    const v = { name: 'Karim Hossain', code: 'EMP-5', email: 'karim@example.com', pw: 'Secret1234', pw2: 'Secret1234', ...over };
    await userEvent.type(await screen.findByLabelText(/Full name/), v.name);
    await userEvent.type(screen.getByLabelText(/Employee ID/), v.code);
    await userEvent.type(screen.getByLabelText(/^Email/), v.email);
    await userEvent.type(screen.getByLabelText(/^Password/), v.pw);
    await userEvent.type(screen.getByLabelText(/Confirm password/), v.pw2);
  };

  it('blocks mismatched and weak passwords on the client', async () => {
    const backend = mockBackend({ ...guest, 'GET /api/v1/departments': ok(DEPARTMENTS) });
    renderApp('/register');

    await fill({ pw: 'short', pw2: 'different' });
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(screen.getByLabelText(/^Password/)).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getAllByText('The two passwords do not match.').length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Confirm password/)).toHaveAttribute('aria-invalid', 'true');
    expect(backend.find('POST', '/api/v1/auth/register')).toHaveLength(0);
  });

  it('registers, shows the pending-approval confirmation, and never sends role or status', async () => {
    const backend = mockBackend({
      ...guest,
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'POST /api/v1/auth/register': ok({ status: 'pending', message: 'ok' }, undefined, 201),
    });
    renderApp('/register');

    await fill();
    await userEvent.selectOptions(screen.getByLabelText(/Department/), 'Finance');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Registration received' })).toBeInTheDocument();
    expect(screen.getByText(/cannot sign in until it is approved/)).toBeInTheDocument();

    const body = backend.find('POST', '/api/v1/auth/register')[0].body;
    expect(body).toMatchObject({ name: 'Karim Hossain', employee_code: 'EMP-5', email: 'karim@example.com', department_id: 7 });
    expect(Object.keys(body)).not.toEqual(expect.arrayContaining(['role', 'role_id', 'status']));
  });

  it('maps a server-side duplicate-email error onto the email field', async () => {
    mockBackend({
      ...guest,
      'GET /api/v1/departments': ok([]),
      'POST /api/v1/auth/register': fail(422, 'validation_failed', 'The given data was invalid.', {
        email: ['The email has already been taken.'],
      }),
    });
    renderApp('/register');

    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    const field = await screen.findByLabelText(/^Email/);
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(within(screen.getByRole('alert')).getByText(/already been taken/)).toBeInTheDocument();
  });

  it('still works when the department list cannot be loaded', async () => {
    mockBackend({ ...guest, 'GET /api/v1/departments': fail(500, 'server_error', 'x') });
    renderApp('/register');

    await screen.findByLabelText(/Full name/);
    expect(screen.queryByLabelText(/Department/)).not.toBeInTheDocument();
  });
});

describe('Password reset', () => {
  it('forgot-password shows the same success message whatever the server decides', async () => {
    mockBackend({ ...guest, 'POST /api/v1/auth/forgot-password': ok({ message: 'x' }, undefined, 202) });
    renderApp('/forgot-password');

    await userEvent.type(await screen.findByLabelText(/Email/), 'anyone@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByRole('status')).toHaveTextContent('If that email belongs to an active account');
  });

  it('resets the password with the token and email from the link', async () => {
    const backend = mockBackend({ ...guest, 'POST /api/v1/auth/reset-password': ok({ message: 'ok' }) });
    renderApp('/reset-password?token=tok123&email=a%40example.com');

    await userEvent.type(await screen.findByLabelText(/^New password/), 'BrandNew12345');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'BrandNew12345');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(backend.find('POST', '/api/v1/auth/reset-password')[0].body).toEqual({
      token: 'tok123', email: 'a@example.com', password: 'BrandNew12345', password_confirmation: 'BrandNew12345',
    });
  });

  it('offers a new link when the token is invalid or expired', async () => {
    mockBackend({ ...guest, 'POST /api/v1/auth/reset-password': fail(422, 'invalid_reset_token', 'x') });
    renderApp('/reset-password?token=old&email=a%40example.com');

    await userEvent.type(await screen.findByLabelText(/^New password/), 'BrandNew12345');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'BrandNew12345');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired');
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('rejects an incomplete link', async () => {
    mockBackend({ ...guest });
    renderApp('/reset-password');
    expect(await screen.findByText(/reset link is incomplete/)).toBeInTheDocument();
  });
});

describe('Route guards', () => {
  it('sends a signed-out visitor to the sign-in page', async () => {
    mockBackend({ ...guest });
    renderApp('/admin/users');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('sends a signed-in user away from the sign-in page', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: /Welcome/ })).toBeInTheDocument();
  });

  it('shows "no access" to an employee opening an admin page, and no admin navigation', async () => {
    const backend = mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    renderApp('/admin/users');

    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Pending approvals/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Employees' })).not.toBeInTheDocument();
    expect(backend.find('GET', '/api/v1/admin/users')).toHaveLength(0);
  });

  it('returns to the sign-in page with a notice when the session dies mid-use', async () => {
    mockBackend({
      'GET /api/v1/auth/me': ok(asAdmin()),
      'GET /api/v1/admin/roles': ok([]),
      'GET /api/v1/departments': ok([]),
      'GET /api/v1/admin/users': (c) =>
        c.search.includes('per_page=1') ? ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }) : fail(403, 'account_not_active', 'Your account is not active.'),
    });
    renderApp('/admin/users');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('Your session ended. Please sign in again.')).toBeInTheDocument();
  });

  it('signs out through the server and returns to sign in', async () => {
    const backend = mockBackend({
      'GET /api/v1/auth/me': ok(asEmployee()),
      'POST /api/v1/auth/logout': new Response(null, { status: 204 }),
    });
    renderApp('/');

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(backend.find('POST', '/api/v1/auth/logout')).toHaveLength(1);
  });

  it('shows the 404 page for unknown addresses', async () => {
    mockBackend({ ...guest });
    renderApp('/nowhere');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
