import React, { createContext, useContext, useEffect } from 'react';
import { ThemeSettings } from '../types/settings';
import { SETTINGS_UPDATED_EVENT } from '../services/settings.service';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import {
  selectThemeMode,
  selectResolvedTheme,
  selectThemeSettings,
  setThemeMode as setThemeModeAction,
  setResolvedTheme as setResolvedThemeAction,
  setThemeSettings as setThemeSettingsAction,
  toggleTheme as toggleThemeAction,
  ThemeMode,
  ResolvedTheme,
} from '../store/slices/themeSlice';

export type { ThemeMode, ResolvedTheme };

interface ThemeContextType {
  theme: ResolvedTheme;
  themeMode: ThemeMode;
  themeSettings: ThemeSettings;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  setTheme: (theme: ResolvedTheme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector(selectThemeMode);
  const resolvedTheme = useAppSelector(selectResolvedTheme);
  const themeSettings = useAppSelector(selectThemeSettings);

  // Listen for system settings update events
  useEffect(() => {
    const handleSettingsUpdate = (event: Event) => {
      const e = event as CustomEvent<{ theme?: Parameters<typeof setThemeSettingsAction>[0] }>;
      if (e.detail?.theme) {
        dispatch(setThemeSettingsAction(e.detail.theme));
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
  }, [dispatch]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const updateResolvedTheme = () => {
      let currentResolved: ResolvedTheme = 'light';
      if (themeMode === 'system') {
        currentResolved = mediaQuery.matches ? 'dark' : 'light';
      } else {
        currentResolved = themeMode;
      }

      dispatch(setResolvedThemeAction(currentResolved));

      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        if (currentResolved === 'dark') {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }

        root.setAttribute('data-accent', themeSettings.accentColor || 'indigo');
        root.setAttribute('data-density', themeSettings.density || 'comfortable');
        root.setAttribute('data-animations', themeSettings.enableAnimations ? 'true' : 'false');
      }
    };

    updateResolvedTheme();

    const handleMediaChange = () => {
      if (themeMode === 'system') {
        updateResolvedTheme();
      }
    };

    mediaQuery.addEventListener('change', handleMediaChange);
    return () => mediaQuery.removeEventListener('change', handleMediaChange);
  }, [dispatch, themeMode, themeSettings]);

  const setThemeMode = (mode: ThemeMode) => {
    dispatch(setThemeModeAction(mode));
  };

  const toggleTheme = () => {
    dispatch(toggleThemeAction());
  };

  const setTheme = (newTheme: ResolvedTheme) => {
    dispatch(setThemeModeAction(newTheme));
  };

  return (
    <ThemeContext.Provider value={{ theme: resolvedTheme, themeMode, themeSettings, setThemeMode, toggleTheme, setTheme }}>
      {/* MotionConfig (reduced motion) lives in MainLayout, so the sign-in pages do not load motion. */}
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
