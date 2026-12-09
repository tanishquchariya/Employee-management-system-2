import { settingsRepository, SettingsRepository } from '../repositories/settings.repository';
import {
  SystemSettings,
  OrganizationSettings,
  ThemeSettings,
  RolePermissionConfig,
  NotificationSettings,
  EmailTemplate,
  AttendanceRules,
  PayrollRules,
  LeaveRules,
  GeneralConfig,
  FnfRules,
  InvoicingSettings,
  AuditRetentionSettings,
} from '../domain/settings.domain';
import { INITIAL_SETTINGS } from '../config/settingsDefaults';
import {
  assertServicePermission,
  PERMISSIONS,
  getRolePermissionsMatrix,
  saveRolePermissionsMatrix,
} from '../config/permissions';
import { SETTINGS_UPDATED_EVENT, SETTINGS_STORAGE_KEY } from '../repositories/settings.repository';

export { INITIAL_SETTINGS, SETTINGS_UPDATED_EVENT, SETTINGS_STORAGE_KEY };

export class SettingsService {
  constructor(private settingsRepo: SettingsRepository = settingsRepository) {}

  /**
   * The cached settings for synchronous first paint, or the shape placeholder
   * when nothing is cached yet.
   *
   * This is a pure read. It previously wrote INITIAL_SETTINGS back to the
   * server whenever the cache was empty — so the first load in any new browser
   * PUT a blank organisation block, which the server correctly rejected with a
   * 422 that nothing caught.
   */
  /**
   * The cached settings, for synchronous first paint only.
   *
   * INITIAL_SETTINGS is a shape placeholder so the app can render before the
   * first response arrives — it is not a fallback for a failed fetch. Anything
   * that must show a real configured value has to await `getSettings()`;
   * reading a rule from here would reintroduce the defect this comment exists
   * to describe.
   */
  getSettingsSync(): SystemSettings {
    return this.settingsRepo.getSettingsSync() ?? INITIAL_SETTINGS;
  }

  /**
   * Reads authoritative settings from the server.
   *
   * Failures propagate. This used to fall back to the shipped defaults, which
   * turned a fetch failure into a page of plausible wrong numbers — the defect
   * that made an administrator's configured grace period invisible to every
   * non-privileged user.
   */
  async getSettings(): Promise<SystemSettings> {
    const fromServer = await this.settingsRepo.getSettings();
    if (!fromServer) {
      throw new Error('Settings could not be loaded from the server.');
    }
    return fromServer;
  }

  async saveSettings(settings: SystemSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'save system settings');
    return this.settingsRepo.saveSettings(settings);
  }

  async updateOrganization(org: OrganizationSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update organization settings');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('organization', org);
  }

  async updateTheme(theme: ThemeSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update theme settings');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('theme', theme);
  }

  async updateRolePermissions(roles: RolePermissionConfig[]): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update role permissions');
    // Keep the in-browser matrix the RBAC screens read in step with the save.
    const matrix = getRolePermissionsMatrix();
    roles.forEach((rc) => {
      matrix[rc.role] = rc.permissions || [];
    });
    saveRolePermissionsMatrix(matrix);
    const current = await this.getSettings();
    const updated = { ...current, rolePermissions: roles };
    return this.saveSettings(updated);
  }

  async updateNotifications(notifications: NotificationSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update notification settings');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('notifications', notifications);
  }

  async updateEmailTemplates(templates: EmailTemplate[]): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update email templates');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('emailTemplates', templates);
  }

  async updateAttendanceRules(rules: AttendanceRules): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update attendance rules');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('attendanceRules', rules);
  }

  async updatePayrollRules(rules: PayrollRules): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update payroll rules');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('payrollRules', rules);
  }

  async updateLeaveRules(rules: LeaveRules): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update leave rules');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('leaveRules', rules);
  }

  async updateAuditRetention(retention: AuditRetentionSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update audit retention policy');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('auditRetention', retention);
  }

  async updateFnfRules(rules: FnfRules): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update Full & Final rules');
    return this.settingsRepo.saveSection('fnfRules', rules);
  }

  async updateInvoicing(invoicing: InvoicingSettings): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update invoicing settings');
    return this.settingsRepo.saveSection('invoicing', invoicing);
  }

  async updateGeneral(general: GeneralConfig): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'update general settings');
    // Sends only this section, so an unrelated block cannot be re-submitted
    // (and re-validated) as a side effect of changing something else.
    return this.settingsRepo.saveSection('general', general);
  }

  async resetAllSettings(): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'reset all system settings');
    return this.saveSettings(INITIAL_SETTINGS);
  }

  async exportSettings(): Promise<string> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'export system settings');
    // Read from the server rather than the cache: an export is a record of what
    // is configured, and exporting a stale or partially-populated cache would
    // produce a file that silently disagrees with the system it came from.
    const settings = await this.getSettings();
    return JSON.stringify(settings, null, 2);
  }

  async importSettings(jsonString: string): Promise<SystemSettings> {
    assertServicePermission(PERMISSIONS.SETTINGS_MANAGE, 'import system settings');
    try {
      const parsed = JSON.parse(jsonString) as SystemSettings;
      if (!parsed.organization || !parsed.theme) {
        throw new Error('Invalid settings backup structure');
      }
      return this.saveSettings(parsed);
    } catch (err) {
      throw new Error((err as Error)?.message || 'Failed to parse JSON settings file.');
    }
  }
}

export const settingsService = new SettingsService();

/** Cached settings for synchronous first paint (see getSettingsSync). */
export function getSystemSettingsSync(): SystemSettings {
  return settingsService.getSettingsSync();
}
