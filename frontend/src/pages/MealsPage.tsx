import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Alert, Button, LoadingState, PageHeading, InfoButton } from '../components/ui';
import { api } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import {
  addDays,
  addMonths,
  dayLabel,
  formatClock,
  formatCutoff,
  formatDay,
  formatMonth,
  formatRemaining,
  weekdayShort,
  whyNotEditable,
  type BulkResult,
  type MealCalendarData,
  type MealDay,
} from '../lib/meals';

type Notice = { kind: 'success' | 'error' | 'info'; text: string } | null;

/** Day-cell look per state. Colour is never the only signal: every state also has an icon and text. */
const cellClass = (d: MealDay, picked: boolean) => {
  const base = 'relative flex min-h-16 w-full flex-col items-center justify-start gap-0.5 rounded-xl border p-1 text-center focus-visible:z-10';
  const ring = picked ? ' outline outline-4 outline-offset-0 outline-fern-300 ring-2 ring-fern-950' : '';
  if (d.state === 'open') {
    return d.selected
      ? `${base} border-fern-900 bg-fern-700 text-white hover:bg-fern-900${ring}`
      : `${base} border-fern-500 bg-white text-fern-950 hover:bg-fern-100${ring}`;
  }
  if (d.state === 'locked') {
    return `${base} border-fern-700 bg-fern-100 text-fern-900 ${d.selected ? 'border-2 font-semibold' : ''}${ring}`;
  }
  if (d.state === 'past') {
    return `${base} border-neutral-100 bg-neutral-100 text-neutral-700 ${d.selected ? 'border-fern-700 font-semibold' : ''}`;
  }
  if (d.state === 'unavailable') return `${base} border-dashed border-neutral-700 bg-neutral-100 text-neutral-700`;
  return `${base} border-dashed border-neutral-700 bg-white text-neutral-700`;
};

export default function MealsPage() {
  usePageTitle('My lunches');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const [params, setParams] = useSearchParams();
  const month = params.get('month') ?? undefined;

  const [cal, setCal] = useState<MealCalendarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clockOffset, setClockOffset] = useState(0); // server time minus browser time, so the countdown follows the SERVER clock
  const [, setTick] = useState(0);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busyDate, setBusyDate] = useState<string | null>(null);

  const [multi, setMulti] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkAsk, setBulkAsk] = useState<boolean | null>(null); // true = add lunches, false = remove lunches
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkReport, setBulkReport] = useState<{ results: BulkResult[]; added: boolean } | null>(null);

  const [overrideDay, setOverrideDay] = useState<MealDay | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [overrideBusy, setOverrideBusy] = useState(false);

  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const moveFocus = useRef(false);
  const reloading = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await api.get<MealCalendarData>(`/meals/calendar${month ? `?month=${month}` : ''}`);
      setCal(res.data);
      setClockOffset(Date.parse(res.data.now) - Date.now());
      setFocusDate((current) => {
        if (current && res.data.days.some((d) => d.date === current)) return current;
        return res.data.days.some((d) => d.date === res.data.today) ? res.data.today : res.data.days[0].date;
      });
    } catch (e) {
      setLoadError(describeError(e));
    } finally {
      setLoading(false);
      reloading.current = false;
    }
  }, [month]);

  useEffect(() => {
    setLoading(true);
    setPicked(new Set());
    void load();
  }, [load]);

  // keep the countdown moving; when today's cut-off passes, reload so the screen shows it as locked
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 15000);
    return () => window.clearInterval(id);
  }, []);

  const serverNow = Date.now() + clockOffset;
  const today = cal?.days.find((d) => d.date === cal.today);
  const remaining = today?.state === 'open' && today.cutoff_at ? Date.parse(today.cutoff_at) - serverNow : null;
  useEffect(() => {
    if (remaining !== null && remaining <= 0 && !reloading.current) {
      reloading.current = true;
      void load();
    }
  });

  useEffect(() => {
    if (moveFocus.current && focusDate) {
      buttons.current[focusDate]?.focus();
      moveFocus.current = false;
    }
  }, [focusDate]);

  const days = cal?.days ?? [];
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);

  // weeks start on Sunday (Bangladesh working week Sun-Thu); leading blanks line up the first day
  const weeks = useMemo(() => {
    if (!days.length) return [] as (MealDay | null)[][];
    const lead = days[0].weekday % 7; // Sunday = 0
    const cells: (MealDay | null)[] = [...Array(lead).fill(null), ...days];
    while (cells.length % 7) cells.push(null);
    const out: (MealDay | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [days]);

  const patchDay = (date: string, selected: boolean) =>
    setCal((c) => {
      if (!c) return c;
      const was = c.days.find((d) => d.date === date)?.selected ?? false;
      return {
        ...c,
        selected_count: c.selected_count + (selected === was ? 0 : selected ? 1 : -1),
        days: c.days.map((d) => (d.date === date ? { ...d, selected } : d)),
      };
    });

  async function toggle(day: MealDay) {
    setBusyDate(day.date);
    setNotice(null);
    try {
      const res = await api.put<{ status: string }>(`/meals/${day.date}`, { selected: !day.selected });
      const nowSelected = res.data.status === 'selected';
      patchDay(day.date, nowSelected);
      setNotice({ kind: 'success', text: `${formatDay(day.date)}: ${nowSelected ? 'lunch selected' : 'lunch cancelled'}.` });
    } catch (e) {
      setNotice({ kind: 'error', text: describeError(e) });
      void load(); // the rules may have moved on (cut-off passed, holiday added): show the truth
    } finally {
      setBusyDate(null);
    }
  }

  async function overrideSave(reason: string) {
    if (!overrideDay) return;
    setOverrideBusy(true);
    setOverrideError(null);
    try {
      const res = await api.put<{ status: string }>(`/meals/${overrideDay.date}`, { selected: !overrideDay.selected, reason });
      const nowSelected = res.data.status === 'selected';
      patchDay(overrideDay.date, nowSelected);
      setNotice({ kind: 'success', text: `${formatDay(overrideDay.date)}: lunch ${nowSelected ? 'selected' : 'cancelled'} after the cut-off. Your reason was recorded.` });
      setOverrideDay(null);
    } catch (e) {
      setOverrideError(describeError(e));
    } finally {
      setOverrideBusy(false);
    }
  }

  function activate(day: MealDay) {
    setFocusDate(day.date);
    if (multi) {
      if (!day.can_edit) {
        setNotice({ kind: 'info', text: `${whyNotEditable(day)} It cannot be picked.` });
        return;
      }
      setPicked((p) => {
        const next = new Set(p);
        if (next.has(day.date)) next.delete(day.date);
        else next.add(day.date);
        return next;
      });
      return;
    }
    if (day.can_edit) void toggle(day);
    else if (day.can_override) {
      setOverrideError(null);
      setOverrideDay(day);
    } else setNotice({ kind: 'info', text: whyNotEditable(day) });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const date = (e.target as HTMLElement).closest<HTMLElement>('[data-date]')?.dataset.date;
    if (!date || !cal) return;
    const dow = (byDate.get(date)?.weekday ?? 1) % 7;
    const jump: Record<string, string | null> = {
      ArrowLeft: addDays(date, -1),
      ArrowRight: addDays(date, 1),
      ArrowUp: addDays(date, -7),
      ArrowDown: addDays(date, 7),
      Home: addDays(date, -dow),
      End: addDays(date, 6 - dow),
    };
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      setParams({ month: addMonths(cal.month, e.key === 'PageDown' ? 1 : -1) });
      return;
    }
    const target = jump[e.key];
    if (target === undefined) return;
    e.preventDefault();
    if (target && byDate.has(target)) {
      moveFocus.current = true;
      setFocusDate(target);
    }
  }

  async function sendBulk() {
    if (bulkAsk === null) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const dates = [...picked].sort();
      const res = await api.post<BulkResult[]>('/meals/bulk', { dates, selected: bulkAsk });
      // show the saved days at once; the reload below then confirms with the server's truth
      res.data.filter((r) => r.ok).forEach((r) => patchDay(r.date, bulkAsk));
      setBulkReport({ results: res.data, added: bulkAsk });
      setPicked(new Set(res.data.filter((r) => !r.ok).map((r) => r.date))); // keep only the ones that failed
      setBulkAsk(null);
      await load();
    } catch (e) {
      setBulkError(describeError(e));
    } finally {
      setBulkBusy(false);
    }
  }

  const go = (m: string) => {
    setNotice(null);
    setBulkReport(null);
    setParams({ month: m });
  };

  if (loading && !cal) return <LoadingState label="Loading your calendar..." />;
  if (loadError && !cal) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>My lunches</PageHeading>
        <Alert kind="error">
          {loadError}{' '}
          <button type="button" className="font-semibold underline" onClick={() => { setLoading(true); void load(); }}>Try again</button>
        </Alert>
      </div>
    );
  }
  if (!cal) return null;

  const openDays = days.filter((d) => d.can_edit);
  const pickedList = [...picked].sort();
  const failed = bulkReport?.results.filter((r) => !r.ok) ?? [];
  const succeeded = bulkReport?.results.filter((r) => r.ok && r.changed).length ?? 0;
  const cutoffText = formatCutoff(cal.cutoff_time);
  const cutoffWhen = cal.cutoff_day_offset > 0 ? `, ${cal.cutoff_day_offset} day(s) before the lunch day` : ' on the day';

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading}>My lunches</PageHeading>

      <section aria-label="Cut-off and summary" className="grid gap-4 sm:grid-cols-3">
        <div className="card card-fern p-4">
          <p className="text-sm font-semibold text-fern-700">Cut-off</p>
          <p className="text-lg font-bold">{cutoffText}</p>
          <InfoButton label="About the cut-off" className="mt-2">Lunch can be changed until {cutoffText}{cutoffWhen} ({cal.timezone}).</InfoButton>
        </div>
        <div className={`card ${today?.selected ? 'card-fern' : 'card-sun'} p-4`}>
          <p className="text-sm font-semibold text-fern-700">Today</p>
          {remaining !== null && remaining > 0 ? (
            <>
              <p className="text-lg font-bold">{today?.selected ? 'Lunch selected' : 'Not selected'}</p>
              <p className="text-sm">Closes in {formatRemaining(remaining)} (at {formatClock(today!.cutoff_at!, cal.timezone)}).</p>
            </>
          ) : today?.state === 'locked' ? (
            <>
              <p className="text-lg font-bold">{today.selected ? 'Lunch selected' : 'Not selected'}</p>
              <p className="text-sm">Today's cut-off has passed.</p>
            </>
          ) : (
            <>
              <p className="text-lg font-bold">{today ? dayLabel(today).text : formatDay(cal.today)}</p>
                          </>
          )}
        </div>
        <div className="card card-fern p-4">
          <p className="text-sm font-semibold text-fern-700">{formatMonth(cal.month)}</p>
          <p className="text-lg font-bold">{cal.selected_count} {cal.selected_count === 1 ? 'lunch' : 'lunches'} selected</p>
          <InfoButton label="How far ahead can I choose?" className="mt-2">You can choose up to {formatDay(cal.horizon_end)}.</InfoButton>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => go(addMonths(cal.month, -1))}>
            <span aria-hidden="true">&larr;</span> Previous{" "}<span className="sr-only">month</span>
          </Button>
          <h2 aria-live="polite" className="min-w-40 text-center text-xl font-bold">{formatMonth(cal.month)}</h2>
          <Button variant="secondary" onClick={() => go(addMonths(cal.month, 1))}>
            Next{" "}<span className="sr-only">month</span> <span aria-hidden="true">&rarr;</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => go(cal.today.slice(0, 7))}>This month</Button>
          <Button
            variant={multi ? 'primary' : 'secondary'}
            aria-pressed={multi}
            onClick={() => {
              setMulti((m) => !m);
              setPicked(new Set());
              setBulkReport(null);
              setNotice(null);
            }}
          >
            Choose several days
          </Button>
        </div>
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {notice ? <Alert kind={notice.kind} live={false}>{notice.text}</Alert> : null}
        {loadError ? <Alert kind="error">{loadError}</Alert> : null}
      </div>

      {multi ? (
        <section aria-label="Several days" className="flex flex-col gap-3 card card-top p-4">
          <InfoButton label="How do I change several days?">Pick days in the calendar, then add or remove lunches for all of them at once. Only days that can still be changed can be picked.</InfoButton>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setPicked(new Set(openDays.map((d) => d.date)))} disabled={!openDays.length}>
              Pick all open days
            </Button>
            <Button variant="secondary" onClick={() => setPicked(new Set())} disabled={!picked.size}>Clear</Button>
            <p aria-live="polite" className="font-semibold">{picked.size} {picked.size === 1 ? 'day' : 'days'} picked</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!picked.size} onClick={() => { setBulkError(null); setBulkAsk(true); }}>Add lunches for picked days</Button>
            <Button variant="secondary" disabled={!picked.size} onClick={() => { setBulkError(null); setBulkAsk(false); }}>Remove lunches for picked days</Button>
          </div>
        </section>
      ) : null}

      {bulkReport ? (
        <section aria-label="Result of the last bulk change" className="flex flex-col gap-2">
          <Alert kind={failed.length ? 'warning' : 'success'} title={`${succeeded} ${succeeded === 1 ? 'day was' : 'days were'} ${bulkReport.added ? 'added' : 'removed'}${failed.length ? `, ${failed.length} could not be changed` : ''}`} live={false}>
            {failed.length ? (
              <ul className="mt-1 list-disc pl-5">
                {failed.map((f) => (
                  <li key={f.date}><strong>{formatDay(f.date)}:</strong> {f.message}</li>
                ))}
              </ul>
            ) : (
              'Everything you picked was saved.'
            )}
          </Alert>
        </section>
      ) : null}

      <div role="grid" aria-label={`${formatMonth(cal.month)} lunch calendar`} aria-multiselectable={multi || undefined} onKeyDown={onKeyDown} className="grid gap-1">
        <div role="row" className="grid grid-cols-7 gap-1">
          {[7, 1, 2, 3, 4, 5, 6].map((iso) => (
            <div key={iso} role="columnheader" className="py-1 text-center text-sm font-bold text-fern-900">
              <abbr title={['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][iso]} className="no-underline">
                {weekdayShort(iso)}
              </abbr>
            </div>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} role="row" className="grid grid-cols-7 gap-1">
            {week.map((d, ci) =>
              d ? (
                <div key={d.date} role="gridcell" aria-selected={multi ? picked.has(d.date) : undefined}>
                  <button
                    type="button"
                    ref={(el) => { buttons.current[d.date] = el; }}
                    data-date={d.date}
                    tabIndex={d.date === focusDate ? 0 : -1}
                    aria-pressed={d.state === 'open' && !multi ? d.selected : undefined}
                    aria-disabled={!d.can_edit && !d.can_override ? true : undefined}
                    aria-busy={busyDate === d.date || undefined}
                    aria-current={d.date === cal.today ? 'date' : undefined}
                    aria-label={`${formatDay(d.date)}: ${dayLabel(d).text}${picked.has(d.date) ? ', picked' : ''}${d.date === cal.today ? ', today' : ''}${d.can_override ? ', can be changed with a reason' : ''}`}
                    className={cellClass(d, picked.has(d.date))}
                    onClick={() => activate(d)}
                  >
                    <span className="text-base font-bold">{Number(d.date.slice(8))}</span>
                    <span className="line-clamp-2 text-[11px] leading-tight" aria-hidden="true">
                      {dayLabel(d).icon ? <span>{dayLabel(d).icon} </span> : null}
                      {dayLabel(d).text}
                    </span>
                    {picked.has(d.date) ? <span className="text-[11px] font-bold" aria-hidden="true">Picked</span> : null}
                    {d.date === cal.today ? <span className="absolute right-1 top-1 rounded bg-fern-950 px-1 text-[10px] font-bold text-white" aria-hidden="true">Today</span> : null}
                  </button>
                </div>
              ) : (
                <div key={`b${wi}-${ci}`} role="gridcell" aria-hidden="true" />
              ),
            )}
          </div>
        ))}
      </div>

      <section aria-label="Legend" className="print:hidden">
        <InfoButton label="What the days mean">
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          <li><span aria-hidden="true">{'✓'}</span> <strong>Lunch selected</strong>: you will have lunch.</li>
          <li><span aria-hidden="true">{'○'}</span> <strong>Not selected</strong>: no choice made. It is not counted as a lunch.</li>
          <li><span aria-hidden="true">{'\u{1F512}'}</span> <strong>Locked</strong>: the cut-off has passed.</li>
          <li><span aria-hidden="true">{'⊘'}</span> <strong>Weekend / holiday</strong>: no lunch service.</li>
        </ul>
        <p className="mt-2 text-sm">Use the arrow keys to move between days, Enter or Space to choose, Page Up / Page Down to change month.</p>
        </InfoButton>
      </section>

      <ConfirmDialog
        open={bulkAsk !== null}
        title={bulkAsk ? 'Add lunches for these days?' : 'Remove lunches for these days?'}
        confirmLabel={bulkAsk ? `Add ${pickedList.length} ${pickedList.length === 1 ? 'lunch' : 'lunches'}` : `Remove ${pickedList.length} ${pickedList.length === 1 ? 'lunch' : 'lunches'}`}
        danger={bulkAsk === false}
        busy={bulkBusy}
        error={bulkError}
        onConfirm={() => void sendBulk()}
        onClose={() => setBulkAsk(null)}
      >
        <p>{bulkAsk ? 'You will have lunch on:' : 'Your lunch will be cancelled on:'}</p>
        <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-6">
          {pickedList.map((d) => <li key={d}>{formatDay(d)}</li>)}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={overrideDay !== null}
        title="Change this day after the cut-off?"
        confirmLabel={overrideDay?.selected ? 'Cancel the lunch' : 'Select the lunch'}
        danger
        withReason
        reasonRequired
        busy={overrideBusy}
        error={overrideError}
        onConfirm={(reason) => void overrideSave(reason)}
        onClose={() => setOverrideDay(null)}
      >
        <p>
          {overrideDay ? formatDay(overrideDay.date) : ''} is closed for normal changes. You are allowed to change it anyway.
          The change and your reason are recorded in the audit log.
        </p>
      </ConfirmDialog>
    </div>
  );
}

