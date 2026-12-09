import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Alert, Button, LoadingState, PageHeading, TextField, InfoButton, SectionTitle } from '../components/ui';
import { api } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { formatDay } from '../lib/meals';
import { formatMoney, formatStamp, STATUS_HELP, STATUS_LABEL, type OrderDetail, type OrderStatus } from '../lib/orders';
import { StatusPill } from './OrdersPage';

type Dialog = { kind: 'status'; to: OrderStatus } | { kind: 'actual' } | null;

const ACTION_LABEL: Record<OrderStatus, string> = {
  prepared: 'Prepared',
  placed: 'Mark as placed with the restaurant',
  confirmed: 'Mark as confirmed by the restaurant',
  delivered: 'Mark as delivered',
  cancelled: 'Cancel this order',
};

/** The text a manager can paste into a message to the restaurant. */
function summaryText(o: OrderDetail): string {
  const lines = [
    `Lunch order for ${formatDay(o.order_date)}`,
    `Restaurant: ${o.restaurant.name}`,
    `Total lunches: ${o.estimated_qty}`,
    ...(o.notes ? [`Note: ${o.notes}`] : []),
    '',
    'By department:',
    ...o.departments.map((d) => `- ${d.department}: ${d.quantity}`),
  ];
  return lines.join('\n');
}

export default function OrderDetailPage() {
  const { id } = useParams();
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [actual, setActual] = useState('');
  const [actualError, setActualError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  usePageTitle(order ? `Order for ${formatDay(order.order_date)}` : 'Restaurant order');

  const load = useCallback(async () => {
    setError(null);
    try {
      setOrder((await api.get<OrderDetail>(`/orders/${id}`)).data);
    } catch (e) {
      setError(describeError(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(work: () => Promise<OrderDetail>, done: (o: OrderDetail) => string) {
    setBusy(true);
    setDialogError(null);
    try {
      const o = await work();
      setOrder(o);
      setMessage(done(o));
      setDialog(null);
    } catch (e) {
      setDialogError(describeError(e));
      setMessage(null);
    } finally {
      setBusy(false);
    }
  }

  const changeStatus = (to: OrderStatus, note: string, actualQty?: number) =>
    run(
      async () => (await api.post<OrderDetail>(`/orders/${id}/status`, { to, note: note || null, ...(actualQty !== undefined ? { actual_qty: actualQty } : {}) })).data,
      () => `The order is now ${STATUS_LABEL[to].toLowerCase()}.`,
    );

  function saveActual() {
    if (!/^\d+$/.test(actual.trim())) {
      setActualError('Enter the number of lunches that were actually delivered, for example 42.');
      return;
    }
    setActualError(null);
    void run(
      async () => (await api.put<OrderDetail>(`/orders/${id}/actual`, { actual_qty: Number(actual) })).data,
      (o) => `Actual quantity saved: ${o.actual_qty}.`,
    );
  }

  async function recount() {
    await run(
      async () => (await api.post<OrderDetail>(`/orders/${id}/recount`, {})).data,
      (o) => (o.recounted ? `Recounted: ${o.estimated_qty} lunches now.` : 'The count is already up to date.'),
    );
  }

  async function resolve(adjustmentId: number) {
    await run(async () => (await api.post<OrderDetail>(`/orders/${id}/adjustments/${adjustmentId}/resolve`, {})).data, () => 'Marked as reviewed.');
  }

  async function copy() {
    if (!order) return;
    try {
      await navigator.clipboard.writeText(summaryText(order));
      setCopied(true);
      setMessage('Summary copied. Paste it into your message to the restaurant.');
    } catch {
      setMessage(null);
      setError('Could not copy automatically. Select the summary text below and copy it.');
    }
  }

  if (error && !order) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>Restaurant order</PageHeading>
        <Alert kind="error">{error}</Alert>
        <Link className="font-semibold text-fern-700 underline" to="/orders">Back to all orders</Link>
      </div>
    );
  }
  if (!order) return <LoadingState label="Loading the order..." />;

  const money = (n: number | null) => formatMoney(n, order.currency);
  const pending = order.adjustments.filter((a) => !a.resolved);
  const forward = order.next_statuses.filter((s) => s !== 'cancelled');
  const canCancel = order.next_statuses.includes('cancelled');
  const statusDialog = dialog?.kind === 'status' ? dialog : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden"><Link className="font-semibold text-fern-700 underline" to="/orders">Back to all orders</Link></div>
      <div className="flex flex-wrap items-center gap-3">
        <PageHeading headingRef={heading}>Order for {formatDay(order.order_date)}</PageHeading>
        <StatusPill status={order.status} />
      </div>
      <div className="flex items-center gap-2"><p>{order.restaurant.name}{order.version > 1 ? `, version ${order.version}` : ''}</p><InfoButton label="What does this status mean?">{STATUS_HELP[order.status]}</InfoButton></div>

      <div aria-live="polite" className="print:hidden">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? <Alert kind="error">{error}</Alert> : null}

      {order.differs_from_selections || pending.length > 0 ? (
        <Alert kind="warning" title="This order no longer matches what people have chosen">
          <p>
            The order says {order.estimated_qty} {order.estimated_qty === 1 ? 'lunch' : 'lunches'}; {order.current_qty} {order.current_qty === 1 ? 'is' : 'are'} chosen now.
            {pending.length > 0 ? ` ${pending.length} ${pending.length === 1 ? 'change is' : 'changes are'} waiting for you to review (net ${order.pending_adjustment_net > 0 ? '+' : ''}${order.pending_adjustment_net}).` : ''}
            {' '}The order itself is never changed automatically.
          </p>
        </Alert>
      ) : null}

      <section aria-labelledby="fig-h" className="card card-top p-5">
        <SectionTitle id="fig-h" icon="chart" className="mb-3">Estimated and actual</SectionTitle>
        <div role="region" aria-label="Quantities and cost" tabIndex={0} className="relative overflow-x-auto">
          <table className="w-full min-w-[28rem] border-collapse text-left">
            <caption className="sr-only">Estimated and actual lunches and cost</caption>
            <thead className="bg-fern-100">
              <tr>
                <th scope="col" className="px-4 py-2"><span className="sr-only">Figure</span></th>
                <th scope="col" className="px-4 py-2">Lunches</th>
                <th scope="col" className="px-4 py-2">Price each</th>
                <th scope="col" className="px-4 py-2">Cost</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-fern-300">
                <th scope="row" className="px-4 py-2 font-semibold">Estimated (when the order was made)</th>
                <td className="px-4 py-2">{order.estimated_qty}</td>
                <td className="px-4 py-2">{money(order.unit_price)}</td>
                <td className="px-4 py-2">{money(order.estimated_total)}</td>
              </tr>
              <tr className="border-t border-fern-300">
                <th scope="row" className="px-4 py-2 font-semibold">Actual (delivered)</th>
                <td className="px-4 py-2">{order.actual_qty === null ? 'Not recorded' : order.actual_qty}</td>
                <td className="px-4 py-2">{money(order.unit_price)}</td>
                <td className="px-4 py-2">{order.actual_total === null ? '-' : money(order.actual_total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex flex-wrap gap-3 print:hidden">
        {forward.map((s) => (
          <Button key={s} onClick={() => { setDialogError(null); setDialog({ kind: 'status', to: s }); }}>{ACTION_LABEL[s]}</Button>
        ))}
        {order.can_recount ? <Button variant="secondary" onClick={() => void recount()} loading={busy}>Recount from current choices</Button> : null}
        {order.can_set_actual ? <Button variant="secondary" onClick={() => { setActual(order.actual_qty === null ? '' : String(order.actual_qty)); setActualError(null); setDialogError(null); setDialog({ kind: 'actual' }); }}>Record actual quantity</Button> : null}
        {canCancel ? <Button variant="danger" onClick={() => { setDialogError(null); setDialog({ kind: 'status', to: 'cancelled' }); }}>Cancel this order</Button> : null}
      </div>

      <section aria-labelledby="sum-h" className="flex flex-col gap-3 card card-top p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionTitle id="sum-h" icon="orders">Summary for the restaurant</SectionTitle>
          <div className="flex gap-3 print:hidden">
            <Button variant="secondary" onClick={() => void copy()}>Copy summary</Button>
            <Button variant="secondary" onClick={() => window.print()}>Print</Button>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">{copied ? 'Summary copied.' : ''}</p>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Lunch day</dt><dd>{formatDay(order.order_date)}</dd>
          <dt className="font-semibold">Restaurant</dt><dd>{order.restaurant.name}</dd>
          {order.restaurant.contact_person || order.restaurant.phone ? (
            <><dt className="font-semibold">Contact</dt><dd>{[order.restaurant.contact_person, order.restaurant.phone].filter(Boolean).join(', ')}</dd></>
          ) : null}
          {order.restaurant.address ? <><dt className="font-semibold">Address</dt><dd>{order.restaurant.address}</dd></> : null}
          <dt className="font-semibold">Total lunches</dt><dd className="font-bold">{order.estimated_qty}</dd>
          {order.notes ? <><dt className="font-semibold">Note</dt><dd>{order.notes}</dd></> : null}
        </dl>
        <table className="w-full max-w-md border-collapse text-left">
          <caption className="mb-1 text-left font-semibold">Lunches by department</caption>
          <thead className="bg-fern-100">
            <tr>
              <th scope="col" className="px-3 py-2">Department</th>
              <th scope="col" className="px-3 py-2">Lunches</th>
            </tr>
          </thead>
          <tbody>
            {order.departments.map((d) => (
              <tr key={d.department} className="border-t border-fern-300">
                <th scope="row" className="px-3 py-2 font-normal">{d.department}</th>
                <td className="px-3 py-2">{d.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <details className="print:open">
          <summary className="min-h-9 cursor-pointer py-1.5 font-semibold">Names of the {order.employees.length} people who chose a lunch now</summary>
          <ul className="columns-1 gap-8 sm:columns-2">
            {order.employees.map((e, i) => (
              <li key={`${e.employee_code}-${i}`}>{e.name} <span className="text-sm text-fern-700">({e.employee_code}{e.department ? `, ${e.department}` : ''})</span></li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="adj-h" className="flex flex-col gap-3 card card-top p-5 print:hidden">
        <SectionTitle id="adj-h" icon="flag">Changes after the order was placed</SectionTitle>
        {order.adjustments.length === 0 ? (
          <p>None.</p>
        ) : (
          <div role="region" aria-label="Adjustments" tabIndex={0} className="relative overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-left">
              <caption className="sr-only">Lunches added or removed after the order was placed</caption>
              <thead className="bg-fern-100">
                <tr>
                  <th scope="col" className="px-3 py-2">Person</th>
                  <th scope="col" className="px-3 py-2">Change</th>
                  <th scope="col" className="px-3 py-2">By, when and why</th>
                  <th scope="col" className="px-3 py-2">Review</th>
                </tr>
              </thead>
              <tbody>
                {order.adjustments.map((a) => (
                  <tr key={a.id} className="border-t border-fern-300">
                    <th scope="row" className="px-3 py-2 font-semibold">{a.employee ?? 'Unknown'}</th>
                    <td className="px-3 py-2 font-semibold">{a.delta > 0 ? '+1 lunch added' : '-1 lunch removed'}</td>
                    <td className="px-3 py-2 text-sm">
                      {a.changed_by ?? 'System'}, {formatStamp(a.at, order.timezone)}
                      {a.reason ? <span className="block">{a.reason}</span> : null}
                    </td>
                    <td className="px-3 py-2">
                      {a.resolved ? (
                        <span className="text-sm font-semibold text-fern-900"><span aria-hidden="true">✓</span> Reviewed</span>
                      ) : (
                        <Button variant="secondary" onClick={() => void resolve(a.id)} loading={busy}>Mark reviewed{' '}<span className="sr-only">for {a.employee}</span></Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="hist-h" className="flex flex-col gap-2 card card-top p-5 print:hidden">
        <SectionTitle id="hist-h" icon="audit">History</SectionTitle>
        <ol className="flex flex-col gap-2">
          {order.history.map((h, i) => (
            <li key={i}>
              <span className="font-semibold">{h.from ? `${STATUS_LABEL[h.from]} to ${STATUS_LABEL[h.to]}` : `Made as ${STATUS_LABEL[h.to].toLowerCase()}`}</span>
              <span className="block text-sm text-fern-700">{h.actor ?? 'System'}, {formatStamp(h.at, order.timezone)}{h.note ? ` · ${h.note}` : ''}</span>
            </li>
          ))}
        </ol>
      </section>

      <ConfirmDialog
        open={Boolean(statusDialog)}
        title={statusDialog?.to === 'cancelled' ? 'Cancel this order?' : statusDialog ? ACTION_LABEL[statusDialog.to] + '?' : ''}
        confirmLabel={statusDialog?.to === 'cancelled' ? 'Cancel the order' : 'Yes, continue'}
        danger={statusDialog?.to === 'cancelled'}
        withReason
        reasonRequired={statusDialog?.to === 'cancelled'}
        busy={busy}
        error={statusDialog ? dialogError : null}
        onConfirm={(note) => void changeStatus(statusDialog!.to, note)}
        onClose={() => setDialog(null)}
      >
        <p>
          {statusDialog?.to === 'cancelled'
            ? 'A cancelled order is kept for history and cannot be reopened. You can make a new order for the same day afterwards.'
            : `The order will move from ${STATUS_LABEL[order.status].toLowerCase()} to ${statusDialog ? STATUS_LABEL[statusDialog.to].toLowerCase() : ''}. This is recorded in the history.`}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog?.kind === 'actual'}
        title="Record the actual quantity"
        confirmLabel="Save"
        busy={busy}
        error={dialog?.kind === 'actual' ? dialogError : null}
        onConfirm={saveActual}
        onClose={() => setDialog(null)}
      >
        <TextField name="actual_qty" label="Lunches actually delivered" inputMode="numeric" required hint={`The estimate was ${order.estimated_qty}. The estimate is kept as it is.`} value={actual} onChange={(e) => setActual(e.target.value)} error={actualError ?? undefined} />
      </ConfirmDialog>
    </div>
  );
}
