import { API_CONFIG } from '../api/config';

/**
 * Every credential the browser holds, behind one module.
 *
 * - Access token: localStorage, so it survives reloads and is shared by tabs.
 * - Refresh token: never held here. It lives in an httpOnly cookie.
 * - CSRF token: localStorage (memory fallback). It arrives in the
 *   login/refresh response body because, cross-origin, the API's `csrfToken`
 *   cookie is unreadable here. Persisted so a reloaded or second tab can still
 *   refresh once the API enforces the check (each refresh rotates it). It is
 *   no use to another site without the httpOnly refresh cookie.
 */
export interface ITokenStorage {
  getToken(): string | null;
  setToken(token: string): void;
  removeToken(): void;
  /** Removes the token only if it is still `expected` (another tab may have replaced it). */
  removeTokenIfUnchanged(expected: string | null): boolean;
  getCsrfToken(): string | null;
  setCsrfToken(token: string | null | undefined): void;
  getRememberedEmail(): string | null;
  setRememberedEmail(email: string): void;
  removeRememberedEmail(): void;
  isExplicitLogout(): boolean;
  setExplicitLogout(value: boolean): void;
  purgeLegacyKeys(): void;
}

class LocalTokenStorage implements ITokenStorage {
  private inMemoryToken: string | null = null;
  private inMemoryCsrf: string | null = null;
  private inMemoryEmail: string | null = null;
  private inMemoryExplicitLogout = false;

  readonly AUTH_TOKEN_KEY = API_CONFIG.authTokenKey;
  /** Written by older bundles; nothing reads it any more. */
  readonly LEGACY_REFRESH_TOKEN_KEY = 'ems_refresh_token';
  private REMEMBER_EMAIL_KEY = 'ems_remembered_email';
  private EXPLICIT_LOGOUT_KEY = 'ems_explicit_logout';
  readonly CSRF_TOKEN_KEY = 'ems_csrf_token';

  getToken(): string | null {
    try {
      return localStorage.getItem(this.AUTH_TOKEN_KEY) ?? this.inMemoryToken;
    } catch {
      return this.inMemoryToken;
    }
  }

  setToken(token: string): void {
    this.inMemoryToken = token;
    this.inMemoryExplicitLogout = false;
    try {
      localStorage.setItem(this.AUTH_TOKEN_KEY, token);
      sessionStorage.removeItem(this.EXPLICIT_LOGOUT_KEY);
    } catch {
      // Restricted iframe/browser environments fall back to memory only.
    }
  }

  /**
   * Clears every credential this device holds. The server-side session is
   * revoked separately by POST /auth/logout.
   */
  removeToken(): void {
    this.inMemoryToken = null;
    this.inMemoryCsrf = null;
    this.inMemoryExplicitLogout = true;
    try {
      localStorage.removeItem(this.AUTH_TOKEN_KEY);
      localStorage.removeItem(this.LEGACY_REFRESH_TOKEN_KEY);
      localStorage.removeItem(this.CSRF_TOKEN_KEY);
      sessionStorage.setItem(this.EXPLICIT_LOGOUT_KEY, 'true');
    } catch {
      // Memory fallback.
    }
  }

  removeTokenIfUnchanged(expected: string | null): boolean {
    const current = this.getToken();
    if (current && current !== expected) return false;
    this.removeToken();
    return true;
  }

  getCsrfToken(): string | null {
    try {
      return localStorage.getItem(this.CSRF_TOKEN_KEY) ?? this.inMemoryCsrf;
    } catch {
      return this.inMemoryCsrf;
    }
  }

  setCsrfToken(token: string | null | undefined): void {
    this.inMemoryCsrf = token && token.trim() ? token : null;
    try {
      if (this.inMemoryCsrf) localStorage.setItem(this.CSRF_TOKEN_KEY, this.inMemoryCsrf);
      else localStorage.removeItem(this.CSRF_TOKEN_KEY);
    } catch {
      // Memory fallback.
    }
  }

  getRememberedEmail(): string | null {
    try {
      return localStorage.getItem(this.REMEMBER_EMAIL_KEY) ?? this.inMemoryEmail;
    } catch {
      return this.inMemoryEmail;
    }
  }

  setRememberedEmail(email: string): void {
    this.inMemoryEmail = email;
    try {
      localStorage.setItem(this.REMEMBER_EMAIL_KEY, email);
    } catch {
      // Memory fallback.
    }
  }

  removeRememberedEmail(): void {
    this.inMemoryEmail = null;
    try {
      localStorage.removeItem(this.REMEMBER_EMAIL_KEY);
    } catch {
      // Memory fallback.
    }
  }

  isExplicitLogout(): boolean {
    try {
      return sessionStorage.getItem(this.EXPLICIT_LOGOUT_KEY) === 'true' || this.inMemoryExplicitLogout;
    } catch {
      return this.inMemoryExplicitLogout;
    }
  }

  setExplicitLogout(value: boolean): void {
    this.inMemoryExplicitLogout = value;
    try {
      if (value) sessionStorage.setItem(this.EXPLICIT_LOGOUT_KEY, 'true');
      else sessionStorage.removeItem(this.EXPLICIT_LOGOUT_KEY);
    } catch {
      // Memory fallback.
    }
  }

  /** Drops the refresh-token copy older bundles kept in localStorage. */
  purgeLegacyKeys(): void {
    try {
      localStorage.removeItem(this.LEGACY_REFRESH_TOKEN_KEY);
    } catch {
      // Nothing to purge when storage is unavailable.
    }
  }
}

export const tokenStorage = new LocalTokenStorage();

/**
 * The `X-CSRF-Token` header for cookie-authenticated calls.
 *
 * Prefers the stored token from the last login/refresh body; falls back to
 * the readable `csrfToken` cookie, which only works same-origin (dev proxy).
 * Absent is legitimate: no header is sent rather than an invented one.
 */
export function csrfHeader(): Record<string, string> {
  const fromMemory = tokenStorage.getCsrfToken();
  if (fromMemory) return { 'X-CSRF-Token': fromMemory };
  try {
    const match = document.cookie.match(/(?:^|;\s*)csrfToken=([^;]*)/);
    return match && match[1] ? { 'X-CSRF-Token': decodeURIComponent(match[1]) } : {};
  } catch {
    return {};
  }
}
