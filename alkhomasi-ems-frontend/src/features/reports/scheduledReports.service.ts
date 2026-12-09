import { apiClient } from '../../services/api/client';

/**
 * Scheduled reports, in the server's own vocabulary.
 *
 * The backend validates `recipients` and `format: 'XLSX' | 'CSV'` (PDF is
 * not offered), stores `isActive`, computes `nextRunAt`, and the report worker
 * records each delivery's `lastRunStatus` / `lastError`. The older client shape
 * (`recipientEmails`, `'Excel'`, `status`, a client-made `nextRun`) was
 * rejected on create and rendered blanks on read; this module talks the
 * server's shape and normalises rows for display.
 */
export type ScheduleFrequency = 'Daily' | 'Weekly' | 'Monthly' | 'Quarterly';
export type ScheduleFormat = 'XLSX' | 'CSV';
export type ScheduleRunStatus = 'Queued' | 'Retrying' | 'Succeeded' | 'Failed';

/** Whether this server can send scheduled reports (GET /reports/scheduler-status). */
export interface SchedulerStatus {
  available: boolean;
  reasons: string[];
  workerOnline: boolean;
  warnings: string[];
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export interface ScheduledReport {
  id: string;
  name: string;
  reportType: string;
  frequency: ScheduleFrequency;
  /** As stored; a legacy 'PDF' row shows as-is until migration 013 runs. */
  format: string;
  recipients: string[];
  isActive: boolean;
  dayOfWeek?: string;
  lastRunAt: string | null;
  lastRunStatus: ScheduleRunStatus | null;
  lastError: string | null;
  nextRunAt: string | null;
}

export interface CreateScheduledReportInput {
  name: string;
  reportType: string;
  frequency: ScheduleFrequency;
  format: ScheduleFormat;
  recipients: string[];
  /** Weekly only; '' lets the server use today's weekday. */
  dayOfWeek?: string;
}

type Raw = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function normaliseSchedule(raw: Raw): ScheduledReport {
  const format = String(raw.format ?? '');
  const recipients = Array.isArray(raw.recipients)
    ? raw.recipients
    : Array.isArray(raw.recipientEmails)
      ? raw.recipientEmails
      : [];
  return {
    id: String(raw.id ?? raw._id ?? ''),
    name: String(raw.name ?? ''),
    reportType: String(raw.reportType ?? ''),
    frequency: (raw.frequency as ScheduleFrequency) ?? 'Weekly',
    format: format === 'Excel' ? 'XLSX' : format,
    recipients: recipients.map(String),
    isActive: typeof raw.isActive === 'boolean' ? raw.isActive : raw.status !== 'Paused',
    dayOfWeek: str(raw.dayOfWeek) ?? undefined,
    lastRunAt: str(raw.lastRunAt) ?? str(raw.lastRun),
    lastRunStatus: (str(raw.lastRunStatus) as ScheduleRunStatus | null) ?? null,
    lastError: str(raw.lastError),
    nextRunAt: str(raw.nextRunAt) ?? str(raw.nextRun),
  };
}

function normaliseStatus(raw: Raw): SchedulerStatus {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    available: raw.available === true,
    reasons: list(raw.reasons),
    workerOnline: raw.workerOnline === true,
    warnings: list(raw.warnings),
  };
}

export const scheduledReportsService = {
  async status(): Promise<SchedulerStatus> {
    const res = await apiClient.get<Raw>('/reports/scheduler-status');
    return normaliseStatus((res.data ?? {}) as Raw);
  },

  async list(): Promise<ScheduledReport[]> {
    const res = await apiClient.get<Raw[]>('/reports/scheduled');
    return (Array.isArray(res.data) ? res.data : []).map(normaliseSchedule);
  },

  async create(input: CreateScheduledReportInput): Promise<ScheduledReport> {
    const body: Raw = {
      name: input.name,
      reportType: input.reportType,
      frequency: input.frequency,
      format: input.format,
      recipients: input.recipients,
    };
    if (input.frequency === 'Weekly' && input.dayOfWeek) body.dayOfWeek = input.dayOfWeek;
    const res = await apiClient.post<Raw>('/reports/scheduled', body);
    return normaliseSchedule(res.data ?? {});
  },

  async toggle(id: string): Promise<ScheduledReport> {
    const res = await apiClient.patch<Raw>(`/reports/scheduled/${id}/toggle`, {});
    return normaliseSchedule(res.data ?? {});
  },

  /** Queues an immediate email of the report; the worker sends it. */
  async runNow(id: string): Promise<ScheduledReport | null> {
    const res = await apiClient.post<Raw>(`/reports/scheduled/${id}/run`, {});
    const data = (res.data ?? {}) as Raw;
    const schedule = (data.schedule ?? null) as Raw | null;
    return schedule ? normaliseSchedule(schedule) : null;
  },

  async remove(id: string): Promise<void> {
    await apiClient.delete(`/reports/scheduled/${id}`);
  },
};
