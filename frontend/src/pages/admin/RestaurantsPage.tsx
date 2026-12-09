import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert, Button, EmptyState, LoadingState, PageHeading, SelectField, TextAreaField, TextField } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../../lib/hooks';
import { formatDay } from '../../lib/meals';
import { formatMoney, type PriceRow, type Restaurant } from '../../lib/orders';

type Dialog =
  | { kind: 'form'; restaurant: Restaurant | null } // null = add
  | { kind: 'prices'; restaurant: Restaurant | null } // null = the default price for all restaurants
  | null;

const EMPTY = { name: '', contact_person: '', phone: '', address: '', notes: '', status: 'active', is_default: false };

/** Restaurants and the lunch price history. Restaurants are never deleted (orders point at them): they are deactivated. */
export default function RestaurantsPage() {
  usePageTitle('Restaurants and prices');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [rows, setRows] = useState<Restaurant[]>([]);
  const [currency, setCurrency] = useState('BDT');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [form, setForm] = useState(EMPTY);
  const [prices, setPrices] = useState<PriceRow[]>([]);
  const [priceValue, setPriceValue] = useState('');
  const [priceFrom, setPriceFrom] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<Restaurant[]>('/admin/restaurants');
      setRows(res.data);
      setCurrency((res.meta as { currency?: string } | undefined)?.currency ?? 'BDT');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadPrices = useCallback(async (restaurantId: number | null) => {
    try {
      setPrices((await api.get<PriceRow[]>(`/admin/prices${restaurantId ? `?restaurant_id=${restaurantId}` : ''}`)).data);
    } catch (e) {
      setDialogError(describeError(e));
    }
  }, []);

  function open(next: Dialog) {
    setFieldErrors({});
    setDialogError(null);
    if (next?.kind === 'form') {
      const r = next.restaurant;
      setForm(r ? { name: r.name, contact_person: r.contact_person ?? '', phone: r.phone ?? '', address: r.address ?? '', notes: r.notes ?? '', status: r.status, is_default: r.is_default } : EMPTY);
    }
    if (next?.kind === 'prices') {
      setPrices([]);
      setPriceValue('');
      setPriceFrom('');
      void loadPrices(next.restaurant?.id ?? null);
    }
    setDialog(next);
  }

  async function submit() {
    if (!dialog) return;
    setBusy(true);
    setDialogError(null);
    setFieldErrors({});
    try {
      if (dialog.kind === 'form') {
        if (!form.name.trim()) {
          setFieldErrors({ name: 'Enter the restaurant name.' });
          return;
        }
        const body = {
          name: form.name.trim(), contact_person: form.contact_person.trim() || null, phone: form.phone.trim() || null,
          address: form.address.trim() || null, notes: form.notes.trim() || null,
        };
        if (dialog.restaurant) {
          await api.put(`/admin/restaurants/${dialog.restaurant.id}`, { ...body, status: form.status, is_default: form.is_default });
          setMessage(`${body.name} was updated.`);
        } else {
          await api.post('/admin/restaurants', { ...body, is_default: form.is_default });
          setMessage(`${body.name} was added.`);
        }
        setDialog(null);
        setBusy(false);
        await load();
      } else {
        const errs: Record<string, string> = {};
        if (!/^\d+(\.\d{1,2})?$/.test(priceValue.trim())) errs.unit_price = 'Enter the price per lunch, for example 120 or 120.50.';
        if (!priceFrom) errs.effective_from = 'Choose the date the price starts.';
        if (Object.keys(errs).length) {
          setFieldErrors(errs);
          return;
        }
        await api.post('/admin/prices', { restaurant_id: dialog.restaurant?.id ?? null, unit_price: Number(priceValue), effective_from: priceFrom });
        setMessage(`New price saved: ${formatMoney(Number(priceValue), currency)} from ${formatDay(priceFrom)}.`);
        setPriceValue('');
        setPriceFrom('');
        setBusy(false);
        await Promise.all([loadPrices(dialog.restaurant?.id ?? null), load()]);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'validation_failed') setFieldErrors(firstErrors(e.details));
      else setDialogError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const f = dialog?.kind === 'form' ? dialog : null;
  const p = dialog?.kind === 'prices' ? dialog : null;
  const set = (k: keyof typeof EMPTY, v: string | boolean) => setForm((s) => ({ ...s, [k]: v }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading headingRef={heading} info="A restaurant with its own price uses it; otherwise the default price applies. Orders keep the price they were made with, so a new price never changes an order that already exists. Restaurants are never deleted: deactivate one to stop using it.">Restaurants and prices</PageHeading>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => open({ kind: 'prices', restaurant: null })}>Default price for all restaurants</Button>
          <Button onClick={() => open({ kind: 'form', restaurant: null })}>Add restaurant</Button>
        </div>
      </div>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading && rows.length === 0 ? (
        <LoadingState label="Loading restaurants..." />
      ) : !error && rows.length === 0 ? (
        <EmptyState title="No restaurants yet">Add the first one with the button above. It becomes the default restaurant.</EmptyState>
      ) : !error ? (
        <div role="region" aria-label="Restaurant list" tabIndex={0} className="relative overflow-x-auto card">
          <table className="w-full min-w-[48rem] border-collapse text-left">
            <caption className="sr-only">Restaurants, {rows.length} in total</caption>
            <thead className="bg-fern-100">
              <tr>
                <th scope="col" className="px-4 py-3">Restaurant</th>
                <th scope="col" className="px-4 py-3">Contact</th>
                <th scope="col" className="px-4 py-3">Price per lunch today</th>
                <th scope="col" className="px-4 py-3">Orders</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-fern-300">
                  <th scope="row" className="px-4 py-3 font-semibold">
                    {r.name}
                    {r.is_default ? <span className="ml-2 rounded-full border border-fern-700 bg-fern-100 px-2 py-0.5 text-xs font-semibold text-fern-900">Default</span> : null}
                  </th>
                  <td className="px-4 py-3">{[r.contact_person, r.phone].filter(Boolean).join(', ') || '-'}</td>
                  <td className="px-4 py-3">
                    {formatMoney(r.current_price, currency)}
                    {r.price_source === 'global' ? <span className="block text-xs text-fern-700">default price</span> : null}
                  </td>
                  <td className="px-4 py-3">{r.orders_count}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-semibold ${r.status === 'active' ? 'border-fern-700 bg-fern-100 text-fern-900' : 'border-neutral-700 bg-neutral-100 text-neutral-700'}`}>
                      <span aria-hidden="true">{r.status === 'active' ? '✓' : '⊖'}</span>
                      {r.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => open({ kind: 'form', restaurant: r })}>Edit{' '}<span className="sr-only">{r.name}</span></Button>
                      <Button variant="secondary" onClick={() => open({ kind: 'prices', restaurant: r })}>Prices{' '}<span className="sr-only">of {r.name}</span></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(f)}
        title={f?.restaurant ? 'Edit restaurant' : 'Add restaurant'}
        confirmLabel="Save"
        busy={busy}
        error={dialogError}
        onConfirm={() => void submit()}
        onClose={() => setDialog(null)}
      >
        <div className="flex flex-col gap-3">
          <TextField name="name" label="Name" required value={form.name} onChange={(e) => set('name', e.target.value)} error={fieldErrors.name} />
          <TextField name="contact_person" label="Contact person (optional)" value={form.contact_person} onChange={(e) => set('contact_person', e.target.value)} error={fieldErrors.contact_person} />
          <TextField name="phone" label="Phone (optional)" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} error={fieldErrors.phone} />
          <TextField name="address" label="Address (optional)" value={form.address} onChange={(e) => set('address', e.target.value)} error={fieldErrors.address} />
          <TextAreaField name="notes" label="Notes (optional)" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} error={fieldErrors.notes} />
          {f?.restaurant ? (
            <SelectField name="status" label="Status" value={form.status} onChange={(e) => set('status', e.target.value)} error={fieldErrors.status}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </SelectField>
          ) : null}
          <label className="flex min-h-9 items-center gap-3">
            <input type="checkbox" className="size-5 accent-fern-700" checked={form.is_default} onChange={(e) => set('is_default', e.target.checked)} />
            <span>Use as the default restaurant</span>
          </label>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(p)}
        title={p?.restaurant ? `Prices of ${p.restaurant.name}` : 'Default price for all restaurants'}
        confirmLabel="Add price"
        busy={busy}
        error={dialogError}
        onConfirm={() => void submit()}
        onClose={() => setDialog(null)}
      >
        <div className="flex flex-col gap-4">
          {prices.length === 0 ? (
            <p>No price has been set yet.</p>
          ) : (
            <div role="region" aria-label="Price history" tabIndex={0} className="relative max-h-56 overflow-auto rounded-lg border border-fern-300">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Price history, newest first</caption>
                <thead className="bg-fern-100">
                  <tr>
                    <th scope="col" className="px-3 py-2">Price per lunch</th>
                    <th scope="col" className="px-3 py-2">From</th>
                    <th scope="col" className="px-3 py-2">To</th>
                  </tr>
                </thead>
                <tbody>
                  {prices.map((x) => (
                    <tr key={x.id} className="border-t border-fern-300">
                      <th scope="row" className="px-3 py-2 font-semibold">{formatMoney(x.unit_price, currency)}</th>
                      <td className="px-3 py-2">{formatDay(x.effective_from)}</td>
                      <td className="px-3 py-2">{x.effective_to ? formatDay(x.effective_to) : 'Until changed'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-semibold">Add a new price</legend>
            <TextField name="unit_price" label={`Price per lunch (${currency})`} inputMode="decimal" required value={priceValue} onChange={(e) => setPriceValue(e.target.value)} error={fieldErrors.unit_price} />
            <TextField name="effective_from" label="Starts on" type="date" required hint="The previous price ends the day before." value={priceFrom} onChange={(e) => setPriceFrom(e.target.value)} error={fieldErrors.effective_from} />
          </fieldset>
        </div>
      </ConfirmDialog>
    </div>
  );
}
