import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, ErrorSummary, PageHeading, SelectField, TextField } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../../lib/hooks';
import { notifyPendingChanged } from '../../lib/pending';
import type { Department, RoleRef, User } from '../../lib/types';

const LABELS: Record<string, string> = {
  name: 'Full name',
  employee_code: 'Employee ID',
  email: 'Email',
  phone: 'Phone',
  department_id: 'Department',
  role_id: 'Role',
  status: 'Initial status',
  password: 'Initial password',
};

export default function CreateUserPage() {
  usePageTitle('Add employee');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const navigate = useNavigate();

  const [values, setValues] = useState<Record<string, string>>({
    name: '', employee_code: '', email: '', phone: '', department_id: '', role_id: '', status: 'active', password: '',
  });
  const [roles, setRoles] = useState<RoleRef[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<RoleRef[]>('/admin/roles').then((r) => {
      setRoles(r.data);
      // Default to the least-privileged role so an Admin never grants more by accident.
      const employee = r.data.find((x) => x.name === 'employee');
      if (employee) setValues((v) => (v.role_id ? v : { ...v, role_id: String(employee.id) }));
    }).catch((e) => setFailure(describeError(e)));
    api.get<Department[]>('/departments').then((r) => setDepartments(r.data)).catch(() => undefined);
  }, []);

  const set = (field: string) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [field]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFailure(null);

    const problems: Record<string, string> = {};
    if (!values.name.trim()) problems.name = 'Enter the full name.';
    if (!values.employee_code.trim()) problems.employee_code = 'Enter the employee ID.';
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) problems.email = 'Enter a valid email address, like name@example.com.';
    if (!values.role_id) problems.role_id = 'Choose a role.';
    if (values.password && (values.password.length < 8 || !/[A-Za-z]/.test(values.password) || !/\d/.test(values.password)))
      problems.password = 'At least 8 characters, with letters and numbers, or leave it empty.';
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setBusy(true);
    try {
      const res = await api.post<User>('/admin/users', {
        name: values.name.trim(),
        employee_code: values.employee_code.trim(),
        email: values.email.trim(),
        phone: values.phone.trim() || null,
        department_id: values.department_id ? Number(values.department_id) : null,
        role_id: Number(values.role_id),
        status: values.status,
        password: values.password || null,
      });
      notifyPendingChanged();
      navigate(`/admin/users/${res.data.id}`, {
        state: { flash: `${res.data.name} was added.${values.password ? '' : ' A set-password link was emailed to them.'}` },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') setErrors(firstErrors(err.details));
      else setFailure(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <PageHeading headingRef={heading}>Add employee</PageHeading>
      {failure ? <Alert kind="error">{failure}</Alert> : null}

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
        <SelectField name="role_id" label="Role" required value={values.role_id} onChange={set('role_id')} error={errors.role_id}>
          <option value="">Choose a role</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>{r.label}</option>
          ))}
        </SelectField>
        <SelectField name="status" label="Initial status" required value={values.status} onChange={set('status')} error={errors.status}>
          <option value="active">Active (can sign in now)</option>
          <option value="pending">Pending approval</option>
        </SelectField>
        <TextField
          name="password"
          label="Initial password (optional)"
          type="password"
          autoComplete="new-password"
          hint="Leave empty to email the employee a link to set their own password."
          value={values.password}
          onChange={set('password')}
          error={errors.password}
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy}>Add employee</Button>
          <Link className="inline-flex min-h-9 items-center rounded-full border border-fern-700 px-5 text-sm font-semibold text-fern-900 hover:bg-fern-100" to="/admin/users">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
