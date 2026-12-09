import React, { createContext, useContext, useEffect, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { User, LoginCredentials } from '../services/auth.service';
import {
  UserRole,
  hasPermission as checkHasPermission,
  hasAllPermissions as checkHasAllPermissions,
  hasAnyPermission as checkHasAnyPermission,
  canAccessRoute as checkCanAccessRoute,
  effectivePermissions,
} from '../config/permissions';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import {
  selectCurrentUser,
  selectAuthToken,
  selectIsAuthenticated,
  selectAuthLoading,
  selectMustChangePassword,
  selectSessionError,
  initSessionThunk,
  loginThunk,
  logoutThunk,
  sessionEnded,
  setCurrentUser,
  setMustChangePassword,
  setToken,
  switchRole as switchRoleAction,
} from '../store/slices/authSlice';
import { onSessionEvent } from '../lib/sessionEvents';
import { authService } from '../services/auth.service';
import { tokenStorage } from '../services/storage/tokenStorage';
import { selectRolePermissionsMatrix } from '../store/slices/permissionsSlice';

export type { UserRole };

export interface AuthContextType {
  currentUser: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** The server requires a password change before anything else. */
  mustChangePassword: boolean;
  /** Bootstrap could not reach the server; offer a retry rather than a sign-in. */
  sessionError: string | null;
  login: (credentials: LoginCredentials) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  switchRole: (role: UserRole) => void;
  hasPermission: (permission: string) => boolean;
  hasAllPermissions: (permissions: string[]) => boolean;
  hasAnyPermission: (permissions: string[]) => boolean;
  canAccessRoute: (routePath: string) => boolean;
  /*
   * Whether the server has told us what this user may do. `false` means
   * UNKNOWN, never "nothing" — see ProtectedRoute, which blocks rather than
   * rendering an application with every gated control silently missing.
   */
  permissionsResolved: boolean;
  /** Re-fetch the session, including permissions, after a failed resolve. */
  reloadSession: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const dispatch = useAppDispatch();
  const currentUser = useAppSelector(selectCurrentUser);
  const token = useAppSelector(selectAuthToken);
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const isLoading = useAppSelector(selectAuthLoading);
  const rolePermissionsMatrix = useAppSelector(selectRolePermissionsMatrix);
  const mustChangePassword = useAppSelector(selectMustChangePassword);
  const sessionError = useAppSelector(selectSessionError);
  const queryClient = useQueryClient();
  const currentUserId = currentUser?.id ?? null;
  const currentUserIdRef = useRef(currentUserId);
  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  // Initialize session automatically on mount
  useEffect(() => {
    dispatch(initSessionThunk());
  }, [dispatch]);

  /*
   * The one place a session ends outside an explicit logout: the API client
   * signals it, and here Redux and the query cache are cleared. ProtectedRoute
   * then redirects to /login, carrying the current location as `from`.
   */
  useEffect(() => {
    const endSession = () => {
      queryClient.clear();
      dispatch(sessionEnded());
    };

    const unsubscribe = onSessionEvent((event) => {
      if (event.type === 'password-change-required') {
        dispatch(setMustChangePassword(true));
      } else if (event.type === 'password-changed') {
        dispatch(setToken(event.token));
        if (event.user) dispatch(setCurrentUser(event.user));
        dispatch(setMustChangePassword(false));
      } else {
        endSession();
      }
    });

    // Another tab signed out, or signed in as someone else.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== tokenStorage.AUTH_TOKEN_KEY) return;
      if (!e.newValue) {
        if (currentUserIdRef.current) endSession();
        return;
      }
      if (e.oldValue === null || !currentUserIdRef.current) {
        dispatch(initSessionThunk());
        return;
      }
      void authService.getMe().then((res) => {
        if (res.success && res.user && res.user.id !== currentUserIdRef.current) {
          queryClient.clear();
          dispatch(setCurrentUser(res.user));
        }
      });
    };
    window.addEventListener('storage', onStorage);

    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [dispatch, queryClient]);

  const login = async (credentials: LoginCredentials) => {
    try {
      const resultAction = await dispatch(loginThunk(credentials));
      if (loginThunk.fulfilled.match(resultAction)) {
        return { success: true, message: resultAction.payload.message || 'Login successful' };
      } else {
        return { success: false, message: (resultAction.payload as string) || 'Authentication failed' };
      }
    } catch {
      return { success: false, message: 'Authentication server connection error.' };
    }
  };

  const logout = async () => {
    await dispatch(logoutThunk());
  };

  const switchRole = (role: UserRole) => {
    dispatch(switchRoleAction(role));
  };

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE SIGNED-IN USER IS JUDGED BY THE SERVER'S ANSWER, NOT BY THE MATRIX.
   *
   * These four read `currentUser.permissions`, which `/auth/login`,
   * `/auth/refresh` and `/auth/me` now carry, resolved by the same
   * `getPermissionsForRole` the API enforces with.
   *
   * `rolePermissionsMatrix` is still passed through. It is not a fallback for
   * this user — `effectivePermissions` wins whenever it is defined — it is what
   * the RBAC editing screens need in order to reason about the OTHER seven
   * roles, and the evaluators are shared with them.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const granted = effectivePermissions(currentUser);
  const permissionsResolved = !currentUser || granted !== undefined;

  const reloadSession = useCallback(() => {
    dispatch(initSessionThunk());
  }, [dispatch]);

  const hasPermission = useCallback(
    (permission: string) => {
      if (!currentUser) return false;
      return checkHasPermission(currentUser.role, permission, rolePermissionsMatrix, granted);
    },
    [currentUser, rolePermissionsMatrix, granted]
  );

  const hasAllPermissions = useCallback(
    (permissions: string[]) => {
      if (!currentUser) return false;
      return checkHasAllPermissions(currentUser.role, permissions, rolePermissionsMatrix, granted);
    },
    [currentUser, rolePermissionsMatrix, granted]
  );

  const hasAnyPermission = useCallback(
    (permissions: string[]) => {
      if (!currentUser) return false;
      return checkHasAnyPermission(currentUser.role, permissions, rolePermissionsMatrix, granted);
    },
    [currentUser, rolePermissionsMatrix, granted]
  );

  const canAccessRoute = useCallback(
    (routePath: string) => {
      if (!currentUser) return false;
      return checkCanAccessRoute(currentUser.role, routePath, rolePermissionsMatrix, granted);
    },
    [currentUser, rolePermissionsMatrix, granted]
  );

  return (
    <AuthContext.Provider
      value={{
        permissionsResolved,
        reloadSession,
        currentUser,
        token,
        isAuthenticated,
        isLoading,
        mustChangePassword,
        sessionError,
        login,
        logout,
        switchRole,
        hasPermission,
        hasAllPermissions,
        hasAnyPermission,
        canAccessRoute,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
