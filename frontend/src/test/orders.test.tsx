import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderDetail, OrderOptions, OrderPreview, OrderSummary, PriceRow, Restaurant } from '../lib/orders';
import { expectNoViolations, fail, makeUser, mockBackend, ok, renderApp } from './utils';

const asManager = () => ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: ['meal.view_own', 'meal.view_all', 'order.manage'] }));
const asAdmin = () => ok(makeUser({ id: 99, name: 'Admin Person', role: { id: 1, name: 'admin', label: 'Admin' }, permissions: ['order.manage', 'restaurant.manage', 'settings.manage'] }));

const OPTIONS: OrderOptions = {
  today: '2026-11-30', timezone: 'Asia/Dhaka', currency: 'BDT', require_cutoff_passed: true,
  restaurants: [{ id: 1, name: 'Green Kitchen', is_default: true }, { id: 2, name: 'Blue Spoon', is_default: false }],
};

const PREVIEW: OrderPreview = {
  date: '2026-11-30', restaurant_id: 1, quantity: 42, unit_price: 100, price_source: 'global', estimated_total: 4200,
  cutoff_at: '2026-11-30T04:30:00+00:00', cutoff_reached: true, existing_order_id: null, blockers: [],
};

const SUMMARY = (over: Partial<OrderSummary> = {}): OrderSummary => ({
  id: 7, order_date: '2026-11-30', version: 1, status: 'prepared', restaurant: { id: 1, name: 'Green Kitchen' },
  estimated_qty: 42, unit_price: 100, estimated_total: 4200, actual_qty: null, actual_total: null, pending_adjustments: 0, ...over,
});

const DETAIL = (over: Partial<OrderDetail> = {}): OrderDetail => ({
  ...SUMMARY(),
  notes: 'by 12:30 please',
  restaurant: { id: 1, name: 'Green Kitchen', contact_person: 'Rafi', phone: '01711111111', address: 'Road 5' },
  created_at: '2026-11-30T05:00:00+00:00', placed_at: null, confirmed_at: null, delivered_at: null,
  timezone: 'Asia/Dhaka', currency: 'BDT', current_qty: 42, differs_from_selections: false, pending_adjustment_net: 0,
  next_statuses: ['placed', 'cancelled'], can_recount: true, can_set_actual: false,
  departments: [{ department: 'Finance', quantity: 30 }, { department: 'HR', quantity: 12 }],
  employees: [{ name: 'Anika Rahman', employee_code: 'EMP-11', department: 'Finance' }],
  history: [{ from: null, to: 'prepared', note: null, actor: 'Mina Manager', at: '2026-11-30T05:00:00+00:00' }],
  adjustments: [],
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe('Restaurant orders list and generate', () => {
  const backend = (extra = {}) =>
    mockBackend({
      'GET /api/v1/auth/me': asManager(),
      'GET /api/v1/orders/options': ok(OPTIONS),
      'GET /api/v1/orders/preview': ok(PREVIEW),
      'GET /api/v1/orders': ok([SUMMARY(), SUMMARY({ id: 6, order_date: '2026-11-27', status: 'delivered', actual_qty: 40, actual_total: 4000 }), SUMMARY({ id: 5, order_date: '2026-11-26', status: 'placed', pending_adjustments: 2 })], { page: 1, per_page: 20, total: 3, last_page: 1 }),
      ...extra,
    });

  it('lists orders with status in words, actual quantity and changes to review', async () => {
    backend();
    renderApp('/orders');

    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(within(rows[2]).getByText('Delivered')).toBeInTheDocument();
    expect(within(rows[2]).getByText(/40/)).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not recorded')).toBeInTheDocument();
    expect(within(rows[3]).getByText('2 changes to review')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('link', { name: /Monday 30 November/ })).toHaveAttribute('href', '/orders/7');
  });

  it('previews how many lunches and what it costs before anything is made', async () => {
    const b = backend();
    renderApp('/orders');

    expect(await screen.findByText(/42 lunches chosen for Monday 30 November, at .*100\.00 each = .*4,200\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Choices closed at 10:30 AM/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make the order' })).toBeEnabled();
    expect(b.find('POST', '/api/v1/orders')).toHaveLength(0);
  });

  it('says why an order cannot be made and does not let you try', async () => {
    backend({
      'GET /api/v1/orders/preview': ok({ ...PREVIEW, existing_order_id: 7, blockers: [
        { code: 'cutoff_not_reached', message: 'The cut-off for this day has not passed yet, so the number of lunches can still change.' },
        { code: 'order_exists', message: 'An order for this day and restaurant already exists. Cancel it first to generate a new version.' },
      ] }),
    });
    renderApp('/orders');

    expect(await screen.findByText('An order cannot be made yet:')).toBeInTheDocument();
    expect(screen.getByText(/cut-off for this day has not passed/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open that order' })).toHaveAttribute('href', '/orders/7');
    expect(screen.getByRole('button', { name: 'Make the order' })).toBeDisabled();
  });

  it('makes the order and opens it', async () => {
    const b = backend({
      'POST /api/v1/orders': ok(DETAIL(), undefined, 201),
      'GET /api/v1/orders/7': ok(DETAIL()),
    });
    renderApp('/orders');
    await screen.findByText(/42 lunches chosen/);

    await userEvent.type(screen.getByLabelText(/Note for the restaurant/), 'by 12:30 please');
    await userEvent.click(screen.getByRole('button', { name: 'Make the order' }));

    expect(await screen.findByRole('heading', { name: /Order for Monday 30 November/ })).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/orders')[0].body).toEqual({ order_date: '2026-11-30', restaurant_id: 1, notes: 'by 12:30 please' });
  });

  it('shows the server reason when making the order is refused', async () => {
    backend({ 'POST /api/v1/orders': fail(409, 'order_exists', 'An order for this day and restaurant already exists.') });
    renderApp('/orders');
    await screen.findByText(/42 lunches chosen/);

    await userEvent.click(screen.getByRole('button', { name: 'Make the order' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
  });

  it('filters by status through the address so the view can be shared', async () => {
    const b = backend();
    renderApp('/orders');
    await screen.findByRole('table');

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'placed');

    await waitFor(() => expect(b.find('GET', '/api/v1/orders').some((c) => c.search.includes('status=placed'))).toBe(true));
  });

  it('with no restaurant it explains what to do', async () => {
    backend({ 'GET /api/v1/orders/options': ok({ ...OPTIONS, restaurants: [] }), 'GET /api/v1/orders': ok([], { page: 1, per_page: 20, total: 0, last_page: 1 }) });
    renderApp('/orders');

    expect(await screen.findByText(/no active restaurant yet/)).toBeInTheDocument();
    expect(await screen.findByText('No orders found')).toBeInTheDocument();
  });

  it('an employee has no access', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(makeUser({ permissions: ['meal.view_own', 'meal.manage_own'] })) });
    renderApp('/orders');
    expect(await screen.findByRole('heading', { name: /do not have access/ })).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    backend();
    const { container } = renderApp('/orders');
    await screen.findByRole('table');
    await screen.findByText(/42 lunches chosen/);
    await expectNoViolations(container);
  });
});

describe('Order detail', () => {
  const backend = (order = DETAIL(), extra = {}) =>
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/orders/7': ok(order), ...extra });

  it('shows estimated and actual apart, the department summary and the history', async () => {
    backend(DETAIL({ actual_qty: 40, actual_total: 4000, status: 'delivered', next_statuses: [], can_set_actual: true, can_recount: false }));
    renderApp('/orders/7');

    const fig = await screen.findByRole('table', { name: 'Estimated and actual lunches and cost' });
    expect(within(fig).getByRole('row', { name: /Estimated/ })).toHaveTextContent('42');
    expect(within(fig).getByRole('row', { name: /Actual/ })).toHaveTextContent('40');
    expect(screen.getByRole('table', { name: 'Lunches by department' })).toHaveTextContent('Finance');
    expect(screen.getByText('Made as prepared')).toBeInTheDocument();
    expect(screen.getByText(/The lunches arrived\./)).toBeInTheDocument();
  });

  it('warns, in words, when people have changed lunches since the order and lists the changes', async () => {
    backend(DETAIL({
      status: 'placed', current_qty: 43, differs_from_selections: true, pending_adjustment_net: 1, next_statuses: ['confirmed', 'cancelled'],
      adjustments: [{ id: 3, delta: 1, meal_date: '2026-11-30', employee: 'Late Larry', changed_by: 'Mina Manager', reason: 'forgot to choose', resolved: false, at: '2026-11-30T05:30:00+00:00' }],
    }), { 'POST /api/v1/orders/7/adjustments/3/resolve': ok(DETAIL({ status: 'placed', next_statuses: ['confirmed', 'cancelled'], adjustments: [{ id: 3, delta: 1, meal_date: '2026-11-30', employee: 'Late Larry', changed_by: 'Mina Manager', reason: 'forgot to choose', resolved: true, at: '2026-11-30T05:30:00+00:00' }] })) });
    renderApp('/orders/7');

    expect(await screen.findByText('This order no longer matches what people have chosen')).toBeInTheDocument();
    expect(screen.getByText(/The order says 42 lunches; 43 are chosen now/)).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Late Larry/ });
    expect(row).toHaveTextContent('+1 lunch added');
    expect(row).toHaveTextContent('forgot to choose');

    await userEvent.click(within(row).getByRole('button', { name: /Mark reviewed/ }));
    expect(await screen.findByText('Marked as reviewed.')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Late Larry/ })).getByText(/Reviewed/)).toBeInTheDocument();
  });

  it('moves the order to the next step after a confirmation', async () => {
    const b = backend(DETAIL(), { 'POST /api/v1/orders/7/status': ok(DETAIL({ status: 'placed', next_statuses: ['confirmed', 'cancelled'], can_recount: false })) });
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Mark as placed with the restaurant' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, continue' }));

    expect(await screen.findByText('The order is now placed.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/orders/7/status')[0].body).toEqual({ to: 'placed', note: null });
    expect(screen.queryByRole('button', { name: 'Mark as placed with the restaurant' })).not.toBeInTheDocument();
  });

  it('cancelling needs a reason', async () => {
    const b = backend(DETAIL(), { 'POST /api/v1/orders/7/status': ok(DETAIL({ status: 'cancelled', next_statuses: [] })) });
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel this order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this order?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel the order' }));
    expect(await within(dialog).findByText('Enter a reason.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/orders/7/status')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'restaurant closed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel the order' }));

    await waitFor(() => expect(b.find('POST', '/api/v1/orders/7/status')).toHaveLength(1));
    expect(b.find('POST', '/api/v1/orders/7/status')[0].body).toEqual({ to: 'cancelled', note: 'restaurant closed' });
  });

  it('shows the server message when a step is refused', async () => {
    backend(DETAIL(), { 'POST /api/v1/orders/7/status': fail(409, 'order_changed', 'Someone else just changed this order. Reload it and try again.') });
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Mark as placed with the restaurant' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, continue' }));

    expect(await screen.findByText(/Someone else just changed this order/)).toBeInTheDocument();
  });

  it('records the actual quantity and checks the number first', async () => {
    const placed = DETAIL({ status: 'placed', next_statuses: ['confirmed', 'cancelled'], can_set_actual: true, can_recount: false });
    const b = backend(placed, { 'PUT /api/v1/orders/7/actual': ok({ ...placed, actual_qty: 40, actual_total: 4000 }) });
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Record actual quantity' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Lunches actually delivered/), 'abc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/Enter the number of lunches/)).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/orders/7/actual')).toHaveLength(0);

    await userEvent.clear(within(dialog).getByLabelText(/Lunches actually delivered/));
    await userEvent.type(within(dialog).getByLabelText(/Lunches actually delivered/), '40');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Actual quantity saved: 40.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/orders/7/actual')[0].body).toEqual({ actual_qty: 40 });
  });

  it('recounts a prepared order from the current choices', async () => {
    backend(DETAIL({ current_qty: 44, differs_from_selections: true }), { 'POST /api/v1/orders/7/recount': ok(DETAIL({ estimated_qty: 44, estimated_total: 4400, recounted: true })) });
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Recount from current choices' }));

    expect(await screen.findByText('Recounted: 44 lunches now.')).toBeInTheDocument();
  });

  it('copies a plain summary for the restaurant', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    backend();
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Copy summary' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain('Lunch order for Monday 30 November');
    expect(text).toContain('Restaurant: Green Kitchen');
    expect(text).toContain('Total lunches: 42');
    expect(text).toContain('- Finance: 30');
    expect(await screen.findByText('Summary copied. Paste it into your message to the restaurant.')).toBeInTheDocument();
  });

  it('prints through the browser', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    backend();
    renderApp('/orders/7');

    await userEvent.click(await screen.findByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('shows an error with a way back when the order does not exist', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager(), 'GET /api/v1/orders/7': fail(404, 'not_found', 'That order does not exist.') });
    renderApp('/orders/7');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to all orders' })).toHaveAttribute('href', '/orders');
  });

  it('has no accessibility violations', async () => {
    backend(DETAIL({ status: 'placed', current_qty: 43, differs_from_selections: true, pending_adjustment_net: 1, adjustments: [{ id: 3, delta: 1, meal_date: '2026-11-30', employee: 'Late Larry', changed_by: 'Mina Manager', reason: null, resolved: false, at: '2026-11-30T05:30:00+00:00' }] }));
    const { container } = renderApp('/orders/7');
    await screen.findByText('This order no longer matches what people have chosen');
    await expectNoViolations(container);
  });
});

describe('Restaurants and prices', () => {
  const R = (over: Partial<Restaurant> = {}): Restaurant => ({
    id: 1, name: 'Green Kitchen', contact_person: 'Rafi', phone: '01711111111', address: null, notes: null, status: 'active',
    is_default: true, current_price: 100, price_source: 'global', orders_count: 3, ...over,
  });
  const PRICES: PriceRow[] = [
    { id: 2, restaurant_id: 1, unit_price: 120, effective_from: '2026-12-01', effective_to: null, created_by: 'Admin Person' },
    { id: 1, restaurant_id: 1, unit_price: 100, effective_from: '2026-01-01', effective_to: '2026-11-30', created_by: 'Admin Person' },
  ];
  const backend = (extra = {}) =>
    mockBackend({
      'GET /api/v1/auth/me': asAdmin(),
      'GET /api/v1/admin/restaurants': ok([R(), R({ id: 2, name: 'Blue Spoon', is_default: false, status: 'inactive', current_price: 110, price_source: 'restaurant', orders_count: 0 })], { currency: 'BDT' }),
      ...extra,
    });

  it('lists restaurants with the default, price in force and status in words', async () => {
    backend();
    renderApp('/admin/restaurants');

    const table = await screen.findByRole('table');
    const green = within(table).getByRole('row', { name: /Green Kitchen/ });
    expect(green).toHaveTextContent('Default');
    expect(green).toHaveTextContent('default price');
    expect(green).toHaveTextContent('Active');
    expect(within(table).getByRole('row', { name: /Blue Spoon/ })).toHaveTextContent('Inactive');
  });

  it('adds a restaurant', async () => {
    const b = backend({ 'POST /api/v1/admin/restaurants': ok(R({ id: 3, name: 'Red Plate' }), undefined, 201) });
    renderApp('/admin/restaurants');

    await userEvent.click(await screen.findByRole('button', { name: 'Add restaurant' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add restaurant' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter the restaurant name.')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Red Plate');
    await userEvent.type(within(dialog).getByLabelText(/Phone/), '01800000000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Red Plate was added.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/admin/restaurants')[0].body).toMatchObject({ name: 'Red Plate', phone: '01800000000', is_default: false });
  });

  it('edits a restaurant and sends its status', async () => {
    const b = backend({ 'PUT /api/v1/admin/restaurants/2': ok(R({ id: 2 })) });
    renderApp('/admin/restaurants');

    await userEvent.click(await screen.findByRole('button', { name: /Edit Blue Spoon/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit restaurant' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Status'), 'active');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Blue Spoon was updated.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/admin/restaurants/2')[0].body).toMatchObject({ status: 'active', is_default: false });
  });

  it('shows the server message when a restaurant cannot be saved', async () => {
    backend({ 'PUT /api/v1/admin/restaurants/1': fail(422, 'default_must_be_active', 'The default restaurant cannot be deactivated. Make another restaurant the default first.') });
    renderApp('/admin/restaurants');

    await userEvent.click(await screen.findByRole('button', { name: /Edit Green Kitchen/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('Status'), 'inactive');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText(/cannot be deactivated/)).toBeInTheDocument();
  });

  it('shows the price history and adds a price after checking it', async () => {
    const b = backend({
      'GET /api/v1/admin/prices': ok(PRICES, { currency: 'BDT' }),
      'POST /api/v1/admin/prices': ok({ id: 3, restaurant_id: 1, unit_price: 130, effective_from: '2027-01-01', effective_to: null }, undefined, 201),
    });
    renderApp('/admin/restaurants');

    await userEvent.click(await screen.findByRole('button', { name: /Prices of Green Kitchen/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Prices of Green Kitchen' });
    const history = await within(dialog).findByRole('table', { name: 'Price history, newest first' });
    expect(within(history).getAllByRole('row')).toHaveLength(3);
    expect(within(history).getByText('Until changed')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/Price per lunch/), '12x');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add price' }));
    expect(await within(dialog).findByText(/Enter the price per lunch/)).toBeInTheDocument();
    expect(within(dialog).getByText('Choose the date the price starts.')).toBeInTheDocument();
    expect(b.find('POST', '/api/v1/admin/prices')).toHaveLength(0);

    await userEvent.clear(within(dialog).getByLabelText(/Price per lunch/));
    await userEvent.type(within(dialog).getByLabelText(/Price per lunch/), '130');
    await userEvent.type(within(dialog).getByLabelText(/Starts on/), '2027-01-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add price' }));

    await waitFor(() => expect(b.find('POST', '/api/v1/admin/prices')).toHaveLength(1));
    expect(b.find('POST', '/api/v1/admin/prices')[0].body).toEqual({ restaurant_id: 1, unit_price: 130, effective_from: '2027-01-01' });
    expect(await screen.findByText(/New price saved/)).toBeInTheDocument();
  });

  it('the default price is for all restaurants (no restaurant id)', async () => {
    const b = backend({ 'GET /api/v1/admin/prices': ok([], { currency: 'BDT' }), 'POST /api/v1/admin/prices': ok({}, undefined, 201) });
    renderApp('/admin/restaurants');

    await userEvent.click(await screen.findByRole('button', { name: 'Default price for all restaurants' }));
    const dialog = await screen.findByRole('dialog', { name: 'Default price for all restaurants' });
    expect(await within(dialog).findByText('No price has been set yet.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Price per lunch/), '95.5');
    await userEvent.type(within(dialog).getByLabelText(/Starts on/), '2026-12-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add price' }));

    await waitFor(() => expect(b.find('POST', '/api/v1/admin/prices')).toHaveLength(1));
    expect(b.find('POST', '/api/v1/admin/prices')[0].body).toEqual({ restaurant_id: null, unit_price: 95.5, effective_from: '2026-12-01' });
  });

  it('a manager without the restaurant permission has no access', async () => {
    mockBackend({ 'GET /api/v1/auth/me': asManager() });
    renderApp('/admin/restaurants');
    expect(await screen.findByRole('heading', { name: /do not have access/ })).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    backend();
    const { container } = renderApp('/admin/restaurants');
    await screen.findByRole('table');
    await expectNoViolations(container);
  });
});
