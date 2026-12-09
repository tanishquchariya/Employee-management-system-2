import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import { User, LoginCredentials, authService } from '../../services/auth.service';
import { queryClient } from '../../lib/queryClient';
import { UserRole } from '../../config/permissions';
import type { RootState } from '../index';

export interface AuthState {
  currentUser: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /** The server requires a password change before anything else. */
  mustChangePassword: boolean;
  /** Bootstrap could not reach the server; the session may still be valid. */
  sessionError: string | null;
}

const initialState: AuthState = {
  currentUser: null,
  token: authService.getStoredToken(),
  isAuthenticated: false,
  isLoading: true,
  error: null,
  mustChangePassword: false,
  sessionError: null,
};

type SessionPayload = { user: User | null; token: string | null; mustChangePassword: boolean };

export const initSessionThunk = createAsyncThunk<SessionPayload, void, { rejectValue: string }>(
  'auth/initSession',
  async (_, { rejectWithValue }) => {
    const res = await authService.getMe();
    if (res.success && res.user) {
      return {
        user: res.user,
        token: authService.getStoredToken(),
        mustChangePassword: Boolean(res.mustChangePassword),
      };
    }
    if (res.failure === 'unavailable') return rejectWithValue(res.message);
    return { user: null, token: null, mustChangePassword: false };
  }
);

export const loginThunk = createAsyncThunk(
  'auth/login',
  async (credentials: LoginCredentials, { rejectWithValue }) => {
    try {
      const res = await authService.login(credentials);
      if (res.success && res.user && res.token) {
        // Nothing cached for a previous user may survive into this session.
        queryClient.clear();
        return {
          user: res.user,
          token: res.token,
          message: res.message,
          mustChangePassword: Boolean(res.mustChangePassword),
        };
      }
      return rejectWithValue(res.message || 'Authentication failed.');
    } catch (err) {
      return rejectWithValue((err as Error)?.message || 'Authentication server error.');
    }
  }
);

export const logoutThunk = createAsyncThunk('auth/logout', async () => {
  try {
    await authService.logout();
  } finally {
    queryClient.clear();
  }
  return true;
});

function clearSession(state: AuthState) {
  state.currentUser = null;
  state.token = null;
  state.isAuthenticated = false;
  state.mustChangePassword = false;
  state.sessionError = null;
}

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCurrentUser: (state, action: PayloadAction<User | null>) => {
      state.currentUser = action.payload;
      state.isAuthenticated = !!state.token && !!action.payload;
    },
    setToken: (state, action: PayloadAction<string | null>) => {
      state.token = action.payload;
      state.isAuthenticated = !!action.payload && !!state.currentUser;
    },
    /**
     * Role is assigned by the server and cannot be changed from the browser.
     * The action is kept so the existing controls stay wired; it records the
     * attempt and leaves the session untouched.
     */
    switchRole: (state, action: PayloadAction<UserRole>) => {
      const requested = action.payload;
      if (state.currentUser && state.currentUser.role !== requested) {
        state.error = `Your role is set by an administrator. You are signed in as ${state.currentUser.role}.`;
      }
    },
    setMustChangePassword: (state, action: PayloadAction<boolean>) => {
      state.mustChangePassword = action.payload;
    },
    /** The session ended outside a logout (expired, revoked, other tab). */
    sessionEnded: (state) => {
      clearSession(state);
      state.isLoading = false;
      state.error = null;
    },
    clearAuth: (state) => {
      clearSession(state);
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(initSessionThunk.pending, (state) => {
        state.isLoading = true;
        state.sessionError = null;
      })
      .addCase(initSessionThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.currentUser = action.payload.user;
        state.token = action.payload.token;
        state.isAuthenticated = !!action.payload.token && !!action.payload.user;
        state.mustChangePassword = action.payload.mustChangePassword;
        state.sessionError = null;
      })
      .addCase(initSessionThunk.rejected, (state, action) => {
        // Not signed out: the credentials are kept so a retry can succeed.
        state.isLoading = false;
        state.currentUser = null;
        state.isAuthenticated = false;
        state.sessionError = action.payload || 'Your session could not be verified.';
      })
      .addCase(loginThunk.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(loginThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.currentUser = action.payload.user;
        state.token = action.payload.token;
        state.isAuthenticated = true;
        state.mustChangePassword = action.payload.mustChangePassword;
        state.sessionError = null;
        state.error = null;
      })
      .addCase(loginThunk.rejected, (state, action) => {
        state.isLoading = false;
        state.error = (action.payload as string) || 'Login failed';
      })
      .addCase(logoutThunk.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(logoutThunk.fulfilled, (state) => {
        state.isLoading = false;
        clearSession(state);
        state.error = null;
      })
      .addCase(logoutThunk.rejected, (state) => {
        state.isLoading = false;
        clearSession(state);
      });
  },
});

export const {
  setCurrentUser,
  setToken,
  switchRole,
  setMustChangePassword,
  sessionEnded,
  clearAuth,
} = authSlice.actions;

export const selectAuthState = (state: RootState) => state.auth;
export const selectCurrentUser = (state: RootState) => state.auth.currentUser;
export const selectIsAuthenticated = (state: RootState) => state.auth.isAuthenticated;
export const selectAuthLoading = (state: RootState) => state.auth.isLoading;
export const selectAuthToken = (state: RootState) => state.auth.token;
export const selectMustChangePassword = (state: RootState) => state.auth.mustChangePassword;
export const selectSessionError = (state: RootState) => state.auth.sessionError;

export default authSlice.reducer;
