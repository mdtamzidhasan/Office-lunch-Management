import { useCallback, useEffect, useState } from 'react';
import { api, type Meta } from './api';
import type { User } from './types';

const EVENT = 'pending-approvals-changed';

/** Call after an approve/reject/create so the navigation badge refreshes. */
export function notifyPendingChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** Number of registrations waiting for approval (shown in the admin navigation). */
export function usePendingCount(enabled: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);

  const load = useCallback(() => {
    if (!enabled) return;
    api
      .get<User[]>('/admin/users?status=pending&per_page=1')
      .then((res) => setCount((res.meta as Meta).total))
      .catch(() => setCount(null));
  }, [enabled]);

  useEffect(() => {
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [load]);

  return count;
}
