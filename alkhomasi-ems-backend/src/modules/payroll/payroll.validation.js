import { z } from 'zod';
import { PAYROLL_STATUSES } from '../../models/payroll.model.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const cycleKey = z.string().regex(/^\d{4}-\d{2}$/, 'Payroll cycle must be in YYYY-MM format.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export const listPayrollSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    cycle: cycleKey.optional(),
    employeeId: objectId.optional(),
    departmentId: objectId.optional(),
    status: z.union([z.enum(PAYROLL_STATUSES), z.literal('All')]).optional(),
    search: z.string().max(200).optional(),
  }),
};

export const generateCycleSchema = {
  body: z.object({
    cycle: cycleKey,
    employeeIds: z.array(objectId).max(2000).optional(),
    // Regeneration is destructive, so it must be asked for explicitly.
    force: z.boolean().optional().default(false),
  }),
};

export const processCycleSchema = {
  body: z.object({
    cycle: cycleKey,
    status: z.enum(PAYROLL_STATUSES).optional().default('Paid'),
  }),
};

export const updateStatusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(PAYROLL_STATUSES),
    notes: z.string().max(1000).optional(),
  }),
};

export const salaryStructureSchema = {
  body: z.object({
    employeeId: objectId,
    annualCTC: z.coerce.number().min(0).max(100_000_000),
    /*
     * `monthlyBaseSalary` is NOT accepted from the client any more.
     *
     * It was required here and stored verbatim, and the only thing that ever
     * sent it was a modal computing `(annualCTC / 12) * 0.5` — so the wage
     * base for PF, ESI and gratuity arrived from the browser. It is derived
     * on the server now from `payrollRules.basicPercentOfCTC`
     * (`deriveMonthlyBasic` in payroll.service.js), which refuses when that
     * is unset. A key sent here is stripped by the validate middleware, so an
     * older client cannot reinstate it.
     */
    hra: z.coerce.number().min(0).optional().default(0),
    transportAllowance: z.coerce.number().min(0).optional().default(0),
    medicalAllowance: z.coerce.number().min(0).optional().default(0),
    specialAllowance: z.coerce.number().min(0).optional().default(0),
    // Blank or null = not recorded; omitted = leave the stored value unchanged.
    dearnessAllowance: z.preprocess(
      (v) => (v === '' ? null : typeof v === 'string' ? Number(v) : v),
      z.number({ error: 'Dearness allowance must be a number.' }).min(0).max(100_000_000).nullable()
    ).optional(),
    /*
     * `providentFundPercent` is not accepted. A rate needs a recorded reason
     * (providentFundOverrideReason) or the engine refuses the employee, and
     * this API has no reason field — so an accepted rate could only ever
     * create a refusing structure. The form re-sent the stored null, which
     * z.coerce turned into 0%: every save made payroll refuse that employee.
     */
    healthInsuranceMonthly: z.coerce.number().min(0).optional(),
    taxBracketPercentage: z.coerce.number().min(0).max(100).optional(),
    effectiveDate: dateKey.optional(),
    reason: z.enum(['Annual Appraisal', 'Promotion', 'Market Adjustment', 'Role Change', 'Probation Confirmation']).optional(),
  }),
};

export const bonusDeductionSchema = {
  body: z.object({
    employeeId: objectId,
    type: z.enum(['Bonus', 'Deduction']),
    category: z.enum([
      'Performance Bonus', 'Spot Award', 'Holiday Allowance', 'Commission',
      'Unpaid Leave Penalty', 'Loan Repayment', 'Equipment Adjustment',
    ]),
    amount: z.coerce.number().positive('Amount must be greater than zero.').max(10_000_000),
    payrollCycle: cycleKey,
    reason: z.string().max(500).optional().default(''),
    // New adjustments are always Pending; approval is a separate endpoint.
    status: z.literal('Pending', {
      error: 'Adjustments are created as Pending and approved separately by another person.',
    }).optional(),
  }),
};

export const decideAdjustmentSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ note: z.string().max(500).optional() }).optional().default({}),
};

export const idParamSchema = { params: z.object({ id: objectId }) };
export const cycleParamSchema = { params: z.object({ cycle: cycleKey }) };

export const cycleQuerySchema = { query: z.object({ cycle: cycleKey.optional(), employeeId: objectId.optional() }) };

export default {
  listPayrollSchema, generateCycleSchema, processCycleSchema, updateStatusSchema,
  salaryStructureSchema, bonusDeductionSchema, decideAdjustmentSchema, idParamSchema, cycleQuerySchema, cycleParamSchema,
};
