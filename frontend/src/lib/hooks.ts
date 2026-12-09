import { useEffect, useRef } from 'react';

const APP_NAME = 'Office Lunch Management';

/** Each screen gets its own document title (WCAG 2.4.2). */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} - ${APP_NAME}`;
  }, [title]);
}

/** Moves focus to the page's <h1> when a screen opens so screen-reader users hear where they are. */
export function useFocusHeading<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium' });
}

/** Map the server's validation details ({field: [msgs]}) to one message per field. */
export function firstErrors(details: Record<string, string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details ?? {})) {
    if (messages.length) out[field] = messages[0];
  }
  return out;
}
