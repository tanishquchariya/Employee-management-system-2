import { HalfDayType } from '../types/leave';
import { LeaveRules, LeaveTypeRule } from '../types/settings';

/*
 * Only the working-day preview and the type lookup live here. The browser's
 * copies of the balance, validation, carry-forward, encashment and approval
 * rules were unused and disagreed with the server (they added the whole
 * carry-forward LIMIT to every balance), so they were removed: the server's
 * leave engine is the only one.
 */

export interface WorkingDaysCalculationInput {
  startDate: string;
  endDate: string;
  halfDay?: HalfDayType;
  weekendDays?: string[]; // e.g. ["Saturday", "Sunday"]
  holidays?: string[]; // e.g. ["2026-07-04", "2026-08-14", "2026-09-07"]
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
  Calculates actual working days between start date and end date, excluding configured weekend days and statutory public holidays.
  Supports half-day leave calculations (0.5 days).
 */
export function calculateWorkingDays(input: WorkingDaysCalculationInput): number {
  const { startDate, endDate, halfDay = 'None', weekendDays = ['Saturday', 'Sunday'], holidays = [] } = input;

  if (halfDay !== 'None') {
    return 0.5;
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
    return 0;
  }

  const normalizedWeekends = weekendDays.map((w) => w.toLowerCase());
  const normalizedHolidays = new Set(holidays);

  let count = 0;
  const current = new Date(start);

  while (current <= end) {
    /*
     * Both read in UTC. `current` is a UTC-midnight stand-in for a calendar
     * date, so `getDay()` — the BROWSER's weekday for that instant — disagreed
     * with `toISOString()`'s date for any browser west of UTC: the key said the
     * 13th while the weekday was the 12th's, and weekend detection silently
     * shifted by a day.
     */
    const yearMonthDay = current.toISOString().split('T')[0];
    const dayOfWeekName = WEEKDAY_NAMES[current.getUTCDay()].toLowerCase();

    const isWeekend = normalizedWeekends.includes(dayOfWeekName);
    const isHoliday = normalizedHolidays.has(yearMonthDay);

    if (!isWeekend && !isHoliday) {
      count++;
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return count;
}

/**
 * Finds matching LeaveTypeRule from settings by id, name, or code.
 */
export function findLeaveTypeRule(leaveType: string, leaveRules: LeaveRules): LeaveTypeRule | undefined {
  if (!leaveRules || !leaveRules.leaveTypes) return undefined;
  const target = leaveType.trim().toLowerCase();
  return leaveRules.leaveTypes.find(
    (lt) =>
      lt.id.toLowerCase() === target ||
      lt.name.toLowerCase() === target ||
      lt.code.toLowerCase() === target ||
      lt.name.toLowerCase().includes(target) ||
      target.includes(lt.name.toLowerCase())
  );
}

