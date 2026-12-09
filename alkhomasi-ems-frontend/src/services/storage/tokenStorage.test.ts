import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tokenStorage, csrfHeader } from './tokenStorage';

function clearCookies() {
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
}

describe('tokenStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.removeToken();
    tokenStorage.setExplicitLogout(false);
    clearCookies();
  });
  afterEach(() => clearCookies());

  it('stores and clears the access token in localStorage', () => {
    tokenStorage.setToken('abc');
    expect(tokenStorage.getToken()).toBe('abc');
    expect(localStorage.getItem(tokenStorage.AUTH_TOKEN_KEY)).toBe('abc');

    tokenStorage.removeToken();
    expect(tokenStorage.getToken()).toBeNull();
    expect(tokenStorage.isExplicitLogout()).toBe(true);
  });

  it('clears the explicit-logout flag on a new token', () => {
    tokenStorage.removeToken();
    tokenStorage.setToken('next');
    expect(tokenStorage.isExplicitLogout()).toBe(false);
  });

  it('purges the legacy refresh-token key', () => {
    localStorage.setItem(tokenStorage.LEGACY_REFRESH_TOKEN_KEY, 'old-refresh');
    tokenStorage.purgeLegacyKeys();
    expect(localStorage.getItem(tokenStorage.LEGACY_REFRESH_TOKEN_KEY)).toBeNull();
  });

  it('does not wipe a token another tab wrote meanwhile', () => {
    tokenStorage.setToken('stale');
    localStorage.setItem(tokenStorage.AUTH_TOKEN_KEY, 'fresh-from-other-tab');
    expect(tokenStorage.removeTokenIfUnchanged('stale')).toBe(false);
    expect(tokenStorage.getToken()).toBe('fresh-from-other-tab');

    expect(tokenStorage.removeTokenIfUnchanged('fresh-from-other-tab')).toBe(true);
    expect(tokenStorage.getToken()).toBeNull();
  });

  it('keeps the CSRF token across reloads and tabs, and drops it on sign-out', () => {
    tokenStorage.setCsrfToken('csrf-1');
    expect(tokenStorage.getCsrfToken()).toBe('csrf-1');
    expect(localStorage.getItem(tokenStorage.CSRF_TOKEN_KEY)).toBe('csrf-1');

    // Another tab's refresh rotated it.
    localStorage.setItem(tokenStorage.CSRF_TOKEN_KEY, 'csrf-2');
    expect(tokenStorage.getCsrfToken()).toBe('csrf-2');

    tokenStorage.removeToken();
    expect(tokenStorage.getCsrfToken()).toBeNull();
    expect(localStorage.getItem(tokenStorage.CSRF_TOKEN_KEY)).toBeNull();
  });
});

describe('csrfHeader', () => {
  beforeEach(() => {
    tokenStorage.setCsrfToken(null);
    clearCookies();
  });

  it('sends nothing when no token is known', () => {
    expect(csrfHeader()).toEqual({});
  });

  it('falls back to the readable cookie (same-origin dev)', () => {
    document.cookie = 'csrfToken=from%20cookie; path=/';
    expect(csrfHeader()).toEqual({ 'X-CSRF-Token': 'from cookie' });
  });

  it('prefers the stored token from the response body over the cookie', () => {
    document.cookie = 'csrfToken=cookie-value; path=/';
    tokenStorage.setCsrfToken('body-value');
    expect(csrfHeader()).toEqual({ 'X-CSRF-Token': 'body-value' });
  });
});
