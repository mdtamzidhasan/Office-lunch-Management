import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { AccountActionDialog, type AccountAction } from '../../components/AccountActionDialog';
import { Alert, Button, LoadingState, PageHeading, StatusBadge, SectionTitle } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { formatDateTime, useFocusHeading, usePageTitle } from '../../lib/hooks';
import type { User } from '../../lib/types';
import { useAuth } from '../../auth/AuthContext';

export default function UserDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const { can } = useAuth();
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ text: string; notFound: boolean } | null>(null);
  const [message, setMessage] = useState<string | null>((location.state as { flash?: string } | null)?.flash ?? null);
  const [action, setAction] = useState<AccountAction | null>(null);

  usePageTitle(user ? user.name : 'Employee');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<User>(`/admin/users/${id}`);
      setUser(res.data);
    } catch (e) {
      setError({ text: describeError(e), notFound: e instanceof ApiError && e.status === 404 });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !user) return <LoadingState label="Loading employee..." />;

  if (error || !user) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>{error?.notFound ? 'Employee not found' : 'Could not load this employee'}</PageHeading>
        <Alert kind="error">{error?.notFound ? 'There is no employee with this ID.' : error?.text}</Alert>
        <Link className="font-semibold text-fern-700 underline" to="/admin/users">
          Back to the employee list
        </Link>
      </div>
    );
  }

  const canApprove = can('user.approve');
  const canDeactivate = can('user.deactivate');

  const rows: [string, React.ReactNode][] = [
    ['Employee ID', user.employee_code],
    ['Email', <span key="e" className="break-all">{user.email}</span>],
    ['Phone', user.phone ?? '-'],
    ['Department', user.department?.name ?? '-'],
    ['Role', user.role?.label ?? '-'],
    ['Registered', `${formatDateTime(user.created_at)} (${user.registered_via === 'self' ? 'self-registration' : 'created by an administrator'})`],
    ['Last sign-in', formatDateTime(user.last_login_at)],
  ];

  return (
    <div className="flex flex-col gap-6">
      <p>
        <Link className="font-semibold text-fern-700 underline" to="/admin/users">
          &larr; All employees
        </Link>
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <PageHeading headingRef={heading}>{user.name}</PageHeading>
        <StatusBadge status={user.status} />
      </div>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>

      <section aria-labelledby="details-h" className="card card-top p-5">
        <SectionTitle id="details-h" icon="user" className="mb-3">Details</SectionTitle>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-semibold text-fern-900">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="status-h" className="card card-top p-5">
        <SectionTitle id="status-h" icon="shield" className="mb-3">Account status</SectionTitle>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">
          <dt className="font-semibold text-fern-900">Current status</dt>
          <dd><StatusBadge status={user.status} /></dd>
          <dt className="font-semibold text-fern-900">Last changed by</dt>
          <dd>{user.status_changed_by?.name ?? 'No change recorded yet'}</dd>
          <dt className="font-semibold text-fern-900">Last changed</dt>
          <dd>{formatDateTime(user.status_changed_at)}</dd>
          <dt className="font-semibold text-fern-900">Reason</dt>
          <dd>{user.status_reason ?? '-'}</dd>
        </dl>

        <div className="mt-5 flex flex-wrap gap-3">
          {can('user.update') ? (
            <Link
              to={`/admin/users/${user.id}/edit`}
              className="inline-flex min-h-9 items-center rounded-full border border-fern-700 px-5 text-sm font-semibold text-fern-900 hover:bg-fern-100"
            >
              Edit details and role
            </Link>
          ) : null}
          {canApprove && user.status !== 'active' ? (
            <Button onClick={() => setAction('activate')}>Activate account</Button>
          ) : null}
          {canApprove && user.status === 'pending' ? (
            <Button variant="secondary" onClick={() => setAction('reject')}>Reject registration</Button>
          ) : null}
          {canDeactivate && user.status === 'active' ? (
            <Button variant="danger" onClick={() => setAction('deactivate')}>Deactivate account</Button>
          ) : null}
        </div>
      </section>

      <AccountActionDialog
        user={user}
        action={action}
        onClose={() => setAction(null)}
        onDone={(updated, text) => {
          setAction(null);
          setUser((current) => (current ? { ...current, ...updated } : updated));
          setMessage(text);
          void load();
        }}
      />
    </div>
  );
}
