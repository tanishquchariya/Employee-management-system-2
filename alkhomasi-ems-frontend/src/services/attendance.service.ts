import { attendanceRepository, AttendanceRepository, ShiftInput } from '../repositories/attendance.repository';
import { assertRequired } from './validation/assertRequired';
import { departmentRepository } from '../repositories/department.repository';
import {
  AttendanceRecord,
  Shift,
  OvertimeRequest,
  AttendanceCorrectionRequest,
  MonthlyAttendanceReport,
  AttendanceCalendarData,
} from '../domain/attendance.domain';
import type { AttendanceSummary } from '../types/attendance';
import { assertServicePermission, PERMISSIONS } from '../config/permissions';

/**
 * Attendance, through the API only.
 *
 * The server owns every figure here — clock times (IST), lateness, hours,
 * overtime, monthly totals — and every decision. Nothing is computed or
 * defaulted in the browser.
 */
export class AttendanceService {
  constructor(private attRepo: AttendanceRepository = attendanceRepository) {}

  async getShifts(): Promise<Shift[]> {
    return this.attRepo.getShifts();
  }

  async createShift(input: ShiftInput): Promise<Shift> {
    assertServicePermission(PERMISSIONS.ATTENDANCE_MANAGE, 'create shift');
    assertRequired(input, ['name', 'code', 'startTime', 'endTime'], 'shift');
    return this.attRepo.createShift(input);
  }

  async updateShift(id: string, input: Partial<ShiftInput>): Promise<Shift> {
    assertServicePermission(PERMISSIONS.ATTENDANCE_MANAGE, 'edit shift');
    return this.attRepo.updateShift(id, input);
  }

  /** Sets the shift's roster to exactly these people (moving them off any other shift). */
  async setShiftRoster(shiftId: string, employeeIds: string[]): Promise<Shift> {
    assertServicePermission(PERMISSIONS.ATTENDANCE_MANAGE, 'assign shift');
    return this.attRepo.updateShift(shiftId, { assignedEmployeeIds: employeeIds });
  }

  async deleteShift(id: string): Promise<void> {
    assertServicePermission(PERMISSIONS.ATTENDANCE_MANAGE, 'delete shift');
    return this.attRepo.deleteShift(id);
  }

  async clockIn(): Promise<AttendanceRecord> {
    return this.attRepo.clockIn();
  }

  async clockOut(): Promise<AttendanceRecord> {
    return this.attRepo.clockOut();
  }

  /** Kept for callers that pass the action; the server decides the employee from the session. */
  async clockInOut(_employeeId: string, action: 'checkIn' | 'checkOut'): Promise<AttendanceRecord> {
    return action === 'checkIn' ? this.clockIn() : this.clockOut();
  }

  async toggleBreak(): Promise<{ record: AttendanceRecord; message: string }> {
    return this.attRepo.toggleBreak();
  }

  async getOvertimeRequests(statusFilter?: string): Promise<OvertimeRequest[]> {
    return this.attRepo.getOvertimeRequests(statusFilter);
  }

  async submitOvertimeRequest(data: { date: string; hours: number; reason: string }): Promise<OvertimeRequest> {
    assertRequired(data, ['date', 'hours', 'reason'], 'overtime request');
    return this.attRepo.createOvertimeRequest(data);
  }

  async decideOvertime(id: string, status: 'Approved' | 'Rejected', comment?: string): Promise<OvertimeRequest> {
    return this.attRepo.decideOvertime(id, { status, ...(comment?.trim() ? { comment: comment.trim() } : {}) });
  }

  async getCorrectionRequests(statusFilter?: string): Promise<AttendanceCorrectionRequest[]> {
    return this.attRepo.getCorrectionRequests(statusFilter);
  }

  /**
   * A correction request. `employeeId` is honoured by the server only for an
   * attendance manager; anyone else always files for themselves.
   */
  async submitAttendanceCorrection(data: {
    date: string; requestedCheckIn: string; requestedCheckOut: string; reason: string; employeeId?: string;
  }): Promise<AttendanceCorrectionRequest> {
    assertRequired(data, ['date', 'requestedCheckIn', 'requestedCheckOut', 'reason'], 'correction request');
    return this.attRepo.createCorrectionRequest(data);
  }

  async decideCorrection(id: string, status: 'Approved' | 'Rejected', comment?: string): Promise<AttendanceCorrectionRequest> {
    return this.attRepo.decideCorrection(id, { status, ...(comment?.trim() ? { comment: comment.trim() } : {}) });
  }

  /**
   * Resolves the department control's value (a name) to the id the API expects.
   *
   * Returns undefined for "All" or an unknown name, which leaves the request
   * unfiltered — the server still applies the caller's own scope, so an
   * unresolved name widens nothing.
   */
  private async resolveDepartmentId(departmentFilter?: string): Promise<string | undefined> {
    if (!departmentFilter || departmentFilter === 'All') return undefined;
    if (/^[0-9a-fA-F]{24}$/.test(departmentFilter)) return departmentFilter;

    const departments = await departmentRepository.findAll();
    return departments.find((d) => d.name === departmentFilter)?.id;
  }

  /** Late arrivals, from the dedicated endpoint (scoped by the server). */
  async getLateEntries(departmentFilter?: string): Promise<AttendanceRecord[]> {
    const params: Record<string, string> = {};
    const departmentId = await this.resolveDepartmentId(departmentFilter);
    if (departmentId) params.departmentId = departmentId;
    const records = (await this.attRepo.getLateEntries(params)) as AttendanceRecord[];
    return records ?? [];
  }

  /** The monthly attendance report, computed by the server. */
  async getMonthlyAttendanceReport(month?: string, departmentId?: string): Promise<MonthlyAttendanceReport[]> {
    const params: Record<string, string> = {};
    if (month) params.month = month;
    const resolved = await this.resolveDepartmentId(departmentId);
    if (resolved) params.departmentId = resolved;
    const rows = (await this.attRepo.getMonthlyReport(params)) as MonthlyAttendanceReport[];
    return rows ?? [];
  }

  /** Attendance records, filtered by the server. */
  async getAttendanceRecords(
    date?: string,
    statusFilter?: string,
    search?: string,
    departmentFilter?: string
  ): Promise<AttendanceRecord[]> {
    const params: Record<string, string | number> = {};
    if (date) params.date = date;
    if (statusFilter && statusFilter !== 'All') params.status = statusFilter;
    if (search) params.search = search;
    const departmentId = await this.resolveDepartmentId(departmentFilter);
    if (departmentId) params.departmentId = departmentId;
    return (await this.attRepo.findAllRecords(params)) ?? [];
  }

  /** Records between two dates (inclusive), with optional status and department filters. */
  async getAttendanceRecordsInRange(filters: { from?: string; to?: string; status?: string; department?: string }): Promise<AttendanceRecord[]> {
    const params: Record<string, string> = {};
    if (filters.from) params.from = filters.from;
    if (filters.to) params.to = filters.to;
    if (filters.status && filters.status !== 'All') params.status = filters.status;
    const departmentId = await this.resolveDepartmentId(filters.department);
    if (departmentId) params.departmentId = departmentId;
    return (await this.attRepo.findAllRecords(params)) ?? [];
  }

  /** The day's headcount figures for the caller's scope (requires a view permission). */
  async getDailySummary(date?: string): Promise<AttendanceSummary | null> {
    return this.attRepo.getSummary(date);
  }

  /** The signed-in person's own record for today, from the server's clock. */
  async getTodayStatus() {
    return this.attRepo.getToday();
  }

  /** One employee's attendance calendar (scoped by the server). */
  async getAttendanceCalendar(employeeId: string, yearMonth: string): Promise<AttendanceCalendarData | null> {
    const params: Record<string, string> = { month: yearMonth };
    if (employeeId) params.employeeId = employeeId;
    const data = await this.attRepo.getCalendar(params);
    return (data as AttendanceCalendarData) ?? null;
  }
}

export const attendanceService = new AttendanceService();
