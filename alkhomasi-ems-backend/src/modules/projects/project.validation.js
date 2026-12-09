import { z } from 'zod';
import { BILLING_MODELS, PROJECT_STATUSES } from '../../models/project.model.js';
import { CURRENCIES, SAC_PATTERN } from '../../config/billing.reference.js';
import { isValidDateKey } from '../../utils/dates.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().refine(isValidDateKey, 'Date must be a real date in YYYY-MM-DD format.');
const blankToNull = (v) => (v === '' || v === undefined ? null : v);
const nullableDate = z.preprocess(blankToNull, dateKey.nullable());
const money = (label) => z.number({ error: `${label} must be a number.` }).positive(`${label} must be greater than zero.`).max(10_000_000_000);
const reason = z.string().trim().min(3, 'Give a reason (at least 3 characters).').max(1000);

const projectBody = z.object({
  name: z.string().trim().min(2, 'Project name is required.').max(160),
  clientId: objectId,
  description: z.string().trim().max(4000).optional().default(''),
  billingModel: z.enum(BILLING_MODELS, { error: `Billing model must be one of: ${BILLING_MODELS.join(', ')}.` }),
  /* Omitted: the client's currency. */
  currency: z.preprocess(blankToNull, z.enum(CURRENCIES).nullable()),
  startDate: dateKey,
  endDate: nullableDate,
  projectManagerId: objectId,
  departmentId: z.preprocess(blankToNull, objectId.nullable()),
  sacCode: z.preprocess(blankToNull, z.string().trim().regex(SAC_PATTERN, 'SAC must be 6 digits starting with 99 (e.g. 998314).').nullable()),
  contractValue: z.preprocess(blankToNull, money('Contract value').nullable()),
  retainer: z.preprocess(blankToNull, z.object({
    monthlyAmount: money('Monthly retainer amount'),
    billingDay: z.number().int('Billing day must be a whole day of the month.').min(1, 'Billing day must be 1–28.').max(28, 'Billing day must be 1–28.'),
  }).nullable()),
  defaultRates: z.array(z.object({
    designation: z.string().trim().min(1, 'Designation is required for a default rate.').max(120),
    hourlyRate: money('Hourly rate'),
  })).max(50).optional().default([]),
  plannedHours: z.preprocess(blankToNull, z.number().positive('Planned hours must be greater than zero.').max(1_000_000).nullable()),
  notes: z.string().trim().max(4000).optional().default(''),
});

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.enum(PROJECT_STATUSES).optional(),
    billingModel: z.enum(BILLING_MODELS).optional(),
    clientId: objectId.optional(),
    managerId: objectId.optional(),
    search: z.string().trim().max(120).optional(),
  }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };
export const employeeParamSchema = { params: z.object({ employeeId: objectId }) };

export const createSchema = { body: projectBody };
export const updateSchema = { params: z.object({ id: objectId }), body: projectBody };

export const statusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(PROJECT_STATUSES),
    reason: z.string().trim().max(1000).optional().default(''),
  }),
};

const assignmentBody = z.object({
  role: z.string().trim().min(2, 'Role on the project is required.').max(120),
  allocationPercent: z.number({ error: 'Allocation must be a number.' }).int('Allocation must be a whole percentage.')
    .min(1, 'Allocation must be 1–100%.').max(100, 'Allocation must be 1–100%.'),
  startDate: dateKey,
  endDate: nullableDate,
  billable: z.boolean({ error: 'Say whether the assignment is billable.' }),
  billingRate: z.preprocess(blankToNull, money('Billing rate').nullable()),
});

export const createAssignmentSchema = {
  params: z.object({ id: objectId }),
  body: assignmentBody.extend({ employeeId: objectId }),
};

export const updateAssignmentSchema = {
  params: z.object({ id: objectId, assignmentId: objectId }),
  body: assignmentBody,
};

export const assignmentParamSchema = { params: z.object({ id: objectId, assignmentId: objectId }) };

const milestoneBody = z.object({
  name: z.string().trim().min(2, 'Milestone name is required.').max(160),
  description: z.string().trim().max(1000).optional().default(''),
  dueDate: dateKey,
  amount: z.preprocess(blankToNull, money('Milestone amount').nullable()),
  percentage: z.preprocess(blankToNull, z.number().positive('Percentage must be greater than zero.').max(100, 'Percentage cannot exceed 100.').nullable()),
}).refine((m) => (m.amount === null) !== (m.percentage === null), {
  message: 'Give either an amount or a percentage of the contract value, not both.', path: ['amount'],
});

export const createMilestoneSchema = { params: z.object({ id: objectId }), body: milestoneBody };
export const updateMilestoneSchema = { params: z.object({ id: objectId, milestoneId: z.string().uuid() }), body: milestoneBody };
export const milestoneParamSchema = { params: z.object({ id: objectId, milestoneId: z.string().uuid() }) };
export const milestoneStatusSchema = {
  params: z.object({ id: objectId, milestoneId: z.string().uuid() }),
  body: z.object({
    status: z.enum(['Pending', 'InProgress', 'Completed', 'Invoiced']),
    completedOn: nullableDate.optional().default(null),
  }),
};

export const reasonSchema = { body: z.object({ reason }) };

export default {
  listSchema, idParamSchema, employeeParamSchema, createSchema, updateSchema, statusSchema,
  createAssignmentSchema, updateAssignmentSchema, assignmentParamSchema,
  createMilestoneSchema, updateMilestoneSchema, milestoneParamSchema, milestoneStatusSchema,
};
