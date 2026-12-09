/** Types and helpers for restaurants, prices and orders. Money is shown with the currency code the Admin chose in Settings. */

export type OrderStatus = 'prepared' | 'placed' | 'confirmed' | 'delivered' | 'cancelled';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  prepared: 'Prepared',
  placed: 'Placed',
  confirmed: 'Confirmed',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** What each status means, in words (used under the badge so colour is never the only cue). */
export const STATUS_HELP: Record<OrderStatus, string> = {
  prepared: 'Counted from the selections, not yet sent to the restaurant.',
  placed: 'Sent to the restaurant.',
  confirmed: 'The restaurant has confirmed it.',
  delivered: 'The lunches arrived.',
  cancelled: 'Cancelled. Kept for history.',
};

export interface Restaurant {
  id: number;
  name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: 'active' | 'inactive';
  is_default: boolean;
  current_price: number | null;
  price_source: 'restaurant' | 'global' | null;
  orders_count: number;
}

export interface PriceRow {
  id: number;
  restaurant_id: number | null;
  unit_price: number;
  effective_from: string;
  effective_to: string | null;
  created_by: string | null;
}

export interface OrderSummary {
  id: number;
  order_date: string;
  version: number;
  status: OrderStatus;
  restaurant: { id: number; name: string };
  estimated_qty: number;
  unit_price: number;
  estimated_total: number;
  actual_qty: number | null;
  actual_total: number | null;
  pending_adjustments: number;
}

export interface OrderAdjustment {
  id: number;
  delta: number;
  meal_date: string;
  employee: string | null;
  changed_by: string | null;
  reason: string | null;
  resolved: boolean;
  at: string;
}

export interface OrderDetail extends OrderSummary {
  notes: string | null;
  restaurant: { id: number; name: string; contact_person: string | null; phone: string | null; address: string | null };
  created_at: string;
  placed_at: string | null;
  confirmed_at: string | null;
  delivered_at: string | null;
  timezone: string;
  currency: string;
  current_qty: number;
  differs_from_selections: boolean;
  pending_adjustment_net: number;
  next_statuses: OrderStatus[];
  can_recount: boolean;
  can_set_actual: boolean;
  departments: { department: string; quantity: number }[];
  employees: { name: string; employee_code: string; department: string | null }[];
  history: { from: OrderStatus | null; to: OrderStatus; note: string | null; actor: string | null; at: string }[];
  adjustments: OrderAdjustment[];
  recounted?: boolean;
}

export interface OrderOptions {
  today: string;
  timezone: string;
  currency: string;
  require_cutoff_passed: boolean;
  restaurants: { id: number; name: string; is_default: boolean }[];
}

export interface OrderPreview {
  date: string;
  restaurant_id: number;
  quantity: number;
  unit_price: number | null;
  price_source: 'restaurant' | 'global' | null;
  estimated_total: number | null;
  cutoff_at: string;
  cutoff_reached: boolean;
  existing_order_id: number | null;
  blockers: { code: string; message: string }[];
}

export function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined) return '-';
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`; // an unknown code must never break the page
  }
}

/** "3 Dec, 8:00 am" for an instant, in the office timezone. */
export function formatStamp(iso: string | null, timeZone: string): string {
  if (!iso) return '-';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(new Date(iso));
}
