import { z } from 'zod';
import { INVOICE_STATUSES, PAYMENT_MODES, TDS_CERTIFICATE_STATUSES } from '../../models/invoice.model.js';
import { CREDIT_NOTE_STATUSES, CREDIT_NOTE_TYPES } from '../../models/creditNote.model.js';
import { SAC_PATTERN } from '../../config/billing.reference.js';
import { isValidDateKey } from '../../utils/dates.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().refine(isValidDateKey, 'Date must be a real date in YYYY-MM-DD format.');
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM.');
const blankToNull = (v) => (v === '' || v === undefined ? null : v);
const money = (label) => z.number({ error: (issue) => (issue.input === undefined ? `${label} is required.` : `${label} must be a number.`) })
  .positive(`${label} must be greater than zero.`).max(10_000_000_000);
const reason = z.string({ error: 'Give a reason.' }).trim().min(3, 'Give a reason (at least 3 characters).').max(1000);
const fy = z.string().regex(/^\d{4}-\d{2}$/, 'Financial year must look like 2026-27.');

const manualLine = z.object({
  description: z.string().trim().min(3, 'Describe the line (at least 3 characters).').max(500),
  sacCode: z.string().trim().regex(SAC_PATTERN, 'SAC must be 6 digits starting with 99 (e.g. 998314).'),
  quantity: z.number({ error: 'Quantity must be a number.' }).positive('Quantity must be greater than zero.').max(1_000_000),
  unit: z.string().trim().min(1, 'Unit is required (e.g. hours, licence, item).').max(30),
  rate: money('Rate'),
  reason,
});

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.enum(INVOICE_STATUSES).optional(),
    clientId: objectId.optional(),
    projectId: objectId.optional(),
    overdue: z.enum(['true', 'false']).optional(),
    fy: fy.optional(),
    search: z.string().trim().max(120).optional(),
  }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };
export const unbilledSchema = { query: z.object({ projectId: objectId }) };

export const draftSchema = {
  body: z.object({
    projectId: objectId,
    source: z.enum(['Hours', 'Milestones', 'Retainer', 'Manual']),
    periodFrom: z.preprocess(blankToNull, dateKey.nullable()).optional(),
    periodTo: z.preprocess(blankToNull, dateKey.nullable()).optional(),
    milestoneIds: z.array(z.string().min(1).max(64)).max(50).optional().default([]),
    retainerPeriod: z.preprocess(blankToNull, monthKey.nullable()).optional(),
    manualLines: z.array(manualLine).max(50).optional().default([]),
    notes: z.string().trim().max(2000).optional().default(''),
  }).superRefine((b, ctx) => {
    if (b.source === 'Hours') {
      if (!b.periodFrom || !b.periodTo) ctx.addIssue({ code: 'custom', path: ['periodFrom'], message: 'Choose the billing period (from and to).' });
      else if (b.periodTo < b.periodFrom) ctx.addIssue({ code: 'custom', path: ['periodTo'], message: 'The period cannot end before it starts.' });
    }
    if (b.source === 'Retainer' && !b.retainerPeriod) ctx.addIssue({ code: 'custom', path: ['retainerPeriod'], message: 'Choose the retainer month.' });
    if (b.source === 'Manual' && !b.manualLines.length) ctx.addIssue({ code: 'custom', path: ['manualLines'], message: 'Add at least one manual line.' });
  }),
};

export const detailsSchema = { params: z.object({ id: objectId }), body: z.object({ notes: z.string().trim().max(2000) }) };
export const addLineSchema = { params: z.object({ id: objectId }), body: manualLine };
export const updateLineSchema = {
  params: z.object({ id: objectId, lineId: z.string().min(1).max(64) }),
  body: z.object({
    description: z.string().trim().min(3).max(500).optional(),
    sacCode: z.string().trim().regex(SAC_PATTERN, 'SAC must be 6 digits starting with 99.').optional(),
    quantity: z.number().positive().max(1_000_000).optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    rate: money('Rate').optional(),
    reason: z.string().trim().min(3, 'Give a reason (at least 3 characters).').max(1000).optional(),
  }),
};
export const removeLineSchema = { params: z.object({ id: objectId, lineId: z.string().min(1).max(64) }), body: z.object({ reason }) };
export const exchangeRateSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    rate: z.number({ error: 'The rate must be a number.' }).positive('The rate must be greater than zero.').max(100_000),
    source: z.string().trim().min(3, 'Name the source of the rate (e.g. RBI reference rate, bank TT buying rate).').max(200),
    asOf: dateKey,
  }),
};
export const noteSchema = { params: z.object({ id: objectId }), body: z.object({ note: z.string().trim().max(1000).optional().default('') }) };
export const reasonSchema = { params: z.object({ id: objectId }), body: z.object({ reason }) };

export const paymentSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    date: dateKey,
    amount: money('Amount'),
    mode: z.enum(PAYMENT_MODES, { error: `Mode must be one of: ${PAYMENT_MODES.join(', ')}.` }),
    reference: z.string().trim().min(3, 'Enter the UTR, cheque or transaction reference.').max(120),
    bankCharges: z.preprocess(blankToNull, z.number().min(0).max(10_000_000).nullable()).optional().default(null),
    inrRealised: z.preprocess(blankToNull, z.number().positive().max(10_000_000_000).nullable()).optional().default(null),
    note: z.string().trim().max(500).optional().default(''),
  }),
};

const quarter = z.string().regex(/^Q[1-4] \d{4}-\d{2}$/, 'Quarter must look like "Q3 2026-27".');

export const tdsSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    section: z.string().trim().toUpperCase().regex(/^[0-9]{3}[A-Z]{0,3}$/, 'Section must look like 194J or 194C.'),
    ratePercent: z.number({ error: 'Rate must be a number.' }).positive('Rate must be greater than zero.').max(100),
    amount: money('TDS amount'),
    deductedOn: dateKey,
    certificateStatus: z.enum(TDS_CERTIFICATE_STATUSES),
    quarter: z.preprocess(blankToNull, quarter.nullable()).optional().default(null),
    certificateReceivedOn: z.preprocess(blankToNull, dateKey.nullable()).optional().default(null),
    note: z.string().trim().max(500).optional().default(''),
  }),
};

export const tdsCertificateSchema = {
  params: z.object({ id: objectId, tdsId: z.string().min(1).max(64) }),
  body: z.object({
    certificateStatus: z.enum(TDS_CERTIFICATE_STATUSES),
    quarter: z.preprocess(blankToNull, quarter.nullable()).optional().default(null),
    certificateReceivedOn: z.preprocess(blankToNull, dateKey.nullable()).optional().default(null),
  }),
};

export const emailSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    to: z.preprocess(blankToNull, z.string().trim().email('Enter a valid email address.').nullable()).optional().default(null),
    message: z.string().trim().max(2000).optional().default(''),
  }),
};

export const creditNoteCreateSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    type: z.enum(CREDIT_NOTE_TYPES),
    reason,
    credits: z.array(z.object({ lineId: z.string().min(1).max(64), amount: money('Credit amount') })).max(100).optional().default([]),
  }).superRefine((b, ctx) => {
    if (b.type === 'Partial' && !b.credits.length) ctx.addIssue({ code: 'custom', path: ['credits'], message: 'Choose the lines and amounts to credit.' });
    if (b.type === 'Full' && b.credits.length) ctx.addIssue({ code: 'custom', path: ['credits'], message: 'A full credit note credits every line; do not pick lines.' });
  }),
};

export const creditNoteListSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.enum(CREDIT_NOTE_STATUSES).optional(),
    invoiceId: objectId.optional(),
    fy: fy.optional(),
    search: z.string().trim().max(120).optional(),
  }),
};
