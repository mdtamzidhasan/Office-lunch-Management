import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert, Button, ErrorSummary, PageHeading, TextField } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { describeError } from '../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../lib/hooks';

export function ForgotPasswordPage() {
  usePageTitle('Reset your password');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter a valid email address, like name@example.com.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true); // the server answers the same way for every address
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading headingRef={heading}>Reset your password</PageHeading>
      {sent ? (
        <Alert kind="success">
          If that email belongs to an active account, we have sent a link to reset the password. The link expires, so
          use it soon.
        </Alert>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <p>Enter your account email and we will send you a reset link.</p>
          <TextField
            name="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error ?? undefined}
          />
          <Button type="submit" loading={busy}>
            Send reset link
          </Button>
        </form>
      )}
      <Link className="font-semibold text-fern-700 underline" to="/login">
        Back to sign in
      </Link>
    </div>
  );
}

const LABELS = { password: 'New password', password_confirmation: 'Confirm password' };

export function ResetPasswordPage() {
  usePageTitle('Choose a new password');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const email = params.get('email') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<{ text: string; expired: boolean } | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!token || !email) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeading headingRef={heading}>Choose a new password</PageHeading>
        <Alert kind="error">This reset link is incomplete. Ask for a new one.</Alert>
        <Link className="font-semibold text-fern-700 underline" to="/forgot-password">
          Request a new reset link
        </Link>
      </div>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFailure(null);

    const problems: Record<string, string> = {};
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))
      problems.password = 'At least 8 characters, with letters and numbers.';
    if (confirm !== password) problems.password_confirmation = 'The two passwords do not match.';
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setBusy(true);
    try {
      await api.post('/auth/reset-password', { token, email, password, password_confirmation: confirm });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') setErrors(firstErrors(err.details));
      else if (err instanceof ApiError && err.code === 'invalid_reset_token')
        setFailure({ text: 'This reset link is invalid or has expired.', expired: true });
      else setFailure({ text: describeError(err), expired: false });
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeading headingRef={heading}>Password changed</PageHeading>
        <Alert kind="success">Your password has been changed. You can sign in with it now.</Alert>
        <Link className="font-semibold text-fern-700 underline" to="/login">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading headingRef={heading}>Choose a new password</PageHeading>
      {failure ? (
        <Alert kind="error">
          {failure.text}{' '}
          {failure.expired ? (
            <Link className="font-semibold underline" to="/forgot-password">
              Request a new link
            </Link>
          ) : null}
        </Alert>
      ) : null}
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ErrorSummary errors={errors} labels={LABELS} />
        <TextField
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 8 characters, with letters and numbers."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <TextField
          name="password_confirmation"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.password_confirmation}
        />
        <Button type="submit" loading={busy}>
          Change password
        </Button>
      </form>
    </div>
  );
}
