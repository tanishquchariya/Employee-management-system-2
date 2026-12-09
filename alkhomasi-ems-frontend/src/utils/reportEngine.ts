/**
 * Report engine.
 *
 * Saved templates, schedules and the activity log were previously module-level
 * arrays: they vanished on refresh and were never shared between users. All
 * persistence now goes through the reports API.
 */
import {
  ReportType,
  ReportsDataBundle,
  ReportRoleAccess,
  SavedReportTemplate,
  ScheduledReportConfig,
  ReportAuditLogEntry,
} from '../types/reports';
import { hasPermission, PERMISSIONS, UserRole } from '../config/permissions';

// --- ROLE PERMISSION & AUTHORIZATION MATRIX ---
export function checkReportAccess(reportType: ReportType, userRole?: string | UserRole): ReportRoleAccess {
  const role = (userRole || 'Guest') as UserRole;

  if (role === 'Super Admin') {
    return { reportType, allowed: true };
  }

  if (reportType === 'payroll') {
    if (!hasPermission(role, PERMISSIONS.PAYROLL_VIEW)) {
      return {
        reportType,
        allowed: false,
        restrictionReason: 'Payroll & Compensation metrics require Payroll or HR Admin permission authorization.',
        maskedFields: ['baseSalary', 'tax', 'netPay'],
      };
    }
  }

  if (reportType === 'performance') {
    if (!hasPermission(role, PERMISSIONS.PERFORMANCE_VIEW) && !hasPermission(role, PERMISSIONS.PERFORMANCE_MANAGE_DEPT)) {
      return {
        reportType,
        allowed: false,
        restrictionReason: `Your role (${role}) is restricted from viewing organization-wide performance reports.`,
      };
    }
  }

  if (reportType === 'department') {
    if (!hasPermission(role, PERMISSIONS.DEPARTMENTS_VIEW)) {
      return {
        reportType,
        allowed: false,
        restrictionReason: `Your role (${role}) is restricted from viewing department reports.`,
      };
    }
  }

  if (reportType === 'attendance') {
    if (!hasPermission(role, PERMISSIONS.ATTENDANCE_VIEW) && !hasPermission(role, PERMISSIONS.ATTENDANCE_VIEW_DEPT)) {
      return {
        reportType,
        allowed: false,
        restrictionReason: `Your role (${role}) is restricted from viewing attendance reports.`,
      };
    }
  }

  if (reportType === 'leave') {
    if (!hasPermission(role, PERMISSIONS.LEAVE_VIEW)) {
      return {
        reportType,
        allowed: false,
        restrictionReason: `Your role (${role}) is restricted from viewing leave reports.`,
      };
    }
  }

  return { reportType, allowed: true };
}


// --- REPORT ENGINE CRUD & UTILITIES ---

/** A saved template as the API stores it: the view is under `filters`. */
interface SavedReportDoc {
  id: string;
  name: string;
  description?: string;
  reportType: SavedReportTemplate['reportType'];
  filters?: { dateRange?: string; departmentName?: string; searchQuery?: string };
  createdBy?: string | null;
  createdByName?: string;
  isShared?: boolean;
  createdAt: string;
}

export function fromSavedReportDoc(doc: SavedReportDoc): SavedReportTemplate {
  return {
    id: doc.id,
    name: doc.name,
    description: doc.description ?? '',
    reportType: doc.reportType,
    departmentId: doc.filters?.departmentName || 'All',
    dateRange: doc.filters?.dateRange ?? '',
    searchQuery: doc.filters?.searchQuery ?? '',
    createdBy: doc.createdByName || '',
    createdById: doc.createdBy ? String(doc.createdBy) : undefined,
    isShared: Boolean(doc.isShared),
    createdAt: doc.createdAt,
  };
}

/** The request body: the view goes in `filters`, which is all the API keeps. */
export function toSavedReportBody(template: Omit<SavedReportTemplate, 'id' | 'createdAt' | 'createdBy'>) {
  const filters: Record<string, string> = {};
  if (template.dateRange) filters.dateRange = template.dateRange;
  if (template.departmentId && template.departmentId !== 'All') filters.departmentName = template.departmentId;
  if (template.searchQuery?.trim()) filters.searchQuery = template.searchQuery.trim();
  return {
    name: template.name.trim(),
    description: template.description ?? '',
    reportType: template.reportType,
    filters,
    isShared: Boolean(template.isShared),
  };
}

export async function getSavedReports(): Promise<SavedReportTemplate[]> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.get<SavedReportDoc[]>('/reports/saved');
  return ((res.data as SavedReportDoc[]) ?? []).map(fromSavedReportDoc);
}

export async function saveReportTemplate(
  template: Omit<SavedReportTemplate, 'id' | 'createdAt' | 'createdBy'>
): Promise<SavedReportTemplate> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.post<SavedReportDoc>('/reports/saved', toSavedReportBody(template));
  return fromSavedReportDoc(res.data);
}

export async function deleteSavedReport(id: string): Promise<boolean> {
  const { apiClient } = await import('../services/api/client');
  await apiClient.delete(`/reports/saved/${id}`);
  return true;
}

export async function getScheduledReports(): Promise<ScheduledReportConfig[]> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.get<ScheduledReportConfig[]>('/reports/scheduled');
  return (res.data as ScheduledReportConfig[]) ?? [];
}

export async function createScheduledReport(
  config: Omit<ScheduledReportConfig, 'id' | 'createdAt'>
): Promise<ScheduledReportConfig> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.post<ScheduledReportConfig>('/reports/scheduled', config);
  return res.data;
}

export async function toggleScheduledReportStatus(id: string): Promise<ScheduledReportConfig | undefined> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.patch<ScheduledReportConfig>(`/reports/scheduled/${id}/toggle`, {});
  return res.data ?? undefined;
}

export async function runScheduledReportNow(id: string, _executorName?: string): Promise<ScheduledReportConfig | undefined> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.post<{ schedule: ScheduledReportConfig }>(`/reports/scheduled/${id}/run`, {});
  return (res.data as { schedule?: ScheduledReportConfig })?.schedule ?? undefined;
}

export async function deleteScheduledReport(id: string): Promise<boolean> {
  const { apiClient } = await import('../services/api/client');
  await apiClient.delete(`/reports/scheduled/${id}`);
  return true;
}

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE STORED → DISPLAY VOCABULARY FOR REPORT AUDIT ROWS.
 *
 * This map was written against actions the server does not emit. It had
 * `report.export`, `report.save` and `report.delete`; the reports module
 * records `report.saved_create`, `report.saved_delete`,
 * `report.schedule_create`, `report.schedule_toggle`, `report.run` and
 * `report.schedule_delete`. Three of the six keys matched nothing, and the
 * fallback was `'VIEW'` — so creating and deleting a saved report both
 * displayed as "View Report", which is a different event from the one that
 * happened. `report.export` matched nothing because no export endpoint
 * exists: report exports are built in the browser (see the note on
 * `logReportActivity`'s removal in the reports change log).
 *
 * The keys below are the actions the reports module records, and the
 * filter list on the audit tab is derived from this map rather than
 * written out a second time — that is what stops an option that can never
 * match from existing. An action this map does not know is shown as
 * OTHER with the stored verb beside it, never folded into a verb that
 * happens to be in the union.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const REPORT_AUDIT_ACTIONS: Record<string, ReportAuditLogEntry['action']> = {
  'report.saved_create': 'SAVE_TEMPLATE',
  'report.saved_delete': 'DELETE_TEMPLATE',
  'report.schedule_create': 'SCHEDULE_CREATED',
  'report.schedule_toggle': 'SCHEDULE_TOGGLED',
  'report.schedule_delete': 'SCHEDULE_DELETED',
  'report.run': 'SCHEDULE_RUN',
  'report.schedule_sent': 'SCHEDULE_SENT',
  'report.schedule_failed': 'SCHEDULE_FAILED',
  'report.export_requested': 'EXPORT_REQUESTED',
};

export const REPORT_AUDIT_ACTION_LABELS: Record<ReportAuditLogEntry['action'], string> = {
  SAVE_TEMPLATE: 'Template saved',
  DELETE_TEMPLATE: 'Template deleted',
  SCHEDULE_CREATED: 'Schedule created',
  SCHEDULE_TOGGLED: 'Schedule toggled',
  SCHEDULE_DELETED: 'Schedule deleted',
  SCHEDULE_RUN: 'Send requested',
  SCHEDULE_SENT: 'Scheduled report sent',
  SCHEDULE_FAILED: 'Scheduled report failed',
  EXPORT_REQUESTED: 'Export requested',
  OTHER: 'Other recorded activity',
};

export async function getReportAuditLogs(): Promise<ReportAuditLogEntry[]> {
  const { apiClient } = await import('../services/api/client');
  const res = await apiClient.get<ReportAuditLogEntry[]>('/audit-logs', { params: { module: 'Reports', limit: 100 } });

  return (((res.data ?? []) as unknown) as Record<string, unknown>[]).map((e) => {
    const stored = String(e.action ?? '');
    return {
      id: String(e.id ?? ''),
      action: REPORT_AUDIT_ACTIONS[stored] ?? 'OTHER',
      rawAction: stored,
      userId: String(e.actor ?? ''),
      userName: String(e.actorName ?? ''),
      userRole: String(e.actorRole ?? ''),
      filterSummary: String(e.description ?? ''),
      timestamp: String(e.createdAt ?? ''),
      status: e.status === 'Failure' || e.severity === 'critical' ? 'Failed' : 'Success',
    };
  }) as ReportAuditLogEntry[];
}

/*
 * `logReportActivity()` was removed, and this replaced it.
 *
 * The old function took a fully-formed audit entry, returned it with
 * `id: ''` and a client clock timestamp, and wrote nothing anywhere while
 * four call sites awaited it.
 *
 * This posts to a real endpoint, and it is called BEFORE the file is built,
 * not after: an export leaves the system's access control the moment the
 * file lands, and if the browser then fails to produce one, a row claiming
 * an export happened would be false while a row saying one was requested is
 * true either way.
 *
 * It does not throw. A failure to record is reported to the caller so the
 * export can say so, but it must not be the reason a user cannot get their
 * own report — the row is the record of the request, not a gate on it.
 */
export async function recordReportExport(entry: {
  reportType: string;
  format: 'PDF' | 'Excel' | 'CSV';
  filterSummary?: string;
}): Promise<boolean> {
  try {
    const { apiClient } = await import('../services/api/client');
    await apiClient.post('/reports/exports', entry);
    return true;
  } catch {
    return false;
  }
}

/**
 * Filter data bundle according to role access rules (e.g., mask sensitive salary info if required)
 */
export function sanitizeReportBundleForRole(
  bundle: ReportsDataBundle,
  access: ReportRoleAccess
): ReportsDataBundle {
  if (!access.allowed && access.maskedFields) {
    const sanitizedPayroll = {
      ...bundle.payroll,
      detailedRows: bundle.payroll.detailedRows.map((row) => ({
        ...row,
        baseSalary: 0,
        tax: 0,
        netPay: 0,
      })),
    };
    return {
      ...bundle,
      payroll: sanitizedPayroll,
    };
  }
  return bundle;
}
