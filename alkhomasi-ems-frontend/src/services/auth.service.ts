// The single entry point for authentication against the backend.
// Endpoints: POST /auth/login, /auth/logout, /auth/refresh, /auth/forgot-password,
// /auth/reset-password, /auth/change-password; GET /auth/me.

import { User, LoginCredentials, AuthResponse } from '../domain/auth.domain';
import { tokenStorage } from './storage/tokenStorage';
import { apiClient, refreshAccessToken } from './api/client';
import { emitSessionEvent } from '../lib/sessionEvents';

export type { User, LoginCredentials, AuthResponse };

export interface SessionResponse extends AuthResponse {
  /** Set when the server requires a password change before anything else. */
  mustChangePassword?: boolean;
  /**
   * Why there is no user: `unauthenticated` (no or dead session) or
   * `unavailable` (network/server failure — the session may still be valid).
   */
  failure?: 'unauthenticated' | 'unavailable';
}

interface LoginPayload {
  accessToken: string;
  user: User & { mustChangePassword?: boolean };
  mustChangePassword?: boolean;
  csrfToken?: string;
}

/**
 * Decodes a JWT payload for display purposes only. The payload is unverified;
 * every access decision is made by the server.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
        .join('')
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function messageFrom(err: unknown, fallback: string): string {
  const candidate = (err as { message?: string })?.message;
  return candidate && candidate.trim() ? candidate : fallback;
}

function statusOf(err: unknown): number | undefined {
  return (err as { status?: number })?.status;
}

/** 401, or a 403 that is about the session itself, means "nobody is signed in". */
function isAuthFailure(err: unknown): boolean {
  const status = statusOf(err);
  return status === 401 || status === 403;
}

export class AuthService {
  async login({ email, password, rememberMe }: LoginCredentials): Promise<SessionResponse> {
    try {
      const res = await apiClient.post<LoginPayload>(
        '/auth/login',
        { email: (email || '').trim().toLowerCase(), password },
        { skipToast: true }
      );

      // The refresh token travels only as an httpOnly cookie; the body copy is ignored.
      const { accessToken, user, csrfToken } = res.data;
      tokenStorage.setToken(accessToken);
      tokenStorage.setCsrfToken(csrfToken);

      if (rememberMe) tokenStorage.setRememberedEmail(email);
      else tokenStorage.removeRememberedEmail();

      return {
        success: true,
        message: res.message,
        token: accessToken,
        user,
        mustChangePassword: Boolean(res.data.mustChangePassword ?? user?.mustChangePassword),
      };
    } catch (err) {
      // The server's message is shown as-is; it is deliberately generic.
      return {
        success: false,
        message: messageFrom(err, 'Sign-in failed. Please check your credentials and try again.'),
      };
    }
  }

  /**
   * Revokes the session on the server, then clears this device regardless.
   * An expired access token is refreshed and the call retried by the client.
   */
  async logout(): Promise<AuthResponse> {
    let message = 'You have been signed out.';
    try {
      const res = await apiClient.post<null>('/auth/logout', {}, { skipToast: true });
      message = res.message || message;
    } catch {
      // A failed call still clears this device; the session may already be gone.
    } finally {
      tokenStorage.removeToken();
    }
    return { success: true, message };
  }

  async forgotPassword(email: string): Promise<AuthResponse> {
    try {
      const res = await apiClient.post<null>('/auth/forgot-password', { email }, { skipToast: true });
      return { success: true, message: res.message };
    } catch (err) {
      return { success: false, message: messageFrom(err, 'The reset request could not be submitted.') };
    }
  }

  async resetPassword(token: string, newPassword: string): Promise<AuthResponse> {
    try {
      const res = await apiClient.post<null>('/auth/reset-password', { token, newPassword }, { skipToast: true });
      return { success: true, message: res.message };
    } catch (err) {
      return { success: false, message: messageFrom(err, 'The password could not be reset.') };
    }
  }

  /**
   * Changes the password. The server revokes every other session and re-issues
   * this one: the old access token stops working, so the new access and CSRF
   * tokens from the response must be stored.
   */
  async changePassword(currentPassword: string, newPassword: string): Promise<AuthResponse> {
    try {
      const res = await apiClient.post<{ accessToken?: string; csrfToken?: string; user?: User } | null>(
        '/auth/change-password',
        { currentPassword, newPassword },
        { skipToast: true }
      );
      const accessToken = res.data?.accessToken;
      if (accessToken) {
        tokenStorage.setToken(accessToken);
        tokenStorage.setCsrfToken(res.data?.csrfToken);
        emitSessionEvent({ type: 'password-changed', token: accessToken, user: res.data?.user });
      } else {
        // An API that does not re-issue the session has revoked this one.
        tokenStorage.removeToken();
        emitSessionEvent({ type: 'expired' });
      }
      return { success: true, message: res.message };
    } catch (err) {
      return { success: false, message: messageFrom(err, 'The password could not be changed.') };
    }
  }

  /**
   * Asks the server who the caller is.
   *
   * With no stored access token the refresh cookie may still be valid, so a
   * refresh is tried first. Credentials are cleared only on an auth failure;
   * a network or server error is reported as `unavailable` so the UI can offer
   * a retry instead of signing the user out.
   */
  async getMe(): Promise<SessionResponse> {
    if (!tokenStorage.getToken()) {
      // After an explicit sign-out in this tab, do not silently sign back in.
      if (tokenStorage.isExplicitLogout()) {
        return { success: false, message: 'No active session.', failure: 'unauthenticated' };
      }
      const outcome = await refreshAccessToken(null);
      if (outcome === 'rejected') {
        return { success: false, message: 'No active session.', failure: 'unauthenticated' };
      }
      if (outcome === 'unavailable') {
        return { success: false, message: 'The server could not be reached.', failure: 'unavailable' };
      }
    }

    try {
      const res = await apiClient.get<{ user: User & { mustChangePassword?: boolean }; mustChangePassword?: boolean }>(
        '/auth/me',
        { skipToast: true }
      );
      return {
        success: true,
        message: res.message,
        token: tokenStorage.getToken() ?? undefined,
        user: res.data.user,
        mustChangePassword: Boolean(res.data.mustChangePassword ?? res.data.user?.mustChangePassword),
      };
    } catch (err) {
      if (isAuthFailure(err)) {
        tokenStorage.removeToken();
        return {
          success: false,
          message: messageFrom(err, 'Your session is no longer valid. Please sign in again.'),
          failure: 'unauthenticated',
        };
      }
      return {
        success: false,
        message: messageFrom(err, 'Your session could not be verified. Please try again.'),
        failure: 'unavailable',
      };
    }
  }

  getRememberedEmail(): string {
    return tokenStorage.getRememberedEmail() || '';
  }

  getStoredToken(): string | null {
    return tokenStorage.getToken();
  }

  async getUsers(): Promise<User[]> {
    const res = await apiClient.get<User[]>('/users', { params: { limit: 200 } });
    return (res.data as User[]) || [];
  }
}

export const authService = new AuthService();
