/**
 * Session lifecycle signals from the data layer to the UI.
 *
 * The API client knows when a session is over (refresh refused) or when the
 * server demands a password change; only the React tree can clear Redux,
 * the query cache and route. One event name, one listener (AuthProvider).
 */
import type { User } from '../domain/auth.domain';

export type SessionEvent =
  | { type: 'expired' }
  /** The server re-issued the session after a password change. */
  | { type: 'password-changed'; token: string; user?: User }
  | { type: 'password-change-required' };

const EVENT_NAME = 'ems:session';

export function emitSessionEvent(event: SessionEvent): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SessionEvent>(EVENT_NAME, { detail: event }));
}

export function onSessionEvent(listener: (event: SessionEvent) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => listener((e as CustomEvent<SessionEvent>).detail);
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
