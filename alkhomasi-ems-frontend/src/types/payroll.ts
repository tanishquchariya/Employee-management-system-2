export type PayrollStatus = 'Paid' | 'Processing' | 'Pending' | 'On Hold';

export interface PayslipDeductions {
  /** Income tax withheld (TDS), from the statutory new-regime slabs. */
  tax: number;
  healthInsurance: number;
  /** Employee's 12% share only — the employer's share is not a deduction. */
  providentFund: number;
  /** Employee's 0.75% ESI share. Zero when not covered, or low-wage exempt. */
  employeeStateInsurance?: number;
  /** Madhya Pradesh professional tax. Banded on annual income. */
  professionalTax?: number;
  otherDeductions: number;
  totalDeductions: number;
  /** Negative: fixed deductions above gross pay that were not taken this cycle. */
  uncollectedRelief?: number;
}

export interface PayslipAllowances {
  hra: number;
  transport: number;
  medical: number;
  bonus: number;
  specialAllowance?: number;
  /** Null/absent when the salary structure records no DA. */
  dearnessAllowance?: number | null;
  totalAllowances: number;
}

export interface PayrollAuditLog {
  id: string;
  payrollRecordId: string;
  payrollCycle: string;
  action: 'Generated' | 'Recalculated' | 'StatusChanged' | 'Locked' | 'Unlocked' | 'AdjustmentAdded';
  performedBy: string;
  performedAt: string;
  details: string;
  previousStatus?: PayrollStatus;
  newStatus?: PayrollStatus;
}

export interface CalculationBreakdown {
  standardWorkingDays: number;
  actualWorkingDays: number;
  prorationFactor: number;
  isProrated: boolean;
  prorationReason?: string;
  unpaidLeaveDays: number;
  unexcusedAbsenceDays: number;
  totalLopDays: number;
  dailyRate: number;
  lopDeductionAmount: number;
  overtimeHours: number;
  overtimeRatePerHour: number;
  overtimePayAmount: number;
  taxableIncome: number;
  appliedTaxSlabs: {
    tierName: string;
    taxableAmountInSlab: number;
    ratePercent: number;
    taxAmount: number;
  }[];
  statutoryDeductions: {
    incomeTax: number;
    providentFund: number;
    healthInsurance: number;
    employeeStateInsurance?: number;
    professionalTax?: number;
  };
  /**
   * Which statutory model produced these figures.
   *
   * The engine records this on every payslip so the limitation travels with
   * the data. `socialSecurity` and `medicare` — US federal deductions — used
   * to sit alongside the fields above and were being taken from every payslip
   * while the output was labelled in rupees; they are gone, but the Indian
   * statutory model (PF wage ceiling, ESI, TDS under the new regime,
   * professional tax) is not applied yet, so the UI says so rather than
   * presenting these as a compliant Indian payslip.
   */
  statutoryPosture?: {
    indianStatutoryEngineApplied: boolean;
    statutoryConstantsConfirmed: boolean;
    unconfirmedBlocks: string[];
    note: string;
  };
}

export interface PayrollRecord {
  id: string;
  payrollCycle: string; // display label, e.g. "August 2026"
  cycleKey: string; // canonical, sortable, e.g. "2026-08" — what the API accepts
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  designation: string;
  departmentName: string;
  statusAtProcessing?: 'Active' | 'On Leave' | 'Notice Period' | 'Separated';
  joiningDate?: string;
  baseSalary: number;
  allowances: PayslipAllowances;
  deductions: PayslipDeductions;
  grossSalary: number;
  netSalary: number;
  paymentDate: string;
  // 'Direct Deposit' and 'Check' are legacy US values kept so older records
  // still type-check; 'Bank Transfer' is what is written now.
  paymentMethod: 'Direct Deposit' | 'Bank Transfer' | 'Check';
  status: PayrollStatus;
  bankAccount: string;
  isLocked?: boolean;
  lockedAt?: string;
  lockedBy?: string;
  notes?: string;
  calculationBreakdown?: CalculationBreakdown;
  auditTrail?: PayrollAuditLog[];
}

export interface PayrollSummary {
  cycle: string;
  totalEmployees: number;
  totalGrossPayroll: number;
  totalNetPayroll: number;
  totalTaxes: number;
  status: PayrollStatus;
}

export interface SalaryStructure {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  departmentName: string;
  designation: string;
  annualCTC: number; // Cost to Company
  monthlyBaseSalary: number;
  hra: number; // House Rent Allowance
  transportAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  /** Monthly DA. Null = not recorded (a Basic + DA basis is then blocked); 0 is a recorded zero. */
  dearnessAllowance?: number | null;
  providentFundPercent: number; // e.g. 6% or 12%
  healthInsuranceMonthly: number;
  taxBracketPercentage: number; // Legacy field; TDS comes from the statutory slabs
  effectiveDate: string;
  /** Sent on save only: why the CTC changed (salary history). */
  reason?: SalaryRevisionReason;
}

export const SALARY_REVISION_REASONS = ['Annual Appraisal', 'Promotion', 'Market Adjustment', 'Role Change', 'Probation Confirmation'] as const;
export type SalaryRevisionReason = (typeof SALARY_REVISION_REASONS)[number];

export interface SalaryHistoryRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  hasPhoto?: boolean;
  departmentName: string;
  effectiveDate: string;
  previousCTC: number;
  newCTC: number;
  incrementPercentage: number;
  reason: 'Annual Appraisal' | 'Promotion' | 'Market Adjustment' | 'Role Change' | 'Probation Confirmation';
  approvedBy: string;
}

export interface BonusDeductionRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  type: 'Bonus' | 'Deduction';
  category: 'Performance Bonus' | 'Spot Award' | 'Holiday Allowance' | 'Commission' | 'Unpaid Leave Penalty' | 'Loan Repayment' | 'Equipment Adjustment';
  amount: number;
  payrollCycle: string;
  reason: string;
  createdAt: string;
  /** Created Pending; approved or rejected by a second person; Applied once on a payslip. */
  status: 'Approved' | 'Pending' | 'Applied' | 'Rejected';
  createdBy?: string;
  decidedBy?: string;
  decidedAt?: string | null;
}

export interface TaxBracketInfo {
  tier: string;
  incomeRange: string;
  rate: number;
  description: string;
  taxableEmployeesCount: number;
}

export interface PayrollAnalytics {
  monthlyExpenses: {
    cycle: string;
    gross: number;
    net: number;
    taxes: number;
  }[];
  departmentBreakdown: {
    department: string;
    totalPayroll: number;
    employeeCount: number;
    avgSalary: number;
  }[];
  componentDistribution: {
    name: string;
    value: number;
    color: string;
  }[];
}


/** Why the monthly run did not pay an employee (backend payroll.service EXCLUSION_CODES). */
export type PayrollExclusionCode =
  | 'NOT_YET_JOINED' | 'SEPARATED' | 'EXIT_IN_CYCLE' | 'EXIT_BEFORE_CYCLE' | 'ALREADY_GENERATED' | 'LOCKED_OR_PAID'
  | 'MISSING_SALARY_STRUCTURE' | 'STATUTORY_REFUSAL' | 'INPUTS_NOT_COLLECTED' | 'NOT_FOUND' | 'STATUS_NOT_MOVABLE'
  | 'ON_LEAVE_WITHOUT_LEAVE_RECORD';

export interface PayrollExclusion {
  employee: string | null;
  employeeCode: string;
  name: string;
  reasonCode: PayrollExclusionCode;
  reason: string;
}

export interface PayrollRunExclusions {
  runId: string;
  finishedAt: string;
  actorName: string;
  excluded: PayrollExclusion[];
  warnings: PayrollExclusion[];
}

/** GET /payroll/runs/:cycle/exclusions */
export interface PayrollCycleExclusions {
  cycle: string;
  cycleLabel: string;
  generate: PayrollRunExclusions | null;
  process: PayrollRunExclusions | null;
  /** Everyone a generate run excluded who still has no payslip in the cycle. */
  outstanding: PayrollExclusion[];
}

/** Older records still carry US terms; display the Indian wording, or '—' when not recorded. */
export function paymentMethodLabel(method: string | null | undefined): string {
  if (!method) return '—';
  if (method === 'Direct Deposit') return 'Bank Transfer';
  if (method === 'Check') return 'Cheque';
  return method;
}
