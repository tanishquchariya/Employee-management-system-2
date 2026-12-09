import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

export const PAYROLL_STATUSES = ['Paid', 'Processing', 'Pending', 'On Hold'];
export const ADJUSTMENT_STATUSES = ['Approved', 'Pending', 'Applied', 'Rejected'];

const allowancesSchema = new mongoose.Schema(
  {
    hra: { type: Number, default: 0 },
    transport: { type: Number, default: 0 },
    medical: { type: Number, default: 0 },
    bonus: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    // Null when the structure records no DA; shown on the payslip only when recorded.
    dearnessAllowance: { type: Number, default: null },
    totalAllowances: { type: Number, default: 0 },
  },
  { _id: false }
);

const deductionsSchema = new mongoose.Schema(
  {
    tax: { type: Number, default: 0 },
    healthInsurance: { type: Number, default: 0 },
    providentFund: { type: Number, default: 0 },
    /*
     * Employee ESI share and professional tax. Without these paths the strict
     * schema dropped both on save: the payslip lines did not add up to the
     * total, and PT paid-to-date (read from here) was always 0. No default, so
     * a payslip written before they were stored reads as not recorded.
     */
    employeeStateInsurance: { type: Number },
    professionalTax: { type: Number },
    otherDeductions: { type: Number, default: 0 },
    totalDeductions: { type: Number, default: 0 },
    // Fixed deductions that exceeded gross pay and could not be taken this
    // cycle. Recorded so the shortfall stays visible instead of vanishing.
    /*
     * Negative of `uncollectedDeductions`, so the line items on a payslip sum
     * exactly to `totalDeductions` on capped and uncapped payslips alike. Kept
     * as its own line rather than reducing tax/PF/insurance proportionally,
     * because those are reported figures that must not be adjusted to make a
     * subtotal balance.
     */
    uncollectedRelief: { type: Number, default: 0 },
    uncollectedDeductions: { type: Number, default: 0 },
  },
  { _id: false }
);

const auditTrailSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    payrollCycle: { type: String, required: true },
    action: {
      type: String,
      enum: ['Generated', 'Recalculated', 'StatusChanged', 'Locked', 'Unlocked', 'AdjustmentAdded'],
      required: true,
    },
    performedBy: { type: String, default: 'System' },
    performedAt: { type: String, default: () => new Date().toISOString() },
    details: { type: String, default: '' },
    previousStatus: { type: String, default: null },
    newStatus: { type: String, default: null },
  },
  { _id: false }
);

const payrollSchema = new mongoose.Schema(
  {
    payrollCycle: { type: String, required: true, index: true }, // "August 2026"
    cycleKey: { type: String, required: true, index: true }, // "2026-08" — sortable
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    statusAtProcessing: { type: String, default: 'Active' },
    baseSalary: { type: Number, required: true, min: 0 },
    allowances: { type: allowancesSchema, default: () => ({}) },
    deductions: { type: deductionsSchema, default: () => ({}) },
    grossSalary: { type: Number, default: 0, min: 0 },
    netSalary: { type: Number, default: 0 },
    paymentDate: { type: String, default: '' },
    /*
     * Default is 'Bank Transfer'. 'Direct Deposit' and 'Check' are US terms and
     * stay in the enum only so records written before this change still read
     * back; nothing produces them now.
     */
    paymentMethod: { type: String, enum: ['Direct Deposit', 'Bank Transfer', 'Check'], default: 'Bank Transfer' },
    status: { type: String, enum: PAYROLL_STATUSES, default: 'Pending', index: true },
    bankAccount: { type: String, default: '' },
    // Locked records are immutable: recalculation and status changes are refused.
    isLocked: { type: Boolean, default: false },
    lockedAt: { type: String, default: null },
    lockedBy: { type: String, default: '' },
    notes: { type: String, default: '' },
    calculationBreakdown: { type: mongoose.Schema.Types.Mixed, default: null },
    auditTrail: { type: [auditTrailSchema], default: [] },
  },
  /* A save() over a payslip someone else changed since it was read fails instead of overwriting. */
  { timestamps: true, optimisticConcurrency: true }
);
payrollSchema.plugin(toJSONPlugin);
payrollSchema.index({ employee: 1, cycleKey: 1 }, { unique: true });
export const PayrollRecord = mongoose.model('PayrollRecord', payrollSchema);

const salaryStructureSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, unique: true },
    annualCTC: { type: Number, required: true, min: 0 },
    monthlyBaseSalary: { type: Number, required: true, min: 0 },
    hra: { type: Number, default: 0, min: 0 },
    transportAllowance: { type: Number, default: 0, min: 0 },
    medicalAllowance: { type: Number, default: 0, min: 0 },
    specialAllowance: { type: Number, default: 0, min: 0 },
    /*
     * Dearness allowance, monthly. Null means not recorded — distinct from an
     * explicit 0 — so a "Basic + DA" basis blocks rather than treating it as 0.
     */
    dearnessAllowance: { type: Number, default: null, min: 0 },
    /*
     * EXCEPTION OVERRIDE ONLY — no default, and only honoured with a reason.
     *
     * This carried `default: 12` and, because the seed upserts with
     * `setDefaultsOnInsert`, every structure ended up holding a rate nobody had
     * chosen: a persisted value with no author, indistinguishable from a
     * deliberate configuration, and applied to full basic with no wage ceiling.
     * Provident fund is statutory and now comes from
     * config/statutory.india.fy2026-27.js; this field exists solely for genuine
     * non-standard arrangements, and the engine refuses rather than guessing if
     * a rate is present without a reason.
     */
    providentFundPercent: { type: Number, default: null, min: 0, max: 100 },
    providentFundOverrideReason: { type: String, default: '', maxlength: 300 },
    healthInsuranceMonthly: { type: Number, default: 0, min: 0 },
    taxBracketPercentage: { type: Number, default: 0, min: 0, max: 100 },
    effectiveDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
  },
  { timestamps: true }
);
salaryStructureSchema.plugin(toJSONPlugin);
export const SalaryStructure = mongoose.model('SalaryStructure', salaryStructureSchema);

const salaryHistorySchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    effectiveDate: { type: String, required: true },
    previousCTC: { type: Number, required: true, min: 0 },
    newCTC: { type: Number, required: true, min: 0 },
    incrementPercentage: { type: Number, default: 0 },
    reason: {
      type: String,
      enum: ['Annual Appraisal', 'Promotion', 'Market Adjustment', 'Role Change', 'Probation Confirmation'],
      default: 'Annual Appraisal',
    },
    approvedBy: { type: String, default: '' },
  },
  { timestamps: true }
);
salaryHistorySchema.plugin(toJSONPlugin);
export const SalaryHistory = mongoose.model('SalaryHistory', salaryHistorySchema);

const bonusDeductionSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    type: { type: String, enum: ['Bonus', 'Deduction'], required: true },
    category: {
      type: String,
      enum: [
        'Performance Bonus', 'Spot Award', 'Holiday Allowance', 'Commission',
        'Unpaid Leave Penalty', 'Loan Repayment', 'Equipment Adjustment',
      ],
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    payrollCycle: { type: String, required: true, index: true },
    reason: { type: String, default: '', maxlength: 500 },
    /*
     * Pending -> Approved (by a second person) -> Applied (folded into a
     * payslip), or Pending -> Rejected. Only Approved is ever applied.
     */
    status: { type: String, enum: ADJUSTMENT_STATUSES, default: 'Pending' },
    createdBy: { type: String, default: '' },
    createdById: { type: String, default: '' },
    decidedBy: { type: String, default: '' },
    decidedById: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: true }
);
bonusDeductionSchema.plugin(toJSONPlugin);
export const BonusDeduction = mongoose.model('BonusDeduction', bonusDeductionSchema);

export default { PayrollRecord, SalaryStructure, SalaryHistory, BonusDeduction };
