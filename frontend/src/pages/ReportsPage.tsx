import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextField, InfoButton } from '../components/ui';
import { api } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { formatStamp } from '../lib/orders';
import { formatCell, REPORT_LABEL, type EmployeeHit, type ReportData, type ReportOptions, type ReportType } from '../lib/reports';
import type { Department } from '../lib/types';

const TYPES: ReportType[] = ['summary', 'departments', 'employee'];

/** Lunch reports: choose a report and a range, read it on screen, export it to Excel or print it (Save as PDF in the print window). */
export default function ReportsPage() {
  usePageTitle('Lunch reports');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { can } = useAuth();

  const [options, setOptions] = useState<ReportOptions | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [type, setType] = useState<ReportType>('summary');
  const [group, setGroup] = useState('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [employee, setEmployee] = useState<EmployeeHit | null>(null);
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<EmployeeHit[] | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api.get<ReportOptions>('/reports/options').then((r) => {
      setOptions(r.data);
      setTo((v) => v || r.data.today);
      setFrom((v) => v || `${r.data.today.slice(0, 8)}01`); // from the 1st of this month
    }).catch((e) => setError(describeError(e)));
    api.get<Department[]>('/departments').then((r) => setDepartments(r.data)).catch(() => undefined);
  }, []);

  function query(): URLSearchParams | null {
    const errs: Record<string, string> = {};
    if (!from) errs.from = 'Choose the first day.';
    if (!to) errs.to = 'Choose the last day.';
    if (from && to && to < from) errs.to = 'The last day cannot be before the first day.';
    if (type === 'employee' && !employee) errs.employee = 'Find and choose an employee.';
    setFieldErrors(errs);
    if (Object.keys(errs).length) return null;

    const q = new URLSearchParams({ from, to });
    if (type === 'summary') q.set('group', group);
    if (type !== 'employee' && departmentId) q.set('department_id', departmentId);
    if (type === 'employee' && employee) q.set('user_id', String(employee.id));
    return q;
  }

  async function show(e: FormEvent) {
    e.preventDefault();
    const q = query();
    if (!q) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      setReport((await api.get<ReportData>(`/reports/${type}?${q.toString()}`)).data);
    } catch (err) {
      setReport(null);
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  async function exportExcel() {
    if (!report) return;
    const q = query();
    if (!q) return;
    setExporting(true);
    setError(null);
    setMessage(null);
    try {
      const { blob, filename } = await api.download(`/reports/export/${report.report}?${q.toString()}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMessage(`Downloaded ${filename}.`);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setExporting(false);
    }
  }

  async function findEmployees() {
    setError(null);
    try {
      setHits((await api.get<EmployeeHit[]>(`/reports/employees?q=${encodeURIComponent(search.trim())}`)).data);
    } catch (err) {
      setError(describeError(err));
    }
  }

  // a report on screen belongs to the filters it was made with: changing the report type clears it
  function changeType(next: ReportType) {
    setType(next);
    setReport(null);
    setFieldErrors({});
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <PageHeading headingRef={heading} info={<>Only lunches that people chose are counted. A day with no choice is not a confirmed absence.</>}>Lunch reports</PageHeading>
      </div>

      <form onSubmit={(e) => void show(e)} noValidate aria-label="Report filters" className="flex flex-col gap-4 card card-top p-5 print:hidden">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField name="report" label="Report" value={type} onChange={(e) => changeType(e.target.value as ReportType)}>
            {TYPES.map((t) => (
              <option key={t} value={t}>{REPORT_LABEL[t]}</option>
            ))}
          </SelectField>
          {type === 'summary' ? (
            <SelectField name="group" label="Group by" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="day">Day</option>
              <option value="week">Week (Monday to Sunday)</option>
              <option value="month">Month</option>
            </SelectField>
          ) : null}
          {type !== 'employee' ? (
            <SelectField name="department_id" label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </SelectField>
          ) : null}
          <TextField name="from" label="From" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} error={fieldErrors.from} />
          <TextField name="to" label="To" type="date" required value={to} onChange={(e) => setTo(e.target.value)} error={fieldErrors.to}
            hint={options ? `At most ${options.max_days} days at a time.` : undefined} />
        </div>

        {type === 'employee' ? (
          <fieldset className="flex flex-col gap-3 rounded-2xl border border-fern-300 p-4">
            <legend className="px-2 font-semibold">Employee</legend>
            {employee ? (
              <p>
                Selected: <strong>{employee.name}</strong> ({employee.employee_code}{employee.department ? `, ${employee.department}` : ''}{employee.status !== 'active' ? ', deactivated' : ''}){' '}
                <button type="button" className="font-semibold text-fern-700 underline" onClick={() => { setEmployee(null); setReport(null); }}>Change</button>
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-60 flex-1">
                    <TextField name="employee_search" label="Search by name or employee ID" value={search} onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void findEmployees(); } }} error={fieldErrors.employee} />
                  </div>
                  <Button type="button" variant="secondary" onClick={() => void findEmployees()}>Find</Button>
                </div>
                <div aria-live="polite">
                  {hits !== null && hits.length === 0 ? <p>Nobody matches that search.</p> : null}
                  {hits && hits.length > 0 ? (
                    <ul className="flex flex-col gap-2">
                      {hits.map((h) => (
                        <li key={h.id}>
                          <button type="button" onClick={() => { setEmployee(h); setHits(null); setFieldErrors((f) => ({ ...f, employee: '' })); }}
                            className="min-h-9 w-full rounded-full border border-fern-500 px-4 text-left text-sm hover:bg-fern-100">
                            {h.name} <span className="text-sm text-fern-700">({h.employee_code}{h.department ? `, ${h.department}` : ''}{h.status !== 'active' ? ', deactivated' : ''})</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </>
            )}
          </fieldset>
        ) : null}

        <div>
          <Button type="submit" loading={loading} disabled={!options}>Show the report</Button>
        </div>
      </form>

      <div aria-live="polite" className="print:hidden">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? <Alert kind="error">{error}</Alert> : null}

      {loading && !report ? <LoadingState label="Building the report..." /> : null}

      {report ? (
        <section aria-labelledby="rep-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="rep-h" className="text-xl font-bold">{report.title}</h2>
            <div className="flex gap-3 print:hidden">
              {can('report.export') ? <Button variant="secondary" loading={exporting} onClick={() => void exportExcel()}>Export to Excel</Button> : null}
              <Button variant="secondary" onClick={() => window.print()}>Print or save as PDF</Button>
            </div>
          </div>

          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold">Range</dt><dd>{report.range.from} to {report.range.to}</dd>
            {report.filters.map(([k, v]) => (
              <div key={k} className="contents"><dt className="font-semibold">{k}</dt><dd>{v}</dd></div>
            ))}
            {report.stats.map(([k, v]) => (
              <div key={k} className="contents"><dt className="font-semibold">{k}</dt><dd>{v}</dd></div>
            ))}
            <dt className="font-semibold">Made</dt><dd>{formatStamp(report.generated_at, report.timezone)} ({report.timezone}) by {report.generated_by}</dd>
          </dl>

          {report.rows.length === 0 ? (
            <EmptyState title="Nothing to show">No lunches or lunch service days fall in this range.</EmptyState>
          ) : (
            <div role="region" aria-label={`${report.title}, scrolls sideways`} tabIndex={0} className="relative overflow-x-auto card print:overflow-visible print:border-0">
              <table className="w-full border-collapse text-left">
                <caption className="sr-only">{report.title}, {report.range.from} to {report.range.to}</caption>
                <thead className="bg-fern-100">
                  <tr>
                    {report.columns.map((c, i) => (
                      <th key={c} scope="col" className={`px-4 py-3 ${report.numeric[i] ? 'text-right' : ''}`}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r, ri) => (
                    <tr key={ri} className={`border-t border-fern-300 ${r.muted ? 'bg-neutral-100 text-neutral-700' : ''}`}>
                      {r.cells.map((c, i) =>
                        i === 0 ? (
                          <th key={i} scope="row" className="px-4 py-2 font-semibold">{formatCell(c)}</th>
                        ) : (
                          <td key={i} className={`px-4 py-2 ${report.numeric[i] ? 'text-right' : ''}`}>{formatCell(c)}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
                {report.totals ? (
                  <tfoot>
                    <tr className="border-t-2 border-fern-700 bg-fern-100 font-bold">
                      {report.totals.map((c, i) =>
                        i === 0 ? (
                          <th key={i} scope="row" className="px-4 py-2">{formatCell(c)}</th>
                        ) : (
                          <td key={i} className={`px-4 py-2 ${report.numeric[i] ? 'text-right' : ''}`}>{formatCell(c)}</td>
                        ),
                      )}
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}
          <InfoButton label="About these figures">{report.note}</InfoButton>
        </section>
      ) : null}
    </div>
  );
}
