import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Pagination } from '../components/Pagination';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextField, InfoButton, SectionTitle } from '../components/ui';
import { api, ApiError, type Meta } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { formatClock, formatDay } from '../lib/meals';
import { formatMoney, STATUS_HELP, STATUS_LABEL, type OrderOptions, type OrderPreview, type OrderStatus, type OrderSummary } from '../lib/orders';

const STATUSES: OrderStatus[] = ['prepared', 'placed', 'confirmed', 'delivered', 'cancelled'];

export function StatusPill({ status }: { status: OrderStatus }) {
  const style =
    status === 'cancelled'
      ? 'border-neutral-700 bg-neutral-100 text-neutral-700'
      : status === 'delivered'
        ? 'border-fern-900 bg-fern-900 text-white'
        : 'border-fern-700 bg-fern-100 text-fern-900';
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-semibold ${style}`}>{STATUS_LABEL[status]}</span>;
}

/** Restaurant orders: generate one from the lunches people chose, and follow every order through its steps. */
export default function OrdersPage() {
  usePageTitle('Restaurant orders');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const restaurantFilter = params.get('restaurant_id') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const page = Number(params.get('page') ?? '1') || 1;

  const [options, setOptions] = useState<OrderOptions | null>(null);
  const [rows, setRows] = useState<OrderSummary[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [date, setDate] = useState('');
  const [restaurantId, setRestaurantId] = useState('');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  useEffect(() => {
    api.get<OrderOptions>('/orders/options').then((r) => {
      setOptions(r.data);
      setDate((d) => d || r.data.today);
      setRestaurantId((id) => id || String(r.data.restaurants.find((x) => x.is_default)?.id ?? r.data.restaurants[0]?.id ?? ''));
    }).catch((e) => setError(describeError(e)));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (restaurantFilter) q.set('restaurant_id', restaurantFilter);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    q.set('page', String(page));
    try {
      const res = await api.get<OrderSummary[]>(`/orders?${q.toString()}`);
      setRows(res.data);
      setMeta(res.meta ?? null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [status, restaurantFilter, from, to, page]);

  useEffect(() => {
    void load();
  }, [load]);

  // what generating would do, shown before anything is created
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    if (!date || !restaurantId) return;
    let cancelled = false;
    api.get<OrderPreview>(`/orders/preview?date=${date}&restaurant_id=${restaurantId}`)
      .then((r) => !cancelled && setPreview(r.data))
      .catch((e) => !cancelled && setPreviewError(describeError(e)));
    return () => {
      cancelled = true;
    };
  }, [date, restaurantId]);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  };

  async function generate() {
    setGenerating(true);
    setGenerateError(null);
    try {
      const res = await api.post<{ id: number }>('/orders', { order_date: date, restaurant_id: Number(restaurantId), notes: notes.trim() || null });
      navigate(`/orders/${res.data.id}`);
    } catch (e) {
      setGenerateError(e instanceof ApiError ? e.message : describeError(e));
    } finally {
      setGenerating(false);
    }
  }

  const currency = options?.currency ?? 'BDT';
  const blocked = !preview || preview.blockers.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading} info={<>An order is made from the lunches people have chosen for one day. Only chosen lunches are counted. Later changes never rewrite an order that was already placed: they are listed for you to review.</>}>Restaurant orders</PageHeading>

      <section aria-labelledby="gen-h" className="flex flex-col gap-4 card card-top p-5">
        <SectionTitle id="gen-h" icon="orders">Make an order</SectionTitle>
        {options && options.restaurants.length === 0 ? (
          <Alert kind="info">There is no active restaurant yet. An Admin must add one under Restaurants and prices.</Alert>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField name="order_date" label="Lunch date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <SelectField name="restaurant_id" label="Restaurant" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}>
                {(options?.restaurants ?? []).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}{r.is_default ? ' (default)' : ''}</option>
                ))}
              </SelectField>
              <TextField name="notes" label="Note for the restaurant (optional)" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <div aria-live="polite" className="flex flex-col gap-2">
              {previewError ? <Alert kind="error">{previewError}</Alert> : null}
              {preview ? (
                <>
                  <p className="font-semibold">
                    {preview.quantity} {preview.quantity === 1 ? 'lunch' : 'lunches'} chosen for {formatDay(preview.date)}
                    {preview.unit_price !== null ? `, at ${formatMoney(preview.unit_price, currency)} each = ${formatMoney(preview.estimated_total, currency)}` : ''}
                  </p>
                  <p className="text-sm text-fern-700">
                    Choices {preview.cutoff_reached ? 'closed' : 'close'} at {formatClock(preview.cutoff_at, options?.timezone ?? 'Asia/Dhaka')}.
                  </p>
                  {preview.blockers.length > 0 ? (
                    <Alert kind="info" live={false}>
                      <p className="font-semibold">An order cannot be made yet:</p>
                      <ul className="list-disc pl-5">
                        {preview.blockers.map((b) => (
                          <li key={b.code}>
                            {b.message}
                            {b.code === 'order_exists' && preview.existing_order_id ? (
                              <>{' '}<Link className="font-semibold underline" to={`/orders/${preview.existing_order_id}`}>Open that order</Link></>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </Alert>
                  ) : null}
                </>
              ) : null}
            </div>

            {generateError ? <Alert kind="error">{generateError}</Alert> : null}
            <div>
              <Button onClick={() => void generate()} loading={generating} disabled={blocked}>Make the order</Button>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="list-h" className="flex flex-col gap-4">
        <SectionTitle id="list-h" icon="sheet">All orders</SectionTitle>
        <div role="group" aria-label="Filters" className="grid gap-3 card card-top p-4 sm:grid-cols-4">
          <SelectField name="status" label="Status" value={status} onChange={(e) => update({ status: e.target.value || null })}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </SelectField>
          <SelectField name="restaurant_filter" label="Restaurant" value={restaurantFilter} onChange={(e) => update({ restaurant_id: e.target.value || null })}>
            <option value="">All restaurants</option>
            {(options?.restaurants ?? []).map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </SelectField>
          <TextField name="from" label="From" type="date" value={from} onChange={(e) => update({ from: e.target.value || null })} />
          <TextField name="to" label="To" type="date" value={to} onChange={(e) => update({ to: e.target.value || null })} />
        </div>

        {error ? (
          <Alert kind="error">
            {error}{' '}
            <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
          </Alert>
        ) : null}

        {loading && rows.length === 0 ? (
          <LoadingState label="Loading orders..." />
        ) : !error && rows.length === 0 ? (
          <EmptyState title="No orders found">Change the filters, or make the first order above.</EmptyState>
        ) : !error ? (
          <div role="region" aria-label="Order list" tabIndex={0} className="relative overflow-x-auto card">
            <table className="w-full min-w-[48rem] border-collapse text-left">
              <caption className="sr-only">Restaurant orders, newest day first</caption>
              <thead className="bg-fern-100">
                <tr>
                  <th scope="col" className="px-4 py-3">Day</th>
                  <th scope="col" className="px-4 py-3">Restaurant</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3">Lunches</th>
                  <th scope="col" className="px-4 py-3">Estimated</th>
                  <th scope="col" className="px-4 py-3">Actual</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id} className="border-t border-fern-300">
                    <th scope="row" className="px-4 py-3 font-semibold">
                      <Link className="text-fern-700 underline" to={`/orders/${o.id}`}>{formatDay(o.order_date)}</Link>
                      {o.version > 1 ? <span className="block text-xs font-normal text-fern-700">version {o.version}</span> : null}
                    </th>
                    <td className="px-4 py-3">{o.restaurant.name}</td>
                    <td className="px-4 py-3">
                      <StatusPill status={o.status} />
                      {o.pending_adjustments > 0 ? (
                        <span className="mt-1 block text-sm font-semibold text-danger-700">
                          {o.pending_adjustments} {o.pending_adjustments === 1 ? 'change' : 'changes'} to review
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">{o.estimated_qty}</td>
                    <td className="px-4 py-3">{formatMoney(o.estimated_total, currency)}</td>
                    <td className="px-4 py-3">{o.actual_qty === null ? 'Not recorded' : `${o.actual_qty} (${formatMoney(o.actual_total, currency)})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {meta ? <Pagination meta={meta} onPage={(n) => update({ page: String(n) })} /> : null}
        <InfoButton label="What do the statuses mean?">{STATUSES.map((s) => `${STATUS_LABEL[s]}: ${STATUS_HELP[s]}`).join(' ')}</InfoButton>
      </section>
    </div>
  );
}
