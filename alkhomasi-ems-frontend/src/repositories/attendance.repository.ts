import {
  AttendanceRecord,
  Shift,
  OvertimeRequest,
  AttendanceCorrectionRequest,
} from '../domain/attendance.domain';
import type { AttendanceSummary } from '../types/attendance';
import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';

export interface TodayAttendanceStatus {
  date: string;
  hasClockedIn: boolean;
  hasClockedOut: boolean;
  isOnBreak: boolean;
  record: AttendanceRecord | null;
}

/** The fields an approver sends; the server records who and when. */
export interface DecisionPayload {
  status: 'Approved' | 'Rejected';
  comment?: string;
}

export type ShiftInput = Pick<Shift, 'name' | 'startTime' | 'endTime' | 'flexibleMinutes' | 'breakDurationMinutes'>
  & Partial<Pick<Shift, 'code' | 'description' | 'color' | 'assignedEmployeeIds' | 'paidBreakMinutes'>>;

export class AttendanceRepository {
  async findAllRecords(params: Record<string, string | number | undefined> = {}): Promise<AttendanceRecord[]> {
    return fetchAllPages<AttendanceRecord>('/attendance', params);
  }

  /*
   * Self-service clocking goes through the dedicated endpoints, which take the
   * time from the server's IST clock and apply the shift rules. The page used
   * to compute the record in the browser and POST it to the manual-entry
   * route, which only attendance managers may use.
   */
  async clockIn(payload: { location?: string; notes?: string } = {}): Promise<AttendanceRecord> {
    const res = await apiClient.post<AttendanceRecord>('/attendance/clock-in', payload);
    return res.data;
  }

  async clockOut(payload: { location?: string } = {}): Promise<AttendanceRecord> {
    const res = await apiClient.post<AttendanceRecord>('/attendance/clock-out', payload);
    return res.data;
  }

  /** Starts the break when none is running, ends it otherwise. */
  async toggleBreak(): Promise<{ record: AttendanceRecord; message: string }> {
    const res = await apiClient.post<AttendanceRecord>('/attendance/break', {});
    return { record: res.data, message: res.message ?? '' };
  }

  /** GET /attendance/today answers with a status wrapper, not the bare record. */
  async getToday(): Promise<TodayAttendanceStatus | null> {
    const res = await apiClient.get<TodayAttendanceStatus>('/attendance/today');
    return res.data ?? null;
  }

  async getShifts(): Promise<Shift[]> {
    const res = await apiClient.get<Shift[]>('/attendance/shifts');
    return (res.data as Shift[]) || [];
  }

  async createShift(input: ShiftInput): Promise<Shift> {
    const res = await apiClient.post<Shift>('/attendance/shifts', input);
    return res.data;
  }

  /** `assignedEmployeeIds`, when sent, is the complete roster. */
  async updateShift(id: string, input: Partial<ShiftInput>): Promise<Shift> {
    const res = await apiClient.put<Shift>(`/attendance/shifts/${id}`, input);
    return res.data;
  }

  async deleteShift(id: string): Promise<void> {
    await apiClient.delete(`/attendance/shifts/${id}`);
  }

  async getOvertimeRequests(status?: string): Promise<OvertimeRequest[]> {
    return fetchAllPages<OvertimeRequest>('/attendance/overtime', status && status !== 'All' ? { status } : {});
  }

  async createOvertimeRequest(request: { date: string; hours: number; reason: string; employeeId?: string }): Promise<OvertimeRequest> {
    const res = await apiClient.post<OvertimeRequest>('/attendance/overtime', request);
    return res.data;
  }

  async decideOvertime(id: string, decision: DecisionPayload): Promise<OvertimeRequest> {
    const res = await apiClient.patch<OvertimeRequest>(`/attendance/overtime/${id}/decision`, decision);
    return res.data;
  }

  async getCorrectionRequests(status?: string): Promise<AttendanceCorrectionRequest[]> {
    return fetchAllPages<AttendanceCorrectionRequest>('/attendance/corrections', status && status !== 'All' ? { status } : {});
  }

  async createCorrectionRequest(request: {
    date: string; requestedCheckIn: string; requestedCheckOut: string; reason: string; employeeId?: string;
  }): Promise<AttendanceCorrectionRequest> {
    const res = await apiClient.post<AttendanceCorrectionRequest>('/attendance/corrections', request);
    return res.data;
  }

  async decideCorrection(id: string, decision: DecisionPayload): Promise<AttendanceCorrectionRequest> {
    const res = await apiClient.patch<AttendanceCorrectionRequest>(`/attendance/corrections/${id}/decision`, decision);
    return res.data;
  }

  /** Late arrivals. Scoped server-side; a departmentId is intersected, not honoured blindly. */
  async getLateEntries(params: Record<string, string> = {}): Promise<unknown[]> {
    const res = await apiClient.get<unknown[]>('/attendance/late-entries', { params });
    return (res.data as unknown[]) || [];
  }

  async getSummary(date?: string): Promise<AttendanceSummary | null> {
    const res = await apiClient.get<AttendanceSummary>('/attendance/summary', { params: date ? { date } : undefined });
    return res.data ?? null;
  }

  async getCalendar(params: Record<string, string> = {}): Promise<unknown> {
    const res = await apiClient.get<unknown>('/attendance/calendar', { params });
    return res.data;
  }

  async getMonthlyReport(params: Record<string, string> = {}): Promise<unknown> {
    const res = await apiClient.get<unknown>('/attendance/monthly-report', { params });
    return res.data;
  }
}

export const attendanceRepository = new AttendanceRepository();
