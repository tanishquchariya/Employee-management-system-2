import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { DataLoadError } from '../../components/common/StateView';
import { todayKey } from '../../config/locale';
import { envConfig } from '../../config/env.config';
import {
  Building2,
  Palette,
  ShieldCheck,
  Bell,
  Mail,
  Clock,
  CreditCard,
  Calendar,
  Archive,
  Settings2,
  UserMinus,
  ReceiptIndianRupee,
} from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { PageSkeleton } from '../../components/common/PageSkeleton';
import { settingsService } from '../../services/settings.service';
import { SystemSettingsData } from '../../types/settings';
import { useToast } from '../../context/ToastContext';

// Tabs
import { OrganizationTab } from './tabs/OrganizationTab';
import { ThemeTab } from './tabs/ThemeTab';
import { PermissionsTab } from './tabs/PermissionsTab';
import { NotificationsTab } from './tabs/NotificationsTab';
import { EmailTemplatesTab } from './tabs/EmailTemplatesTab';
import { AttendanceRulesTab } from './tabs/AttendanceRulesTab';
import { PayrollRulesTab } from './tabs/PayrollRulesTab';
import { LeaveRulesTab } from './tabs/LeaveRulesTab';
import { GeneralConfigTab } from './tabs/GeneralConfigTab';
import { AuditRetentionTab } from './tabs/AuditRetentionTab';
import { FnfRulesTab } from './tabs/FnfRulesTab';
import { InvoicingTab } from './tabs/InvoicingTab';
import { DEFAULT_FNF_RULES, DEFAULT_INVOICING } from '../../config/settingsDefaults';
import type {
  FnfRules,
  InvoicingSettings,
  OrganizationSettings,
  ThemeSettings,
  RolePermissionConfig,
  NotificationSettings,
  EmailTemplate,
  AttendanceRules,
  PayrollRules,
  LeaveRules,
  AuditRetentionSettings,
  GeneralConfig,
} from '../../types/settings';

type ActiveSettingsTab =
  | 'organization'
  | 'theme'
  | 'permissions'
  | 'notifications'
  | 'email_templates'
  | 'attendance'
  | 'payroll'
  | 'leave'
  | 'audit_retention'
  | 'fnf'
  | 'invoicing'
  | 'general';

export const SettingsPage: React.FC = () => {
  const { addToast } = useToast();
  const [activeTab, setActiveTab] = useState<ActiveSettingsTab>('organization');

  /*
   * Loaded through the shared settings query, and every save writes the
   * server's response back into that cache and invalidates it, so other
   * screens reading queryKeys.settings.system() see the change too.
   */
  const queryClient = useQueryClient();
  const {
    data: settings,
    isLoading: loading,
    isError: loadFailed,
    refetch: retryLoad,
  } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
  });

  const saveMutation = useMutation({
    mutationFn: (request: () => Promise<SystemSettingsData>) => request(),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.settings.system(), updated);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.system() }),
  });
  const save = (request: () => Promise<SystemSettingsData>) => saveMutation.mutateAsync(request);

  // Handlers for updating individual settings modules
  const handleUpdateOrganization = async (orgData: OrganizationSettings) => {
    await save(() => settingsService.updateOrganization(orgData));
  };

  const handleUpdateTheme = async (themeData: ThemeSettings) => {
    await save(() => settingsService.updateTheme(themeData));
  };

  const handleUpdateRolePermissions = async (rolesData: RolePermissionConfig[]) => {
    await save(() => settingsService.updateRolePermissions(rolesData));
  };

  const handleUpdateNotifications = async (notifData: NotificationSettings) => {
    await save(() => settingsService.updateNotifications(notifData));
  };

  const handleUpdateEmailTemplates = async (templatesData: EmailTemplate[]) => {
    await save(() => settingsService.updateEmailTemplates(templatesData));
  };

  const handleUpdateAttendanceRules = async (rulesData: AttendanceRules) => {
    await save(() => settingsService.updateAttendanceRules(rulesData));
  };

  const handleUpdatePayrollRules = async (payrollData: PayrollRules) => {
    await save(() => settingsService.updatePayrollRules(payrollData));
  };

  const handleUpdateLeaveRules = async (leaveData: LeaveRules) => {
    await save(() => settingsService.updateLeaveRules(leaveData));
  };

  const handleUpdateAuditRetention = async (retentionData: AuditRetentionSettings) => {
    /*
     * Takes the SERVER'S response, like every other handler here, rather than
     * merging the submitted object into local state. The server normalises the
     * section — it drops no-op overrides and applies a statutory floor over a
     * shorter period — so trusting the submitted copy would leave the screen
     * showing a policy the server did not store.
     */
    await save(() => settingsService.updateAuditRetention(retentionData));
    addToast({
      title: 'Retention policy saved',
      message: 'The policy is recorded. No audit rows were removed.',
      type: 'success',
    });
  };

  const handleUpdateFnfRules = async (rules: FnfRules) => {
    await save(() => settingsService.updateFnfRules(rules));
  };

  const handleUpdateInvoicing = async (invoicing: InvoicingSettings) => {
    await save(() => settingsService.updateInvoicing(invoicing));
  };

  const handleUpdateGeneral = async (generalData: GeneralConfig) => {
    await save(() => settingsService.updateGeneral(generalData));
  };

  const handleExportSettings = async () => {
    const jsonStr = await settingsService.exportSettings();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${envConfig.appTitle.replace(/\s+/g, "_")}_SystemSettings_${todayKey()}.json`;
    a.click();
    addToast({ title: 'Export Complete', message: 'System settings exported as JSON backup file.', type: 'success' });
  };

  const handleImportSettings = async (jsonString: string) => {
    await save(() => settingsService.importSettings(jsonString));
  };

  const handleResetSettings = async () => {
    await save(() => settingsService.resetAllSettings());
  };

  if (loadFailed && !settings) {
    return <DataLoadError show what="System settings" onRetry={() => { void retryLoad(); }} />;
  }

  if (loading || !settings) {
    return <PageSkeleton type="form" />;
  }

  const tabItems: { key: ActiveSettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { key: 'organization', label: 'Organization', icon: Building2 },
    { key: 'theme', label: 'Theme & Branding', icon: Palette },
    { key: 'permissions', label: 'Permissions (RBAC)', icon: ShieldCheck },
    { key: 'notifications', label: 'Notifications', icon: Bell },
    { key: 'email_templates', label: 'Email Templates', icon: Mail },
    { key: 'attendance', label: 'Attendance Rules', icon: Clock },
    { key: 'payroll', label: 'Payroll Rules', icon: CreditCard },
    { key: 'leave', label: 'Leave Rules', icon: Calendar },
    { key: 'audit_retention', label: 'Audit & Activity Logs', icon: Archive },
    { key: 'fnf', label: 'Full & Final', icon: UserMinus },
    { key: 'invoicing', label: 'Invoicing', icon: ReceiptIndianRupee },
    { key: 'general', label: 'General Config', icon: Settings2 },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'System Settings' }]} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-foreground">
              {envConfig.appTitle} System Settings
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Configure organization identity, theme preferences, role permissions, notifications, templates, and operational rules
          </p>
        </div>
      </div>

      {/* Horizontal Tab Navigation Bar */}
      <div className="flex items-center gap-1.5 border-b border-border overflow-x-auto pb-1">
        {tabItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Active Tab View */}
      {activeTab === 'organization' && (
        <OrganizationTab data={settings.organization} onSave={handleUpdateOrganization} />
      )}

      {activeTab === 'theme' && (
        <ThemeTab data={settings.theme} onSave={handleUpdateTheme} />
      )}

      {activeTab === 'permissions' && (
        <PermissionsTab roles={settings.rolePermissions} onSave={handleUpdateRolePermissions} />
      )}

      {activeTab === 'notifications' && (
        <NotificationsTab data={settings.notifications} onSave={handleUpdateNotifications} />
      )}

      {activeTab === 'email_templates' && (
        <EmailTemplatesTab templates={settings.emailTemplates} onSave={handleUpdateEmailTemplates} />
      )}

      {activeTab === 'attendance' && (
        <AttendanceRulesTab data={settings.attendanceRules} onSave={handleUpdateAttendanceRules} />
      )}

      {activeTab === 'payroll' && (
        <PayrollRulesTab data={settings.payrollRules} onSave={handleUpdatePayrollRules} />
      )}

      {activeTab === 'leave' && (
        <LeaveRulesTab data={settings.leaveRules} onSave={handleUpdateLeaveRules} />
      )}

      {activeTab === 'audit_retention' && (
        <AuditRetentionTab data={settings.auditRetention} onSave={handleUpdateAuditRetention} />
      )}

      {activeTab === 'fnf' && (
        <FnfRulesTab data={{ ...DEFAULT_FNF_RULES, ...(settings.fnfRules ?? {}) }} onSave={handleUpdateFnfRules} />
      )}
      {activeTab === 'invoicing' && (
        <InvoicingTab data={{ ...DEFAULT_INVOICING, ...(settings.invoicing ?? {}) }} onSave={handleUpdateInvoicing} />
      )}

      {activeTab === 'general' && (
        <GeneralConfigTab
          data={settings.general}
          onSave={handleUpdateGeneral}
          onExport={handleExportSettings}
          onImport={handleImportSettings}
          onReset={handleResetSettings}
        />
      )}
    </div>
  );
};
