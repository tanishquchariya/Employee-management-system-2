import { z } from 'zod';
import { TIMESHEET_LINE_STATUSES } from '../../models/timesheet.model.js';
import { isValidDateKey, dayNameOf } from '../../utils/dates.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().refine(isValidDateKey, 'Date must be a real date in YYYY-MM-DD format.');
/* Weeks run Monday to Sunday (IST). */
const weekStart = dateKey.refine((d) => !isValidDateKey(d) || dayNameOf(d) === 'Monday', 'A timesheet week starts on a Monday.');

const hours = z.number({ error: 'Hours must be a number.' })
  .min(0, 'Hours cannot be negative.').max(24, 'No more than 24 hours can be recorded for a day.')
  .refine((h) => Number.isInteger(h * 4), 'Hours are recorded in quarter hours (0.25, 0.5, 0.75).');

export const weekQuerySchema = { query: z.object({ weekStart }) };
export const weekParamSchema = { params: z.object({ weekStart }) };

export const saveSchema = {
  params: z.object({ weekStart }),
  body: z.object({
    lines: z.array(z.object({
      projectId: objectId,
      note: z.string().trim().max(1000).optional().default(''),
      entries: z.array(z.object({
        date: dateKey,
        hours,
        note: z.string().trim().max(500).optional().default(''),
      })).max(7),
    })).max(30),
  }),
};

export const submitSchema = {
  params: z.object({ weekStart }),
  body: z.object({ projectIds: z.array(objectId).max(30).optional() }).optional().default({}),
};

export const approvalsSchema = {
  query: z.object({
    status: z.enum(TIMESHEET_LINE_STATUSES).optional().default('Submitted'),
    projectId: objectId.optional(),
    weekStart: weekStart.optional(),
  }),
};

const lineParams = z.object({ id: objectId, lineId: z.string().uuid('Must be a line id.') });
export const approveSchema = {
  params: lineParams,
  body: z.object({ comment: z.string().trim().max(1000).optional().default('') }).optional().default({}),
};
export const rejectSchema = {
  params: lineParams,
  body: z.object({ comment: z.string().trim().min(3, 'Say why the hours are rejected (at least 3 characters).').max(1000) }),
};
export const reopenSchema = {
  params: lineParams,
  body: z.object({ reason: z.string().trim().min(3, 'Give a reason for reopening approved hours (at least 3 characters).').max(1000) }),
};

export default { weekQuerySchema, weekParamSchema, saveSchema, submitSchema, approvalsSchema, approveSchema, rejectSchema, reopenSchema };
