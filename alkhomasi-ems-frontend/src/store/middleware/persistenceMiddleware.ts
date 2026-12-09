import { Middleware, UnknownAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

export const persistenceMiddleware: Middleware = (store) => (next) => (action: unknown) => {
  const result = next(action);
  const state = store.getState() as RootState;
  const act = action as UnknownAction;

  // Persist the viewer's own light/dark choice (not the organisation default arriving from settings).
  if (act.type === 'theme/setThemeMode' || act.type === 'theme/toggleTheme') {
    try {
      // Same key as before, so existing choices survive (themeSlice reads it back).
      localStorage.setItem('workpulse_theme_mode', state.theme?.themeMode);
    } catch {
      // Storage access blocked or unavailable
    }
  }

  // Persist table filters changes
  if (act.type?.startsWith('filters/')) {
    try {
      localStorage.setItem('workpulse_employee_filters', JSON.stringify(state.filters?.employee));
    } catch {
      // Storage access blocked or unavailable
    }
  }

  return result;
};
