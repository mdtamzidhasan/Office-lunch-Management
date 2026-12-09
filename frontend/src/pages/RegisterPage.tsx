import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, ErrorSummary, PageHeading, SelectField, TextField } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { describeError } from '../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../lib/hooks';
import type { Department } from '../lib/types';

const LABELS: Record<string, string> = {
  name: 'Full name',
  employee_code: 'Employee ID',
  email: 'Email',
  phone: 'Phone',
  department_id: 'Department',
  password: 'Password',
  password_confirmation: 'Confirm password',
};

const PASSWORD_HINT = 'At least 8 characters, with letters and numbers.';

export function validateRegistration(v: Record<string, string>): Record<string, string> {
  const e: Record<string, string> = {};
  if (!v.name.trim()) e.name = 'Enter your full name.';
  if (!v.employee_code.trim()) e.employee_code = 'Enter your employee ID.';
  else if (!/^[A-Za-z0-9._\-/]+$/.test(v.employee_code.trim()))
    e.employee_code = 'Use only letters, numbers and . _ - / in the employee ID.';
  if (!v.email.trim()) e.email = 'Enter your email address.';
  else if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = 'Enter a valid email address, like name@example.com.';
  if (!v.password) e.password = 'Choose a password.';
  else if (v.password.length < 8 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password))
    e.password = PASSWORD_HINT;
  if (!v.password_confirmation) e.password_confirmation = 'Type the password again.';
  else if (v.password_confirmation !== v.password) e.password_confirmation = 'The two passwords do not match.';
  return e;
}

export default function RegisterPage() {
  usePageTitle('Create an account');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const navigate = useNavigate();

  const [values, setValues] = useState<Record<string, string>>({
    name: '',
    employee_code: '',
    email: '',
    phone: '',
    department_id: '',
    password: '',
    password_confirmation: '',
  });
  const [departments, setDepartments] = useState<Department[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<Department[]>('/departments')
      .then((res) => setDepartments(res.data))
      .catch(() => setDepartments([])); // the field is optional; the form still works without it
  }, []);

  const set = (field: string) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFailure(null);

    const problems = validateRegistration(values);
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setBusy(true);
    try {
      await api.post('/auth/register', {
        name: values.name.trim(),
        employee_code: values.employee_code.trim(),
        email: values.email.trim(),
        phone: values.phone.trim() || null,
        department_id: values.department_id ? Number(values.department_id) : null,
        password: values.password,
        password_confirmation: values.password_confirmation,
      });
      navigate('/register/pending', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') {
        setErrors(firstErrors(err.details));
      } else {
        setFailure(describeError(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading headingRef={heading}>Create an account</PageHeading>
      <p>
        Your account has to be approved by an administrator before you can sign in. Fields marked * are required.
      </p>

      {failure ? <Alert kind="error">{failure}</Alert> : null}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ErrorSummary errors={errors} labels={LABELS} />
        <TextField name="name" label="Full name" autoComplete="name" required value={values.name} onChange={set('name')} error={errors.name} />
        <TextField
          name="employee_code"
          label="Employee ID"
          autoComplete="off"
          required
          value={values.employee_code}
          onChange={set('employee_code')}
          error={errors.employee_code}
        />
        <TextField name="email" label="Email" type="email" autoComplete="email" required value={values.email} onChange={set('email')} error={errors.email} />
        <TextField name="phone" label="Phone (optional)" type="tel" autoComplete="tel" value={values.phone} onChange={set('phone')} error={errors.phone} />
        {departments.length ? (
          <SelectField name="department_id" label="Department (optional)" value={values.department_id} onChange={set('department_id')} error={errors.department_id}>
            <option value="">Not sure / not listed</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
        ) : null}
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          required
          hint={PASSWORD_HINT}
          value={values.password}
          onChange={set('password')}
          error={errors.password}
        />
        <TextField
          name="password_confirmation"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          value={values.password_confirmation}
          onChange={set('password_confirmation')}
          error={errors.password_confirmation}
        />
        <Button type="submit" loading={busy}>
          Create account
        </Button>
      </form>

      <p>
        Already registered?{' '}
        <Link className="font-semibold text-fern-700 underline" to="/login">
          Sign in
        </Link>
      </p>
    </div>
  );
}
