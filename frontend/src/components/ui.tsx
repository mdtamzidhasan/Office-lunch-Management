import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import type { UserStatus } from '../lib/types';
import { Icon, type IconName } from './icons';

/* ---------- Button ---------- */

type Variant = 'primary' | 'secondary' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-fern-700 text-white hover:bg-fern-900 disabled:bg-neutral-700',
  secondary: 'bg-white text-fern-900 border border-fern-700 hover:bg-fern-100',
  danger: 'bg-danger-700 text-white hover:bg-fern-950',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
}

export function Button({ variant = 'primary', loading, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      // compact: 36px high, well above the WCAG 2.2 AA minimum target of 24x24 CSS px
      className={`inline-flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-full px-5 py-1.5 text-sm font-semibold disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    >
      {loading ? 'Please wait...' : children}
    </button>
  );
}

/* ---------- Small "i" button: extra explanation on demand ---------- */

/**
 * A small round "i" button. The explanation stays out of the way until the button is pressed, then shows
 * right below it. The text is always in the page (just hidden), so a screen reader can still use it as a
 * description, and the button says whether it is open (aria-expanded). Target 32px, above the WCAG 2.2 minimum of 24px.
 */
export function InfoToggle({
  label,
  open,
  onToggle,
  controls,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  controls: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      title={label}
      onClick={onToggle}
      className={`inline-grid size-8 shrink-0 place-items-center rounded-full border text-sm font-bold italic ${open ? 'border-fern-900 bg-fern-900 text-white' : 'border-fern-500 bg-white text-fern-900 hover:bg-fern-100'}`}
    >
      <span aria-hidden="true">i</span>
      <span className="sr-only">{label}</span>
    </button>
  );
}

export function InfoPanel({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div id={id} hidden={!open} className="rounded-2xl border-l-4 border-fern-500 bg-fern-100 p-4 text-fern-950">
      {children}
    </div>
  );
}

/** Self-contained: the button with its explanation underneath (for use inside cards and sections). */
export function InfoButton({ label = 'More information', children, className = '' }: { label?: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={`flex flex-col items-start gap-2 ${className}`}>
      <InfoToggle label={label} open={open} onToggle={() => setOpen((o) => !o)} controls={id} />
      <InfoPanel id={id} open={open}>{children}</InfoPanel>
    </div>
  );
}

/* ---------- Section title for big cards ---------- */

/** An icon chip plus the section's heading: the same look as the small stat cards, for cards that hold tables or forms. */
export function SectionTitle({ id, icon, level = 2, className = '', children }: { id?: string; icon: IconName; level?: 2 | 3; className?: string; children: ReactNode }) {
  const Tag = level === 3 ? 'h3' : 'h2';
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <span aria-hidden="true" className="chip-fern grid size-9 shrink-0 place-items-center rounded-lg">
        <Icon name={icon} className="size-5" />
      </span>
      <Tag id={id} className="text-lg font-bold">{children}</Tag>
    </div>
  );
}

/**
 * Title of a fieldset card. The group keeps its accessible name through a visually hidden <legend>; the visible
 * title (icon chip + text) is hidden from assistive technology so it is not read twice.
 */
export function FieldsetTitle({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <>
      <legend className="sr-only">{children}</legend>
      <div aria-hidden="true" className="flex items-center gap-3">
        <span className="chip-fern grid size-9 shrink-0 place-items-center rounded-lg">
          <Icon name={icon} className="size-5" />
        </span>
        <span className="text-lg font-bold">{children}</span>
      </div>
    </>
  );
}

/* ---------- Form fields ---------- */

interface FieldBase {
  label: string;
  error?: string;
  hint?: string;
}

function FieldShell({
  id,
  label,
  hint,
  error,
  required,
  children,
}: FieldBase & { id: string; required?: boolean; children: ReactNode }) {
  const [hintOpen, setHintOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="px-1 text-sm font-semibold text-fern-950">
          {label}
          {required ? (
            <>
              {' '}
              <span aria-hidden="true">*</span>
              {' '}
              <span className="sr-only">(required)</span>
            </>
          ) : null}
        </label>
        {hint ? <InfoToggle label={`About ${label}`} open={hintOpen} onToggle={() => setHintOpen((o) => !o)} controls={`${id}-hint`} /> : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} hidden={!hintOpen} className="rounded-2xl bg-fern-100 px-4 py-2 text-sm text-fern-950">
          {hint}
        </p>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} className="flex items-start gap-1 text-sm font-medium text-danger-700">
          <span aria-hidden="true">&#9888;</span>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

const inputClass =
  'min-h-9 w-full rounded-full border border-fern-500 bg-white px-4 py-1.5 text-sm text-fern-950 aria-[invalid=true]:border-2 aria-[invalid=true]:border-danger-700';

function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  return ids || undefined;
}

export const TextField = forwardRef<
  HTMLInputElement,
  FieldBase & InputHTMLAttributes<HTMLInputElement> & { name: string }
>(function TextField({ label, error, hint, required, type, ...rest }, ref) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';

  const input = (
    <input
      {...rest}
      ref={ref}
      id={id}
      type={isPassword && revealed ? 'text' : type}
      required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(id, hint, error)}
      className={`${inputClass} ${isPassword ? 'pr-14' : ''}`}
    />
  );

  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      {isPassword ? (
        <div className="relative">
          {input}
          {/* A real button: reachable by keyboard, name says what it does, state is announced. */}
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-pressed={revealed}
            aria-label={`${revealed ? 'Hide' : 'Show'} ${label.toLowerCase().replace(/\s*\(optional\)/, '')}`}
            className="absolute right-1 top-1/2 inline-flex min-h-9 min-w-9 -translate-y-1/2 items-center justify-center rounded-full text-fern-700 hover:bg-fern-100"
          >
            <EyeIcon open={revealed} />
          </button>
        </div>
      ) : (
        input
      )}
    </FieldShell>
  );
});

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {open ? null : <path d="M4 20 20 4" />}
    </svg>
  );
}

export const SelectField = forwardRef<
  HTMLSelectElement,
  FieldBase & SelectHTMLAttributes<HTMLSelectElement> & { name: string }
>(function SelectField({ label, error, hint, required, children, ...rest }, ref) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <select
        {...rest}
        ref={ref}
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass}
      >
        {children}
      </select>
    </FieldShell>
  );
});

export function TextAreaField({
  label,
  error,
  hint,
  ...rest
}: FieldBase & TextareaHTMLAttributes<HTMLTextAreaElement> & { name: string }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <textarea
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass.replace('rounded-full', 'rounded-3xl')}
      />
    </FieldShell>
  );
}

/* ---------- Alerts ---------- */

const alertStyles = {
  error: 'border-danger-700 bg-danger-50 text-danger-700',
  warning: 'border-warn-800 bg-warn-50 text-warn-800',
  success: 'border-fern-700 bg-fern-100 text-fern-900',
  info: 'border-fern-500 bg-white text-fern-900',
} as const;

const alertIcons = { error: '⚠', warning: '⚠', success: '✓', info: 'ℹ' } as const;

export function Alert({
  kind,
  title,
  children,
  live = true,
}: {
  kind: keyof typeof alertStyles;
  title?: string;
  children: ReactNode;
  /** errors interrupt (alert); everything else is polite (status) */
  live?: boolean;
}) {
  return (
    <div
      role={live ? (kind === 'error' ? 'alert' : 'status') : undefined}
      className={`flex gap-3 rounded-2xl border-l-4 p-4 ${alertStyles[kind]}`}
    >
      <span aria-hidden="true" className="text-xl leading-none">
        {alertIcons[kind]}
      </span>
      <div>
        {title ? <p className="font-semibold">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

/** Form-level summary: lists every problem with a link that focuses the field. Takes focus when shown. */
export function ErrorSummary({ errors, labels }: { errors: Record<string, string>; labels: Record<string, string> }) {
  const ref = useRef<HTMLDivElement>(null);
  const entries = Object.entries(errors);
  const signature = entries.map(([k, v]) => `${k}:${v}`).join('|');

  useEffect(() => {
    if (signature) ref.current?.focus();
  }, [signature]);

  if (!entries.length) return null;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="rounded-2xl border-l-4 border-danger-700 bg-danger-50 p-4 text-danger-700"
    >
      <p className="font-semibold">
        There {entries.length === 1 ? 'is 1 problem' : `are ${entries.length} problems`} with this form
      </p>
      <ul className="mt-1 list-disc pl-5">
        {entries.map(([field, message]) => (
          <li key={field}>
            <a
              className="underline"
              href={`#field-${field}`}
              onClick={(e) => {
                e.preventDefault();
                document.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
              }}
            >
              {labels[field] ?? field}: {message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Status badge: text + icon, never colour alone ---------- */

const badge: Record<UserStatus, { text: string; icon: string; cls: string }> = {
  pending: { text: 'Pending approval', icon: '⏳', cls: 'bg-warn-50 text-warn-800 border-warn-800' },
  active: { text: 'Active', icon: '✓', cls: 'bg-fern-100 text-fern-900 border-fern-700' },
  rejected: { text: 'Rejected', icon: '✕', cls: 'bg-danger-50 text-danger-700 border-danger-700' },
  inactive: { text: 'Deactivated', icon: '⊖', cls: 'bg-neutral-100 text-neutral-700 border-neutral-700' },
};

export function StatusBadge({ status }: { status: UserStatus }) {
  const b = badge[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-semibold ${b.cls}`}>
      <span aria-hidden="true">{b.icon}</span>
      {b.text}
    </span>
  );
}

/* ---------- States ---------- */

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <p role="status" className="p-6 text-fern-700">
      {label}
    </p>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-fern-500 bg-white p-8 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children ? <div className="mt-1 text-fern-700">{children}</div> : null}
    </div>
  );
}

/**
 * The page title with a short accent bar. Pass info to put the page's explanation behind a small "i" button
 * instead of showing it as a paragraph.
 */
export function PageHeading({ children, headingRef, info }: { children: ReactNode; headingRef?: React.Ref<HTMLHeadingElement>; info?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const title = (
    <h1 ref={headingRef} tabIndex={-1} className="page-title text-2xl font-bold text-fern-950 focus:outline-none">
      {children}
    </h1>
  );
  if (!info) return title;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        {title}
        <span className="mt-0.5"><InfoToggle label="About this page" open={open} onToggle={() => setOpen((o) => !o)} controls={id} /></span>
      </div>
      <InfoPanel id={id} open={open}>{info}</InfoPanel>
    </div>
  );
}
