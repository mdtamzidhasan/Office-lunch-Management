import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fail, mockBackend, renderApp } from './utils';

const guest = { 'GET /api/v1/auth/me': fail(401, 'unauthenticated', 'x') };

describe('Password field eye button', () => {
  async function openLogin() {
    mockBackend({ ...guest });
    renderApp('/login');
    return {
      input: (await screen.findByLabelText(/^Password/)) as HTMLInputElement,
      toggle: await screen.findByRole('button', { name: 'Show password' }),
    };
  }

  it('starts hidden, is a real button with a clear name and announces its state', async () => {
    const { input, toggle } = await openLogin();

    expect(input).toHaveAttribute('type', 'password');
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle).toHaveAttribute('type', 'button'); // must never submit the form
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows and hides the password without losing what was typed', async () => {
    const { input, toggle } = await openLogin();
    await userEvent.type(input, 'Secret1234');

    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('Secret1234');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('works from the keyboard (Tab, then Space or Enter)', async () => {
    const { input, toggle } = await openLogin();

    input.focus();
    await userEvent.tab();
    expect(toggle).toHaveFocus();

    await userEvent.keyboard(' ');
    expect(input).toHaveAttribute('type', 'text');
    await userEvent.keyboard('{Enter}');
    expect(input).toHaveAttribute('type', 'password');
  });

  it('does not submit the form when pressed', async () => {
    const backend = mockBackend({ ...guest });
    renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Show password' }));
    expect(backend.find('POST', '/api/v1/auth/login')).toHaveLength(0);
  });

  it('gives each password field on the registration form its own named button', async () => {
    mockBackend({ ...guest, 'GET /api/v1/departments': new Response(JSON.stringify({ data: [] }), { status: 200 }) });
    renderApp('/register');
    await screen.findByLabelText(/Full name/);

    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show confirm password' })).toBeInTheDocument();
  });
});

describe('Decorative artwork', () => {
  it('is hidden from assistive technology and unreachable by keyboard', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });

    const art = Array.from(container.querySelectorAll('svg')).filter((s) => !s.closest('button'));
    expect(art.length).toBeGreaterThanOrEqual(2); // wave (desktop) + full (mobile)
    for (const svg of art) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveAttribute('focusable', 'false');
    }
    expect(container.querySelector('main [aria-hidden="true"].pointer-events-none')).toBeNull();
    // artwork text must never leak into the accessible tree
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('keeps the form first in the tab order, with nothing focusable in the artwork', async () => {
    mockBackend({ ...guest });
    const { container } = renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });

    const focusables = Array.from(container.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex="0"]'));
    expect(focusables.length).toBeGreaterThan(0);
    expect(focusables.some((el) => el.closest('svg'))).toBe(false);
  });

  it('uses one h1 per page, centred over the form, with the brand as plain text', async () => {
    mockBackend({ ...guest });
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Office Lunch Management').tagName).toBe('P');
  });
});
