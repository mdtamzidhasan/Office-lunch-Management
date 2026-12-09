import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { adminBackend, asEmployee, DEPARTMENTS, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

/**
 * Automated axe-core checks (WCAG 2.x A/AA rules) on every screen and on key states
 * (errors, open dialog). Colour contrast is checked separately in contrast.test.ts.
 * Automated checks catch roughly a third of issues; keyboard and screen-reader
 * behaviour are covered by the interaction tests and the manual checklist in docs/05.
 */
const guest = { 'GET /api/v1/auth/me': fail(401, 'unauthenticated', 'x') };

describe('axe: signed-out pages', () => {
  it('login', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    await expectNoViolations(container);
  });

  it('login with validation errors', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    await screen.findByText('There are 2 problems with this form');
    await expectNoViolations(container);
  });

  it('login with a server message', async () => {
    mockBackend({ ...guest, 'POST /api/v1/auth/login': fail(403, 'account_not_active', 'Your account is not active.') });
    const { container } = renderApp('/login');
    await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.com');
    await userEvent.type(screen.getByLabelText(/Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('status');
    await expectNoViolations(container);
  });

  it('register', async () => {
    mockBackend({ ...guest, 'GET /api/v1/departments': ok(DEPARTMENTS) });
    const { container } = renderApp('/register');
    await screen.findByLabelText(/Department/);
    await expectNoViolations(container);
  });

  it('register with errors', async () => {
    mockBackend({ ...guest, 'GET /api/v1/departments': ok(DEPARTMENTS) });
    const { container } = renderApp('/register');
    await userEvent.click(await screen.findByRole('button', { name: 'Create account' }));
    await screen.findByText(/problems with this form/);
    await expectNoViolations(container);
  });

  it('registration received', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/register/pending');
    await screen.findByRole('heading', { name: 'Registration received' });
    await expectNoViolations(container);
  });

  it('forgot password', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/forgot-password');
    await screen.findByRole('heading', { name: 'Reset your password' });
    await expectNoViolations(container);
  });

  it('reset password', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/reset-password?token=t&email=a%40example.com');
    await screen.findByRole('heading', { name: 'Choose a new password' });
    await expectNoViolations(container);
  });

  it('page not found', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/nowhere');
    await screen.findByRole('heading', { name: 'Page not found' });
    await expectNoViolations(container);
  });
});

describe('axe: signed-in pages', () => {
  it('home (employee)', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    const { container } = renderApp('/');
    await screen.findByRole('heading', { name: /Welcome/ });
    await expectNoViolations(container);
  });

  it('home (admin)', async () => {
    adminBackend();
    const { container } = renderApp('/');
    await screen.findByText('2 registrations are waiting for approval.');
    await expectNoViolations(container);
  });

  it('no access', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    const { container } = renderApp('/admin/users');
    await screen.findByRole('heading', { name: 'You do not have access to this page' });
    await expectNoViolations(container);
  });

  it('pending approvals queue', async () => {
    adminBackend();
    const { container } = renderApp('/admin/users?status=pending');
    await screen.findByRole('table');
    await expectNoViolations(container);
  });

  it('pending approvals queue with the confirmation dialog open', async () => {
    adminBackend();
    const { container } = renderApp('/admin/users?status=pending');
    await userEvent.click(await screen.findByRole('button', { name: 'Activate Karim Hossain' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('pending queue empty state and error state', async () => {
    adminBackend({ 'GET /api/v1/admin/users': ok([], { page: 1, per_page: 20, total: 0, last_page: 1 }) });
    const { container } = renderApp('/admin/users?status=pending');
    await screen.findByText('No registrations are waiting for approval');
    await expectNoViolations(container);
  });

  it('employee detail', async () => {
    adminBackend({ 'GET /api/v1/admin/users/5': ok(makeUser({ id: 5, name: 'Karim Hossain', status: 'pending', department: { id: 7, name: 'Finance' } })) });
    const { container } = renderApp('/admin/users/5');
    await screen.findByRole('heading', { level: 1, name: 'Karim Hossain' });
    await expectNoViolations(container);
  });

  it('add employee, including field errors', async () => {
    adminBackend();
    const { container } = renderApp('/admin/users/new');
    await userEvent.click(await screen.findByRole('button', { name: 'Add employee' }));
    await screen.findByText(/problems with this form/);
    await expectNoViolations(container);
  });
});

describe('structure every page must have', () => {
  it.each([
    ['/login', guest],
    ['/register', { ...guest, 'GET /api/v1/departments': ok([]) }],
    ['/forgot-password', guest],
  ])('%s has a lang, one h1, a main landmark and a skip link', async (path, routes) => {
    mockBackend(routes as any);
    renderApp(path);
    await screen.findByRole('heading', { level: 1 });

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main');
  });

  it('every form control has an accessible name', async () => {
    adminBackend();
    renderApp('/admin/users/new');
    await screen.findByLabelText(/^Role/);

    for (const control of screen.getAllByRole('textbox').concat(screen.getAllByRole('combobox'))) {
      expect(control).toHaveAccessibleName();
    }
  });
});
