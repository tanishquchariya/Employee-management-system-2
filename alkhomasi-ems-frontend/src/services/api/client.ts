import { HttpMethod, RequestOptions, ApiResponse, ApiError, ApiErrorItem } from '../types/api';
import { processRequestInterceptor } from '../interceptors/requestInterceptor';
import { processResponseInterceptor } from '../interceptors/responseInterceptor';
import { tokenStorage, csrfHeader } from '../storage/tokenStorage';
import { emitSessionEvent } from '../../lib/sessionEvents';
import { API_CONFIG } from './config';

/** Serialises query params, dropping undefined/null so they never reach the API. */
function buildQueryString(params?: RequestOptions['params']): string {
  if (!params) return '';
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.append(key, String(value));
  });
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export type RefreshOutcome =
  /** A fresh access token is stored (by this tab or, meanwhile, another one). */
  | 'refreshed'
  /** The server refused the refresh cookie: the session is over. */
  | 'rejected'
  /** Network failure or server error: the session may still be valid. */
  | 'unavailable';

/**
 * A single in-flight refresh, shared by every caller in this tab.
 *
 * The backend rotates refresh tokens; parallel refreshes would present a spent
 * one and revoke the session. Across tabs the same is enforced with a Web Lock.
 */
let refreshInFlight: Promise<RefreshOutcome> | null = null;

function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks?.request) {
    return navigator.locks.request('ems-refresh', task) as Promise<T>;
  }
  return task();
}

async function performRefresh(staleToken: string | null): Promise<RefreshOutcome> {
  // Another tab (or an earlier refresh) already replaced the token we failed with.
  const current = tokenStorage.getToken();
  if (current && current !== staleToken) return 'refreshed';

  let response: Response;
  try {
    response = await fetch(`${API_CONFIG.baseURL}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...csrfHeader(),
      },
      // The httpOnly refresh cookie is the only credential for this call.
      credentials: 'include',
      body: '{}',
    });
  } catch {
    return 'unavailable';
  }

  if (response.status === 401 || response.status === 403) return 'rejected';
  if (!response.ok) return 'unavailable';

  let payload: { data?: { accessToken?: string; csrfToken?: string } } | null = null;
  try {
    payload = await response.json();
  } catch {
    return 'unavailable';
  }
  const accessToken = payload?.data?.accessToken;
  if (!accessToken) return 'unavailable';

  tokenStorage.setToken(accessToken);
  if (payload?.data?.csrfToken) tokenStorage.setCsrfToken(payload.data.csrfToken);
  return 'refreshed';
}

/**
 * Exchanges the refresh cookie for a new access token.
 *
 * `staleToken` is the access token the caller's failed request carried (null
 * if none); if storage already holds a different one, no network call is made.
 */
export function refreshAccessToken(staleToken: string | null = tokenStorage.getToken()): Promise<RefreshOutcome> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = withRefreshLock(() => performRefresh(staleToken)).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/**
 * Auth endpoints whose 401 means "wrong input" or "no session", never "expired
 * access token" — refreshing on them would loop or mask the real answer.
 */
export const REFRESH_EXCLUDED_PATHS = [
  '/auth/login',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
] as const;

export function shouldAttemptRefresh(path: string): boolean {
  const bare = path.split('?')[0];
  return !REFRESH_EXCLUDED_PATHS.some((excluded) => bare === excluded || bare.startsWith(`${excluded}/`));
}

function bearerOf(headers: Record<string, string>): string | null {
  const value = headers.Authorization ?? headers.authorization;
  return value?.startsWith('Bearer ') ? value.slice(7) : null;
}

type RawResult = {
  data: unknown;
  status: number;
  message?: string;
  code?: string;
  meta?: unknown;
  fieldErrors?: Record<string, string>;
  errors?: ApiErrorItem[];
};

export class ApiClient {
  public async request<T = unknown>(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {}
  ): Promise<ApiResponse<T>> {
    const req = await processRequestInterceptor(method, path, options);
    const raw = await this.dispatch(method, req.path, options, req.headers);
    return processResponseInterceptor<T>(raw, req.path, options);
  }

  /**
   * Performs the HTTP call. On a 401 the access token is refreshed once and the
   * request replayed; a second 401 means the session is genuinely over.
   */
  private async dispatch(
    method: HttpMethod,
    path: string,
    options: RequestOptions,
    headers: Record<string, string>,
    isRetry = false
  ): Promise<RawResult> {
    const url = `${API_CONFIG.baseURL}${path}${buildQueryString(options.params)}`;

    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, API_CONFIG.requestTimeoutMs);
    const cancel = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', cancel, { once: true });

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        signal: controller.signal,
        body: options.rawBody !== undefined && method !== 'GET'
          ? options.rawBody
          : (options.body !== undefined && method !== 'GET' ? JSON.stringify(options.body) : undefined),
      });
    } catch (err) {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', cancel);
      // No response arrived: a timeout, a cancellation or a network failure — never a server error.
      const aborted = (err as Error)?.name === 'AbortError';
      if (aborted && !timedOut) {
        throw new ApiError({ status: 0, code: 'ERR_ABORTED', message: 'The request was cancelled.', isRetryable: false });
      }
      throw new ApiError({
        status: 0,
        code: aborted ? 'ERR_TIMEOUT' : 'ERR_NETWORK_OFFLINE',
        message: aborted
          ? 'The server took too long to respond, so the request was cancelled. Please try again.'
          : 'Cannot reach the server. Check your connection and try again.',
        isRetryable: true,
      });
    }
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);

    // An HTML page where the API should answer means the base URL points at the
    // web host (e.g. Firebase's SPA rewrite), not at the API.
    if ((response.headers.get('content-type') ?? '').includes('text/html')) {
      throw new ApiError({
        status: response.status,
        code: 'ERR_API_MISCONFIGURED',
        message: 'The app is not connected to its server: the API address returned a web page. '
          + 'The frontend must be built with VITE_API_BASE_URL set to the API\'s https address.',
        isRetryable: false,
      });
    }

    if (response.status === 401 && !isRetry && shouldAttemptRefresh(path)) {
      const sentToken = bearerOf(headers);
      const outcome = await refreshAccessToken(sentToken);
      const current = tokenStorage.getToken();
      if (current && current !== sentToken) {
        return this.dispatch(
          method, path, options,
          { ...headers, ...(method !== 'GET' ? csrfHeader() : {}), Authorization: `Bearer ${current}` },
          true
        );
      }
      // Only a refused refresh ends the session; a network error leaves it intact.
      // A token another tab wrote meanwhile is never wiped.
      if (outcome === 'rejected' && tokenStorage.removeTokenIfUnchanged(sentToken)) {
        emitSessionEvent({ type: 'expired' });
      }
    }

    if (response.status === 204) {
      return { data: null, status: 204, message: 'Completed successfully.' };
    }

    /*
     * A file endpoint returns its body as text, with the response headers
     * alongside — the audit CSV reports how many rows matched versus how many
     * it returned, and a caller that cannot read those cannot tell a complete
     * export from a capped one.
     */
    if (options.responseType === 'text') {
      const text = await response.text();
      return {
        data: text as unknown,
        status: response.status,
        message: response.ok ? undefined : 'The export could not be generated.',
        meta: {
          headers: Object.fromEntries(response.headers.entries()),
        },
      };
    }

    // A binary file: the bytes on success; a failure falls through to the JSON error below.
    if (options.responseType === 'blob' && response.ok) {
      return {
        data: (await response.blob()) as unknown,
        status: response.status,
        meta: { headers: Object.fromEntries(response.headers.entries()) },
      };
    }

    let payload: {
      data?: unknown;
      message?: string;
      code?: string;
      meta?: unknown;
      errors?: ApiErrorItem[];
    } | null = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (response.status === 403 && payload?.code === 'PASSWORD_CHANGE_REQUIRED') {
      emitSessionEvent({ type: 'password-change-required' });
    }

    // Flatten the backend's validation details into the fieldErrors shape the
    // existing forms already know how to render.
    let fieldErrors: Record<string, string> | undefined;
    if (Array.isArray(payload?.errors)) {
      fieldErrors = payload.errors.reduce(
        (acc: Record<string, string>, item) => {
          if (item?.field) acc[item.field] = item.message ?? 'This value is not valid.';
          return acc;
        },
        {}
      );
    }

    return {
      data: payload?.data ?? null,
      status: response.status,
      message: payload?.message,
      code: payload?.code,
      meta: payload?.meta,
      fieldErrors,
      errors: Array.isArray(payload?.errors) ? payload.errors : undefined,
    };
  }

  public async get<T = unknown>(path: string, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>('GET', path, options);
  }

  public async post<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>('POST', path, { ...options, body });
  }

  public async put<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>('PUT', path, { ...options, body });
  }

  public async patch<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>('PATCH', path, { ...options, body });
  }

  public async delete<T = unknown>(path: string, options?: RequestOptions): Promise<ApiResponse<T>> {
    return this.request<T>('DELETE', path, options);
  }
}

export const apiClient = new ApiClient();
