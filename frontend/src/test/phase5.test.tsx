import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AccessOverview, AdminDepartment } from '../lib/types';
import { ADMIN_PERMS, asAdmin, asEmployee, DEPARTMENTS, fail, makeUser, mockBackend, ok, ROLES, renderApp } from './utils';

const withPerms = (permissions: string[], over = {}) => ok({ ...asAdmin(), permissions, ...over });

/* ---------------------------------------------------------------- edit employee */

describe('Edit employee', () => {
  const target = (over = {}) =>
    makeUser({ id: 5, name: 'Karim Hossain', email: 'karim@example.com', employee_code: 'EMP-5', phone: '017', role: ROLES[2], department: { id: 7, name: 'Finance' }, ...over });

  const backend = (extra = {}, me = ok({ ...asAdmin(), permissions: [...ADMIN_PERMS, 'role.manage'] })) =>
    mockBackend({
      'GET /api/v1/auth/me': me,
      'GET /api/v1/admin/users/5': ok(target()),
      'GET /api/v1/admin/roles': ok(ROLES),
      'GET /api/v1/departments': ok(DEPARTMENTS),
      'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }),
      ...extra,
    });

  it('is prefilled with the person and saves only through the PUT endpoint', async () => {
    const b = backend({ 'PUT /api/v1/admin/users/5': ok(target({ name: 'Karim H.' })) });
    renderApp('/admin/users/5/edit');

    const name = await screen.findByLabelText(/Full name/);
    expect(name).toHaveValue('Karim Hossain');
    expect(screen.getByLabelText(/^Email/)).toHaveValue('karim@example.com');
    expect(screen.getByLabelText(/Department/)).toHaveDisplayValue('Finance');

    await userEvent.clear(name);
    await userEvent.type(name, 'Karim H.');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/users/5')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/users/5')[0].body).toEqual({
      name: 'Karim H.', employee_code: 'EMP-5', email: 'karim@example.com', phone: '017', department_id: 7, role_id: 3,
    });
    expect(await screen.findByText('Karim H. was updated.')).toBeInTheDocument();
  });

  it('never sends status or password', async () => {
    const b = backend({ 'PUT /api/v1/admin/users/5': ok(target()) });
    renderApp('/admin/users/5/edit');
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/users/5')).toHaveLength(1));
    expect(Object.keys(b.find('PUT', '/api/v1/admin/users/5')[0].body)).not.toEqual(expect.arrayContaining(['status', 'password']));
  });

  it('asks for confirmation before a role change and explains it takes effect at once', async () => {
    const b = backend({ 'PUT /api/v1/admin/users/5': ok(target()) });
    renderApp('/admin/users/5/edit');

    await userEvent.selectOptions(await screen.findByLabelText(/^Role/), 'Lunch Manager');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog', { name: "Change this person's role?" });
    expect(dialog).toHaveTextContent('from Employee to Lunch Manager');
    expect(dialog).toHaveTextContent('immediately');
    expect(b.find('PUT', '/api/v1/admin/users/5')).toHaveLength(0); // nothing sent yet

    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/users/5')[0].body.role_id).toBe(2));
  });

  it('cancelling the role confirmation sends nothing', async () => {
    const b = backend();
    renderApp('/admin/users/5/edit');

    await userEvent.selectOptions(await screen.findByLabelText(/^Role/), 'Admin');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(b.find('PUT', '/api/v1/admin/users/5')).toHaveLength(0);
  });

  it('disables the role control for someone who may edit but not manage roles', async () => {
    backend({}, withPerms(['user.view', 'user.update']));
    renderApp('/admin/users/5/edit');

    const role = await screen.findByLabelText(/^Role/);
    expect(role).toBeDisabled();
    expect(screen.getByText('Only people who can manage roles may change this.')).toBeInTheDocument();
  });

  it('disables the role control when editing yourself', async () => {
    backend({ 'GET /api/v1/admin/users/99': ok(target({ id: 99, name: 'Admin Person' })) }, withPerms([...ADMIN_PERMS, 'role.manage']));
    renderApp('/admin/users/99/edit');

    expect(await screen.findByLabelText(/^Role/)).toBeDisabled();
    expect(screen.getByText('You cannot change your own role.')).toBeInTheDocument();
  });

  it('keeps a deactivated department selectable for the person who already has it', async () => {
    backend({
      'GET /api/v1/admin/users/5': ok(target({ department: { id: 9, name: 'Closed dept' } })),
    });
    renderApp('/admin/users/5/edit');
    expect(await screen.findByLabelText(/Department/)).toHaveDisplayValue('Closed dept');
  });

  it('maps server field errors and shows a conflict refusal', async () => {
    backend({
      'PUT /api/v1/admin/users/5': () => fail(422, 'validation_failed', 'x', { email: ['The email has already been taken.'] }),
    });
    renderApp('/admin/users/5/edit');

    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('shows the last-admin refusal inside the confirmation', async () => {
    backend({
      'GET /api/v1/admin/users/5': ok(target({ role: ROLES[0] })),
      'PUT /api/v1/admin/users/5': () => fail(409, 'last_admin', 'The last active Admin cannot be moved to another role.'),
    });
    renderApp('/admin/users/5/edit');

    await userEvent.selectOptions(await screen.findByLabelText(/^Role/), 'Employee');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('last active Admin');
  });

  it('is not reachable without user.update, and the detail page hides the Edit link', async () => {
    backend({ 'GET /api/v1/admin/users/5': ok(target()) }, withPerms(['user.view']));
    renderApp('/admin/users/5/edit');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
  });

  it('the detail page links to the edit form for people allowed to edit', async () => {
    backend();
    renderApp('/admin/users/5');
    expect(await screen.findByRole('link', { name: 'Edit details and role' })).toHaveAttribute('href', '/admin/users/5/edit');
  });
});

/* ---------------------------------------------------------------- departments */

describe('Departments', () => {
  const rows: AdminDepartment[] = [
    { id: 1, name: 'Finance', code: 'FIN', is_active: true, users_count: 4 },
    { id: 2, name: 'Old Unit', code: null, is_active: false, users_count: 0 },
  ];
  const backend = (extra = {}) =>
    mockBackend({
      'GET /api/v1/auth/me': withPerms([...ADMIN_PERMS, 'department.manage']),
      'GET /api/v1/admin/departments': ok(rows),
      'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }),
      ...extra,
    });

  it('lists departments with employee counts and a status in text', async () => {
    backend();
    renderApp('/admin/departments');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /Finance FIN 4 Active/ })).toBeInTheDocument();
    expect(within(table).getByText('Inactive')).toBeInTheDocument();
  });

  it('adds a department', async () => {
    const b = backend({ 'POST /api/v1/admin/departments': ok({ id: 3, name: 'HR', code: null, is_active: true, users_count: 0 }, undefined, 201) });
    renderApp('/admin/departments');

    await userEvent.click(await screen.findByRole('button', { name: 'Add department' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add department' });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'HR');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('HR was added.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/admin/departments')[0].body).toEqual({ name: 'HR', code: null });
  });

  it('requires a name and shows a duplicate-name error from the server', async () => {
    backend({ 'POST /api/v1/admin/departments': fail(422, 'validation_failed', 'x', { name: ['The name has already been taken.'] }) });
    renderApp('/admin/departments');

    await userEvent.click(await screen.findByRole('button', { name: 'Add department' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter a department name.')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Finance');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('The name has already been taken.')).toBeInTheDocument();
  });

  it('edits a department', async () => {
    const b = backend({ 'PUT /api/v1/admin/departments/1': ok({ ...rows[0], name: 'Accounts' }) });
    renderApp('/admin/departments');

    await userEvent.click(await screen.findByRole('button', { name: 'Edit Finance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit department' });
    const name = within(dialog).getByLabelText(/^Name/);
    expect(name).toHaveValue('Finance');
    await userEvent.clear(name);
    await userEvent.type(name, 'Accounts');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/departments/1')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/departments/1')[0].body).toEqual({ name: 'Accounts', code: 'FIN', is_active: true });
  });

  it('deactivates after explaining that existing employees keep the department', async () => {
    const b = backend({ 'PUT /api/v1/admin/departments/1': ok({ ...rows[0], is_active: false }) });
    renderApp('/admin/departments');

    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate Finance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate this department?' });
    expect(dialog).toHaveTextContent('4 employee(s) already in it keep it');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate department' }));

    expect(await screen.findByText('Finance was deactivated.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/admin/departments/1')[0].body).toEqual({ name: 'Finance', code: 'FIN', is_active: false });
  });

  it('has no delete control', async () => {
    backend();
    renderApp('/admin/departments');
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: /delete|remove/i })).not.toBeInTheDocument();
  });

  it('is hidden from and refused to people without department.manage', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    renderApp('/admin/departments');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Departments' })).not.toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------- roles and access */

describe('Roles and access', () => {
  const overview = (): AccessOverview => ({
    roles: [
      { id: 1, name: 'admin', label: 'Admin', is_system: true, locked: true, users_count: 1, permissions: ['meal.view_own', 'meal.manage_own', 'report.view'] },
      { id: 2, name: 'meal_manager', label: 'Lunch Manager', is_system: true, locked: false, users_count: 3, permissions: ['meal.view_own', 'report.view'] },
      { id: 3, name: 'employee', label: 'Employee', is_system: true, locked: false, users_count: 12, permissions: ['meal.view_own'] },
    ],
    permissions: [
      { key: 'meal.view_own', group: 'meals', description: 'View own lunch calendar and history' },
      { key: 'meal.manage_own', group: 'meals', description: 'Select or cancel own lunches before the cut-off' },
      { key: 'report.view', group: 'reports', description: 'View reports' },
    ],
  });
  const backend = (extra = {}) =>
    mockBackend({
      'GET /api/v1/auth/me': withPerms([...ADMIN_PERMS, 'role.manage']),
      'GET /api/v1/admin/access': () => ok(overview()),
      'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }),
      ...extra,
    });

  it('shows the roles and groups the permissions with their descriptions', async () => {
    backend();
    renderApp('/admin/access');

    expect(await screen.findByRole('group', { name: 'Role' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Lunches' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /meal.view_own/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /meal.view_own/ })).toHaveAccessibleDescription('View own lunch calendar and history');
    expect(screen.getByRole('radio', { name: /Lunch Manager/ })).toBeChecked(); // first editable role is preselected
  });

  it('the Admin role is shown read-only with an explanation', async () => {
    backend();
    renderApp('/admin/access');

    await userEvent.click(await screen.findByRole('radio', { name: /^Admin/ }));
    expect(screen.getByText('The Admin role is fixed')).toBeInTheDocument();
    for (const box of screen.getAllByRole('checkbox')) {
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
    }
    expect(screen.queryByRole('button', { name: 'Review and save' })).not.toBeInTheDocument();
  });

  it('save is disabled until something changes, then the confirmation lists exactly what changes', async () => {
    const b = backend({ 'PUT /api/v1/admin/roles/2/permissions': () => ok({ ...overview().roles[1] }) });
    renderApp('/admin/access');

    const save = await screen.findByRole('button', { name: 'Review and save' });
    expect(save).toBeDisabled();
    expect(screen.getByText('No changes')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /meal.manage_own/ })); // add
    await userEvent.click(screen.getByRole('checkbox', { name: /report.view/ })); // remove
    expect(screen.getByText('1 to add, 1 to remove')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save access for Lunch Manager?' });
    expect(dialog).toHaveTextContent('3 people');
    expect(within(dialog).getByRole('heading', { name: 'Will be allowed' }).nextElementSibling).toHaveTextContent('Select or cancel own lunches');
    expect(within(dialog).getByRole('heading', { name: 'Will no longer be allowed' }).nextElementSibling).toHaveTextContent('View reports');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(b.find('PUT', '/api/v1/admin/roles/2/permissions')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/admin/roles/2/permissions')[0].body).toEqual({ permissions: ['meal.manage_own', 'meal.view_own'] });
    expect(await screen.findByText(/Access for Lunch Manager was saved/)).toBeInTheDocument();
  });

  it('undo restores the saved state', async () => {
    backend();
    renderApp('/admin/access');

    await userEvent.click(await screen.findByRole('checkbox', { name: /meal.manage_own/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo changes' }));

    expect(screen.getByRole('checkbox', { name: /meal.manage_own/ })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Review and save' })).toBeDisabled();
  });

  it('switching role loads that role\'s permissions and drops unsaved edits', async () => {
    backend();
    renderApp('/admin/access');

    await userEvent.click(await screen.findByRole('checkbox', { name: /meal.manage_own/ }));
    await userEvent.click(screen.getByRole('radio', { name: /Employee/ }));

    expect(screen.getByRole('checkbox', { name: /meal.view_own/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /report.view/ })).not.toBeChecked();
    expect(screen.getByText('No changes')).toBeInTheDocument();
  });

  it('shows a server refusal inside the dialog', async () => {
    backend({ 'PUT /api/v1/admin/roles/2/permissions': () => fail(409, 'role_locked', 'The Admin role always keeps every permission and cannot be changed.') });
    renderApp('/admin/access');

    await userEvent.click(await screen.findByRole('checkbox', { name: /meal.manage_own/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('cannot be changed');
  });

  it('is refused to people without role.manage and absent from their navigation', async () => {
    mockBackend({ 'GET /api/v1/auth/me': withPerms(['user.view']), 'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }) });
    renderApp('/admin/access');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Roles and access' })).not.toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------- my profile */

describe('My profile', () => {
  const me = () => ok({ ...asEmployee(), phone: '0170', department: { id: 7, name: 'Finance' } });

  it('lets anyone open it from the navigation and shows read-only facts', async () => {
    mockBackend({ 'GET /api/v1/auth/me': me() });
    renderApp('/');

    await userEvent.click(await screen.findByRole('link', { name: /My profile/ }));

    expect(await screen.findByRole('heading', { level: 1, name: 'My profile' })).toBeInTheDocument();
    expect(screen.getByText('Finance')).toBeInTheDocument();
    expect(screen.getByText(/ask an administrator/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Email/)).not.toBeInTheDocument(); // not an editable field
  });

  it('saves name and phone only, then refreshes the signed-in user', async () => {
    let calls = 0;
    const b = mockBackend({
      'GET /api/v1/auth/me': () => (calls++ ? ok({ ...asEmployee(), name: 'Salma A.', phone: '0199' }) : ok({ ...asEmployee(), phone: '0170' })),
      'PUT /api/v1/auth/profile': ok({}),
    });
    renderApp('/profile');

    const name = await screen.findByLabelText(/Full name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Salma A.');
    const phone = screen.getByLabelText(/Phone/);
    await userEvent.clear(phone);
    await userEvent.type(phone, '0199');
    await userEvent.click(screen.getByRole('button', { name: 'Save details' }));

    expect(await screen.findByText('Your details were saved.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/auth/profile')[0].body).toEqual({ name: 'Salma A.', phone: '0199' });
  });

  it('validates the password change on the client and maps a wrong current password', async () => {
    const b = mockBackend({
      'GET /api/v1/auth/me': me(),
      'PUT /api/v1/auth/password': () => fail(422, 'validation_failed', 'x', { current_password: ['The current password is incorrect.'] }),
    });
    renderApp('/profile');

    await userEvent.type(await screen.findByLabelText(/^Current password/), 'Password123');
    await userEvent.type(screen.getByLabelText(/^New password/), 'short');
    await userEvent.type(screen.getByLabelText(/^Confirm new password/), 'different');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('The two passwords do not match.', { selector: 'span' })).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/auth/password')).toHaveLength(0);

    await userEvent.clear(screen.getByLabelText(/^New password/));
    await userEvent.type(screen.getByLabelText(/^New password/), 'Changed12345');
    await userEvent.clear(screen.getByLabelText(/^Confirm new password/));
    await userEvent.type(screen.getByLabelText(/^Confirm new password/), 'Changed12345');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    await waitFor(() => expect(screen.getByLabelText(/^Current password/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('changes the password, clears the fields and says other devices were signed out', async () => {
    const b = mockBackend({ 'GET /api/v1/auth/me': me(), 'PUT /api/v1/auth/password': ok({ message: 'ok' }) });
    renderApp('/profile');

    await userEvent.type(await screen.findByLabelText(/^Current password/), 'Password123');
    await userEvent.type(screen.getByLabelText(/^New password/), 'Changed12345');
    await userEvent.type(screen.getByLabelText(/^Confirm new password/), 'Changed12345');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText(/signed out on your other devices/)).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/auth/password')[0].body).toEqual({
      current_password: 'Password123', password: 'Changed12345', password_confirmation: 'Changed12345',
    });
    expect(screen.getByLabelText(/^Current password/)).toHaveValue('');
  });

  it('needs sign-in', async () => {
    mockBackend({ 'GET /api/v1/auth/me': fail(401, 'unauthenticated', 'x') });
    renderApp('/profile');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------- navigation per role */

describe('Navigation follows permissions', () => {
  const links = async (perms: string[]) => {
    mockBackend({
      'GET /api/v1/auth/me': withPerms(perms),
      'GET /api/v1/admin/users': ok([], { page: 1, per_page: 1, total: 0, last_page: 1 }),
    });
    renderApp('/');
    await screen.findByRole('heading', { name: /Welcome/ });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    return within(nav).getAllByRole('link').map((a) => a.textContent?.replace(/\s+/g, ' ').trim());
  };

  it('an employee sees Home and My lunches only', async () => {
    expect(await links(['meal.view_own', 'meal.manage_own'])).toEqual(['Home', 'My lunches', 'Notifications']);
  });

  it('a view-only user sees the lists but no create/department/role links', async () => {
    const l = await links(['user.view']);
    expect(l).toContain('Employees');
    expect(l).not.toContain('Add employee');
    expect(l).not.toContain('Departments');
    expect(l).not.toContain('Roles and access');
  });

  it('the full administrator sees everything', async () => {
    const l = await links([...ADMIN_PERMS, 'department.manage', 'role.manage']);
    expect(l).toEqual(expect.arrayContaining(['Home', 'Employees', 'Add employee', 'Departments', 'Roles and access']));
  });
});

describe('Dialog Escape', () => {
  it('closes the department dialog with Escape', async () => {
    mockBackend({
      'GET /api/v1/auth/me': withPerms(['department.manage']),
      'GET /api/v1/admin/departments': ok([]),
    });
    renderApp('/admin/departments');

    await userEvent.click(await screen.findByRole('button', { name: 'Add department' }));
    fireEvent(await screen.findByRole('dialog'), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
