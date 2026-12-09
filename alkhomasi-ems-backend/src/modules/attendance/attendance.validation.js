import { z } from 'zod';
import { ATTENDANCE_STATUSES } from '../../models/attendance.model.js';
import { isValidDateKey, parseTimeToMinutes } from '../../utils/dates.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
// A real calendar date and a real clock time: 2026-02-30, 25:00 and 13:30 PM are refused.
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
  .refine(isValidDateKey, 'That date does not exist on the calendar.');
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format.');
const timeString = z.string().trim()
  .regex(/^\d{1,2}:\d{2}(\s?(AM|PM|am|pm))?$/, 'Time must look like "09:30" or "09:30 AM".')
  .refine((v) => {
    const meridiem = /(AM|PM)$/i.test(v);
    const hours = Number(v.split(':')[0]);
    return parseTimeToMinutes(v) !== null && (!meridiem || (hours >= 1 && hours <= 12));
  }, 'That is not a valid time of day.');

export const listAttendanceSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    date: dateKey.optional(),
    from: dateKey.optional(),
    to: dateKey.optional(),
    employeeId: objectId.optional(),
    departmentId: objectId.optional(),
    status: z.union([z.enum(ATTENDANCE_STATUSES), z.literal('All')]).optional(),
    search: z.string().max(200).optional(),
    sortBy: z.enum(['date', 'checkIn', 'workHours', 'status']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }).refine((q) => !q.from || !q.to || q.to >= q.from, {
    message: 'The "to" date cannot fall before the "from" date.',
    path: ['to'],
  }),
};

export const summarySchema = {
  query: z.object({ date: dateKey.optional() }),
};

export const todaySchema = {
  query: z.object({ employeeId: objectId.optional() }),
};

export const clockSchema = {
  body: z.object({
    employeeId: objectId.optional(),
    location: z.string().max(200).optional(),
    notes: z.string().max(500).optional(),
  }),
};

export const createRecordSchema = {
  body: z.object({
    employeeId: objectId,
    date: dateKey,
    checkIn: timeString.nullable().optional(),
    checkOut: timeString.nullable().optional(),
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    location: z.string().max(200).optional(),
    notes: z.string().max(500).optional(),
    // Recorded break; deducted beyond the shift's paid allowance.
    totalBreakMinutes: z.coerce.number().int().min(0).max(720).optional(),
  }),
};

export const updateRecordSchema = {
  params: z.object({ id: objectId }),
  body: z
    .object({
      checkIn: timeString.nullable().optional(),
      checkOut: timeString.nullable().optional(),
      status: z.enum(ATTENDANCE_STATUSES).optional(),
      notes: z.string().max(500).optional(),
      location: z.string().max(200).optional(),
      totalBreakMinutes: z.coerce.number().int().min(0).max(720).optional(),
    })
    .refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

export const calendarSchema = {
  query: z.object({
    employeeId: objectId.optional(),
    month: monthKey,
  }),
};

export const monthlyReportSchema = {
  query: z.object({
    month: monthKey,
    departmentId: objectId.optional(),
    employeeId: objectId.optional(),
  }),
};

export const shiftSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(80),
    code: z.string().trim().min(2).max(20).toUpperCase(),
    startTime: timeString,
    endTime: timeString,
    flexibleMinutes: z.coerce.number().int().min(0).max(180).optional().default(0),
    breakDurationMinutes: z.coerce.number().int().min(0).max(300).optional().default(60),
    // Paid break allowance. Null (or omitted) means no break is paid: all recorded break time is deducted.
    paidBreakMinutes: z.coerce.number().int().min(0).max(300).nullable().optional().default(null),
    color: z.string().max(20).optional(),
    description: z.string().max(500).optional(),
    assignedEmployeeIds: z.array(objectId).max(500).optional(),
  }),
};

export const assignShiftSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ employeeIds: z.array(objectId).min(1, 'Select at least one employee.').max(500) }),
};

export const overtimeSchema = {
  body: z.object({
    employeeId: objectId.optional(),
    date: dateKey,
    hours: z.coerce.number().min(0.5, 'Overtime must be at least half an hour.').max(12, 'A single overtime claim cannot exceed 12 hours.'),
    reason: z.string().trim().min(5, 'Please explain the reason for this overtime.').max(500),
    rateMultiplier: z.coerce.number().min(1).max(3).optional(),
  }),
};

export const correctionSchema = {
  body: z.object({
    employeeId: objectId.optional(),
    date: dateKey,
    requestedCheckIn: timeString,
    requestedCheckOut: timeString,
    reason: z.string().trim().min(5, 'Please explain why this correction is needed.').max(500),
  }),
};

export const decisionSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(['Approved', 'Rejected']),
    comment: z.string().max(500).optional(),
  }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

/** A shift edit: any subset of the create fields, validated the same way. */
export const updateShiftSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    name: z.string().trim().min(2).max(80).optional(),
    startTime: timeString.optional(),
    endTime: timeString.optional(),
    flexibleMinutes: z.coerce.number().int().min(0).max(180).optional(),
    breakDurationMinutes: z.coerce.number().int().min(0).max(300).optional(),
    paidBreakMinutes: z.coerce.number().int().min(0).max(300).nullable().optional(),
    color: z.string().max(20).optional(),
    description: z.string().max(500).optional(),
    assignedEmployeeIds: z.array(objectId).max(500).optional(),
  }).refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

export const statusFilterSchema = {
  query: z.object({
    status: z.union([z.enum(['Pending', 'Approved', 'Rejected']), z.literal('All')]).optional(),
    employeeId: objectId.optional(),
    departmentId: objectId.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
};

export default {
  listAttendanceSchema, clockSchema, createRecordSchema, updateRecordSchema, calendarSchema,
  monthlyReportSchema, shiftSchema, assignShiftSchema, overtimeSchema, correctionSchema,
  decisionSchema, idParamSchema, statusFilterSchema, updateShiftSchema, todaySchema, summarySchema,
};
