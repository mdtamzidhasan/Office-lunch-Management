import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it } from 'vitest';
import { ADMIN_PERMS, asAdmin, asEmployee, DEPARTMENTS, expectNoViolations, makeUser, mockBackend, ok, ROLES, renderApp } from './utils';

/** axe-core on the Phase 5 screens and their key states (open dialogs, locked role, empty list). Colour contrast: contrast.test.ts. */
const me = ok({ ...asAdmin(), permissions: [...ADMIN_PERMS, 'department.manage', 'role.manage'] });
const empty = ok([], { page: 1, per_page: 1, total: 0, last_page: 1 });

const access = ok({
  roles: [
    { id: 1, name: 'admin', label: 'Admin', is_system: true, locked: true, users_count: 1, permissions: ['meal.view_own'] },
    { id: 2, name: 'meal_manager', label: 'Lunch Manager', is_system: true, locked: false, users_count: 3, permissions: ['meal.view_own'] },
  ],
  permissions: [
    { key: 'meal.view_own', group: 'meals', description: 'View own lunch calendar and history' },
    { key: 'meal.manage_own', group: 'meals', description: 'Select or cancel own lunches' },
    { key: 'report.view', group: 'reports', description: 'View reports' },
  ],
});

describe('axe: Phase 5 screens', () => {
  it('edit employee', async () => {
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/admin/users/5': ok(makeUser({ id: 5, name: 'Karim Hossain', role: ROLES[2], department: { id: 7, name: 'Finance' } })),
      'GET /api/v1/admin/roles': ok(ROLES),
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/admin/users': empty,
    });
    const { container } = renderApp('/admin/users/5/edit');
    await screen.findByRole('heading', { level: 1, name: 'Edit Karim Hossain' });
    await expectNoViolations(container);
  });

  it('edit employee with the role-change confirmation open', async () => {
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/admin/users/5': ok(makeUser({ id: 5, name: 'Karim Hossain', role: ROLES[2] })),
      'GET /api/v1/admin/roles': ok(ROLES),
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/admin/users': empty,
    });
    const { container } = renderApp('/admin/users/5/edit');
    await userEvent.selectOptions(await screen.findByLabelText(/^Role/), 'Lunch Manager');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('edit employee with validation errors', async () => {
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/admin/users/5': ok(makeUser({ id: 5, name: 'Karim Hossain', role: ROLES[2] })),
      'GET /api/v1/admin/roles': ok(ROLES),
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/admin/users': empty,
    });
    const { container } = renderApp('/admin/users/5/edit');
    await userEvent.clear(await screen.findByLabelText(/Full name/));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/problem with this form/);
    await expectNoViolations(container);
  });

  const departments = ok([
    { id: 1, name: 'Finance', code: 'FIN', is_active: true, users_count: 4 },
    { id: 2, name: 'Old Unit', code: null, is_active: false, users_count: 0 },
  ]);

  it('departments list', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/departments': departments, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/departments');
    await screen.findByRole('table');
    await expectNoViolations(container);
  });

  it('departments with the add dialog open', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/departments': departments, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/departments');
    await userEvent.click(await screen.findByRole('button', { name: 'Add department' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('departments empty state', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/departments': ok([]), 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/departments');
    await screen.findByText('No departments yet');
    await expectNoViolations(container);
  });

  it('roles and access (editable role)', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/access': access, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/access');
    await screen.findByRole('group', { name: 'Role' });
    await expectNoViolations(container);
  });

  it('roles and access (locked Admin role)', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/access': access, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/access');
    await userEvent.click(await screen.findByRole('radio', { name: /^Admin/ }));
    await screen.findByText('The Admin role is fixed');
    await expectNoViolations(container);
  });

  it('roles and access with the save confirmation open', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/access': access, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/access');
    await userEvent.click(await screen.findByRole('checkbox', { name: /meal.manage_own/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    await screen.findByRole('dialog');
    await expectNoViolations(container);
  });

  it('my profile', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    const { container } = renderApp('/profile');
    await screen.findByRole('heading', { level: 1, name: 'My profile' });
    await expectNoViolations(container);
  });

  it('my profile with errors on both forms', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    const { container } = renderApp('/profile');
    await userEvent.clear(await screen.findByLabelText(/Full name/));
    await userEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await screen.findAllByText(/problem/);
    await expectNoViolations(container);
  });

  it('navigation with every admin link present', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/');
    await screen.findByRole('link', { name: 'Roles and access' });
    await expectNoViolations(container);
  });
});
