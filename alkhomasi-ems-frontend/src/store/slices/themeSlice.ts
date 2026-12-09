import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { ThemeSettings } from '../../types/settings';
import { getSystemSettingsSync } from '../../services/settings.service';
import type { RootState } from '../index';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export interface ThemeState {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  themeSettings: ThemeSettings;
  /** The viewer picked a mode in this browser; the organisation default no longer overrides it. */
  hasUserPreference: boolean;
}

/*
 * Light/dark is the viewer's own choice, kept in this browser. The header
 * toggle used to save it as the ORGANISATION's theme (so an administrator
 * switching to dark switched everyone's default), and for everyone else it
 * threw a permission error from inside the reducer. The organisation's
 * theme is changed only from Settings › Theme.
 */
export const THEME_PREFERENCE_KEY = 'workpulse_theme_mode';
const isMode = (v: unknown): v is ThemeMode => v === 'light' || v === 'dark' || v === 'system';
function readStoredPreference(): ThemeMode | null {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_PREFERENCE_KEY) : null;
    return isMode(v) ? v : null;
  } catch {
    return null;
  }
}

const prefersDark = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;

const initialSettings = getSystemSettingsSync().theme;
const storedPreference = readStoredPreference();
const initialMode: ThemeMode = storedPreference ?? (isMode(initialSettings.mode) ? initialSettings.mode : 'system');
const initialResolved: ResolvedTheme =
  initialMode === 'system'
    ? prefersDark()
      ? 'dark'
      : 'light'
    : initialMode;

const initialState: ThemeState = {
  themeMode: initialMode,
  resolvedTheme: initialResolved,
  themeSettings: initialSettings,
  hasUserPreference: storedPreference !== null,
};

export const themeSlice = createSlice({
  name: 'theme',
  initialState,
  reducers: {
    setThemeMode: (state, action: PayloadAction<ThemeMode>) => {
      state.themeMode = action.payload;
      state.hasUserPreference = true;

      let resolved: ResolvedTheme = 'light';
      if (action.payload === 'system') {
        resolved = prefersDark() ? 'dark' : 'light';
      } else {
        resolved = action.payload;
      }
      state.resolvedTheme = resolved;

      // Apply to DOM
      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        if (resolved === 'dark') {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }

    },
    setResolvedTheme: (state, action: PayloadAction<ResolvedTheme>) => {
      state.resolvedTheme = action.payload;
      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        if (action.payload === 'dark') {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }
    },
    setThemeSettings: (state, action: PayloadAction<ThemeSettings>) => {
      state.themeSettings = action.payload;
      // The organisation default applies only until the viewer has chosen.
      if (!state.hasUserPreference) state.themeMode = isMode(action.payload.mode) ? action.payload.mode : 'system';
    },
    toggleTheme: (state) => {
      const nextMode: ThemeMode = state.resolvedTheme === 'dark' ? 'light' : 'dark';
      state.themeMode = nextMode;
      state.resolvedTheme = nextMode;
      state.hasUserPreference = true;

      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        if (nextMode === 'dark') {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }
    },
  },
});

export const { setThemeMode, setResolvedTheme, setThemeSettings, toggleTheme } = themeSlice.actions;

export const selectThemeState = (state: RootState) => state.theme;
export const selectThemeMode = (state: RootState) => state.theme.themeMode;
export const selectResolvedTheme = (state: RootState) => state.theme.resolvedTheme;
export const selectThemeSettings = (state: RootState) => state.theme.themeSettings;

export default themeSlice.reducer;
