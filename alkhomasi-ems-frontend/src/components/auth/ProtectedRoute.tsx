import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { Shield, Loader2, ShieldAlert, RefreshCw, LogOut, WifiOff } from 'lucide-react';

const CHANGE_PASSWORD_PATH = '/change-password';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredPermission?: string;
  /**
   * Only require a signed-in session: no permission check and no forced
   * password-change redirect (used by the change-password page itself).
   */
  sessionOnly?: boolean;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  requiredPermission,
  sessionOnly = false,
}) => {
  /*
   * `canAccessRoute` comes from the CONTEXT, not from the config module.
   *
   * It was imported directly and called as `canAccessRoute(currentUser.role,
   * path)` — with no matrix and no granted list, so it fell through to
   * `getRolePermissionsMatrix()` and judged every route by the compiled-in
   * defaults, regardless of what the server had said. The context version
   * threads the user's own server-resolved permissions.
   */
  const {
    currentUser,
    isAuthenticated,
    isLoading,
    hasPermission,
    canAccessRoute,
    permissionsResolved,
    reloadSession,
    logout,
    mustChangePassword,
    sessionError,
  } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4" role="status" aria-live="polite">
        <div className="flex flex-col items-center gap-4 text-center max-w-sm">
          <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center motion-safe:animate-bounce">
            <Shield className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-foreground">Checking your session…</h3>
            <p className="text-xs text-muted-foreground">This takes a moment after a reload.</p>
          </div>
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
        </div>
      </div>
    );
  }

  // The server could not be reached: the session may be fine, so offer a retry.
  if (sessionError && !currentUser) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <div className="flex flex-col items-center gap-4 text-center max-w-sm">
          <div className="h-12 w-12 rounded-2xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center">
            <WifiOff className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-foreground">Session could not be verified</h3>
            <p className="text-xs text-muted-foreground">{sessionError}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={reloadSession}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
            <button
              type="button"
              onClick={() => { void logout(); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !currentUser) {
    // Returning to the change-password form after its success would loop.
    const from = location.pathname === CHANGE_PASSWORD_PATH ? undefined : location;
    return <Navigate to="/login" state={from ? { from } : undefined} replace />;
  }

  if (sessionOnly) return <>{children}</>;

  if (mustChangePassword) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * FAIL CLOSED WHEN THE SERVER HAS NOT SAID WHAT THIS USER MAY DO.
   *
   * A signed-in session with no `permissions` in its payload is UNKNOWN, not
   * empty — a transient 500, a proxy hiccup, or an older API build. Falling
   * back to the compiled-in defaults here is precisely the divergence this
   * change removes, and rendering an application with every gated control
   * silently missing is worse than saying so.
   *
   * Blocking with no way out would be its own defect, so the state offers both
   * a retry and a way to sign out.
   * ─────────────────────────────────────────────────────────────────────────
   */
  if (!permissionsResolved) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <div className="flex flex-col items-center gap-4 text-center max-w-sm">
          <div className="h-12 w-12 rounded-2xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-foreground">Permissions unavailable</h3>
            <p className="text-xs text-muted-foreground">
              The server has not confirmed what this account may access, so nothing is shown rather
              than guessing. Your data is unaffected.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={reloadSession}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
            <button
              type="button"
              onClick={() => { void logout(); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Explicit permission check if passed
  if (requiredPermission && !hasPermission(requiredPermission)) {
    return <Navigate to="/403" replace />;
  }

  // Automatic route authorization check against centralized permissions config
  if (!requiredPermission && !canAccessRoute(location.pathname)) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
};
