import { z } from 'zod';
import { FNF_STATUSES, FNF_EARNING_LINE_TYPES, FNF_RECOVERY_LINE_TYPES } from '../../models/fnf.model.js';
import { SEPARATION_REASONS } from '../../models/employee.model.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');
const reason = z.string().trim().min(3, 'Give a reason (at least 3 characters).').max(1000);
const idParams = z.object({ id: objectId });

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.enum(FNF_STATUSES).optional(),
    reason: z.enum(SEPARATION_REASONS).optional(),
    overdue: z.enum(['true', 'false']).optional(),
    employeeId: objectId.optional(),
  }),
};

export const idParamSchema = { params: idParams };

export const createSchema = { body: z.object({ employeeId: objectId }) };

export const addLineSchema = {
  params: idParams,
  body: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('earning'), type: z.enum(FNF_EARNING_LINE_TYPES) }),
    z.object({ kind: z.literal('recovery'), type: z.enum(FNF_RECOVERY_LINE_TYPES) }),
  ]).and(z.object({
    amount: z.coerce.number().positive('Amount must be greater than zero.').max(100_000_000),
    description: z.string().trim().min(3, 'Describe the line (at least 3 characters).').max(300),
    reference: z.string().trim().max(120).optional().default(''),
  })),
};

export const lineParamSchema = { params: z.object({ id: objectId, lineId: z.string().uuid('Must be a line id.') }) };

export const reasonSchema = { params: idParams, body: z.object({ reason }) };

export const noteSchema = { params: idParams, body: z.object({ note: z.string().trim().max(1000).optional().default('') }).optional().default({}) };

export const markPaidSchema = {
  params: idParams,
  body: z.object({
    paymentDate: dateKey,
    paymentReference: z.string().trim().min(2, 'Give the payment reference (UTR, cheque or voucher number).').max(120),
    note: z.string().trim().max(1000).optional().default(''),
  }),
};

export default { listSchema, idParamSchema, createSchema, addLineSchema, lineParamSchema, reasonSchema, noteSchema, markPaidSchema };
