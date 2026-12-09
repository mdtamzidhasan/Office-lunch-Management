import { useState } from 'react';
import { api } from '../lib/api';
import { describeError } from '../lib/errors';
import { notifyPendingChanged } from '../lib/pending';
import type { User } from '../lib/types';
import { ConfirmDialog } from './ConfirmDialog';

export type AccountAction = 'activate' | 'reject' | 'deactivate';

const COPY: Record<AccountAction, { title: string; confirm: string; danger: boolean; done: string; body: (name: string) => string }> = {
  activate: {
    title: 'Activate this account?',
    confirm: 'Activate account',
    danger: false,
    done: 'was activated and can now sign in.',
    body: (name) => `${name} will be able to sign in and use the app.`,
  },
  reject: {
    title: 'Reject this registration?',
    confirm: 'Reject registration',
    danger: true,
    done: 'was rejected and cannot sign in.',
    body: (name) => `${name} will not be able to sign in. You can activate the account later if this was a mistake.`,
  },
  deactivate: {
    title: 'Deactivate this account?',
    confirm: 'Deactivate account',
    danger: true,
    done: 'was deactivated and signed out everywhere.',
    body: (name) =>
      `${name} will be signed out on every device and cannot sign in again. Their future lunch selections are cancelled. Past lunch records are kept.`,
  },
};

interface Props {
  user: User | null;
  action: AccountAction | null;
  onClose: () => void;
  /** called after the server accepted the change */
  onDone: (updated: User, message: string) => void;
}

/** One confirmation flow for activate / reject / deactivate, with an optional reason. */
export function AccountActionDialog({ user, action, onClose, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = Boolean(user && action);
  const copy = action ? COPY[action] : null;

  async function confirm(reason: string) {
    if (!user || !action) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<User>(`/admin/users/${user.id}/${action}`, reason ? { reason } : {});
      notifyPendingChanged();
      onDone(res.data, `${user.name} ${COPY[action].done}`);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setError(null);
    onClose();
  }

  return (
    <ConfirmDialog
      open={open}
      title={copy?.title ?? ''}
      confirmLabel={copy?.confirm ?? ''}
      danger={copy?.danger}
      withReason
      busy={busy}
      error={error}
      onConfirm={confirm}
      onClose={close}
    >
      <p>{user && copy ? copy.body(user.name) : ''}</p>
    </ConfirmDialog>
  );
}
