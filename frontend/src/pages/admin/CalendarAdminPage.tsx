import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextField, InfoButton } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../../lib/hooks';
import { formatDay, weekdayLong, type CalendarDayRow } from '../../lib/meals';

/** The four things an Admin can say about a date, mapped to what the server stores. */
const TYPES = {
  holiday: { label: 'Holiday: no lunches', kind: 'holiday', enabled: false },
  holiday_meals: { label: 'Holiday, but lunches are served', kind: 'holiday', enabled: true },
  open: { label: 'Open lunches on this weekend/holiday date', kind: 'weekend_enabled', enabled: true },
  closed: { label: 'Close lunches on this working day', kind: 'workday_override', enabled: false },
} as const;
type TypeKey = keyof typeof TYPES;

const typeOf = (r: CalendarDayRow): TypeKey =>
  r.kind === 'weekend_enabled' ? 'open' : r.kind === 'workday_override' ? 'closed' : r.meals_enabled ? 'holiday_meals' : 'holiday';

type Pending = { body: Record<string, unknown>; date: string; count: number } | null;

/** Same names as the server's BangladeshFixedHolidays (the server is the source of truth; this is only the preview). */
const FIXED_DAYS = [
  ['21 February', 'International Mother Language Day (Shaheed Dibash)'],
  ['26 March', 'Independence Day'],
  ['14 April', 'Bengali New Year (Pohela Boishakh)'],
  ['1 May', 'May Day'],
  ['16 December', 'Victory Day'],
  ['25 December', 'Christmas Day'],
] as const;

export default function CalendarAdminPage() {
  usePageTitle('Holidays and special dates');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const [params, setParams] = useSearchParams();
  const year = Number(params.get('year')) || new Date().getFullYear();

  const [rows, setRows] = useState<CalendarDayRow[]>([]);
  const [weekend, setWeekend] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [form, setForm] = useState<{ editing: boolean } | null>(null);
  const [date, setDate] = useState('');
  const [type, setType] = useState<TypeKey>('holiday');
  const [name, setName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [pending, setPending] = useState<Pending>(null); // "N people have a lunch on this date: cancel them?"
  const [removing, setRemoving] = useState<CalendarDayRow | null>(null);
  const [fixedOpen, setFixedOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<CalendarDayRow[]>(`/admin/calendar/days?year=${year}`);
      setRows(res.data);
      setWeekend(((res.meta as unknown as { weekend_days?: number[] })?.weekend_days) ?? []);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  function openForm(row: CalendarDayRow | null) {
    setFieldErrors({});
    setFormError(null);
    setDate(row?.date ?? '');
    setType(row ? typeOf(row) : 'holiday');
    setName(row?.name ?? '');
    setForm({ editing: Boolean(row) });
  }

  async function save(cancelExisting = false) {
    const t = TYPES[type];
    const body = { kind: t.kind, name: name.trim() || null, meals_enabled: t.enabled, ...(cancelExisting ? { cancel_existing: true } : {}) };
    setBusy(true);
    setFormError(null);
    try {
      await api.put(`/admin/calendar/days/${date}`, body);
      setMessage(`${formatDay(date)} was saved${cancelExisting ? ' and the lunches on it were cancelled' : ''}.`);
      setForm(null);
      setPending(null);
      setBusy(false);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'date_has_selections') {
        setForm(null);
        setPending({ body, date, count: Number(e.details?.count ?? 0) || 0 });
      } else if (e instanceof ApiError && e.code === 'validation_failed') {
        setFieldErrors(firstErrors(e.details));
      } else {
        setFormError(describeError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function addFixed() {
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post<{ added: { date: string }[]; skipped: { date: string; name: string; why: string }[] }>('/admin/calendar/fixed-holidays', { year });
      const skipped = res.data.skipped;
      const withMeals = skipped.filter((x) => x.why === 'has_selected_meals');
      setMessage(
        `Added ${res.data.added.length} fixed national ${res.data.added.length === 1 ? 'day' : 'days'} for ${year}.` +
          (skipped.length - withMeals.length ? ` ${skipped.length - withMeals.length} already had a setting and were left as they are.` : '') +
          (withMeals.length ? ` Not added because people have already chosen lunches on them: ${withMeals.map((x) => formatDay(x.date)).join(', ')}. Add those yourself if you want to close them.` : ''),
      );
      setFixedOpen(false);
      setBusy(false);
      await load();
    } catch (e) {
      setFormError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: CalendarDayRow, cancelExisting = false) {
    setBusy(true);
    setFormError(null);
    try {
      await api.delete(`/admin/calendar/days/${row.date}${cancelExisting ? '?cancel_existing=1' : ''}`);
      setMessage(`${formatDay(row.date)} is back to the normal rule.`);
      setRemoving(null);
      setPending(null);
      setBusy(false);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'date_has_selections') {
        setRemoving(null);
        setPending({ body: { remove: true }, date: row.date, count: Number(e.details?.count ?? 0) || 0 });
      } else {
        setFormError(describeError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const weekendNames = weekend.map((d) => weekdayLong(d)).join(' and ') || 'none';
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading headingRef={heading}>Holidays and special dates</PageHeading>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => { setFormError(null); setFixedOpen(true); }}>Add fixed national days for {year}</Button>
          <Button onClick={() => openForm(null)}>Add a date</Button>
        </div>
      </div>
      <InfoButton label="About lunch days and holidays">
        Weekend days are <strong>{weekendNames}</strong> (change them in Settings). Lunches are off on weekends and holidays unless you open a date here.
        Enter the government holidays each year: the dates, especially for Islamic festivals, change every year.
      </InfoButton>

      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={() => setParams({ year: String(year - 1) })}>
          <span aria-hidden="true">&larr;</span> {year - 1}
        </Button>
        <h2 aria-live="polite" className="min-w-20 text-center text-xl font-bold">{year}</h2>
        <Button variant="secondary" onClick={() => setParams({ year: String(year + 1) })}>
          {year + 1} <span aria-hidden="true">&rarr;</span>
        </Button>
      </div>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading ? (
        <LoadingState label="Loading dates..." />
      ) : !error && rows.length === 0 ? (
        <EmptyState title={`No special dates for ${year}`}>Add the holidays for this year with the button above.</EmptyState>
      ) : !error ? (
        <div role="region" aria-label="Special dates" tabIndex={0} className="relative overflow-x-auto card">
          <table className="w-full min-w-[44rem] border-collapse text-left">
            <caption className="sr-only">Special dates in {year}</caption>
            <thead className="bg-fern-100">
              <tr>
                <th scope="col" className="px-4 py-3">Date</th>
                <th scope="col" className="px-4 py-3">What</th>
                <th scope="col" className="px-4 py-3">Name</th>
                <th scope="col" className="px-4 py-3">Lunches selected</th>
                <th scope="col" className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} className="border-t border-fern-300">
                  <th scope="row" className="px-4 py-3 font-semibold">{formatDay(r.date)}</th>
                  <td className="px-4 py-3">{TYPES[typeOf(r)].label}</td>
                  <td className="px-4 py-3">{r.name ?? '-'}</td>
                  <td className="px-4 py-3">{r.selected_meals}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => openForm(r)}>Edit{" "}<span className="sr-only">{formatDay(r.date)}</span></Button>
                      <Button variant="secondary" onClick={() => { setFormError(null); setRemoving(r); }}>Remove{" "}<span className="sr-only">{formatDay(r.date)}</span></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <ConfirmDialog
        open={form !== null}
        title={form?.editing ? 'Edit special date' : 'Add a special date'}
        confirmLabel="Save"
        busy={busy}
        error={formError}
        onConfirm={() => {
          if (!dateValid) {
            setFieldErrors({ date: 'Choose a date.' });
            return;
          }
          void save();
        }}
        onClose={() => setForm(null)}
      >
        <div className="flex flex-col gap-3">
          <TextField name="date" label="Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} readOnly={form?.editing} error={fieldErrors.date} />
          <SelectField name="type" label="What happens on this date" value={type} onChange={(e) => setType(e.target.value as TypeKey)}>
            {(Object.keys(TYPES) as TypeKey[]).map((k) => (
              <option key={k} value={k}>{TYPES[k].label}</option>
            ))}
          </SelectField>
          <TextField name="name" label="Name (optional)" hint="For example Victory Day" value={name} onChange={(e) => setName(e.target.value)} error={fieldErrors.name} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={fixedOpen}
        title={`Add the fixed national days for ${year}?`}
        confirmLabel="Add these days"
        busy={busy}
        error={formError}
        onConfirm={() => void addFixed()}
        onClose={() => setFixedOpen(false)}
      >
        <p>These national days fall on the same date every year. Lunches will be off on them.</p>
        <ul className="mt-2 list-disc pl-6">
          {FIXED_DAYS.map(([d, n]) => (
            <li key={d}><strong>{d}</strong>: {n}</li>
          ))}
        </ul>
        <p className="mt-2 text-sm">
          Days with a date that changes every year (Eid, Buddha Purnima, Durga Puja and others) are <strong>not</strong> included.
          Add them yourself when the government announces them. Days you already set are left alone.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={removing !== null}
        title="Remove this special date?"
        confirmLabel="Remove"
        danger
        busy={busy}
        error={formError}
        onConfirm={() => removing && void remove(removing)}
        onClose={() => setRemoving(null)}
      >
        <p>{removing ? `${formatDay(removing.date)} goes back to the normal rule: lunches on working days, none on weekends.` : ''}</p>
      </ConfirmDialog>

      {/* Never a silent cancellation: the Admin has to say yes to cancelling people's lunches. */}
      <ConfirmDialog
        open={pending !== null}
        title="People have already chosen a lunch on this date"
        confirmLabel="Cancel their lunches and save"
        danger
        busy={busy}
        error={formError}
        onConfirm={() => {
          if (!pending) return;
          if (pending.body.remove) {
            const row = rows.find((r) => r.date === pending.date);
            if (row) void remove(row, true);
          } else void save(true);
        }}
        onClose={() => setPending(null)}
      >
        <p>
          {pending ? `${pending.count} ${pending.count === 1 ? 'person has' : 'people have'} a lunch selected on ${formatDay(pending.date)}. ` : ''}
          Saving this means there is no lunch service that day, so those lunches will be cancelled. This is recorded in the audit log.
        </p>
      </ConfirmDialog>
    </div>
  );
}
