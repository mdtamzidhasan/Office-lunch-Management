import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown> | null;
  read: boolean;
  created_at: string;
}

const EVENT = 'notifications-changed';
const POLL_MS = 60_000;

/** Call after reading notifications so the sidebar badge refreshes at once. */
export function notifyNotificationsChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** How many notifications the signed-in person has not read yet (sidebar badge). Refreshes every minute and when asked. */
export function useUnreadNotifications(): number | null {
  const [count, setCount] = useState<number | null>(null);

  const load = useCallback(() => {
    api
      .get<{ unread: number }>('/notifications/unread-count')
      .then((res) => setCount(res.data.unread))
      .catch(() => setCount(null)); // a failed check must never get in the way of the page
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    window.addEventListener(EVENT, load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENT, load);
    };
  }, [load]);

  return count;
}
