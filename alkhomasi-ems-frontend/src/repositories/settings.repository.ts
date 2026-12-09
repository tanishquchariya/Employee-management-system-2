import { SystemSettings } from '../domain/settings.domain';
import { apiClient } from '../services/api/client';
import { PERMISSIONS, holdsAnyServicePermission } from '../config/permissions';

export const SETTINGS_STORAGE_KEY = 'workpulse_system_settings_v1';
export const SETTINGS_UPDATED_EVENT = 'workpulse-settings-updated';

/**
 * Settings live on the server; every rules engine reads them from there. The
 * localStorage copy is a read-through cache only, so the theme and formatting
 * preferences can be applied on first paint before the API responds. It is never
 * the source of truth — a stale cache cannot change how payroll or leave behave.
 */
export class SettingsRepository {
  getSettingsSync(): SystemSettings | null {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private cache(settings: SystemSettings): SystemSettings {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      } catch {
        // Quota or private-mode failures are not fatal; the API remains authoritative.
      }
      window.dispatchEvent(new CustomEvent(SETTINGS_UPDATED_EVENT, { detail: settings }));
    }
    return settings;
  }

  /**
   * Reads settings from the server.
   *
   * Callers holding `settings.manage` get the full document; everyone else gets
   * `/config`, which carries the rules governing their own attendance, leave
   * and pay. Both paths return real configured values.
   *
   * THERE IS NO DEFAULT FALLBACK, deliberately. This previously merged the
   * shipped frontend defaults over whatever it managed to fetch, so a failure
   * produced a page of plausible wrong numbers with no error — an administrator
   * could set the grace period to 45 minutes and every non-privileged user
   * would still see 15, silently and indefinitely. A failure now throws and is
   * surfaced. Wrong numbers presented as authoritative are worse than an error.
   */
  async getSettings(): Promise<SystemSettings | null> {
    // Without settings.manage `/settings` is refused, so ask `/config` directly (no 403 on every page load).
    if (holdsAnyServicePermission([PERMISSIONS.SETTINGS_MANAGE])) {
      try {
        const res = await apiClient.get<SystemSettings>('/settings', { skipToast: true });
        if (res.data) return this.cache(res.data);
      } catch (error) {
        // 403 (permissions changed since sign-in) falls through to /config;
        // anything else is a real failure and must not be masked.
        const status = (error as { status?: number })?.status;
        if (status !== 403) throw error;
      }
    }

    const res = await apiClient.get<SystemSettings>('/config', { skipToast: true });
    if (!res.data) {
      throw new Error('The server returned no configuration. Settings-dependent values cannot be displayed.');
    }
    return this.cache(res.data);
  }

  /** Persists section by section, mirroring the server's per-section validation. */
  async saveSettings(settings: SystemSettings): Promise<SystemSettings> {
    const sections = [
      'organization', 'theme', 'notifications', 'emailTemplates',
      'attendanceRules', 'payrollRules', 'leaveRules', 'general',
    ] as const;

    let latest: SystemSettings = settings;
    for (const section of sections) {
      const value = (settings as unknown as Record<string, unknown>)[section];
      if (value === undefined) continue;
      const res = await apiClient.put<SystemSettings>(`/settings/${section}`, value);
      if (res.data) latest = res.data;
    }

    return this.cache(latest);
  }

  async saveSection(section: string, value: unknown): Promise<SystemSettings> {
    const res = await apiClient.put<SystemSettings>(`/settings/${section}`, value);
    return this.cache(res.data);
  }

  async resetToDefaults(): Promise<SystemSettings> {
    const res = await apiClient.post<SystemSettings>('/settings/reset', {});
    return this.cache(res.data);
  }
}

export const settingsRepository = new SettingsRepository();
