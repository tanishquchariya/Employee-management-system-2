import {
  parseTimeToMinutes,
  todayKey,
  nowTimeString,
  dayNameOf,
  eachDateBetween,
} from '../utils/dates.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Attendance rules engine.
 *
 * All timing thresholds come from SystemSettings.attendanceRules, so the same
 * code produces different outcomes as an administrator tunes grace periods,
 * shift windows, or overtime thresholds. No values are hard-coded.
 */

export const DEFAULT_SHIFT = {
  name: 'Standard System Shift',
  code: 'SHF-STD',
  startTime: '09:00',
  endTime: '17:00',
  flexibleMinutes: 15,
  breakDurationMinutes: 60,
  // No paid break unless a shift says so: all recorded break time is deducted.
  paidBreakMinutes: null,
};

/** Picks the shift an employee is assigned to, else synthesises one from settings. */
export function resolveShift(employeeId, shifts = [], rules = {}) {
  const assigned = shifts.find((shift) =>
    (shift.assignedEmployees || []).some((id) => String(id) === String(employeeId))
  );
  if (assigned) return assigned;

  return {
    ...DEFAULT_SHIFT,
    _id: null,
    startTime: rules.shiftStartTime || DEFAULT_SHIFT.startTime,
    endTime: rules.shiftEndTime || DEFAULT_SHIFT.endTime,
    flexibleMinutes: rules.gracePeriodMinutes ?? DEFAULT_SHIFT.flexibleMinutes,
    breakDurationMinutes: rules.defaultBreakDurationMinutes ?? DEFAULT_SHIFT.breakDurationMinutes,
  };
}

/**
 * Break minutes taken off worked time (product decision, closes MONEY-1):
 * the RECORDED break beyond the shift's paid break allowance. A shift with no
 * `paidBreakMinutes` set pays no break, so every recorded break minute is
 * deducted. Nothing is deducted for a break nobody recorded.
 */
export function deductibleBreakMinutes(recordedBreakMinutes = 0, paidBreakMinutes = null) {
  const recorded = Math.max(0, Number(recordedBreakMinutes) || 0);
  const paid = paidBreakMinutes == null ? 0 : Math.max(0, Number(paidBreakMinutes) || 0);
  return Math.max(0, recorded - paid);
}

/**
 * Worked hours = check-out - check-in - `deductMinutes` (see
 * `deductibleBreakMinutes`). Handles overnight shifts (check-out before
 * check-in on the clock) by rolling over a day.
 */
export function calculateWorkHours(checkIn, checkOut, deductMinutes = 0) {
  const inMinutes = parseTimeToMinutes(checkIn);
  const outMinutes = parseTimeToMinutes(checkOut);
  if (inMinutes === null || outMinutes === null) return 0;

  let duration = outMinutes - inMinutes;
  if (duration < 0) duration += 1440; // overnight shift

  const net = Math.max(0, duration - Math.max(0, Number(deductMinutes) || 0));
  return Math.round((net / 60) * 100) / 100;
}

/**
 * Minutes late relative to shift start, after the grace period is exhausted.
 *
 * For a shift that wraps midnight (end before start), a check-in after
 * midnight but before the shift end is on the shift's second calendar day, so
 * it is measured as start + a day rather than read as early.
 */
export function calculateLateMinutes(checkIn, shiftStartTime, gracePeriodMinutes = 0, shiftEndTime = null) {
  let inMinutes = parseTimeToMinutes(checkIn);
  const startMinutes = parseTimeToMinutes(shiftStartTime);
  if (inMinutes === null || startMinutes === null) return 0;
  const endMinutes = parseTimeToMinutes(shiftEndTime);
  if (endMinutes !== null && endMinutes < startMinutes && inMinutes < startMinutes && inMinutes <= endMinutes) {
    inMinutes += 1440;
  }
  if (inMinutes > startMinutes + gracePeriodMinutes) return inMinutes - startMinutes;
  return 0;
}

/** Whether a shift's end falls on the next calendar day. */
export function shiftCrossesMidnight(shift) {
  const start = parseTimeToMinutes(shift?.startTime);
  const end = parseTimeToMinutes(shift?.endTime);
  return start !== null && end !== null && end < start;
}

export function calculateOvertimeHours(workHours, thresholdHours = 8) {
  if (workHours <= thresholdHours) return 0;
  return Math.round((workHours - thresholdHours) * 100) / 100;
}

export function isWeekend(dateKey, weekendDays = ['Saturday', 'Sunday']) {
  const name = dayNameOf(dateKey);
  return weekendDays.some(
    (day) => day.toLowerCase() === name.toLowerCase() || day.toLowerCase() === name.slice(0, 3).toLowerCase()
  );
}

export function isHoliday(dateKey, holidays = []) {
  return holidays.some((holiday) => (typeof holiday === 'string' ? holiday : holiday.date) === dateKey);
}

/**
 * Derives status plus all computed metrics for a single day's attendance.
 * Status precedence: no check-in -> Absent; short day -> Half Day;
 * late arrival -> Late; otherwise Present.
 */
export function computeAttendanceMetrics({ checkIn, checkOut, shift, rules, breakMinutes = 0 }) {
  const gracePeriod = shift?.flexibleMinutes ?? rules.gracePeriodMinutes ?? 15;
  const overtimeThreshold = rules.overtimeThresholdHours ?? 8;
  const halfDayThreshold = rules.halfDayHoursThreshold ?? 4;

  // Recorded break beyond the shift's paid allowance; overtime and half-day follow from the net hours.
  const breakDeductedMinutes = deductibleBreakMinutes(breakMinutes, shift?.paidBreakMinutes ?? null);
  const workHours = calculateWorkHours(checkIn, checkOut, breakDeductedMinutes);
  const overtimeHours = calculateOvertimeHours(workHours, overtimeThreshold);
  const lateMinutes = calculateLateMinutes(
    checkIn,
    shift?.startTime || rules.shiftStartTime,
    gracePeriod,
    shift?.endTime || rules.shiftEndTime || null
  );

  let status = 'Present';
  if (!checkIn) status = 'Absent';
  else if (checkOut && workHours > 0 && workHours < halfDayThreshold) status = 'Half Day';
  else if (lateMinutes > 0) status = 'Late';

  return {
    workHours,
    overtimeHours,
    lateMinutes,
    status,
    breakDeductedMinutes,
    shiftName: shift ? `${shift.name} (${shift.startTime} - ${shift.endTime})` : '',
  };
}

/**
 * Guard for clock-in. Rejects a second clock-in on the same day, whether the
 * employee is still clocked in or has already completed the day.
 */
export function assertCanClockIn(existingRecord) {
  if (!existingRecord) return;
  if (existingRecord.checkIn && !existingRecord.checkOut) {
    throw ApiError.conflict(
      `You are already clocked in for today at ${existingRecord.checkIn}. Please clock out before clocking in again.`
    );
  }
  if (existingRecord.checkIn && existingRecord.checkOut) {
    throw ApiError.conflict(
      `Attendance for today is already complete (in: ${existingRecord.checkIn}, out: ${existingRecord.checkOut}).`
    );
  }
}

export function assertCanClockOut(existingRecord) {
  if (!existingRecord || !existingRecord.checkIn) {
    throw ApiError.badRequest('No active clock-in was found for today. You must clock in before clocking out.');
  }
  if (existingRecord.checkOut) {
    throw ApiError.conflict(`You already clocked out for today at ${existingRecord.checkOut}.`);
  }
}

/**
 * The current clock time, as every stored `checkIn`/`checkOut` spells it.
 *
 * Delegates to `nowTimeString`, which resolves in APP_TIME_ZONE. This read
 * `date.getHours()` — the SERVER's clock — so on a UTC container every recorded
 * time was the IST time minus 5:30, and `calculateLateMinutes` compared that
 * shifted clock against an unshifted shift-start string. Nobody arriving in the
 * morning was ever late. See utils/dates.js for the measured table.
 */
export function currentTimeString(instant = new Date()) {
  return nowTimeString(instant);
}

/** Working days in a month, excluding configured weekends and holidays. */
export function countWorkingDays(monthKey, rules = {}) {
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const weekendDays = rules.weekendDays || ['Saturday', 'Sunday'];
  const holidays = (rules.holidays || []).map((h) => (typeof h === 'string' ? h : h.date));

  let count = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = `${monthKey}-${String(day).padStart(2, '0')}`;
    if (!isWeekend(key, weekendDays) && !isHoliday(key, holidays)) count += 1;
  }
  return count;
}

/** Statuses that mean the person worked (some or all of) the day. */
const LOGGED_STATUSES = ['Present', 'Late', 'Remote', 'Half Day'];

/** Leave input as a Map of date -> fraction covered (1, or 0.5 for a half day). */
function toCoverage(leaveCoverage, leaveDates) {
  if (leaveCoverage instanceof Map) return leaveCoverage;
  return new Map((leaveDates || []).map((d) => [d, 1]));
}

/** Whether a date falls outside the employee's employment (before joining, after exit). */
function outsideEmployment(dateKey, { joinDate = null, exitDate = null } = {}) {
  return Boolean((joinDate && dateKey < joinDate) || (exitDate && dateKey > exitDate));
}

/**
 * Builds the per-day calendar grid the attendance calendar view renders,
 * classifying each day as weekend, holiday, leave, logged attendance,
 * "Not Employed" (before joining or after exit) or "Not Logged" (future).
 * Leave covers working days only, so a leave spanning a weekend still shows
 * the weekend as a weekend and is not counted as leave.
 */
export function buildAttendanceCalendar({
  monthKey, records = [], rules = {}, leaveDates = [], leaveCoverage = null,
  employment = {}, currentDayKey = todayKey(),
}) {
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekendDays = rules.weekendDays || ['Saturday', 'Sunday'];
  const holidays = (rules.holidays || []).map((h) => (typeof h === 'string' ? h : h.date));
  const recordsByDate = new Map(records.map((record) => [record.date, record]));
  const coverage = toCoverage(leaveCoverage, leaveDates);

  const calendarDays = [];
  const stats = { present: 0, late: 0, absent: 0, remote: 0, leave: 0, halfDay: 0, totalHours: 0, overtimeHours: 0 };

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${monthKey}-${String(day).padStart(2, '0')}`;
    const record = recordsByDate.get(dateKey);
    const weekend = isWeekend(dateKey, weekendDays);
    const holiday = isHoliday(dateKey, holidays);
    const leaveFraction = coverage.get(dateKey) ?? 0;

    let status;
    if (record) status = record.status;
    else if (holiday) status = 'Holiday';
    else if (weekend) status = 'Weekend';
    else if (leaveFraction > 0) status = 'On Leave';
    else if (outsideEmployment(dateKey, employment)) status = 'Not Employed';
    else if (dateKey > currentDayKey) status = 'Not Logged';
    else status = 'Absent';

    if (status === 'Present') stats.present += 1;
    else if (status === 'Late') stats.late += 1;
    else if (status === 'Absent') stats.absent += 1;
    else if (status === 'Remote') stats.remote += 1;
    else if (status === 'On Leave') stats.leave += record ? 1 : leaveFraction;
    else if (status === 'Half Day') stats.halfDay += 1;

    stats.totalHours += record?.workHours || 0;
    stats.overtimeHours += record?.overtimeHours || 0;

    calendarDays.push({
      date: dateKey,
      dayOfWeek: dayNameOf(dateKey),
      status,
      checkIn: record?.checkIn ?? null,
      checkOut: record?.checkOut ?? null,
      workHours: record?.workHours ?? 0,
      overtimeHours: record?.overtimeHours ?? 0,
      lateMinutes: record?.lateMinutes ?? 0,
      leaveFraction,
      isWeekend: weekend,
      isHoliday: holiday,
      holidayName: holiday ? (rules.holidays || []).find((h) => h.date === dateKey)?.name || 'Holiday' : undefined,
    });
  }

  stats.totalHours = Math.round(stats.totalHours * 100) / 100;
  stats.overtimeHours = Math.round(stats.overtimeHours * 100) / 100;
  return { calendarDays, stats };
}

/**
 * Aggregates one employee's month into the monthly report row shape.
 *
 * Leave is counted in working days (half-days as 0.5), from `leaveCoverage`.
 * Absence is counted only on working days that have already happened and fall
 * inside the employment window, so the current month does not report its
 * remaining days as absences and a mid-month joiner is not absent before
 * joining. `elapsedWorkingDays` is that window, and the attendance percentage
 * is measured against it.
 */
export function buildMonthlyReport({
  employee, monthKey, records = [], rules = {}, leaveDays = null, leaveCoverage = null,
  currentDayKey = todayKey(),
}) {
  const totalWorkingDays = countWorkingDays(monthKey, rules);
  const monthRecords = records.filter((record) => record.date.startsWith(monthKey));
  const recordsByDate = new Map(monthRecords.map((r) => [r.date, r]));
  const coverage = leaveCoverage instanceof Map ? leaveCoverage : new Map();
  const employment = { joinDate: employee.joinDate ?? null, exitDate: employee.exitDate ?? null };

  const presentDays = monthRecords.filter((r) => r.status === 'Present').length;
  const lateDays = monthRecords.filter((r) => r.status === 'Late').length;
  const remoteDays = monthRecords.filter((r) => r.status === 'Remote').length;
  const halfDays = monthRecords.filter((r) => r.status === 'Half Day').length;
  const loggedDays = presentDays + lateDays + remoteDays + halfDays;

  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekendDays = rules.weekendDays || ['Saturday', 'Sunday'];
  const holidays = (rules.holidays || []).map((h) => (typeof h === 'string' ? h : h.date));

  let elapsedWorkingDays = 0;
  let absentDays = 0;
  let coveredLeave = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${monthKey}-${String(day).padStart(2, '0')}`;
    if (isWeekend(dateKey, weekendDays) || isHoliday(dateKey, holidays)) continue;
    const leaveFraction = coverage.get(dateKey) ?? 0;
    coveredLeave += leaveFraction;
    if (dateKey > currentDayKey || outsideEmployment(dateKey, employment)) continue;
    elapsedWorkingDays += 1;

    const record = recordsByDate.get(dateKey);
    if (record && (LOGGED_STATUSES.includes(record.status) || record.status === 'On Leave')) continue;
    absentDays += Math.max(0, 1 - leaveFraction);
  }

  const leaveTotal = leaveCoverage instanceof Map ? coveredLeave : (leaveDays ?? 0);
  const totalWorkHours = Math.round(monthRecords.reduce((sum, r) => sum + (r.workHours || 0), 0) * 100) / 100;
  const totalOvertimeHours = Math.round(monthRecords.reduce((sum, r) => sum + (r.overtimeHours || 0), 0) * 100) / 100;

  return {
    employeeId: String(employee._id ?? employee.id),
    employeeName: employee.fullName ?? `${employee.firstName} ${employee.lastName}`,
    employeeCode: employee.employeeCode,
    hasPhoto: Boolean(employee.avatarKey),
    departmentName: employee.departmentName ?? '',
    month: monthKey,
    totalWorkingDays,
    elapsedWorkingDays,
    presentDays,
    lateDays,
    absentDays: Math.round(absentDays * 10) / 10,
    remoteDays,
    leaveDays: Math.round(leaveTotal * 10) / 10,
    halfDays,
    totalWorkHours,
    totalOvertimeHours,
    attendancePercentage: elapsedWorkingDays ? Math.round((loggedDays / elapsedWorkingDays) * 1000) / 10 : 0,
  };
}

export { eachDateBetween };
export default {
  resolveShift,
  deductibleBreakMinutes,
  calculateWorkHours,
  calculateLateMinutes,
  calculateOvertimeHours,
  computeAttendanceMetrics,
  assertCanClockIn,
  assertCanClockOut,
  buildAttendanceCalendar,
  buildMonthlyReport,
  countWorkingDays,
  isWeekend,
  isHoliday,
};
