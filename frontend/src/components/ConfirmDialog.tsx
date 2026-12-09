import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, TextAreaField } from './ui';

interface Props {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** show the optional reason box (sent to the server and kept in the audit log) */
  withReason?: boolean;
  /** the reason must be filled in (e.g. changing a lunch after the cut-off) */
  reasonRequired?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/**
 * Modal confirmation built on the native <dialog>: the browser traps focus, makes the page
 * behind inert, closes on Escape and returns focus to the button that opened it.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  danger,
  withReason,
  reasonRequired,
  busy,
  error,
  onConfirm,
  onClose,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setReason('');
      setReasonError(null);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault(); // Escape: let React state close it so focus restore stays consistent
        if (!busy) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-fern-500 bg-white p-0 text-fern-950 shadow-xl backdrop:bg-fern-950/60"
    >
      <form
        method="dialog"
        noValidate // our own accessible errors, not the browser's tooltip bubble
        className="flex flex-col gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (reasonRequired && !reason.trim()) {
            setReasonError('Enter a reason.');
            ref.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
            return;
          }
          setReasonError(null);
          onConfirm(reason.trim());
        }}
      >
        <h2 id={titleId} className="text-xl font-bold">
          {title}
        </h2>
        <div id={bodyId}>{children}</div>

        {withReason ? (
          <TextAreaField
            name="reason"
            label={reasonRequired ? 'Reason (required)' : 'Reason (optional)'}
            hint="Saved with this action in the audit log. Up to 500 characters."
            error={reasonError ?? undefined}
            value={reason}
            maxLength={500}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}

        {error ? <Alert kind="error">{error}</Alert> : null}

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
