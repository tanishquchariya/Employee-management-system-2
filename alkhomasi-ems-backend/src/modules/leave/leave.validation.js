import { z } from 'zod';
import { LEAVE_STATUSES, HALF_DAY_TYPES } from '../../models/leave.model.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export const createLeaveSchema = {
  body: z.object({
    employeeId: objectId.optional(),
    leaveType: z.string().trim().min(1, 'Select a leave type.').max(60),
    startDate: dateKey,
    endDate: dateKey,
    halfDay: z.enum(HALF_DAY_TYPES).optional().default('None'),
    reason: z.string().trim().min(5, 'Please give a reason of at least 5 characters.').max(1000),
    documentUrl: z.string().max(1000).optional(),
    documentName: z.string().max(200).optional(),
    emergencyContact: z.string().max(200).optional(),
    delegateEmployeeId: objectId.nullable().optional(),
  })
    .refine((d) => d.endDate >= d.startDate, {
      message: 'The last day of leave cannot fall before the first day.',
      path: ['endDate'],
    })
    // A half-day is a single-day concept; spanning it across a range would make
    // the requested day count ambiguous.
    .refine((d) => d.halfDay === 'None' || d.startDate === d.endDate, {
      message: 'A half-day request must start and end on the same date.',
      path: ['halfDay'],
    }),
};

export const listLeaveSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.union([z.enum(LEAVE_STATUSES), z.literal('All')]).optional(),
    leaveType: z.string().max(60).optional(),
    employeeId: objectId.optional(),
    departmentId: objectId.optional(),
    from: dateKey.optional(),
    to: dateKey.optional(),
    scope: z.enum(['own', 'team', 'all']).optional(),
    search: z.string().max(200).optional(),
  }).refine((q) => !q.from || !q.to || q.to >= q.from, {
    message: 'The "to" date cannot fall before the "from" date.',
    path: ['to'],
  }),
};

export const decisionSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    stage: z.enum(['Manager', 'HR']),
    action: z.enum(['Approve', 'Reject']),
    comments: z.string().max(1000).optional(),
    rejectionReason: z.string().max(1000).optional(),
  }).refine(
    (data) => data.action !== 'Reject' || Boolean(data.rejectionReason || data.comments),
    { message: 'A reason is required when rejecting a leave request.', path: ['rejectionReason'] }
  ),
};

export const commentSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ comment: z.string().trim().min(1, 'Comment cannot be empty.').max(1000) }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

export const balanceSchema = {
  query: z.object({
    employeeId: objectId.optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
  }),
};

const openingDays = z.coerce.number({ error: 'Enter the days carried in as a number.' })
  .min(0, 'Days carried in cannot be negative.')
  .max(365, 'Days carried in cannot exceed 365.')
  .refine((n) => Number.isInteger(n * 2), 'Days must be in whole or half days.');
const leaveYear = z.coerce.number().int('Give the year, such as 2026.').min(2000).max(2100);

export const openingBalancesQuerySchema = {
  query: z.object({ employeeId: objectId.optional() }),
};

/* The upper bound (the type's carry-forward limit) and the start year are checked against settings in the service. */
export const openingBalanceSchema = {
  body: z.object({
    employeeId: objectId,
    year: leaveYear,
    leaveType: z.string().trim().min(1, 'Choose the leave type.').max(60),
    days: openingDays,
    note: z.string().trim().max(500, 'Keep the note under 500 characters.').optional().default(''),
  }),
};

/* Rows are checked one by one in the service, so every problem is reported with its row number. */
export const bulkOpeningBalanceSchema = {
  body: z.object({
    year: leaveYear,
    rows: z.array(z.object({
      employeeId: z.string().trim().max(40).optional(),
      employeeCode: z.string().trim().max(40).optional(),
      leaveType: z.string().trim().max(60).optional().default(''),
      days: z.union([z.number(), z.string().max(20)]).optional(),
      note: z.string().trim().max(500, 'Keep the note under 500 characters.').optional().default(''),
    })).min(1, 'Add at least one row.').max(2000, 'Upload at most 2,000 rows at a time.'),
  }),
};

/** Longest window `GET /leave/calendar?from&to` serves, in days (three months). */
export const CALENDAR_MAX_RANGE_DAYS = 92;
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be in YYYY-MM-DD format.');

/*
 * Without a month the calendar returned every leave request ever filed, so the
 * window is required: a month, or a from/to range of at most three months.
 */
export const calendarSchema = {
  query: z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format.').optional(),
    from: calendarDate.optional(),
    to: calendarDate.optional(),
    departmentId: objectId.optional(),
  }).superRefine((q, ctx) => {
    const range = q.from !== undefined || q.to !== undefined;
    if (q.month && range) {
      ctx.addIssue({ code: 'custom', path: ['month'], message: 'Give either a month or a from/to range, not both.' });
      return;
    }
    if (!q.month && !range) {
      ctx.addIssue({ code: 'custom', path: ['month'], message: 'Choose the month to show (YYYY-MM), or a from/to range of up to three months.' });
      return;
    }
    if (range) {
      if (!q.from || !q.to) {
        ctx.addIssue({ code: 'custom', path: [q.from ? 'to' : 'from'], message: 'A range needs both a from and a to date.' });
        return;
      }
      const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000;
      if (!Number.isFinite(days)) {
        ctx.addIssue({ code: 'custom', path: ['from'], message: 'That date does not exist on the calendar.' });
      } else if (days < 0) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'The to date must be on or after the from date.' });
      } else if (days + 1 > CALENDAR_MAX_RANGE_DAYS) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'The calendar shows at most three months at a time.' });
      }
    }
  }),
};

export default {
  createLeaveSchema, listLeaveSchema, decisionSchema, commentSchema, idParamSchema, balanceSchema, calendarSchema,
  openingBalancesQuerySchema, openingBalanceSchema, bulkOpeningBalanceSchema,
};
