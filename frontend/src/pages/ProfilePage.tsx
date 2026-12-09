import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, ErrorSummary, PageHeading, TextField, InfoButton, SectionTitle } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { describeError } from '../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../lib/hooks';

const PASSWORD_HINT = 'At least 8 characters, with letters and numbers.';

/** Everyone can manage their own name, phone and password. Email, employee ID, role and department are changed by an administrator. */
export default function ProfilePage() {
  usePageTitle('My profile');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { user, refresh } = useAuth();

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileFailure, setProfileFailure] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [pwFailure, setPwFailure] = useState<string | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setProfileMessage(null);
    setProfileFailure(null);
    if (!name.trim()) {
      setProfileErrors({ name: 'Enter your full name.' });
      return;
    }
    setProfileErrors({});
    setSavingProfile(true);
    try {
      await api.put('/auth/profile', { name: name.trim(), phone: phone.trim() || null });
      await refresh();
      setProfileMessage('Your details were saved.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') setProfileErrors(firstErrors(err.details));
      else setProfileFailure(describeError(err));
    } finally {
      setSavingProfile(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setPwMessage(null);
    setPwFailure(null);

    const problems: Record<string, string> = {};
    if (!current) problems.current_password = 'Enter your current password.';
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) problems.password = PASSWORD_HINT;
    else if (next === current) problems.password = 'Choose a password different from the current one.';
    if (confirm !== next) problems.password_confirmation = 'The two passwords do not match.';
    setPwErrors(problems);
    if (Object.keys(problems).length) return;

    setSavingPw(true);
    try {
      await api.put('/auth/password', { current_password: current, password: next, password_confirmation: confirm });
      setCurrent('');
      setNext('');
      setConfirm('');
      setPwMessage('Your password was changed. You were signed out on your other devices.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') setPwErrors(firstErrors(err.details));
      else setPwFailure(describeError(err));
    } finally {
      setSavingPw(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeading headingRef={heading}>My profile</PageHeading>

      <section aria-labelledby="details-h" className="flex flex-col gap-4 card card-top p-5">
        <SectionTitle id="details-h" icon="user">My details</SectionTitle>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
          <dt className="font-semibold">Email</dt><dd className="break-all">{user?.email}</dd>
          <dt className="font-semibold">Employee ID</dt><dd>{user?.employee_code}</dd>
          <dt className="font-semibold">Role</dt><dd>{user?.role?.label}</dd>
          <dt className="font-semibold">Department</dt><dd>{user?.department?.name ?? '-'}</dd>
        </dl>
        <InfoButton label="How do I change my email, ID, role or department?">To change your email, employee ID, role or department, ask an administrator.</InfoButton>

        {profileMessage ? <Alert kind="success">{profileMessage}</Alert> : null}
        {profileFailure ? <Alert kind="error">{profileFailure}</Alert> : null}
        <form onSubmit={saveProfile} noValidate className="flex flex-col gap-4">
          <ErrorSummary errors={profileErrors} labels={{ name: 'Full name', phone: 'Phone' }} />
          <TextField name="name" label="Full name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} error={profileErrors.name} />
          <TextField name="phone" label="Phone (optional)" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={profileErrors.phone} />
          <div><Button type="submit" loading={savingProfile}>Save details</Button></div>
        </form>
      </section>

      <section aria-labelledby="pw-h" className="flex flex-col gap-4 card card-top p-5">
        <SectionTitle id="pw-h" icon="shield">Change password</SectionTitle>
        {pwMessage ? <Alert kind="success">{pwMessage}</Alert> : null}
        {pwFailure ? <Alert kind="error">{pwFailure}</Alert> : null}
        <form onSubmit={savePassword} noValidate className="flex flex-col gap-4">
          <ErrorSummary
            errors={pwErrors}
            labels={{ current_password: 'Current password', password: 'New password', password_confirmation: 'Confirm new password' }}
          />
          <TextField name="current_password" label="Current password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} error={pwErrors.current_password} />
          <TextField name="password" label="New password" type="password" autoComplete="new-password" required hint={PASSWORD_HINT} value={next} onChange={(e) => setNext(e.target.value)} error={pwErrors.password} />
          <TextField name="password_confirmation" label="Confirm new password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} error={pwErrors.password_confirmation} />
          <div><Button type="submit" loading={savingPw}>Change password</Button></div>
        </form>
      </section>
    </div>
  );
}
