import { describe, expect, it, vi } from 'vitest';
import reducer, { setThemeMode, setThemeSettings, toggleTheme, type ThemeState } from './themeSlice';
import { settingsService } from '../../services/settings.service';
import type { ThemeSettings } from '../../types/settings';

const org = (mode: ThemeSettings['mode']) => ({ mode, accentColor: 'indigo', density: 'comfortable', showCompanyLogo: true, enableAnimations: true, sidebarCollapsedByDefault: false } as ThemeSettings);
const base = (over: Partial<ThemeState> = {}): ThemeState => ({
  themeMode: 'system', resolvedTheme: 'light', themeSettings: org('system'), hasUserPreference: false, ...over,
});

describe('theme preference', () => {
  it('follows the organisation default until the viewer chooses', () => {
    expect(reducer(base(), setThemeSettings(org('dark'))).themeMode).toBe('dark');
  });

  it("keeps the viewer's choice when organisation settings arrive", () => {
    const chosen = reducer(base(), setThemeMode('light'));
    expect(chosen.hasUserPreference).toBe(true);
    expect(reducer(chosen, setThemeSettings(org('dark'))).themeMode).toBe('light');
  });

  it('never writes the organisation theme from the toggle', () => {
    const spy = vi.spyOn(settingsService, 'updateTheme');
    reducer(base(), setThemeMode('dark'));
    reducer(base({ resolvedTheme: 'dark' }), toggleTheme());
    expect(spy).not.toHaveBeenCalled();
  });
});
