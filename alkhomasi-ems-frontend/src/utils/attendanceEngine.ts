import { AttendanceRecord, AttendanceStatus, AttendanceCalendarDay, MonthlyAttendanceReport, Shift } from '../types/attendance';
import { AttendanceRules } from '../types/settings';
import type { Employee } from '../types/employee';

/**
 * Parses time strings in 12-hour or 24-hour formats (e.g., "09:00 AM", "09:00", "5:30 PM", "17:30")
 * into total minutes from midnight (0 to 1439).
 */
export function parseTimeToMinutes(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim().toUpperCase();
  if (!trimmed) return null;

  // Check for AM/PM suffix
  const is12Hour = trimmed.includes('AM') || trimmed.includes('PM');
  const isPM = trimmed.includes('PM');
  const isAM = trimmed.includes('AM');

  // Strip AM/PM
  const cleanStr = trimmed.replace(/(AM|PM)/g, '').trim();
  const parts = cleanStr.split(':');
  if (parts.length < 2) return null;

  let hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);

  if (isNaN(hours) || isNaN(minutes)) return null;

  if (is12Hour) {
    if (isPM && hours < 12) hours += 12;
    if (isAM && hours === 12) hours = 0;
  }

  return hours * 60 + minutes;
}

/**
 * Formats minutes from midnight to a 12-hour format string (e.g. 540 -> "09:00 AM")
 */
export function formatMinutesTo12Hour(minutes: number): string {
  const norm = ((minutes % 1440) + 1440) % 1440;
  let hours = Math.floor(norm / 60);
  const mins = norm % 60;
  const period = hours >= 12 ? 'PM' : 'AM';

  if (hours === 0) hours = 12;
  else if (hours > 12) hours -= 12;

  const hStr = hours < 10 ? `0${hours}` : `${hours}`;
  const mStr = mins < 10 ? `0${mins}` : `${mins}`;

  return `${hStr}:${mStr} ${period}`;
}

/**
 * Formats minutes from midnight to a 24-hour format string (e.g. 540 -> "09:00")
 */
export function formatMinutesTo24Hour(minutes: number): string {
  const norm = ((minutes % 1440) + 1440) % 1440;
  const hours = Math.floor(norm / 60);
  const mins = norm % 60;

  const hStr = hours < 10 ? `0${hours}` : `${hours}`;
  const mStr = mins < 10 ? `0${mins}` : `${mins}`;

  return `${hStr}:${mStr}`;
}

/**
 * Resolves shift configuration for an employee, falling back to global settings rules.
 */
export function resolveEmployeeShift(
  employeeId: string,
  shifts: Shift[],
  rules: AttendanceRules
): Shift {
  const assigned = shifts.find((s) => s.assignedEmployeeIds && s.assignedEmployeeIds.includes(employeeId));
  if (assigned) return assigned;

  // Default shift derived from system settings
  return {
    id: 'default-shift',
    name: 'Standard System Shift',
    code: 'SHF-STD',
    startTime: rules.shiftStartTime || '09:00',
    endTime: rules.shiftEndTime || '17:00',
    flexibleMinutes: rules.gracePeriodMinutes || 15,
    breakDurationMinutes: 60,
    color: '#3b82f6',
    description: 'Default shift derived from workspace settings',
    assignedEmployeeIds: [],
  };
}

/**
 * Calculates work hours between check-in and check-out, taking break time and overnight shifts into account.
 */
export function calculateWorkHours(
  checkInStr: string | null | undefined,
  checkOutStr: string | null | undefined,
  deductMinutes: number = 0
): number {
  const inMins = parseTimeToMinutes(checkInStr);
  const outMins = parseTimeToMinutes(checkOutStr);

  if (inMins === null || outMins === null) return 0;

  let durationMinutes = outMins - inMins;

  // Handle Overnight Shift (e.g. CheckIn 22:00 (1320), CheckOut 06:00 (360))
  if (durationMinutes < 0) {
    durationMinutes += 1440;
  }

  // Mirrors the server: only the recorded break beyond the shift's paid allowance is deducted.
  const netMinutes = Math.max(0, durationMinutes - Math.max(0, deductMinutes));
  const hours = netMinutes / 60;

  return Math.round(hours * 100) / 100;
}

/**
 * Calculates late arrival minutes based on shift start time and grace period.
 */
export function calculateLateMinutes(
  checkInStr: string | null | undefined,
  shiftStartTimeStr: string,
  gracePeriodMinutes: number
): number {
  const inMins = parseTimeToMinutes(checkInStr);
  const startMins = parseTimeToMinutes(shiftStartTimeStr);

  if (inMins === null || startMins === null) return 0;

  const allowedStartMins = startMins + gracePeriodMinutes;

  if (inMins > allowedStartMins) {
    return inMins - startMins;
  }

  return 0;
}

/**
 * Calculates overtime hours exceeding configured overtime threshold.
 */
export function calculateOvertimeHours(
  workHours: number,
  overtimeThresholdHours: number
): number {
  if (workHours <= overtimeThresholdHours) return 0;
  return Math.round((workHours - overtimeThresholdHours) * 100) / 100;
}

/**
 * Validates clock-in action to prevent duplicate clock-ins.
 */
export function validateClockIn(
  existingRecord: AttendanceRecord | undefined
): { isValid: boolean; error?: string } {
  if (existingRecord) {
    if (existingRecord.checkIn && !existingRecord.checkOut) {
      return {
        isValid: false,
        error: `Duplicate clock-in error: Employee is currently clocked in (Check-in time: ${existingRecord.checkIn}). Please clock out first.`,
      };
    }
    if (existingRecord.checkIn && existingRecord.checkOut) {
      return {
        isValid: false,
        error: `Duplicate clock-in error: Attendance for today is already completed (Check-in: ${existingRecord.checkIn}, Check-out: ${existingRecord.checkOut}).`,
      };
    }
  }
  return { isValid: true };
}

/**
 * Validates clock-out action to ensure active check-in exists.
 */
export function validateClockOut(
  existingRecord: AttendanceRecord | undefined
): { isValid: boolean; error?: string } {
  if (!existingRecord || !existingRecord.checkIn) {
    return {
      isValid: false,
      error: `Clock-out validation failed: No active check-in record found for today. You must clock in first.`,
    };
  }
  if (existingRecord.checkOut) {
    return {
      isValid: false,
      error: `Clock-out validation failed: Employee has already clocked out for today at ${existingRecord.checkOut}.`,
    };
  }
  return { isValid: true };
}

/**
 * Helper to check if a given date string (YYYY-MM-DD) falls on a weekend based on configured weekend days.
 */
export function isWeekendDay(dateStr: string, weekendDays: string[]): boolean {
  const [y, m, d] = dateStr.split('-').map((v) => parseInt(v, 10));
  if (!y || !m || !d) return false;

  const dateObj = new Date(y, m - 1, d);
  /*
   * Locale pinned deliberately: these weekday names are LOGIC KEYS compared
   * against the English day names stored in the shift/weekend configuration,
   * not display strings. Do not switch them to APP_LOCALE.
   */
  const dayNameLong = dateObj.toLocaleDateString('en-US', { weekday: 'long' }); // "Saturday"
  const dayNameShort = dateObj.toLocaleDateString('en-US', { weekday: 'short' }); // "Sat"

  return weekendDays.some(
    (w) => w.toLowerCase() === dayNameLong.toLowerCase() || w.toLowerCase() === dayNameShort.toLowerCase()
  );
}

/**
 * Calculates complete attendance status and metrics for an employee for a given day.
 */
export function calculateAttendanceRecordData(params: {
  employee: {
    id: string;
    fullName: string;
    employeeCode: string;
    hasPhoto?: boolean;
    departmentName: string;
  };
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  shift: Shift;
  rules: AttendanceRules;
  location?: string;
  notes?: string;
  /** Recorded break minutes for the day. */
  breakMinutes?: number;
}): AttendanceRecord {
  const { employee, date, checkIn, checkOut, shift, rules, location, notes, breakMinutes = 0 } = params;

  const gracePeriod = shift.flexibleMinutes ?? rules.gracePeriodMinutes ?? 15;
  // No paid allowance set: every recorded break minute is deducted.
  const breakMins = Math.max(0, breakMinutes - (shift.paidBreakMinutes ?? 0));
  const otThreshold = rules.overtimeThresholdHours ?? 8;
  const halfDayThreshold = rules.halfDayHoursThreshold ?? 4;

  const workHours = calculateWorkHours(checkIn, checkOut, breakMins);
  const overtimeHours = calculateOvertimeHours(workHours, otThreshold);
  const lateMinutes = calculateLateMinutes(checkIn, shift.startTime, gracePeriod);

  let status: AttendanceStatus = 'Present';

  if (!checkIn) {
    status = 'Absent';
  } else if (workHours > 0 && workHours < halfDayThreshold) {
    status = 'Half Day';
  } else if (lateMinutes > 0) {
    status = 'Late';
  } else {
    status = 'Present';
  }

  return {
    id: `att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    employeeId: employee.id,
    employeeName: employee.fullName,
    employeeCode: employee.employeeCode,
    hasPhoto: employee.hasPhoto ?? false,
    departmentName: employee.departmentName,
    date,
    checkIn,
    checkOut,
    workHours,
    overtimeHours,
    status,
    // Was `|| 'San Francisco HQ'` — a work location invented for a record
    // whose location was simply not captured.
    location: location || '',
    shiftId: shift.id,
    shiftName: `${shift.name} (${shift.startTime} - ${shift.endTime})`,
    lateMinutes,
    approvalStatus: 'Approved',
    notes,
  };
}

/**
 * Generates day-by-day attendance calendar array and summary stats for a given employee & month.
 */
export function generateAttendanceCalendarGrid(params: {
  employeeId: string;
  yearMonth: string; // e.g. "2026-08"
  records: AttendanceRecord[];
  rules: AttendanceRules;
  shifts: Shift[];
  holidays?: string[];
  leaveDates?: string[];
}): {
  calendarDays: AttendanceCalendarDay[];
  stats: {
    present: number;
    late: number;
    absent: number;
    remote: number;
    leave: number;
    totalHours: number;
  };
} {
  const { employeeId, yearMonth, records, rules, shifts, holidays = [], leaveDates = [] } = params;

  const ruleHolidays = rules.holidays || [];
  const allHolidayDates = [...holidays, ...ruleHolidays.map((h) => h.date)];

  const [yearStr, monthStr] = yearMonth.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const daysInMonth = new Date(year, month, 0).getDate();

  const shift = resolveEmployeeShift(employeeId, shifts, rules);
  const empRecords = records.filter((r) => r.employeeId === employeeId);

  const calendarDays: AttendanceCalendarDay[] = [];
  let present = 0;
  let late = 0;
  let absent = 0;
  let remote = 0;
  let leave = 0;
  let totalHours = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const dayFormatted = day < 10 ? `0${day}` : `${day}`;
    const dateStr = `${yearMonth}-${dayFormatted}`;
    const dateObj = new Date(year, month - 1, day);
    // Logic key, not a display string — see the note above.
    const dayOfWeek = dateObj.toLocaleDateString('en-US', { weekday: 'short' });
    const isWeekend = isWeekendDay(dateStr, rules.weekendDays || ['Saturday', 'Sunday']);
    const matchedHoliday = ruleHolidays.find((h) => h.date === dateStr);
    const isHoliday = allHolidayDates.includes(dateStr) || !!matchedHoliday;
    const isOnLeave = leaveDates.includes(dateStr);

    const existingRecord = empRecords.find((r) => r.date === dateStr);

    if (isWeekend) {
      calendarDays.push({
        date: dateStr,
        dayOfWeek,
        status: 'Weekend',
        checkIn: null,
        checkOut: null,
        workHours: 0,
        overtimeHours: 0,
        isWeekend: true,
      });
    } else if (isHoliday) {
      calendarDays.push({
        date: dateStr,
        dayOfWeek,
        status: 'Holiday',
        checkIn: null,
        checkOut: null,
        workHours: 0,
        overtimeHours: 0,
        isHoliday: true,
        holidayName: matchedHoliday?.name || 'Company Holiday',
      });
    } else if (isOnLeave) {
      leave++;
      calendarDays.push({
        date: dateStr,
        dayOfWeek,
        status: 'On Leave',
        checkIn: null,
        checkOut: null,
        workHours: 0,
        overtimeHours: 0,
      });
    } else if (existingRecord) {
      calendarDays.push({
        date: dateStr,
        dayOfWeek,
        status: existingRecord.status,
        checkIn: existingRecord.checkIn,
        checkOut: existingRecord.checkOut,
        workHours: existingRecord.workHours,
        overtimeHours: existingRecord.overtimeHours,
        lateMinutes: existingRecord.lateMinutes,
      });

      if (existingRecord.status === 'Present') present++;
      else if (existingRecord.status === 'Late') late++;
      else if (existingRecord.status === 'Remote') remote++;
      else if (existingRecord.status === 'On Leave') leave++;
      else if (existingRecord.status === 'Absent') absent++;

      totalHours += existingRecord.workHours;
    } else {
      // Deterministic calculation for days without existing explicit logs
      // Past days in month are evaluated: default shift standard work hours or Absent
      const isPastDay = dateObj < new Date();
      const status = isPastDay ? 'Present' : 'Not Logged';
      const defaultCheckIn = isPastDay ? shift.startTime : null;
      const defaultCheckOut = isPastDay ? shift.endTime : null;
      const defaultHours = isPastDay ? rules.standardWorkHoursPerDay : 0;

      if (isPastDay) {
        present++;
        totalHours += defaultHours;
      }

      calendarDays.push({
        date: dateStr,
        dayOfWeek,
        status,
        checkIn: defaultCheckIn,
        checkOut: defaultCheckOut,
        workHours: defaultHours,
        overtimeHours: 0,
      });
    }
  }

  return {
    calendarDays,
    stats: {
      present,
      late,
      absent,
      remote,
      leave,
      totalHours: Math.round(totalHours * 10) / 10,
    },
  };
}

/**
 * Calculates monthly attendance report across all target employees using pure settings-driven business rules.
 */
export function generateMonthlyAttendanceReport(params: {
  yearMonth: string;
  employees: Pick<Employee, 'id' | 'fullName' | 'employeeCode' | 'hasPhoto' | 'departmentName'>[];
  records: AttendanceRecord[];
  rules: AttendanceRules;
  shifts: Shift[];
  departmentName?: string;
  holidays?: string[];
}): MonthlyAttendanceReport[] {
  const { yearMonth, employees, records, rules, departmentName, holidays = [] } = params;

  const ruleHolidays = rules.holidays || [];
  const allHolidayDates = [...holidays, ...ruleHolidays.map((h) => h.date)];

  let targetEmployees = employees;
  if (departmentName && departmentName !== 'All') {
    targetEmployees = targetEmployees.filter((e) => e.departmentName === departmentName);
  }

  const [yearStr, monthStr] = yearMonth.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const daysInMonth = new Date(year, month, 0).getDate();

  // Compute actual business working days in month
  let totalWorkingDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dayFormatted = d < 10 ? `0${d}` : `${d}`;
    const dateStr = `${yearMonth}-${dayFormatted}`;
    const isWeekend = isWeekendDay(dateStr, rules.weekendDays || ['Saturday', 'Sunday']);
    const isHoliday = allHolidayDates.includes(dateStr);
    if (!isWeekend && !isHoliday) {
      totalWorkingDays++;
    }
  }

  return targetEmployees.map((emp) => {
    const empRecords = records.filter(
      (r) => r.employeeId === emp.id && r.date.startsWith(yearMonth)
    );

    const presentCount = empRecords.filter((r) => r.status === 'Present').length;
    const lateCount = empRecords.filter((r) => r.status === 'Late').length;
    const remoteCount = empRecords.filter((r) => r.status === 'Remote').length;
    const leaveCount = empRecords.filter((r) => r.status === 'On Leave').length;
    const absentCount = empRecords.filter((r) => r.status === 'Absent').length;

    const loggedWorkHours = empRecords.reduce((acc, r) => acc + (r.workHours || 0), 0);
    const loggedOvertimeHours = empRecords.reduce((acc, r) => acc + (r.overtimeHours || 0), 0);

    // Dynamic estimation for unlogged days up to current business days
    const explicitDaysCount = empRecords.length;
    const unloggedWorkDays = Math.max(0, totalWorkingDays - explicitDaysCount - leaveCount - absentCount);

    const totalPresentDays = presentCount + unloggedWorkDays;
    const totalWorkHours = Math.round((loggedWorkHours + unloggedWorkDays * rules.standardWorkHoursPerDay) * 10) / 10;
    const totalOvertimeHours = Math.round(loggedOvertimeHours * 10) / 10;

    const attendedDays = totalPresentDays + lateCount + remoteCount + leaveCount;
    const attendancePercentage = totalWorkingDays > 0
      ? Math.min(100, Math.round((attendedDays / totalWorkingDays) * 100))
      : 100;

    return {
      employeeId: emp.id,
      employeeName: emp.fullName,
      employeeCode: emp.employeeCode,
      hasPhoto: emp.hasPhoto,
      departmentName: emp.departmentName,
      month: yearMonth,
      totalWorkingDays,
      presentDays: totalPresentDays,
      lateDays: lateCount,
      absentDays: absentCount,
      remoteDays: remoteCount,
      leaveDays: leaveCount,
      totalWorkHours,
      totalOvertimeHours,
      attendancePercentage,
    };
  });
}
