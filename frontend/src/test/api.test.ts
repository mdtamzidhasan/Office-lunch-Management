import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, setSessionLostHandler } from '../lib/api';
import { fail, mockBackend, noContent, ok } from './utils';

describe('API client', () => {
  it('fetches the CSRF cookie first and sends it, with credentials, on writes', async () => {
    const backend = mockBackend({ 'POST /api/v1/things': ok({ id: 1 }, undefined, 201) });

    await api.post('/things', { a: 1 });

    expect(backend.calls[0].path).toBe('/sanctum/csrf-cookie');
    const post = backend.find('POST', '/api/v1/things')[0];
    expect(post.headers['x-xsrf-token']).toBe('csrf-test-token');
    expect(post.headers['content-type']).toBe('application/json');
    expect(backend.spy.mock.calls.at(-1)![1]).toMatchObject({ credentials: 'include' });
  });

  it('does not ask for a CSRF cookie on reads', async () => {
    const backend = mockBackend({ 'GET /api/v1/things': ok([]) });

    await api.get('/things');

    expect(backend.calls.map((c) => c.path)).toEqual(['/api/v1/things']);
  });

  it('returns data and pagination meta from the envelope', async () => {
    mockBackend({ 'GET /api/v1/things': ok([{ id: 1 }], { page: 2, per_page: 5, total: 11, last_page: 3 }) });

    const res = await api.get<{ id: number }[]>('/things');

    expect(res.data).toEqual([{ id: 1 }]);
    expect(res.meta).toEqual({ page: 2, per_page: 5, total: 11, last_page: 3 });
  });

  it('handles 204 No Content', async () => {
    mockBackend({ 'POST /api/v1/auth/logout': noContent() });
    await expect(api.post('/auth/logout')).resolves.toEqual({ data: undefined });
  });

  it('turns the server error envelope into an ApiError', async () => {
    mockBackend({
      'POST /api/v1/auth/register': fail(422, 'validation_failed', 'The given data was invalid.', { email: ['Taken'] }),
    });

    const err = await api.post('/auth/register', {}).catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'validation_failed', details: { email: ['Taken'] }, requestId: 'test-req' });
  });

  it('reads Retry-After from a 429', async () => {
    mockBackend({ 'POST /api/v1/auth/login': fail(429, 'too_many_requests', 'slow down', undefined, { 'Retry-After': '42' }) });

    const err = await api.post('/auth/login', {}).catch((e) => e);

    expect(err.retryAfter).toBe(42);
  });

  it('reports a network failure as a friendly ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    const err = await api.get('/things').catch((e) => e);

    expect(err).toMatchObject({ code: 'network_error', status: 0 });
  });

  it('retries once with a fresh CSRF token after a 419', async () => {
    let attempts = 0;
    const backend = mockBackend({
      'POST /api/v1/things': () => (++attempts === 1 ? fail(419, 'csrf_token_mismatch', 'expired') : ok({ done: true })),
    });

    const res = await api.post('/things', {});

    expect(res.data).toEqual({ done: true });
    expect(backend.find('POST', '/api/v1/things')).toHaveLength(2);
  });

  it('tells the app when a signed-in session dies (401 or a deactivated account)', async () => {
    const lost = vi.fn();
    setSessionLostHandler(lost);
    mockBackend({
      'GET /api/v1/a': fail(401, 'unauthenticated', 'x'),
      'GET /api/v1/b': fail(403, 'account_not_active', 'x'),
      'GET /api/v1/c': fail(403, 'forbidden', 'x'),
    });

    await api.get('/a').catch(() => undefined);
    await api.get('/b').catch(() => undefined);
    await api.get('/c').catch(() => undefined);

    expect(lost).toHaveBeenCalledTimes(2); // a plain 403 forbidden is NOT a lost session
    setSessionLostHandler(null);
  });

  it('does not treat a failed login attempt as a lost session', async () => {
    const lost = vi.fn();
    setSessionLostHandler(lost);
    mockBackend({ 'POST /api/v1/auth/login': fail(401, 'invalid_credentials', 'x') });

    await api.post('/auth/login', {}).catch(() => undefined);

    expect(lost).not.toHaveBeenCalled();
    setSessionLostHandler(null);
  });
});
