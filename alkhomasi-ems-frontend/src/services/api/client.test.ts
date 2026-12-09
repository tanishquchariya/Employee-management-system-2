import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, refreshAccessToken, shouldAttemptRefresh } from './client';
import { tokenStorage } from '../storage/tokenStorage';
import { onSessionEvent, type SessionEvent } from '../../lib/sessionEvents';
import { parseApiError } from '../../lib/errorHandler';
import { API_CONFIG } from './config';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFetch(handler: Handler) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})));
  vi.stubGlobal('fetch', fn);
  return fn;
}

const authOf = (init: RequestInit) => (init.headers as Record<string, string>)?.Authorization;
const refreshCalls = (fn: ReturnType<typeof installFetch>) =>
  fn.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')).length;

let events: SessionEvent[] = [];
let unsubscribe: () => void = () => {};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  tokenStorage.removeToken();
  tokenStorage.setExplicitLogout(false);
  events = [];
  unsubscribe = onSessionEvent((e) => events.push(e));
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

describe('refresh exclusion list', () => {
  it('never refreshes on endpoints whose 401 is an answer, not an expiry', () => {
    expect(shouldAttemptRefresh('/auth/login')).toBe(false);
    expect(shouldAttemptRefresh('/auth/refresh')).toBe(false);
    expect(shouldAttemptRefresh('/auth/forgot-password')).toBe(false);
    expect(shouldAttemptRefresh('/auth/reset-password')).toBe(false);
  });

  it('refreshes on the other auth endpoints and on the rest of the API', () => {
    expect(shouldAttemptRefresh('/auth/me')).toBe(true);
    expect(shouldAttemptRefresh('/auth/logout')).toBe(true);
    expect(shouldAttemptRefresh('/auth/change-password')).toBe(true);
    expect(shouldAttemptRefresh('/employees')).toBe(true);
    expect(shouldAttemptRefresh('/auth/login-history')).toBe(true);
  });

  it('a 401 from /auth/login does not trigger a refresh', async () => {
    const fetchMock = installFetch(() => json(401, { message: 'The email address or password you entered is incorrect.' }));
    await expect(apiClient.post('/auth/login', { email: 'a@b.c', password: 'x' }, { skipToast: true }))
      .rejects.toMatchObject({ status: 401, message: 'The email address or password you entered is incorrect.' });
    expect(refreshCalls(fetchMock)).toBe(0);
  });
});

describe('401 refresh-and-retry', () => {
  it('runs a single refresh for concurrent 401s and retries each request with the new token', async () => {
    tokenStorage.setToken('old');
    const fetchMock = installFetch(async (url, init) => {
      if (url.endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 5));
        return json(200, { data: { accessToken: 'new', csrfToken: 'csrf-new' } });
      }
      return authOf(init) === 'Bearer new' ? json(200, { data: { ok: true } }) : json(401, { message: 'expired' });
    });

    const results = await Promise.all([
      apiClient.get('/a', { skipToast: true }),
      apiClient.get('/b', { skipToast: true }),
      apiClient.get('/c', { skipToast: true }),
    ]);

    expect(results.map((r) => r.data)).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls(fetchMock)).toBe(1);
    expect(tokenStorage.getToken()).toBe('new');
    expect(tokenStorage.getCsrfToken()).toBe('csrf-new');
  });

  it('sends the CSRF header and credentials on the refresh call', async () => {
    tokenStorage.setCsrfToken('csrf-known');
    const fetchMock = installFetch(() => json(200, { data: { accessToken: 't' } }));
    await refreshAccessToken(null);
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.credentials).toBe('include');
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-known');
    expect(String(init?.body)).not.toContain('refreshToken');
  });

  it('ends the session when the refresh is refused', async () => {
    tokenStorage.setToken('old');
    installFetch(() => json(401, { message: 'expired' }));
    await expect(apiClient.get('/a', { skipToast: true })).rejects.toMatchObject({ status: 401 });
    expect(tokenStorage.getToken()).toBeNull();
    expect(events).toEqual([{ type: 'expired' }]);
  });

  it('keeps the session when the refresh endpoint is unreachable', async () => {
    tokenStorage.setToken('old');
    installFetch((url) => {
      if (url.endsWith('/auth/refresh')) throw new TypeError('Failed to fetch');
      return json(401, { message: 'expired' });
    });
    await expect(apiClient.get('/a', { skipToast: true })).rejects.toMatchObject({ status: 401 });
    expect(tokenStorage.getToken()).toBe('old');
    expect(events).toEqual([]);
  });

  it('reuses a token another tab stored instead of refreshing or wiping it', async () => {
    tokenStorage.setToken('old');
    const fetchMock = installFetch((url, init) => {
      if (url.endsWith('/auth/refresh')) return json(401, {});
      if (authOf(init) === 'Bearer old') {
        // Another tab refreshes while this request is in flight.
        localStorage.setItem(tokenStorage.AUTH_TOKEN_KEY, 'other-tab');
        return json(401, { message: 'expired' });
      }
      return json(200, { data: 'ok' });
    });

    const res = await apiClient.get('/a', { skipToast: true });
    expect(res.data).toBe('ok');
    expect(refreshCalls(fetchMock)).toBe(0);
    expect(tokenStorage.getToken()).toBe('other-tab');
  });

  it('signals a forced password change on 403 PASSWORD_CHANGE_REQUIRED', async () => {
    tokenStorage.setToken('t');
    installFetch(() => json(403, { code: 'PASSWORD_CHANGE_REQUIRED', message: 'Change your password.' }));
    await expect(apiClient.get('/employees')).rejects.toMatchObject({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });
    expect(events).toEqual([{ type: 'password-change-required' }]);
  });
});

describe('request headers', () => {
  it('adds the bearer token from tokenStorage and CSRF only on mutations', async () => {
    tokenStorage.setToken('tok');
    tokenStorage.setCsrfToken('csrf');
    const fetchMock = installFetch(() => json(200, { data: null }));

    await apiClient.get('/x');
    await apiClient.post('/x', {});

    const [getInit, postInit] = fetchMock.mock.calls.map(([, init]) => init?.headers as Record<string, string>);
    expect(getInit.Authorization).toBe('Bearer tok');
    expect(getInit['X-CSRF-Token']).toBeUndefined();
    expect(postInit['X-CSRF-Token']).toBe('csrf');
  });
});

describe('API base pointing at the web host', () => {
  it('an HTML page instead of the API is a clear configuration error, not a sign-in failure', async () => {
    installFetch(() => new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
      status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }));
    await expect(apiClient.post('/auth/login', { email: 'a@b.c', password: 'x' }, { skipToast: true }))
      .rejects.toMatchObject({ code: 'ERR_API_MISCONFIGURED', isRetryable: false });
  });
});

describe('binary downloads', () => {
  it('returns the file as a Blob with the response headers', async () => {
    tokenStorage.setToken('tok');
    const fetchMock = installFetch(() => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
      status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="AK-26-27-0001.pdf"' },
    }));
    const res = await apiClient.get<Blob>('/invoices/1/pdf', { responseType: 'blob', skipToast: true });
    // The fetch Response's own Blob (a different realm from jsdom's): checked by behaviour.
    expect((res.data as Blob).size).toBe(5);
    expect(await (res.data as Blob).text()).toBe('%PDF-');
    expect((res.meta as { headers: Record<string, string> }).headers['content-disposition']).toBe('attachment; filename="AK-26-27-0001.pdf"');
    expect(authOf(fetchMock.mock.calls[0][1] as RequestInit)).toBe('Bearer tok');
  });

  it('a refused download surfaces the API message, not a broken file', async () => {
    installFetch(() => json(403, { message: 'You may only view invoices of the projects you manage.', code: 'FORBIDDEN' }));
    await expect(apiClient.get('/invoices/1/pdf', { responseType: 'blob', skipToast: true }))
      .rejects.toMatchObject({ status: 403, message: 'You may only view invoices of the projects you manage.' });
  });
});

describe('requests that got no response', () => {
  // Like real fetch: rejects at once on an already-aborted signal, or when it aborts.
  const abortable = () => installFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
    const fail = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
    if (init.signal?.aborted) fail();
    else init.signal?.addEventListener('abort', fail);
  }));

  it('a network failure is ERR_NETWORK_OFFLINE (status 0) and parses as a connection error, not a server error', async () => {
    installFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const error = await apiClient.get('/employees', { skipToast: true }).catch((e) => e);
    expect(error).toMatchObject({ status: 0, code: 'ERR_NETWORK_OFFLINE' });
    const parsed = parseApiError(error);
    expect(parsed.code).toBe('NETWORK_ERROR');
    expect(parsed.status).toBe(0);
    expect(parsed.message).not.toMatch(/500|server error/i);
  });

  it('a timeout is ERR_TIMEOUT and parses as TIMEOUT', async () => {
    vi.useFakeTimers();
    try {
      abortable();
      const pending = apiClient.get('/employees', { skipToast: true }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(API_CONFIG.requestTimeoutMs + 10);
      const error = await pending;
      expect(error).toMatchObject({ status: 0, code: 'ERR_TIMEOUT' });
      expect(parseApiError(error).code).toBe('TIMEOUT');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a request cancelled by its caller is ERR_ABORTED, not a timeout or a server error', async () => {
    abortable();
    const controller = new AbortController();
    const pending = apiClient.get('/employees', { skipToast: true, signal: controller.signal }).catch((e) => e);
    controller.abort();
    const error = await pending;
    expect(error).toMatchObject({ status: 0, code: 'ERR_ABORTED' });
    expect(parseApiError(error).code).toBe('ABORTED');
  });

  it('a real 500 is still a server error', async () => {
    installFetch(() => json(500, { message: 'Something broke.' }));
    const error = await apiClient.get('/employees', { skipToast: true }).catch((e) => e);
    expect(parseApiError(error)).toMatchObject({ status: 500, code: 'SERVER_ERROR' });
  });
});
