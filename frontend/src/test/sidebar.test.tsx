import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminBackend, asEmployee, expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

const PREF = 'office-meal.sidebar-expanded';
const admin = () =>
  ok(makeUser({
    id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' },
    permissions: ['user.view', 'user.create', 'user.update', 'user.approve', 'user.deactivate', 'department.manage', 'role.manage', 'calendar.manage', 'settings.manage', 'meal.view_own', 'meal.manage_own', 'meal.view_all'],
  }));
const empty = ok([], { page: 1, per_page: 1, total: 0, last_page: 1 });

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const nav = () => screen.getByRole('navigation', { name: 'Main' });
const names = () => within(nav()).getAllByRole('link').map((a) => a.textContent?.replace(/\s+/g, ' ').trim());

describe('Sidebar', () => {
  const open = async (path = '/', me = admin()) => {
    mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/admin/users': empty, 'GET /api/v1/meals/calendar': fail(500, 'x', 'x') });
    const r = renderApp(path);
    await screen.findByRole('navigation', { name: 'Main' });
    return r;
  };

  it('replaces the top bar: a sidebar that comes first in the page, then the main area', async () => {
    await open();

    const aside = document.querySelector('aside')!;
    const main = screen.getByRole('main');
    expect(aside).toContainElement(nav());
    expect(aside.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // reading/tab order: menu, then content
    expect(document.querySelector('header')).toBeNull();
    expect(aside.className).toContain('sidebar-bg'); // green, with the soft gradient (index.css)
  });

  it('shows a role dot on the avatar only for people who run things, and never as the only cue', async () => {
    await open('/', admin());
    const dot = document.querySelector('aside [data-tier]')!;
    expect(dot).toHaveAttribute('data-tier', 'admin');
    expect(dot.className).toContain('bg-sun-500');
    expect(screen.getByRole('link', { name: /Admin Person \(Admin\)/ })).toBeInTheDocument(); // the role is also written out
  });

  it('a lunch manager gets the light dot, an employee none', async () => {
    const mgr = ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: ['meal.view_own', 'meal.view_all'] }));
    const { unmount } = await open('/', mgr);
    expect(document.querySelector('aside [data-tier]')).toHaveAttribute('data-tier', 'manager');
    unmount();
    await open('/', ok({ ...asEmployee(), permissions: ['meal.view_own', 'meal.manage_own'] }));
    expect(document.querySelector('aside [data-tier]')).toBeNull();
  });

  it('the line-art strip is decoration only and the width change is animated', async () => {
    await open();
    const aside = document.querySelector('aside')!;
    const art = aside.querySelector('.sidebar-art')!;
    expect(art).toHaveAttribute('aria-hidden', 'true');
    expect(art.className).toContain('pointer-events-none');
    expect(art.textContent).toBe('');
    expect(art.querySelector('a, button, input')).toBeNull();
    expect(aside.className).toContain('transition-[width]');
  });

  it('lists exactly the links the role may use, in a fixed order', async () => {
    await open();
    expect(names()).toEqual(['Home', 'My lunches', 'Lunch sheet', 'Notifications', 'Pending approvals', 'Employees', 'Add employee', 'Departments', 'Roles and access', 'Holidays', 'Settings']);
  });

  it('every signed-in page gets the faint lunch background, and it is decoration only', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(asEmployee()) });
    renderApp('/');
    const main = await screen.findByRole('main');

    expect(main).toHaveClass('lunch-bg');
    expect(main.querySelector('img, svg[role="img"]')).toBeNull(); // a CSS background: nothing for a screen reader to find
  });

  it('an employee gets a short menu', async () => {
    await open('/', ok({ ...asEmployee(), permissions: ['meal.view_own', 'meal.manage_own'] }));
    expect(names()).toEqual(['Home', 'My lunches', 'Notifications']);
  });

  it('marks the current page (the white tab) with aria-current, and only one at a time', async () => {
    await open('/');
    expect(within(nav()).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');

    await userEvent.click(within(nav()).getByRole('link', { name: 'Departments' }));
    await waitFor(() => expect(within(nav()).getByRole('link', { name: 'Departments' })).toHaveAttribute('aria-current', 'page'));
    expect(within(nav()).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
    expect(nav().querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('Pending approvals and Employees share a path, yet only the right one is current', async () => {
    await open('/admin/users?status=pending');
    expect(within(nav()).getByRole('link', { name: /Pending approvals/ })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Employees' })).not.toHaveAttribute('aria-current');
  });

  it('shows the number waiting for approval, in words for screen readers', async () => {
    adminBackend({ 'GET /api/v1/auth/me': admin() });
    renderApp('/');
    const link = await screen.findByRole('link', { name: /Pending approvals/ });
    await waitFor(() => expect(link).toHaveTextContent(/2/));
    expect(link).toHaveTextContent('waiting');
  });

  it('every icon is decoration: aria-hidden and not focusable', async () => {
    await open();
    const icons = document.querySelectorAll('aside svg');
    expect(icons.length).toBeGreaterThan(8);
    icons.forEach((svg) => {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveAttribute('focusable', 'false');
    });
  });

  it('has a profile link with a full name for assistive technology, and a Sign out button', async () => {
    await open();
    expect(screen.getByRole('link', { name: /My profile, signed in as/ })).toHaveAttribute('href', '/profile');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('signs out from the sidebar', async () => {
    const b = mockBackend({ 'GET /api/v1/auth/me': admin(), 'GET /api/v1/admin/users': empty, 'POST /api/v1/auth/logout': new Response(null, { status: 204 }) });
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/auth/logout')).toHaveLength(1);
  });
});

describe('Sidebar: collapse to icons', () => {
  const open = async () => {
    mockBackend({ 'GET /api/v1/auth/me': admin(), 'GET /api/v1/admin/users': empty });
    renderApp('/');
    await screen.findByRole('navigation', { name: 'Main' });
  };

  it('starts expanded, with a toggle that exposes its state', async () => {
    await open();
    const toggle = screen.getByRole('button', { name: 'Collapse menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('aside')!.className).toContain('md:w-64');
  });

  it('collapses to icons, keeps every link name, and remembers the choice', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse menu' }));

    const toggle = screen.getByRole('button', { name: 'Expand menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('aside')!.className).not.toContain('md:w-64');
    expect(names()).toContain('Departments'); // the label is hidden visually only
    within(nav()).getAllByRole('link').forEach((a) => expect(a.querySelector('span.sr-only')).not.toBeNull());
    expect(window.localStorage.getItem(PREF)).toBe('false');

    await userEvent.click(toggle);
    expect(window.localStorage.getItem(PREF)).toBe('true');
  });

  it('reads the saved choice on the next visit', async () => {
    window.localStorage.setItem(PREF, 'false');
    await open();
    expect(screen.getByRole('button', { name: 'Expand menu' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('still works when the browser refuses to store anything', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await open();

    expect(screen.getByRole('button', { name: 'Collapse menu' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse menu' }));
    expect(screen.getByRole('button', { name: 'Expand menu' })).toBeInTheDocument();
  });
});

describe('axe: the sidebar', () => {
  it('expanded and collapsed', async () => {
    mockBackend({ 'GET /api/v1/auth/me': admin(), 'GET /api/v1/admin/users': empty });
    const { container } = renderApp('/admin/users?status=pending');
    await screen.findByRole('navigation', { name: 'Main' });
    await expectNoViolations(container);

    await userEvent.click(screen.getByRole('button', { name: 'Collapse menu' }));
    await expectNoViolations(container);
  });
});
