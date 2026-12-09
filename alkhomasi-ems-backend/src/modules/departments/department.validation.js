import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');

// A blank or omitted amount is "not set" (null), never 0.
const optionalAmount = (schema) => z.preprocess((v) => (v === '' ? null : v), schema.nullable()).optional();

const baseFields = {
  name: z.string().trim().min(2, 'Department name must be at least 2 characters.').max(100),
  code: z.string().trim().min(1, 'Department code is required.').max(12).toUpperCase(),
  description: z.string().max(2000).optional().default(''),
  headId: objectId.nullable().optional(),
  annualBudget: optionalAmount(z.coerce.number().min(0, 'Annual budget cannot be negative.').max(1_000_000_000)),
  spentBudget: optionalAmount(z.coerce.number().min(0)),
  location: z.string().max(200).optional().default(''),
  status: z.enum(['Active', 'Inactive']).optional().default('Active'),
  missionStatement: z.string().max(2000).optional().default(''),
  kpiProgress: z.coerce.number().min(0).max(100).optional().default(0),
  activeProjectsCount: z.coerce.number().int().min(0).optional().default(0),
  tags: z.array(z.string().max(40)).max(20).optional(),
  budgetBreakdown: z
    .array(z.object({ category: z.string().max(80), allocated: z.coerce.number().min(0), spent: z.coerce.number().min(0) }))
    .max(20)
    .optional(),
};

export const createDepartmentSchema = {
  body: z.object(baseFields).refine((d) => d.spentBudget == null || d.annualBudget == null || d.annualBudget === 0 || d.spentBudget <= d.annualBudget, {
    message: 'Spent budget cannot exceed the allocated annual budget.',
    path: ['spentBudget'],
  }),
};

export const updateDepartmentSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(baseFields).refine((d) => Object.keys(d).length > 0, {
    message: 'Supply at least one field to update.',
  }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

export const listDepartmentsSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(100),
    search: z.string().max(200).optional(),
    status: z.union([z.enum(['Active', 'Inactive']), z.literal('All')]).optional(),
    sortBy: z.enum(['name', 'code', 'employeeCount', 'annualBudget', 'createdAt']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
};

export const deleteDepartmentSchema = {
  params: z.object({ id: objectId }),
  query: z.object({
    // Where to move the department's employees. Required when the department
    // is not empty — deleting a populated department without a target would
    // orphan every one of its employees.
    transferToDepartmentId: objectId.optional(),
  }),
};

export default { createDepartmentSchema, updateDepartmentSchema, idParamSchema, listDepartmentsSchema, deleteDepartmentSchema };
