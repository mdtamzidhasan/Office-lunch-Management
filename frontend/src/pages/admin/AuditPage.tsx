import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Pagination } from '../../components/Pagination';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextField } from '../../components/ui';
import { api, type Meta } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { useFocusHeading, usePageTitle } from '../../lib/hooks';
import { formatStamp } from '../../lib/orders';

interface AuditEntry {
  id: number;
  occurred_at: string;
  actor: string | null;
  source: string;
  action: string;
  label: string;
  target: string | null;
  detail: string | null;
  entity_type: string;
  entity_id: number | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip_address: string | null;
  request_id: string | null;
}

interface AuditOptions {
  timezone: string;
  today: string;
  sources: string[];
  actions: { action: string; label: string }[];
}

const SOURCE_LABEL: Record<string, string> = { employee: 'Employee', manager: 'Manager', admin: 'Admin', system: 'System' };

/** The audit log: who did what and when. Read-only: entries can never be changed or removed. */
export default function AuditPage() {
  usePageTitle('Audit log');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [options, setOptions] = useState<AuditOptions | null>(null);
  const [filters, setFilters] = useState({ from: '', to: '', action: '', source: '', q: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  useEffect(() => {
    api.get<AuditOptions>('/admin/audit/options').then((r) => setOptions(r.data)).catch((e) => setError(describeError(e)));
  }, []);

  const queryString = useCallback((f: typeof filters) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) q.set(k, v.trim());
    return q;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const q = queryString(applied);
    q.set('page', String(page));
    try {
      const res = await api.get<AuditEntry[]>(`/admin/audit?${q.toString()}`);
      setRows(res.data);
      setMeta(res.meta ?? null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [applied, page, queryString]);

  useEffect(() => {
    void load();
  }, [load]);

  function apply(e: FormEvent) {
    e.preventDefault();
    if (filters.from && filters.to && filters.to < filters.from) {
      setFieldError('The last day cannot be before the first day.');
      return;
    }
    setFieldError(null);
    setPage(1);
    setApplied({ ...filters });
  }

  async function exportExcel() {
    setExporting(true);
    setError(null);
    setMessage(null);
    try {
      const { blob, filename } = await api.download(`/admin/audit/export?${queryString(applied).toString()}`);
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

  const tz = options?.timezone ?? 'Asia/Dhaka';
  const set = (k: keyof typeof filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading} info={<>Every important action is recorded here with who did it and when. Entries can never be changed or deleted. Times are in {tz}.</>}>Audit log</PageHeading>

      <form onSubmit={apply} noValidate aria-label="Audit filters" className="grid gap-3 card card-top p-4 sm:grid-cols-2 lg:grid-cols-3">
        <TextField name="from" label="From" type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} />
        <TextField name="to" label="To" type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} error={fieldError ?? undefined} />
        <SelectField name="action" label="What happened" value={filters.action} onChange={(e) => set('action', e.target.value)}>
          <option value="">Everything</option>
          {(options?.actions ?? []).map((a) => (
            <option key={a.action} value={a.action}>{a.label}</option>
          ))}
        </SelectField>
        <SelectField name="source" label="Done by" value={filters.source} onChange={(e) => set('source', e.target.value)}>
          <option value="">Anyone</option>
          {(options?.sources ?? []).map((s) => (
            <option key={s} value={s}>{SOURCE_LABEL[s] ?? s}</option>
          ))}
        </SelectField>
        <TextField name="q" label="Person's name" hint="The person who did it" value={filters.q} onChange={(e) => set('q', e.target.value)} />
        <div className="flex flex-wrap items-end gap-3">
          <Button type="submit">Apply filters</Button>
          <Button type="button" variant="secondary" loading={exporting} onClick={() => void exportExcel()}>
            Export to Excel<span className="sr-only"> with these filters</span>
          </Button>
        </div>
      </form>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading && rows.length === 0 ? (
        <LoadingState label="Loading the audit log..." />
      ) : !error && rows.length === 0 ? (
        <EmptyState title="No entries found">Try different dates or filters.</EmptyState>
      ) : !error ? (
        <div role="region" aria-label="Audit entries, scrolls sideways" tabIndex={0} className="relative overflow-x-auto card">
          <table className="w-full min-w-3xl border-collapse text-left">
            <caption className="sr-only">Audit log entries, newest first</caption>
            <thead className="bg-fern-100">
              <tr>
                <th scope="col" className="px-4 py-3">When</th>
                <th scope="col" className="px-4 py-3">Who</th>
                <th scope="col" className="px-4 py-3">What</th>
                <th scope="col" className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-fern-300 align-top">
                  <th scope="row" className="px-4 py-3 font-normal">{formatStamp(r.occurred_at, tz)}</th>
                  <td className="px-4 py-3">
                    {r.actor ?? 'Unknown'}
                    <span className="block text-sm text-fern-700">{SOURCE_LABEL[r.source] ?? r.source}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold">{r.label}</span>
                    {r.target ? <span className="block">{r.target}</span> : null}
                    {r.detail ? <span className="block text-sm text-fern-700">{r.detail}</span> : null}
                  </td>
                  <td className="px-4 py-3">
                    <details>
                      <summary className="min-h-9 cursor-pointer py-1.5 font-semibold text-fern-700">
                        Show details<span className="sr-only"> of {r.label}, entry {r.id}</span>
                      </summary>
                      <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                        <dt className="font-semibold">Code</dt><dd>{r.action}</dd>
                        <dt className="font-semibold">About</dt><dd>{r.entity_type}{r.entity_id ? ` #${r.entity_id}` : ''}</dd>
                        {r.ip_address ? <><dt className="font-semibold">IP address</dt><dd>{r.ip_address}</dd></> : null}
                        {r.before ? <><dt className="font-semibold">Before</dt><dd><pre className="whitespace-pre-wrap break-words">{JSON.stringify(r.before, null, 1)}</pre></dd></> : null}
                        {r.after ? <><dt className="font-semibold">After</dt><dd><pre className="whitespace-pre-wrap break-words">{JSON.stringify(r.after, null, 1)}</pre></dd></> : null}
                      </dl>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {meta ? <Pagination meta={meta} onPage={setPage} /> : null}
    </div>
  );
}
