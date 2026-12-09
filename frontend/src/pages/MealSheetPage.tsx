import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Pagination } from '../components/Pagination';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextField } from '../components/ui';
import { api, type Meta } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { addDays, addMonths, formatDay, formatMonth, weekdayLong, weekdayShort, type SheetData, type SheetDay, type SheetRow } from '../lib/meals';
import type { Department } from '../lib/types';

type Edit = { row: SheetRow; day: SheetDay; nowSelected: boolean } | null;

const headShade = (d: SheetDay) =>
  d.state === 'unavailable' ? 'bg-neutral-100 text-neutral-700' : 'bg-fern-100 text-fern-950';

/** "Why this column looks different", for screen readers (colour is not the only cue). */
const dayNote = (d: SheetDay) =>
  d.state === 'unavailable' ? (d.reason === 'holiday' ? `, ${d.holiday_name || 'holiday'}` : d.reason === 'weekend' ? ', weekend' : ', lunches closed') : d.state === 'locked' ? ', locked' : '';

export default function MealSheetPage() {
  usePageTitle('Lunch sheet');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();

  const view = params.get('view') === 'day' ? 'day' : 'month';
  const month = params.get('month') ?? '';
  const date = params.get('date') ?? '';
  const departmentId = params.get('department_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? '1') || 1;

  const [data, setData] = useState<SheetData | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [search, setSearch] = useState(q);
  const [edit, setEdit] = useState<Edit>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const canSetForOthers = can('meal.manage_for_others');
  const canOverride = can('meal.override');

  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    api.get<Department[]>('/departments').then((r) => setDepartments(r.data)).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const query = new URLSearchParams();
    if (view === 'day' && date) {
      query.set('from', date);
      query.set('to', date);
    } else if (month) query.set('month', month);
    if (departmentId) query.set('department_id', departmentId);
    if (q) query.set('q', q);
    query.set('page', String(page));
    try {
      const res = await api.get<SheetData>(`/meals/sheet?${query.toString()}`);
      setData(res.data);
      setMeta(res.meta ?? null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [view, month, date, departmentId, q, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  };

  // the range the server actually used, so navigation continues from what is on screen
  const from = data?.range.from;
  const currentMonth = (month || from?.slice(0, 7)) ?? '';
  const currentDate = date || from || '';

  function onSearch(e: FormEvent) {
    e.preventDefault();
    update({ q: search.trim() || null });
  }

  function canEditCell(day: SheetDay): boolean {
    if (!canSetForOthers) return false;
    if (day.state === 'open') return true;
    return day.state === 'locked' && canOverride;
  }

  async function saveEdit(reason: string) {
    if (!edit) return;
    setEditBusy(true);
    setEditError(null);
    try {
      await api.put(`/meals/users/${edit.row.user.id}/${edit.day.date}`, { selected: edit.nowSelected, ...(reason ? { reason } : {}) });
      setMessage(`${edit.row.user.name}: lunch ${edit.nowSelected ? 'added' : 'removed'} for ${formatDay(edit.day.date)}.`);
      setEdit(null);
      await load();
    } catch (e) {
      setEditError(describeError(e));
    } finally {
      setEditBusy(false);
    }
  }

  const askEdit = (row: SheetRow, day: SheetDay) => {
    setEditError(null);
    setEdit({ row, day, nowSelected: !row.selected.includes(day.date) });
  };

  async function exportCsv() {
    setExporting(true);
    setError(null);
    setMessage(null);
    const query = new URLSearchParams();
    if (view === 'day' && currentDate) {
      query.set('from', currentDate);
      query.set('to', currentDate);
    } else if (currentMonth) query.set('month', currentMonth);
    if (departmentId) query.set('department_id', departmentId);
    if (q) query.set('q', q);
    query.set('format', 'xlsx');
    try {
      const { blob, filename } = await api.download(`/meals/sheet/export?${query.toString()}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMessage(`Downloaded ${filename}.`);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setExporting(false);
    }
  }

  const needsReason = edit?.day.state === 'locked';
  const rangeLabel =
    view === 'day' ? formatDay(currentDate) : currentMonth ? formatMonth(currentMonth) : '';

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading} info={<>Who has chosen a lunch, day by day. <strong>Not selected</strong> means no choice was made: it is not counted as a lunch and is not a confirmed absence.</>}>Lunch sheet</PageHeading>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>

      <section aria-label="View and filters" className="flex flex-col gap-4 card card-top p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="View" className="flex gap-2">
            {(['month', 'day'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => update(v === 'day' ? { view: 'day', date: currentDate || null, month: null } : { view: null, month: currentMonth || null, date: null })}
                className={`min-h-9 rounded-full border px-4 text-sm font-semibold ${view === v ? 'border-fern-900 bg-fern-900 text-white' : 'border-fern-700 bg-white text-fern-900 hover:bg-fern-100'}`}
              >
                {v === 'month' ? 'Whole month' : 'One day'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => update(view === 'day' ? { date: addDays(currentDate, -1) } : { month: addMonths(currentMonth, -1) })}
              disabled={!currentDate && !currentMonth}
            >
              <span aria-hidden="true">&larr;</span> Previous{' '}<span className="sr-only">{view === 'day' ? 'day' : 'month'}</span>
            </Button>
            <h2 aria-live="polite" className="min-w-44 text-center text-xl font-bold">{rangeLabel}</h2>
            <Button
              variant="secondary"
              onClick={() => update(view === 'day' ? { date: addDays(currentDate, 1) } : { month: addMonths(currentMonth, 1) })}
              disabled={!currentDate && !currentMonth}
            >
              Next{' '}<span className="sr-only">{view === 'day' ? 'day' : 'month'}</span> <span aria-hidden="true">&rarr;</span>
            </Button>
          </div>
        </div>

        <form onSubmit={onSearch} role="search" className="grid gap-3 sm:grid-cols-3">
          <TextField name="q" label="Search" type="search" hint="Name or employee ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          <SelectField name="department_id" label="Department" value={departmentId} onChange={(e) => update({ department_id: e.target.value || null })}>
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </SelectField>
          <div className="flex items-end gap-3">
            <Button type="submit">Search</Button>
            <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()} disabled={!data}>
              Export to Excel <span className="sr-only">(the lunch sheet as shown)</span>
            </Button>
          </div>
        </form>
      </section>

      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading && !data ? (
        <LoadingState label="Loading the lunch sheet..." />
      ) : data && !error ? (
        <>
          <p className="font-semibold" aria-live="polite">
            {view === 'day'
              ? `${data.grand_total} ${data.grand_total === 1 ? 'lunch' : 'lunches'} selected for ${formatDay(data.range.from)}`
              : `${data.grand_total} lunches selected in ${rangeLabel}`}
            {meta ? ` (${meta.total} ${meta.total === 1 ? 'person' : 'people'} listed)` : ''}
          </p>

          {data.rows.length === 0 ? (
            <EmptyState title="Nobody matches these filters">Try a different department or search.</EmptyState>
          ) : view === 'day' ? (
            <div role="region" aria-label="Employees for this day" tabIndex={0} className="relative overflow-x-auto card">
              <table className="w-full min-w-[40rem] border-collapse text-left">
                <caption className="sr-only">Lunch choices for {formatDay(data.range.from)}</caption>
                <thead className="bg-fern-100">
                  <tr>
                    <th scope="col" className="px-4 py-3">Employee</th>
                    <th scope="col" className="px-4 py-3">Department</th>
                    <th scope="col" className="px-4 py-3">Lunch</th>
                    <th scope="col" className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => {
                    const day = data.days[0];
                    const on = r.selected.includes(day.date);
                    return (
                      <tr key={r.user.id} className="border-t border-fern-300">
                        <th scope="row" className="px-4 py-3 font-semibold">
                          {r.user.name}
                          <span className="block text-sm font-normal text-fern-700">{r.user.employee_code}{r.user.status !== 'active' ? ' · Deactivated' : ''}</span>
                        </th>
                        <td className="px-4 py-3">{r.user.department ?? '-'}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-semibold ${on ? 'border-fern-700 bg-fern-100 text-fern-900' : 'border-neutral-700 bg-neutral-100 text-neutral-700'}`}>
                            <span aria-hidden="true">{on ? '✓' : '○'}</span>
                            {on ? 'Selected' : 'Not selected'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {canEditCell(day) ? (
                            <Button variant="secondary" onClick={() => askEdit(r, day)}>
                              {on ? 'Remove lunch' : 'Add lunch'} <span className="sr-only">for {r.user.name}</span>
                            </Button>
                          ) : (
                            <span className="text-sm text-neutral-700">{day.state === 'unavailable' ? 'No lunch service' : day.state === 'locked' ? 'Locked' : day.state === 'past' ? 'Past' : '-'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div role="region" aria-label="Lunch sheet, scrolls sideways" tabIndex={0} className="relative overflow-x-auto card">
              <table className="border-collapse text-left text-sm">
                <caption className="sr-only">Lunch sheet for {rangeLabel}: employees down, days across</caption>
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 min-w-48 bg-fern-100 px-3 py-2">Employee</th>
                    {data.days.map((d) => (
                      <th key={d.date} scope="col" className={`min-w-9 px-1 py-2 text-center font-semibold ${headShade(d)}`}>
                        <span aria-hidden="true" className="block text-[10px]">{weekdayShort(d.weekday)}</span>
                        <span aria-hidden="true">{Number(d.date.slice(8))}</span>
                        <span className="sr-only">{`${weekdayLong(d.weekday)} ${formatDay(d.date, 'short').split(' ').slice(1).join(' ')}${dayNote(d)}`}</span>
                      </th>
                    ))}
                    <th scope="col" className="bg-fern-100 px-3 py-2 text-center">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.user.id} className="border-t border-fern-300">
                      <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1.5 font-semibold">
                        {r.user.name}
                        <span className="block text-xs font-normal text-fern-700">{r.user.employee_code}{r.user.department ? ` · ${r.user.department}` : ''}{r.user.status !== 'active' ? ' · Deactivated' : ''}</span>
                      </th>
                      {data.days.map((d) => {
                        const on = r.selected.includes(d.date);
                        const editable = canEditCell(d);
                        const shade = d.state === 'unavailable' ? 'bg-neutral-100' : '';
                        return (
                          <td key={d.date} className={`p-0 text-center ${shade}`}>
                            {editable ? (
                              <button
                                type="button"
                                onClick={() => askEdit(r, d)}
                                aria-label={`${r.user.name}, ${formatDay(d.date)}: ${on ? 'lunch selected' : 'not selected'}. ${on ? 'Remove' : 'Add'} lunch`}
                                className={`size-9 rounded-md font-bold hover:bg-fern-100 ${on ? 'text-fern-900' : 'text-neutral-700'}`}
                              >
                                <span aria-hidden="true">{on ? '✓' : '·'}</span>
                              </button>
                            ) : (
                              <span className={`inline-block size-9 content-center font-bold ${on ? 'text-fern-900' : 'text-neutral-700'}`}>
                                <span aria-hidden="true">{on ? '✓' : d.state === 'unavailable' ? '' : '·'}</span>
                                <span className="sr-only">{on ? 'Selected' : d.state === 'unavailable' ? 'No lunch service' : 'Not selected'}</span>
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-1.5 text-center font-bold">{r.total}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-fern-700 bg-fern-100 font-bold">
                    <th scope="row" className="sticky left-0 z-10 bg-fern-100 px-3 py-2">Lunches per day (everyone listed)</th>
                    {data.days.map((d) => (
                      <td key={d.date} className="px-1 py-2 text-center">{d.total}</td>
                    ))}
                    <td className="px-3 py-2 text-center">{data.grand_total}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {meta ? <Pagination meta={meta} onPage={(p) => update({ page: String(p) })} /> : null}
        </>
      ) : null}

      <ConfirmDialog
        open={edit !== null}
        title={edit ? `${edit.nowSelected ? 'Add' : 'Remove'} a lunch for ${edit.row.user.name}?` : ''}
        confirmLabel={edit?.nowSelected ? 'Add lunch' : 'Remove lunch'}
        danger={edit ? !edit.nowSelected : false}
        withReason
        reasonRequired={needsReason}
        busy={editBusy}
        error={editError}
        onConfirm={(reason) => void saveEdit(reason)}
        onClose={() => setEdit(null)}
      >
        <p>
          {edit ? `${formatDay(edit.day.date)}.` : ''}{' '}
          {needsReason
            ? 'This day is past its cut-off, so this is an override and a reason is required.'
            : 'You are changing this on their behalf. It is recorded in the audit log.'}
        </p>
      </ConfirmDialog>
    </div>
  );
}
