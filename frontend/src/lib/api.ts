/**
 * Thin client for the Laravel API (docs/04 section 3).
 *  - Cookie (Sanctum SPA) auth: credentials are always sent.
 *  - CSRF: GET /sanctum/csrf-cookie once, then X-XSRF-TOKEN on every write.
 *  - Every failure becomes an ApiError carrying the server's error code.
 */

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1';

export interface Meta {
  page: number;
  per_page: number;
  total: number;
  last_page: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, string[]> = {},
    public requestId: string | null = null,
    public retryAfter: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type SessionLostHandler = () => void;
let onSessionLost: SessionLostHandler | null = null;

/** The auth provider registers this so a dead session sends the user back to sign in. */
export function setSessionLostHandler(handler: SessionLostHandler | null): void {
  onSessionLost = handler;
}

function xsrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function ensureCsrfCookie(force = false): Promise<void> {
  if (!force && xsrfToken()) return;
  await fetch('/sanctum/csrf-cookie', { credentials: 'include', headers: { Accept: 'application/json' } });
}

interface Result<T> {
  data: T;
  meta?: Meta;
}

async function send<T>(method: string, path: string, body?: unknown, retried = false): Promise<Result<T>> {
  const isWrite = method !== 'GET';
  if (isWrite) await ensureCsrfCookie();

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = xsrfToken();
  if (isWrite && token) headers['X-XSRF-TOKEN'] = token;

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }

  if (response.status === 204) return { data: undefined as T };

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    /* non-JSON error page */
  }

  if (response.ok) return { data: payload?.data as T, meta: payload?.meta };

  // The CSRF token can expire independently of the session: refresh once and retry.
  if (response.status === 419 && !retried) {
    await ensureCsrfCookie(true);
    return send<T>(method, path, body, true);
  }

  const err = payload?.error;
  const retryHeader = response.headers.get('Retry-After');
  const error = new ApiError(
    response.status,
    err?.code ?? 'http_error',
    err?.message ?? 'Something went wrong. Please try again.',
    err?.details ?? {},
    err?.request_id ?? null,
    retryHeader ? Number(retryHeader) || null : null,
  );

  // A signed-in user whose session died (expired, or the account was deactivated) must re-authenticate.
  const isAuthAttempt = path.startsWith('/auth/login');
  if (!isAuthAttempt && (error.status === 401 || error.code === 'account_not_active')) {
    onSessionLost?.();
  }

  throw error;
}

/** A file download (the Excel export). Errors come back as the server's JSON envelope, so they become an ApiError like any other call. */
async function download(path: string): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { credentials: 'include', headers: { Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json' } });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  if (!response.ok) {
    let payload: any = null;
    try {
      payload = await response.json();
    } catch {
      /* not JSON */
    }
    const err = payload?.error;
    const error = new ApiError(response.status, err?.code ?? 'http_error', err?.message ?? 'Something went wrong. Please try again.', err?.details ?? {}, err?.request_id ?? null);
    if (error.status === 401 || error.code === 'account_not_active') onSessionLost?.();
    throw error;
  }
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? 'lunch-sheet.xlsx';
  return { blob: await response.blob(), filename };
}

export const api = {
  download,
  get: <T>(path: string) => send<T>('GET', path),
  post: <T>(path: string, body?: unknown) => send<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => send<T>('PUT', path, body ?? {}),
  delete: <T>(path: string) => send<T>('DELETE', path),
};
