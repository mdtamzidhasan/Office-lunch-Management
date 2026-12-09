import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AccountActionDialog, type AccountAction } from '../../components/AccountActionDialog';
import { Pagination } from '../../components/Pagination';
import {
  Alert,
  Button,
  EmptyState,
  LoadingState,
  PageHeading,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { api, type Meta } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { formatDate, useFocusHeading, usePageTitle } from '../../lib/hooks';
import type { Department, RoleRef, User, UserStatus } from '../../lib/types';
import { useAuth } from '../../auth/AuthContext';

const STATUSES: { value: '' | UserStatus; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending approval' },
  { value: 'active', label: 'Active' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'inactive', label: 'Deactivated' },
];

type SortKey = 'name' | 'employee_code' | 'created_at';

export default function UsersPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const q = params.get('q') ?? '';
  const departmentId = params.get('department_id') ?? '';
  const roleId = params.get('role_id') ?? '';
  const sort = (params.get('sort') as SortKey | null) ?? 'created_at';
  const direction = params.get('direction') ?? (sort === 'created_at' ? 'desc' : 'asc');
  const page = Number(params.get('page') ?? '1') || 1;

  const pageTitle = status === 'pending' ? 'Pending approvals' : 'Employees';
  usePageTitle(pageTitle);
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { can } = useAuth();

  const [rows, setRows] = useState<User[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<RoleRef[]>([]);
  const [search, setSearch] = useState(q);
  const [dialog, setDialog] = useState<{ user: User; action: AccountAction } | null>(null);
  const lastOpener = useRef<HTMLElement | null>(null);
  const requestId = useRef(0);

  useEffect(() => setSearch(q), [q]);

  useEffect(() => {
    api.get<Department[]>('/departments').then((r) => setDepartments(r.data)).catch(() => undefined);
    api.get<RoleRef[]>('/admin/roles').then((r) => setRoles(r.data)).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (q) query.set('q', q);
    if (departmentId) query.set('department_id', departmentId);
    if (roleId) query.set('role_id', roleId);
    query.set('sort', sort);
    query.set('direction', direction);
    query.set('page', String(page));
    try {
      const res = await api.get<User[]>(`/admin/users?${query.toString()}`);
      if (id !== requestId.current) return; // a newer request already won
      setRows(res.data);
      setMeta(res.meta ?? null);
    } catch (e) {
      if (id === requestId.current) setError(describeError(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [status, q, departmentId, roleId, sort, direction, page]);

  useEffect(() => {
    void load();
  }, [load]);

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  function toggleSort(key: SortKey) {
    const dir = sort === key && direction === 'asc' ? 'desc' : 'asc';
    update({ sort: key, direction: dir });
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    update({ q: search.trim() || null });
  }

  const ariaSort = (key: SortKey) =>
    sort === key ? (direction === 'asc' ? ('ascending' as const) : ('descending' as const)) : ('none' as const);

  const sortButton = (key: SortKey, label: string) => (
    <button type="button" onClick={() => toggleSort(key)} className="inline-flex min-h-9 items-center gap-1 font-semibold underline-offset-4 hover:underline">
      {label}
      <span aria-hidden="true">{sort === key ? (direction === 'asc' ? '▲' : '▼') : '⇅'}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading headingRef={heading}>{pageTitle}</PageHeading>
        {can('user.create') ? (
          <Link
            to="/admin/users/new"
            className="inline-flex min-h-9 items-center rounded-full bg-fern-700 px-5 py-1.5 text-sm font-semibold text-white hover:bg-fern-900"
          >
            Add employee
          </Link>
        ) : null}
      </div>

      {/* Announced politely when an action finishes. */}
      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>

      <section aria-label="Filters" className="flex flex-col gap-4 card card-top p-4">
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={status === s.value}
              onClick={() => update({ status: s.value || null })}
              className={`min-h-9 rounded-full border px-4 text-sm font-semibold ${
                status === s.value ? 'border-fern-900 bg-fern-900 text-white' : 'border-fern-700 bg-white text-fern-900 hover:bg-fern-100'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <form onSubmit={onSearch} role="search" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TextField name="q" label="Search" type="search" hint="Name, email or employee ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          <SelectField name="department_id" label="Department" value={departmentId} onChange={(e) => update({ department_id: e.target.value || null })}>
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField name="role_id" label="Role" value={roleId} onChange={(e) => update({ role_id: e.target.value || null })}>
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <div className="flex items-end">
            <Button type="submit">Search</Button>
          </div>
        </form>
      </section>

      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>
            Try again
          </button>
        </Alert>
      ) : null}

      {loading ? (
        <LoadingState label="Loading employees..." />
      ) : !error && rows.length === 0 ? (
        <EmptyState title={status === 'pending' ? 'No registrations are waiting for approval' : 'No employees match these filters'}>
          {status === 'pending' ? 'New self-registrations will appear here.' : 'Try a different status or search.'}
        </EmptyState>
      ) : !error ? (
        <>
          <div role="region" aria-label="Employee list" tabIndex={0} className="relative overflow-x-auto card">
            <table className="w-full min-w-[56rem] border-collapse text-left">
              <caption className="sr-only">
                {pageTitle}, {meta?.total ?? rows.length} in total, page {meta?.page ?? 1}
              </caption>
              <thead className="bg-fern-100 text-fern-950">
                <tr>
                  <th scope="col" aria-sort={ariaSort('name')} className="px-4 py-2">{sortButton('name', 'Name')}</th>
                  <th scope="col" aria-sort={ariaSort('employee_code')} className="px-4 py-2">{sortButton('employee_code', 'Employee ID')}</th>
                  <th scope="col" className="px-4 py-2">Email</th>
                  <th scope="col" className="px-4 py-2">Department</th>
                  <th scope="col" className="px-4 py-2">Role</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" aria-sort={ariaSort('created_at')} className="px-4 py-2">{sortButton('created_at', 'Registered')}</th>
                  <th scope="col" className="px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className="border-t border-fern-300 align-top">
                    <th scope="row" className="px-4 py-3 font-semibold">
                      <Link className="text-fern-700 underline" to={`/admin/users/${u.id}`}>
                        {u.name}
                      </Link>
                    </th>
                    <td className="px-4 py-3">{u.employee_code}</td>
                    <td className="px-4 py-3 break-all">{u.email}</td>
                    <td className="px-4 py-3">{u.department?.name ?? '-'}</td>
                    <td className="px-4 py-3">{u.role?.label}</td>
                    <td className="px-4 py-3"><StatusBadge status={u.status} /></td>
                    <td className="px-4 py-3">{formatDate(u.created_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {u.status === 'pending' && can('user.approve') ? (
                          <>
                            <Button
                              onClick={(e) => {
                                lastOpener.current = e.currentTarget;
                                setDialog({ user: u, action: 'activate' });
                              }}
                            >
                              Activate{" "}<span className="sr-only">{u.name}</span>
                            </Button>
                            <Button
                              variant="secondary"
                              onClick={(e) => {
                                lastOpener.current = e.currentTarget;
                                setDialog({ user: u, action: 'reject' });
                              }}
                            >
                              Reject{" "}<span className="sr-only">{u.name}</span>
                            </Button>
                          </>
                        ) : (
                          <Link className="font-semibold text-fern-700 underline" to={`/admin/users/${u.id}`}>
                            View{" "}<span className="sr-only">{u.name}</span>
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta ? <Pagination meta={meta} onPage={(p) => update({ page: String(p) })} /> : null}
        </>
      ) : null}

      <AccountActionDialog
        user={dialog?.user ?? null}
        action={dialog?.action ?? null}
        onClose={() => {
          setDialog(null);
          lastOpener.current?.focus();
        }}
        onDone={(_updated, text) => {
          setDialog(null);
          setMessage(text);
          void load();
        }}
      />
    </div>
  );
}
