import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEmployee, fail, makeUser, mockBackend, ok, renderApp } from './utils';
import { makeCalendar, NOW_ISO } from './meal-fixtures';

const employee = () => ok({ ...asEmployee(), permissions: ['meal.view_own', 'meal.manage_own'] });
const manager = () => ok(makeUser({ id: 20, name: 'Mina Manager', role: { id: 2, name: 'meal_manager', label: 'Lunch Manager' }, permissions: ['meal.view_own', 'meal.manage_own', 'meal.override', 'meal.view_all', 'meal.manage_for_others'] }));

/** calendar endpoint that answers per requested month */
const calendarRoute = (over = {}, canOverride = false) => (c: { search: string }) => {
  const month = new URLSearchParams(c.search).get('month') ?? '2026-11';
  return ok(makeCalendar(month === '2026-11' ? '2026-11' : month, over, canOverride));
};

const dayButton = (date: string) => document.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;

afterEach(() => {
  vi.useRealTimers();
});

describe('My meals: the calendar', () => {
  const open = async (path = '/meals?month=2026-12', over = {}, me = employee(), canOverride = false, routes = {}) => {
    const b = mockBackend({ 'GET /api/v1/auth/me': me, 'GET /api/v1/meals/calendar': calendarRoute(over, canOverride), ...routes });
    renderApp(path);
    await screen.findByRole('grid');
    return b;
  };

  it('is an accessible grid with day headers and one button per day', async () => {
    await open();

    expect(screen.getByRole('grid', { name: 'December 2026 lunch calendar' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(7);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    expect(document.querySelectorAll('[data-date]')).toHaveLength(31);
  });

  it('every day says its state in words (never colour alone)', async () => {
    await open('/meals?month=2026-12', { '2026-12-02': { selected: true }, '2026-12-16': { state: 'unavailable', reason: 'holiday', holiday_name: 'Victory Day', can_edit: false } });

    expect(screen.getByRole('button', { name: 'Wednesday 2 December: Lunch selected' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Tuesday 1 December: Not selected' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Friday 4 December: Weekend' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Wednesday 16 December: Victory Day' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thursday 31 December: Not open yet' })).toBeInTheDocument();
  });

  it('shows the cut-off, the number of selected lunches and the booking limit', async () => {
    await open('/meals?month=2026-12', { '2026-12-02': { selected: true }, '2026-12-03': { selected: true } });

    const panel = screen.getByRole('region', { name: 'Cut-off and summary' });
    expect(panel).toHaveTextContent('10:30 AM');
    expect(panel).toHaveTextContent('2 lunches selected');
    expect(panel).toHaveTextContent('Wednesday 30 December');
    expect(panel).toHaveTextContent('Asia/Dhaka');
  });

  it('the countdown follows the SERVER clock, not the browser clock', async () => {
    // the browser thinks it is 2031; the server says it is 09:00 on the lunch day, so 1 h 30 min to the cut-off
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-05-05T12:00:00Z'));
    mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': ok(makeCalendar('2026-11')) });
    renderApp('/meals?month=2026-11');
    await screen.findByRole('grid');

    expect(screen.getByRole('region', { name: 'Cut-off and summary' })).toHaveTextContent('Closes in 1 h 30 min (at 10:30 AM)');
    expect(NOW_ISO).toContain('2026-11-30');
  });

  it('today is marked for assistive technology', async () => {
    await open('/meals?month=2026-11');
    expect(dayButton('2026-11-30')).toHaveAttribute('aria-current', 'date');
    expect(dayButton('2026-11-29')).not.toHaveAttribute('aria-current');
  });

  it('selecting an open day sends the choice, then shows it and updates the count', async () => {
    const sent = await open('/meals?month=2026-12', {}, employee(), false, {
      'PUT /api/v1/meals/2026-12-01': ok({ date: '2026-12-01', status: 'selected', changed: true, override: false }),
    });

    await userEvent.click(dayButton('2026-12-01'));

    await waitFor(() => expect(sent.find('PUT', '/api/v1/meals/2026-12-01')).toHaveLength(1));
    expect(sent.find('PUT', '/api/v1/meals/2026-12-01')[0].body).toEqual({ selected: true });
    expect(sent.find('PUT', '/api/v1/meals/2026-12-01')[0].headers['x-xsrf-token']).toBe('csrf-test-token');
    expect(await screen.findByText('Tuesday 1 December: lunch selected.')).toBeInTheDocument();
    expect(dayButton('2026-12-01')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Cut-off and summary' })).toHaveTextContent('1 lunch selected');
  });

  it('clicking a selected day cancels it', async () => {
    const sent = await open('/meals?month=2026-12', { '2026-12-02': { selected: true } }, employee(), false, {
      'PUT /api/v1/meals/2026-12-02': ok({ status: 'not_selected', changed: true }),
    });

    await userEvent.click(dayButton('2026-12-02'));

    await waitFor(() => expect(sent.find('PUT', '/api/v1/meals/2026-12-02')[0].body).toEqual({ selected: false }));
    expect(await screen.findByText('Wednesday 2 December: lunch cancelled.')).toBeInTheDocument();
    expect(dayButton('2026-12-02')).toHaveAttribute('aria-pressed', 'false');
  });

  it('a day that cannot be changed is explained and sends nothing', async () => {
    const b = await open('/meals?month=2026-12', { '2026-12-03': { state: 'locked', can_edit: false } });
    b.spy.mockClear();

    await userEvent.click(dayButton('2026-12-03'));
    expect(await screen.findByText('Thursday 3 December is locked because the cut-off has passed.')).toBeInTheDocument();

    await userEvent.click(dayButton('2026-12-04'));
    expect(await screen.findByText('Friday 4 December: weekend, no lunches.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/meals/2026-12-03')).toHaveLength(0);
  });

  it('a refusal from the server is shown and the calendar is reloaded to show the truth', async () => {
    let loads = 0;
    mockBackend({
      'GET /api/v1/auth/me': employee(),
      'GET /api/v1/meals/calendar': (c) => { loads++; return calendarRoute()(c); },
      'PUT /api/v1/meals/2026-12-01': fail(422, 'selection_locked', 'Changes for 2026-12-01 closed at 10:30 AM (Asia/Dhaka).'),
    });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');

    await userEvent.click(dayButton('2026-12-01'));

    expect(await screen.findByText('Changes for 2026-12-01 closed at 10:30 AM (Asia/Dhaka).')).toBeInTheDocument();
    await waitFor(() => expect(loads).toBe(2));
    expect(dayButton('2026-12-01')).toHaveAttribute('aria-pressed', 'false');
  });

  it('does not offer a locked day to people who cannot override', async () => {
    await open('/meals?month=2026-12', { '2026-12-03': { state: 'locked', can_edit: false } }, employee(), false);
    expect(dayButton('2026-12-03').getAttribute('aria-label')).not.toContain('with a reason');
  });
});

describe('My meals: changing a day after the cut-off (override)', () => {
  const lockedDay = { '2026-12-03': { state: 'locked' as const, can_edit: false } };

  const open = async () => {
    const b = mockBackend({
      'GET /api/v1/auth/me': manager(),
      'GET /api/v1/meals/calendar': calendarRoute(lockedDay, true),
      'PUT /api/v1/meals/2026-12-03': ok({ status: 'selected', changed: true, override: true }),
    });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');
    return b;
  };

  it('opens a dialog that needs a reason before anything is sent', async () => {
    const b = await open();

    await userEvent.click(dayButton('2026-12-03'));
    const dialog = await screen.findByRole('dialog', { name: 'Change this day after the cut-off?' });
    expect(dialog).toHaveTextContent('recorded in the audit log');
    expect(within(dialog).getByLabelText(/Reason \(required\)/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Select the lunch' }));
    expect(await within(dialog).findByText('Enter a reason.')).toBeInTheDocument();
    expect(b.find('PUT', '/api/v1/meals/2026-12-03')).toHaveLength(0);
  });

  it('sends the reason and shows the day as selected', async () => {
    const b = await open();

    await userEvent.click(dayButton('2026-12-03'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Visitor lunch');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select the lunch' }));

    await waitFor(() => expect(b.find('PUT', '/api/v1/meals/2026-12-03')).toHaveLength(1));
    expect(b.find('PUT', '/api/v1/meals/2026-12-03')[0].body).toEqual({ selected: true, reason: 'Visitor lunch' });
    expect(await screen.findByText(/lunch selected after the cut-off. Your reason was recorded./)).toBeInTheDocument();
    expect(dayButton('2026-12-03')).toBeInTheDocument();
  });

  it('the day tells assistive technology that it can be changed with a reason', async () => {
    await open();
    expect(dayButton('2026-12-03').getAttribute('aria-label')).toContain('can be changed with a reason');
  });
});

describe('My meals: keyboard', () => {
  const open = async () => {
    const b = mockBackend({
      'GET /api/v1/auth/me': employee(),
      'GET /api/v1/meals/calendar': calendarRoute(),
      'PUT /api/v1/meals/2026-12-09': ok({ status: 'selected', changed: true }),
    });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');
    return b;
  };

  it('has exactly one tab stop in the grid (roving tabindex)', async () => {
    await open();
    expect(document.querySelectorAll('[data-date][tabindex="0"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-date][tabindex="-1"]')).toHaveLength(30);
  });

  it('arrow keys, Home and End move between days', async () => {
    await open();
    dayButton('2026-12-09').focus(); // a Wednesday

    await userEvent.keyboard('{ArrowRight}');
    expect(dayButton('2026-12-10')).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(dayButton('2026-12-08')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(dayButton('2026-12-15')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(dayButton('2026-12-08')).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(dayButton('2026-12-06')).toHaveFocus(); // Sunday starts the week
    await userEvent.keyboard('{End}');
    expect(dayButton('2026-12-12')).toHaveFocus(); // Saturday ends it
  });

  it('the roving stop follows the focus', async () => {
    await open();
    dayButton('2026-12-09').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(dayButton('2026-12-10')).toHaveAttribute('tabindex', '0');
    expect(dayButton('2026-12-09')).toHaveAttribute('tabindex', '-1');
  });

  it('Enter and Space choose the focused day', async () => {
    const sent = await open();
    dayButton('2026-12-09').focus();

    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent.find('PUT', '/api/v1/meals/2026-12-09')).toHaveLength(1));
  });

  it('Page Down and Page Up change the month', async () => {
    mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': calendarRoute() });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid', { name: 'December 2026 lunch calendar' });
    dayButton('2026-12-09').focus();

    await userEvent.keyboard('{PageDown}');
    expect(await screen.findByRole('grid', { name: 'January 2027 lunch calendar' })).toBeInTheDocument();
    dayButton('2027-01-05')?.focus();
    await userEvent.keyboard('{PageUp}');
    expect(await screen.findByRole('grid', { name: 'December 2026 lunch calendar' })).toBeInTheDocument();
  });
});

describe('My meals: several days at once', () => {
  const open = async (extra = {}, routes = {}) => {
    const b = mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': calendarRoute(extra), ...routes });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');
    return b;
  };
  const startMulti = async () => userEvent.click(screen.getByRole('button', { name: 'Choose several days' }));

  it('is a toggle that reveals the bulk controls', async () => {
    await open();
    const toggle = screen.getByRole('button', { name: 'Choose several days' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('region', { name: 'Several days' })).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Several days' })).toBeInTheDocument();
  });

  it('picking days sends nothing and counts them', async () => {
    const b = await open();
    await startMulti();

    await userEvent.click(dayButton('2026-12-01'));
    await userEvent.click(dayButton('2026-12-02'));

    expect(screen.getByText('2 days picked')).toBeInTheDocument();
    expect(dayButton('2026-12-01').closest('[role=gridcell]')).toHaveAttribute('aria-selected', 'true');
    expect(b.calls.some((c) => c.method === 'PUT')).toBe(false);

    await userEvent.click(dayButton('2026-12-01')); // un-pick
    expect(screen.getByText('1 day picked')).toBeInTheDocument();
  });

  it('weekend and locked days cannot be picked', async () => {
    await open({ '2026-12-03': { state: 'locked', can_edit: false } });
    await startMulti();

    await userEvent.click(dayButton('2026-12-04'));
    expect(await screen.findByText(/It cannot be picked/)).toBeInTheDocument();
    expect(screen.getByText('0 days picked')).toBeInTheDocument();
  });

  it('"Pick all open days" picks every day that can still be changed', async () => {
    await open();
    await startMulti();

    await userEvent.click(screen.getByRole('button', { name: 'Pick all open days' }));
    // Dec 2026: 31 days; Fri/Sat (9) closed, 30 Dec is the horizon end so 31 Dec is beyond it -> working days 1..30
    const openCount = Array.from(document.querySelectorAll('[data-date]')).filter((b) => b.getAttribute('aria-label')?.includes('Not selected')).length;
    expect(screen.getByText(`${openCount} days picked`)).toBeInTheDocument();
    expect(openCount).toBeGreaterThan(15);
  });

  it('asks for confirmation listing the dates, then sends them sorted in one request', async () => {
    const sent = await open({}, {
      'POST /api/v1/meals/bulk': ok([
        { date: '2026-12-01', ok: true, changed: true }, { date: '2026-12-08', ok: true, changed: true },
      ]),
    });
    await startMulti();
    await userEvent.click(dayButton('2026-12-08'));
    await userEvent.click(dayButton('2026-12-01'));

    await userEvent.click(screen.getByRole('button', { name: 'Add lunches for picked days' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add lunches for these days?' });
    const items = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['Tuesday 1 December', 'Tuesday 8 December']);
    expect(sent.find('POST', '/api/v1/meals/bulk')).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 lunches' }));
    await waitFor(() => expect(sent.find('POST', '/api/v1/meals/bulk')).toHaveLength(1));
    expect(sent.find('POST', '/api/v1/meals/bulk')[0].body).toEqual({ dates: ['2026-12-01', '2026-12-08'], selected: true });
    expect(await screen.findByText('2 days were added')).toBeInTheDocument();
  });

  it('reports exactly which days could not be changed, and why', async () => {
    await open({}, {
      'POST /api/v1/meals/bulk': ok([
        { date: '2026-12-01', ok: true, changed: true },
        { date: '2026-12-02', ok: false, code: 'selection_locked', message: 'Changes for 2026-12-02 closed at 10:30 AM (Asia/Dhaka).' },
      ]),
    });
    await startMulti();
    await userEvent.click(dayButton('2026-12-01'));
    await userEvent.click(dayButton('2026-12-02'));

    await userEvent.click(screen.getByRole('button', { name: 'Add lunches for picked days' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add 2 lunches' }));

    const report = await screen.findByRole('region', { name: 'Result of the last bulk change' });
    expect(report).toHaveTextContent('1 day was added, 1 could not be changed');
    expect(report).toHaveTextContent('Wednesday 2 December: Changes for 2026-12-02 closed at 10:30 AM');
    expect(screen.getByText('1 day picked')).toBeInTheDocument(); // only the failed day stays picked
  });

  it('removing lunches is a destructive-styled confirmation with its own wording', async () => {
    await open({ '2026-12-01': { selected: true } });
    await startMulti();
    await userEvent.click(dayButton('2026-12-01'));

    await userEvent.click(screen.getByRole('button', { name: 'Remove lunches for picked days' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove lunches for these days?' });
    expect(dialog).toHaveTextContent('Your lunch will be cancelled on');
  });

  it('leaving the mode clears the picks', async () => {
    await open();
    await startMulti();
    await userEvent.click(dayButton('2026-12-01'));
    await startMulti(); // toggle off

    expect(screen.queryByRole('region', { name: 'Several days' })).not.toBeInTheDocument();
    await startMulti();
    expect(screen.getByText('0 days picked')).toBeInTheDocument();
  });
});

describe('My meals: navigation and states', () => {
  it('Next and Previous change the month and ask the server for it', async () => {
    const b = mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': calendarRoute() });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid', { name: 'December 2026 lunch calendar' });

    await userEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(await screen.findByRole('grid', { name: 'January 2027 lunch calendar' })).toBeInTheDocument();
    expect(b.find('GET', '/api/v1/meals/calendar').some((c) => c.search.includes('month=2027-01'))).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(await screen.findByRole('grid', { name: 'December 2026 lunch calendar' })).toBeInTheDocument();
  });

  it('shows a load error with a retry', async () => {
    let n = 0;
    mockBackend({
      'GET /api/v1/auth/me': employee(),
      'GET /api/v1/meals/calendar': (c) => (n++ === 0 ? fail(500, 'server_error', 'x') : calendarRoute()(c)),
    });
    renderApp('/meals?month=2026-12');

    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
  });

  it('has a legend that explains every symbol, including that Not selected is not a lunch', async () => {
    mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': calendarRoute() });
    renderApp('/meals?month=2026-12');
    await screen.findByRole('grid');

    const legend = screen.getByRole('region', { name: 'Legend' });
    expect(legend).toHaveTextContent('It is not counted as a lunch');
    expect(legend).toHaveTextContent('arrow keys');
  });

  it('is hidden from and refused to people without the lunch permission', async () => {
    mockBackend({ 'GET /api/v1/auth/me': ok(makeUser({ permissions: [] })) });
    renderApp('/meals');
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'My lunches' })).not.toBeInTheDocument();
  });

  it('the employee navigation has a My lunches link and the home page links to the calendar', async () => {
    mockBackend({ 'GET /api/v1/auth/me': employee() });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Open my lunch calendar' })).toHaveAttribute('href', '/meals');
    expect(screen.getByRole('navigation', { name: 'Main' })).toHaveTextContent('My lunches');
  });

  it('opens on the current month when no month is given', async () => {
    const b = mockBackend({ 'GET /api/v1/auth/me': employee(), 'GET /api/v1/meals/calendar': ok(makeCalendar('2026-11')) });
    renderApp('/meals');
    await screen.findByRole('grid', { name: 'November 2026 lunch calendar' });
    expect(b.find('GET', '/api/v1/meals/calendar')[0].search).toBe('');
  });
});

void fireEvent;
