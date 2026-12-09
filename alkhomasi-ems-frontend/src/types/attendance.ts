export type AttendanceStatus = 'Present' | 'Late' | 'Absent' | 'Remote' | 'On Leave' | 'Half Day';

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  workHours: number;
  overtimeHours: number;
  status: AttendanceStatus;
  notes?: string;
  location?: string;
  shiftId?: string;
  shiftName?: string;
  lateMinutes?: number;
  approvalStatus?: 'Approved' | 'Pending' | 'Rejected';
  isOnBreak?: boolean;
  breakStartTime?: string;
  totalBreakMinutes?: number;
}

export interface AttendanceSummary {
  date: string;
  totalEmployees: number;
  present: number;
  late: number;
  absent: number;
  remote: number;
  onLeave: number;
  halfDay?: number;
  /** False on a weekend or holiday, when nobody is counted absent. */
  isWorkingDay?: boolean;
  attendancePercentage: number;
}

export interface Shift {
  id: string;
  name: string;
  code: string;
  startTime: string; // e.g., "09:00 AM"
  endTime: string;   // e.g., "05:00 PM"
  flexibleMinutes: number;
  breakDurationMinutes: number;
  /** Paid break allowance in minutes; null = no break is paid (all recorded break time is deducted). */
  paidBreakMinutes?: number | null;
  color: string;
  description: string;
  assignedEmployeeIds: string[];
}

export interface OvertimeRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  date: string;
  hours: number;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvedBy?: string;
  approverName?: string;
  decidedAt?: string;
  createdAt: string;
  rateMultiplier?: number;
}

export interface AttendanceCorrectionRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  date: string;
  requestedCheckIn: string;
  requestedCheckOut: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvedBy?: string;
  approverName?: string;
  decidedAt?: string;
  createdAt: string;
  comment?: string;
}

export interface AttendanceCalendarDay {
  date: string;
  dayOfWeek: string;
  status: AttendanceStatus | 'Weekend' | 'Holiday' | 'Not Logged' | 'Not Employed';
  checkIn: string | null;
  checkOut: string | null;
  workHours: number;
  overtimeHours: number;
  lateMinutes?: number;
  /** Share of the day covered by approved leave (1, or 0.5 for a half day). */
  leaveFraction?: number;
  isHoliday?: boolean;
  holidayName?: string;
  isWeekend?: boolean;
}

/**
 * The attendance calendar as returned by `/attendance/calendar`.
 *
 * Computed entirely server-side. The browser previously assembled this from raw
 * records; the shape is declared here so the response is typed rather than
 * passed around as `unknown`.
 */
export interface AttendanceCalendarData {
  monthKey: string;
  calendarDays: AttendanceCalendarDay[];
  stats: {
    present: number;
    late: number;
    absent: number;
    remote: number;
    leave: number;
    halfDay: number;
    totalHours: number;
    overtimeHours: number;
  };
}

export interface MonthlyAttendanceReport {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  month: string; // e.g. "2026-08"
  totalWorkingDays: number;
  /** Working days so far inside the employment window; absence and % are measured against these. */
  elapsedWorkingDays?: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  remoteDays: number;
  leaveDays: number;
  halfDays?: number;
  totalWorkHours: number;
  totalOvertimeHours: number;
  attendancePercentage: number;
}

