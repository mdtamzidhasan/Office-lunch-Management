import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { describeError } from '../lib/errors';
import { formatClock, formatDay, formatMonth, type DashboardData, type DashboardDay } from '../lib/meals';
import { Icon, type IconName } from './icons';
import { Alert, Button, InfoButton, LoadingState, SectionTitle } from './ui';

/** One figure. `tone` picks the colour: fern for normal information, sun for things that need attention. */
function Stat({ label, value, icon, tone = 'fern', children }: { label: string; value: ReactNode; icon: IconName; tone?: 'fern' | 'sun'; children?: ReactNode }) {
  return (
    <div className={`card ${tone === 'sun' ? 'card-sun' : 'card-fern'} flex gap-3 p-4`}>
      <span aria-hidden="true" className={`${tone === 'sun' ? 'chip-sun' : 'chip-fern'} grid size-10 shrink-0 place-items-center rounded-xl`}><Icon name={icon} /></span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-semibold text-fern-700">{label}</p>
        <p className="text-3xl font-bold text-fern-950">{value}</p>
        {children ? <div className="text-sm text-fern-900">{children}</div> : null}
      </div>
    </div>
  );
}

/** "Thursday 3 December" + the reason there is no service, or the cut-off state. */
function dayNote(d: DashboardDay, tz: string): string {
  if (!d.service) return d.reason === 'holiday' ? `No lunch service: ${d.holiday_name || 'holiday'}` : d.reason === 'weekend' ? 'No lunch service: weekend' : 'No lunch service: lunches closed';
  if (d.locked) return 'Cut-off has passed';
  return d.cutoff_at ? `Choices close at ${formatClock(d.cutoff_at, tz)}` : '';
}

const stamp = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(new Date(iso));

/** Manager / Admin overview. Figures come from the server; "not selected yet" is never described as an absence. */
export function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData((await api.get<DashboardData>('/meals/dashboard')).data);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) return <LoadingState label="Loading the dashboard..." />;

  return (
    <section aria-labelledby="dash-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dash-h" className="text-xl font-bold">Today at a glance</h2>
        <Button variant="secondary" loading={loading} onClick={() => void load()}>
          Refresh <span className="sr-only">the dashboard</span>
        </Button>
      </div>

      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {data ? (
        <>
          <p className="text-sm text-fern-700" aria-live="polite">
            Updated {stamp(data.generated_at, data.timezone)} ({data.timezone})
          </p>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat label="Active employees" value={data.employees.active} icon="users" />
            <Stat icon="meals" label={`Lunches today, ${formatDay(data.meals.today.date, 'short')}`} value={data.meals.today.service ? data.meals.today.selected : 'None'}>
              {dayNote(data.meals.today, data.timezone)}
            </Stat>
            <Stat icon="meals" label={`Lunches tomorrow, ${formatDay(data.meals.tomorrow.date, 'short')}`} value={data.meals.tomorrow.service ? data.meals.tomorrow.selected : 'None'}>
              {dayNote(data.meals.tomorrow, data.timezone)}
            </Stat>
            <Stat icon="chart" label={`Lunches in ${formatMonth(data.meals.month.month)}`} value={data.meals.month.total} />
            {data.pending_registrations !== null ? (
              <Stat label="Registrations waiting" value={data.pending_registrations} icon="pending" tone="sun">
                <Link className="font-semibold text-fern-700 underline" to="/admin/users?status=pending">Open the pending approvals</Link>
              </Stat>
            ) : null}
            <Stat
              icon="flag"
              tone="sun"
              label={data.not_selected ? `Not selected yet, ${formatDay(data.not_selected.date, 'short')}` : 'Not selected yet'}
              value={data.not_selected ? data.not_selected.count : 'None'}
            >
              {data.not_selected ? (
                <>
                  <InfoButton label="What does not selected yet mean?">Active employees with no lunch chosen. This is not a confirmed absence.</InfoButton>
                  <Link className="font-semibold text-fern-700 underline" to={`/meals/sheet?view=day&date=${data.not_selected.date}`}>
                    See who, on the lunch sheet
                  </Link>
                </>
              ) : (
                'No day with a lunch service is coming up soon.'
              )}
            </Stat>
          </div>

          {data.recent_activity !== null ? (
            <section aria-labelledby="activity-h" className="card card-top p-5">
              <SectionTitle id="activity-h" icon="audit" level={3} className="mb-3">Recent administrative activity</SectionTitle>
              {data.recent_activity.length === 0 ? (
                <p>Nothing has been recorded yet.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-fern-300">
                  {data.recent_activity.map((a) => (
                    <li key={a.id} className="flex flex-col gap-0.5 py-2">
                      <span className="font-semibold">
                        {a.label}
                        {a.target ? ` - ${a.target}` : ''}
                      </span>
                      <span className="text-sm text-fern-700">
                        {a.actor ?? 'Someone'} · {stamp(a.occurred_at, data.timezone)}
                        {a.detail ? ` · ${a.detail}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
