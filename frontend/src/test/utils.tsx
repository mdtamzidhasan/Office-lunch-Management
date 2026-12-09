import { render } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import type { User } from '../lib/types';

/* ---------- fake backend: a fetch mock keyed by "METHOD /path" ---------- */

export interface Call {
  method: string;
  path: string;
  search: string;
  body: any;
  headers: Record<string, string>;
}

type Handler = (call: Call) => Response | Promise<Response>;

export const ok = (data: unknown, meta?: unknown, status = 200) =>
  new Response(JSON.stringify(meta ? { data, meta } : { data }), { status, headers: { 'Content-Type': 'application/json' } });

export const noContent = () => new Response(null, { status: 204 });

export const fail = (status: number, code: string, message: string, details?: Record<string, string[]>, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message, details, request_id: 'test-req' } }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

export function mockBackend(routes: Record<string, Handler | Response>) {
  const calls: Call[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
    const call: Call = {
      method,
      path: url.pathname,
      search: url.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers,
    };
    calls.push(call);

    if (url.pathname === '/sanctum/csrf-cookie') {
      document.cookie = 'XSRF-TOKEN=csrf-test-token; path=/';
      return noContent();
    }

    const handler = routes[`${method} ${url.pathname}`];
    if (!handler) return fail(404, 'not_found', `No mock for ${method} ${url.pathname}`);
    const res = typeof handler === 'function' ? await handler(call) : handler.clone();
    return res;
  });
  return { calls, spy, find: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path) };
}

/* ---------- fixtures ---------- */

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    employee_code: 'EMP-1',
    name: 'Rahim Uddin',
    email: 'rahim@example.com',
    phone: null,
    status: 'active',
    status_reason: null,
    status_changed_at: null,
    registered_via: 'self',
    last_login_at: null,
    created_at: '2026-11-20T08:00:00.000000Z',
    role: { id: 3, name: 'employee', label: 'Employee' },
    department: null,
    status_changed_by: null,
    ...overrides,
  };
}

export const EMPLOYEE_PERMS = ['meal.view_own', 'meal.manage_own'];
export const ADMIN_PERMS = [
  'user.view', 'user.create', 'user.update', 'user.approve', 'user.deactivate',
  'meal.view_own', 'meal.manage_own',
];

export const asEmployee = () => makeUser({ id: 10, name: 'Salma Akter', permissions: EMPLOYEE_PERMS });
export const asAdmin = () =>
  makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: ADMIN_PERMS });

export const ROLES = [
  { id: 1, name: 'admin', label: 'Admin' },
  { id: 2, name: 'meal_manager', label: 'Lunch Manager' },
  { id: 3, name: 'employee', label: 'Employee' },
];
export const DEPARTMENTS = [{ id: 7, name: 'Finance' }];

const meta = (total: number, over: object = {}) => ({ page: 1, per_page: 20, total, last_page: 1, ...over });
export { meta };

/** Backend for a signed-in admin with two pending users. */
export function adminBackend(extra: Record<string, Handler | Response> = {}) {
  const pending = [
    makeUser({ id: 5, name: 'Karim Hossain', email: 'karim@example.com', employee_code: 'EMP-5', status: 'pending', role: ROLES[2] }),
    makeUser({ id: 6, name: 'Nadia Islam', email: 'nadia@example.com', employee_code: 'EMP-6', status: 'pending', role: ROLES[2] }),
  ];
  return mockBackend({
    'GET /api/v1/auth/me': ok(asAdmin()),
    'GET /api/v1/departments': ok(DEPARTMENTS),
    'GET /api/v1/admin/roles': ok(ROLES),
    'GET /api/v1/admin/users': (c) =>
      c.search.includes('per_page=1') && !c.search.includes('sort')
        ? ok([pending[0]], meta(2, { per_page: 1, last_page: 2 }))
        : ok(pending, meta(2)),
    ...extra,
  });
}

/* ---------- rendering ---------- */

export function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

/** axe-core run; fails with a readable list of violations. (Colour contrast is verified separately in contrast.test.ts, jsdom cannot compute it.) */
export async function expectNoViolations(container: HTMLElement) {
  const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
  const summary = results.violations.map((v) => `${v.id}: ${v.help} -> ${v.nodes.map((n) => n.html).join(' | ')}`);
  expect(summary).toEqual([]);
}
