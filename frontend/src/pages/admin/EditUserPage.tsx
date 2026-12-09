import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert, Button, ErrorSummary, LoadingState, PageHeading, SelectField, TextField } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../../lib/hooks';
import type { Department, RoleRef, User } from '../../lib/types';

const LABELS: Record<string, string> = {
  name: 'Full name',
  employee_code: 'Employee ID',
  email: 'Email',
  phone: 'Phone',
  department_id: 'Department',
  role_id: 'Role',
};

export default function EditUserPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: me, can, refresh } = useAuth();
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [target, setTarget] = useState<User | null>(null);
  const [roles, setRoles] = useState<RoleRef[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRole, setConfirmRole] = useState(false);

  usePageTitle(target ? `Edit ${target.name}` : 'Edit employee');

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get<User>(`/admin/users/${id}`),
      api.get<RoleRef[]>('/admin/roles'),
      api.get<Department[]>('/departments'),
    ])
      .then(([u, r, d]) => {
        if (cancelled) return;
        setTarget(u.data);
        setRoles(r.data);
        // keep the person's current department selectable even if it was deactivated since
        const current = u.data.department;
        setDepartments(current && !d.data.some((x) => x.id === current.id) ? [...d.data, current] : d.data);
        setValues({
          name: u.data.name,
          employee_code: u.data.employee_code,
          email: u.data.email,
          phone: u.data.phone ?? '',
          department_id: u.data.department ? String(u.data.department.id) : '',
          role_id: u.data.role ? String(u.data.role.id) : '',
        });
      })
      .catch((e) => !cancelled && setLoadError(e instanceof ApiError && e.status === 404 ? 'There is no employee with this ID.' : describeError(e)));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loadError) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>Could not open this employee</PageHeading>
        <Alert kind="error">{loadError}</Alert>
        <Link className="font-semibold text-fern-700 underline" to="/admin/users">Back to the employee list</Link>
      </div>
    );
  }
  if (!target) return <LoadingState label="Loading employee..." />;

  const isSelf = me?.id === target.id;
  const canChangeRole = can('role.manage') && !isSelf;
  const set = (field: string) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [field]: e.target.value }));
  const roleChanged = String(target.role?.id ?? '') !== values.role_id;
  const roleLabel = (rid: string) => roles.find((r) => String(r.id) === rid)?.label ?? '';

  async function save() {
    if (!target) return;
    setBusy(true);
    setFailure(null);
    try {
      await api.put<User>(`/admin/users/${target.id}`, {
        name: values.name.trim(),
        employee_code: values.employee_code.trim(),
        email: values.email.trim(),
        phone: values.phone.trim() || null,
        department_id: values.department_id ? Number(values.department_id) : null,
        role_id: Number(values.role_id),
      });
      if (isSelf) await refresh();
      navigate(`/admin/users/${target.id}`, { state: { flash: `${values.name.trim()} was updated.` } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') {
        setConfirmRole(false); // the fix is in the form, so go back to it
        setErrors(firstErrors(err.details));
      } else {
        setFailure(describeError(err)); // a refusal (e.g. last Admin) is explained where the person is looking
      }
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFailure(null);

    const problems: Record<string, string> = {};
    if (!values.name.trim()) problems.name = 'Enter the full name.';
    if (!values.employee_code.trim()) problems.employee_code = 'Enter the employee ID.';
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) problems.email = 'Enter a valid email address, like name@example.com.';
    if (!values.role_id) problems.role_id = 'Choose a role.';
    setErrors(problems);
    if (Object.keys(problems).length) return;

    if (roleChanged) setConfirmRole(true); // a role change alters what the person may do, so it is confirmed
    else void save();
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <p>
        <Link className="font-semibold text-fern-700 underline" to={`/admin/users/${target.id}`}>&larr; {target.name}</Link>
      </p>
      <PageHeading headingRef={heading} info="The account status is changed from the employee page, not here.">Edit {target.name}</PageHeading>
      {failure && !confirmRole ? <Alert kind="error">{failure}</Alert> : null}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 card card-top p-5">
        <ErrorSummary errors={errors} labels={LABELS} />
        <TextField name="name" label="Full name" required value={values.name} onChange={set('name')} error={errors.name} />
        <TextField name="employee_code" label="Employee ID" required value={values.employee_code} onChange={set('employee_code')} error={errors.employee_code} />
        <TextField name="email" label="Email" type="email" required value={values.email} onChange={set('email')} error={errors.email} />
        <TextField name="phone" label="Phone (optional)" type="tel" value={values.phone} onChange={set('phone')} error={errors.phone} />
        <SelectField name="department_id" label="Department (optional)" value={values.department_id} onChange={set('department_id')} error={errors.department_id}>
          <option value="">No department</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </SelectField>
        <SelectField
          name="role_id"
          label="Role"
          required
          value={values.role_id}
          onChange={set('role_id')}
          error={errors.role_id}
          disabled={!canChangeRole}
          hint={
            isSelf
              ? 'You cannot change your own role.'
              : !can('role.manage')
                ? 'Only people who can manage roles may change this.'
                : 'Takes effect immediately.'
          }
        >
          {roles.map((r) => (
            <option key={r.id} value={r.id}>{r.label}</option>
          ))}
        </SelectField>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy && !confirmRole}>Save changes</Button>
          <Link className="inline-flex min-h-9 items-center rounded-full border border-fern-700 px-5 text-sm font-semibold text-fern-900 hover:bg-fern-100" to={`/admin/users/${target.id}`}>
            Cancel
          </Link>
        </div>
      </form>

      <ConfirmDialog
        open={confirmRole}
        title="Change this person's role?"
        confirmLabel="Change role"
        danger
        busy={busy}
        error={failure}
        onConfirm={() => void save()}
        onClose={() => setConfirmRole(false)}
      >
        <p>
          {target.name} will change from <strong>{target.role?.label}</strong> to <strong>{roleLabel(values.role_id)}</strong>.
          Their access changes immediately, without signing in again. The change is recorded in the audit log.
        </p>
      </ConfirmDialog>
    </div>
  );
}
