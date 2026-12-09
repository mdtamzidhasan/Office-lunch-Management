import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, ErrorSummary, LoadingState, PageHeading, SelectField, TextField, FieldsetTitle } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { useFocusHeading, usePageTitle } from '../../lib/hooks';
import { weekdayLong, type SettingItem } from '../../lib/meals';

type Values = Record<string, unknown>;

const timezones = (current: string): string[] => {
  const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return supported.includes(current) ? supported : [current, ...supported];
};

/** The values that run the lunch service. Every one is read from here at run time, so a change applies at once, without a deployment. */
export default function SettingsPage() {
  usePageTitle('Lunch settings');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [items, setItems] = useState<SettingItem[]>([]);
  const [values, setValues] = useState<Values>({});
  const [saved, setSaved] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (list: SettingItem[]) => {
    const v: Values = {};
    for (const i of list) v[i.key] = i.value;
    setItems(list);
    setValues(v);
    setSaved(v);
  };

  useEffect(() => {
    api.get<SettingItem[]>('/admin/settings').then((r) => apply(r.data)).catch((e) => setLoadError(describeError(e)));
  }, []);

  const meta = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const set = (key: string, value: unknown) => setValues((v) => ({ ...v, [key]: value }));
  const changedKeys = Object.keys(values).filter((k) => JSON.stringify(values[k]) !== JSON.stringify(saved[k]));

  const labels = Object.fromEntries(items.map((i) => [i.key, i.label]));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setFailure(null);
    if (!changedKeys.length) return;
    setBusy(true);
    try {
      const res = await api.put<SettingItem[]>('/admin/settings', { settings: Object.fromEntries(changedKeys.map((k) => [k, values[k]])) });
      apply(res.data);
      setErrors({});
      setMessage('Settings saved. They apply to everyone straight away.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') {
        const out: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(err.details ?? {})) out[k.replace(/^settings\./, '')] = msgs[0];
        setErrors(out);
      } else setFailure(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>Lunch settings</PageHeading>
        <Alert kind="error">{loadError}</Alert>
      </div>
    );
  }
  if (!items.length) return <LoadingState label="Loading settings..." />;

  const hint = (k: string) => meta.get(k)?.description;
  const text = (k: string) => String(values[k] ?? '');
  const num = (k: string, v: string) => set(k, v === '' ? null : Number(v));
  const weekend = (values['calendar.weekend_days'] as number[]) ?? [];
  const tz = String(values['office.timezone'] ?? 'Asia/Dhaka');

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeading headingRef={heading}>Lunch settings</PageHeading>
      {message ? <Alert kind="success">{message}</Alert> : null}
      {failure ? <Alert kind="error">{failure}</Alert> : null}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <ErrorSummary errors={errors} labels={labels} />

        <fieldset className="flex flex-col gap-4 card card-top p-5">
          <FieldsetTitle icon="flag">Cut-off</FieldsetTitle>
          <TextField name="meal.cutoff_time" label="Cut-off time" type="time" required hint={hint('meal.cutoff_time')} value={text('meal.cutoff_time')} onChange={(e) => set('meal.cutoff_time', e.target.value)} error={errors['meal.cutoff_time']} />
          <TextField name="meal.cutoff_day_offset" label="Days before the lunch date" type="number" min={0} max={14} required hint={hint('meal.cutoff_day_offset')} value={text('meal.cutoff_day_offset')} onChange={(e) => num('meal.cutoff_day_offset', e.target.value)} error={errors['meal.cutoff_day_offset']} />
        </fieldset>

        <fieldset className="flex flex-col gap-4 card card-top p-5">
          <FieldsetTitle icon="meals">How far ahead people can choose</FieldsetTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="meal.booking_horizon_value" label="Amount" type="number" min={1} max={36} required value={text('meal.booking_horizon_value')} onChange={(e) => num('meal.booking_horizon_value', e.target.value)} error={errors['meal.booking_horizon_value']} />
            <SelectField name="meal.booking_horizon_unit" label="Unit" required value={text('meal.booking_horizon_unit')} onChange={(e) => set('meal.booking_horizon_unit', e.target.value)} error={errors['meal.booking_horizon_unit']}>
              <option value="day">Days</option>
              <option value="week">Weeks</option>
              <option value="month">Months</option>
            </SelectField>
          </div>
          <TextField name="meal.opening_window_days_before" label="Selection opens this many days before (optional)" type="number" min={0} max={365} hint={hint('meal.opening_window_days_before')} value={text('meal.opening_window_days_before')} onChange={(e) => num('meal.opening_window_days_before', e.target.value)} error={errors['meal.opening_window_days_before']} />
        </fieldset>

        <fieldset className="flex flex-col gap-3 card card-top p-5" aria-describedby="weekend-hint">
          <FieldsetTitle icon="meals">Weekend days</FieldsetTitle>
          <p id="weekend-hint" className="text-sm text-fern-700">{hint('calendar.weekend_days')}</p>
          <div className="flex flex-wrap gap-3">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <label key={d} className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-fern-500 px-4 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-fern-700"
                  checked={weekend.includes(d)}
                  onChange={(e) => set('calendar.weekend_days', (e.target.checked ? [...weekend, d] : weekend.filter((x) => x !== d)).sort((a, b) => a - b))}
                />
                {weekdayLong(d)}
              </label>
            ))}
          </div>
          {errors['calendar.weekend_days'] ? <p className="text-sm font-medium text-danger-700">{errors['calendar.weekend_days']}</p> : null}
        </fieldset>

        <fieldset className="flex flex-col gap-4 card card-top p-5">
          <FieldsetTitle icon="building">Office</FieldsetTitle>
          <TextField name="office.name" label="Office name" required value={text('office.name')} onChange={(e) => set('office.name', e.target.value)} error={errors['office.name']} />
          <SelectField name="office.timezone" label="Office timezone" required hint={hint('office.timezone')} value={tz} onChange={(e) => set('office.timezone', e.target.value)} error={errors['office.timezone']}>
            {timezones(tz).map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </SelectField>
          {meta.has('office.currency') ? (
            <TextField name="office.currency" label="Currency code" required maxLength={3} hint={hint('office.currency')} value={text('office.currency')} onChange={(e) => set('office.currency', e.target.value.toUpperCase())} error={errors['office.currency']} />
          ) : null}
        </fieldset>

        <fieldset className="flex flex-col gap-4 card card-top p-5">
          <FieldsetTitle icon="shield">Overrides and limits</FieldsetTitle>
          <label className="flex min-h-9 items-start gap-3">
            <input
              type="checkbox"
              name="meal.override_allow_past"
              className="mt-1 size-5 shrink-0 accent-fern-700"
              checked={Boolean(values['meal.override_allow_past'])}
              onChange={(e) => set('meal.override_allow_past', e.target.checked)}
              aria-describedby="override-hint"
            />
            <span>
              <span className="font-semibold">Allow overrides on days that are already over</span>
              <span id="override-hint" className="block text-sm text-fern-700">{hint('meal.override_allow_past')}</span>
            </span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="meal.bulk_max_dates" label="Most days in one bulk change" type="number" min={1} max={93} required value={text('meal.bulk_max_dates')} onChange={(e) => num('meal.bulk_max_dates', e.target.value)} error={errors['meal.bulk_max_dates']} />
            <TextField name="meal.sheet_max_days" label="Longest lunch-sheet range (days)" type="number" min={1} max={62} required value={text('meal.sheet_max_days')} onChange={(e) => num('meal.sheet_max_days', e.target.value)} error={errors['meal.sheet_max_days']} />
          </div>
          {meta.has('meal.export_max_employees') ? (
            <TextField name="meal.export_max_employees" label="Most people in one export" type="number" min={1} max={20000} required hint={hint('meal.export_max_employees')} value={text('meal.export_max_employees')} onChange={(e) => num('meal.export_max_employees', e.target.value)} error={errors['meal.export_max_employees']} />
          ) : null}
        </fieldset>

        {meta.has('order.require_cutoff_passed') ? (
          <fieldset className="flex flex-col gap-4 card card-top p-5">
            <FieldsetTitle icon="orders">Restaurant orders</FieldsetTitle>
            <label className="flex min-h-9 items-start gap-3">
              <input
                type="checkbox"
                name="order.require_cutoff_passed"
                className="mt-1 size-5 shrink-0 accent-fern-700"
                checked={Boolean(values['order.require_cutoff_passed'])}
                onChange={(e) => set('order.require_cutoff_passed', e.target.checked)}
                aria-describedby="order-cutoff-hint"
              />
              <span>
                <span className="font-semibold">Make orders only after the cut-off</span>
                <span id="order-cutoff-hint" className="block text-sm text-fern-700">{hint('order.require_cutoff_passed')}</span>
              </span>
            </label>
          </fieldset>
        ) : null}

        {meta.has('notify.reminders_enabled') ? (
          <fieldset className="flex flex-col gap-4 card card-top p-5">
            <FieldsetTitle icon="bell">Notifications and audit</FieldsetTitle>
            <label className="flex min-h-9 items-start gap-3">
              <input type="checkbox" name="notify.reminders_enabled" className="mt-1 size-5 shrink-0 accent-fern-700" checked={Boolean(values['notify.reminders_enabled'])} onChange={(e) => set('notify.reminders_enabled', e.target.checked)} aria-describedby="reminders-hint" />
              <span>
                <span className="font-semibold">Send cut-off reminders</span>
                <span id="reminders-hint" className="block text-sm text-fern-700">{hint('notify.reminders_enabled')}</span>
              </span>
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="notify.reminder_minutes_before_cutoff" label="Remind this many minutes before the cut-off" type="number" min={1} max={1440} required hint={hint('notify.reminder_minutes_before_cutoff')} value={text('notify.reminder_minutes_before_cutoff')} onChange={(e) => num('notify.reminder_minutes_before_cutoff', e.target.value)} error={errors['notify.reminder_minutes_before_cutoff']} />
              <TextField name="notify.keep_read_days" label="Keep read notifications (days)" type="number" min={1} max={3650} required hint={hint('notify.keep_read_days')} value={text('notify.keep_read_days')} onChange={(e) => num('notify.keep_read_days', e.target.value)} error={errors['notify.keep_read_days']} />
              <TextField name="audit.export_max_rows" label="Most entries in one audit export" type="number" min={1} max={200000} required hint={hint('audit.export_max_rows')} value={text('audit.export_max_rows')} onChange={(e) => num('audit.export_max_rows', e.target.value)} error={errors['audit.export_max_rows']} />
            </div>
          </fieldset>
        ) : null}

        {meta.has('dashboard.recent_activity_limit') && meta.has('dashboard.lookahead_days') ? (
          <fieldset className="flex flex-col gap-4 card card-top p-5">
            <FieldsetTitle icon="chart">Dashboard</FieldsetTitle>
            {meta.has('report.max_days') ? (
              <TextField name="report.max_days" label="Longest report range (days)" type="number" min={1} max={1096} required hint={hint('report.max_days')} value={text('report.max_days')} onChange={(e) => num('report.max_days', e.target.value)} error={errors['report.max_days']} />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="dashboard.recent_activity_limit" label="Recent activity entries" type="number" min={1} max={50} required hint={hint('dashboard.recent_activity_limit')} value={text('dashboard.recent_activity_limit')} onChange={(e) => num('dashboard.recent_activity_limit', e.target.value)} error={errors['dashboard.recent_activity_limit']} />
              <TextField name="dashboard.lookahead_days" label="Look-ahead for the next lunch day (days)" type="number" min={1} max={60} required hint={hint('dashboard.lookahead_days')} value={text('dashboard.lookahead_days')} onChange={(e) => num('dashboard.lookahead_days', e.target.value)} error={errors['dashboard.lookahead_days']} />
            </div>
          </fieldset>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={busy} disabled={!changedKeys.length}>Save settings</Button>
          <p aria-live="polite">{changedKeys.length ? `${changedKeys.length} unsaved ${changedKeys.length === 1 ? 'change' : 'changes'}` : 'No changes'}</p>
        </div>
      </form>
    </div>
  );
}
