import { useCallback, useEffect, useState } from 'react';
import { Pagination } from '../components/Pagination';
import { Alert, Button, EmptyState, LoadingState, PageHeading } from '../components/ui';
import { api, type Meta } from '../lib/api';
import { describeError } from '../lib/errors';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { notifyNotificationsChanged, type AppNotification } from '../lib/notifications';
import { formatStamp } from '../lib/orders';

/** The person's own notifications: reminders before the cut-off, approval notices and changes others made to their lunch. */
export default function NotificationsPage() {
  usePageTitle('Notifications');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [items, setItems] = useState<AppNotification[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timeZone = 'Asia/Dhaka';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<AppNotification[]>(`/notifications?page=${page}${unreadOnly ? '&unread=1' : ''}`);
      setItems(res.data);
      setMeta(res.meta ?? null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [page, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  async function markRead(n: AppNotification) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/notifications/${n.id}/read`);
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setMessage(`Marked as read: ${n.title}`);
      notifyNotificationsChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function markAll() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/notifications/read-all');
      setMessage('All notifications are marked as read.');
      notifyNotificationsChanged();
      await load();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const hasUnread = items.some((n) => !n.read);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeading headingRef={heading}>Notifications</PageHeading>

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Show" className="flex gap-2">
          {[false, true].map((u) => (
            <button
              key={String(u)}
              type="button"
              aria-pressed={unreadOnly === u}
              onClick={() => { setUnreadOnly(u); setPage(1); }}
              className={`min-h-9 rounded-full border px-4 text-sm font-semibold ${unreadOnly === u ? 'border-fern-900 bg-fern-900 text-white' : 'border-fern-700 bg-white text-fern-900 hover:bg-fern-100'}`}
            >
              {u ? 'Unread only' : 'All'}
            </button>
          ))}
        </div>
        <Button variant="secondary" onClick={() => void markAll()} loading={busy} disabled={!hasUnread}>Mark all as read</Button>
      </div>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading && items.length === 0 ? (
        <LoadingState label="Loading notifications..." />
      ) : !error && items.length === 0 ? (
        <EmptyState title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}>
          Reminders before the lunch cut-off and changes to your lunch will appear here.
        </EmptyState>
      ) : !error ? (
        <ul className="flex flex-col gap-3">
          {items.map((n) => (
            <li key={n.id} className={`card ${n.read ? '' : 'card-fern'} flex flex-col gap-1 p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-lg font-bold">
                  {n.title}
                  {!n.read ? <span className="ml-2 rounded-full border border-fern-900 bg-fern-900 px-2 py-0.5 align-middle text-xs font-semibold text-white">Unread</span> : null}
                </h2>
                <span className="text-sm text-fern-700">{formatStamp(n.created_at, timeZone)}</span>
              </div>
              {n.body ? <p>{n.body}</p> : null}
              {!n.read ? (
                <div className="mt-1">
                  <Button variant="secondary" onClick={() => void markRead(n)} disabled={busy}>
                    Mark as read<span className="sr-only">: {n.title}</span>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {meta ? <Pagination meta={meta} onPage={setPage} /> : null}
    </div>
  );
}
