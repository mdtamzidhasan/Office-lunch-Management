import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, ErrorSummary, PageHeading, TextField } from '../components/ui';
import { ApiError } from '../lib/api';
import { describeError } from '../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../lib/hooks';

const LABELS = { email: 'Email', password: 'Password' };

export default function LoginPage() {
  usePageTitle('Sign in');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { login, sessionEnded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: 'error' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);

    const errors: Record<string, string> = {};
    if (!email.trim()) errors.email = 'Enter your email address.';
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) errors.email = 'Enter a valid email address, like name@example.com.';
    if (!password) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') {
        setFieldErrors(firstErrors(err.details));
      } else if (err instanceof ApiError && err.code === 'invalid_credentials') {
        setNotice({ kind: 'error', text: 'The email or password is not correct.' });
      } else if (err instanceof ApiError && err.code === 'account_not_active') {
        // Same wording for pending, rejected and deactivated accounts: it names no status.
        setNotice({ kind: 'warning', text: err.message });
      } else {
        setNotice({ kind: 'error', text: describeError(err) });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading headingRef={heading}>Sign in</PageHeading>

      {sessionEnded ? (
        <Alert kind="warning">Your session ended. Please sign in again.</Alert>
      ) : null}
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ErrorSummary errors={fieldErrors} labels={LABELS} />
        <TextField
          name="email"
          label="Email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password}
        />
        <Button type="submit" loading={busy}>
          Sign in
        </Button>
      </form>

      <ul className="flex flex-col gap-2">
        <li>
          <Link className="font-semibold text-fern-700 underline" to="/forgot-password">
            Forgot your password?
          </Link>
        </li>
        <li>
          New here?{' '}
          <Link className="font-semibold text-fern-700 underline" to="/register">
            Create an account
          </Link>
        </li>
      </ul>
    </div>
  );
}
