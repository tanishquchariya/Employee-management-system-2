/** Full & Final settlement, as served by /api/v1/fnf. */

export type FnfStatus = 'Draft' | 'Submitted' | 'Approved' | 'Paid' | 'OnHold' | 'Cancelled';
export type SeparationReason = 'Resigned' | 'Terminated' | 'Absconded' | 'Retired';
export type FnfEarningLineType = 'reimbursement' | 'bonus' | 'incentive' | 'other';
export type FnfRecoveryLineType = 'advance' | 'loan' | 'asset' | 'other';

export interface FnfProblem {
  field: string;
  message: string;
}

export interface FnfLine {
  key: string;
  section: 'earning' | 'deduction';
  category: string;
  label: string;
  /** Null while the line is blocked: never a stand-in figure. */
  amount: number | null;
  basis: string;
  blocked: boolean;
  blockedReasons: FnfProblem[];
  manualLineId?: string;
}

export interface FnfTotals {
  totalEarnings: number;
  totalDeductions: number;
  net: number;
  netPayable: number;
  netRecoverable: number;
  direction: 'PAYABLE' | 'RECOVERABLE' | 'NIL';
  complete: boolean;
  blockedLineCount: number;
}

export interface FnfComputation {
  computedAt: string;
  cycleKey?: string;
  service?: { years: number; months: number; days: number };
  lines?: FnfLine[];
  totals: FnfTotals;
  warnings?: string[];
}

export interface FnfManualLine {
  id: string;
  kind: 'earning' | 'recovery';
  type: string;
  amount: number;
  description: string;
  reference: string;
  by: string;
  at: string;
}

export interface FnfDecision {
  by: string;
  byId: string;
  at: string;
  reason: string;
}

export interface FnfTrailEntry {
  action: string;
  fromStatus: FnfStatus | null;
  toStatus: FnfStatus | null;
  note: string;
  by: string;
  at: string;
}

export interface FnfSettlement {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  designation: string;
  departmentName: string;
  joinDate: string | null;
  status: FnfStatus;
  separationReason: SeparationReason | null;
  lastWorkingDay: string;
  dueDate: string | null;
  overdue: boolean;
  manualLines: FnfManualLine[];
  noticeWaiver: FnfDecision | null;
  gratuityForfeiture: FnfDecision | null;
  hold: { reason: string; placedAt: string; releasedBy: string | null; releasedAt: string | null; releaseReason: string | null } | null;
  computation: FnfComputation | null;
  amountInWords: string;
  preparedBy: string;
  submittedBy: string | null;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  paidBy: string | null;
  paymentDate: string | null;
  paymentReference: string | null;
  cancelReason: string | null;
  trail?: FnfTrailEntry[];
  createdAt: string;
}

export interface FnfSummary {
  byStatus: Record<string, number>;
  open: number;
  overdue: number;
  awaitingApproval: number;
}

export interface FnfEligibleEmployee {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string;
  status: string;
  separationReason: SeparationReason | null;
  exitDate: string;
}

export interface FnfConfigStatus {
  problems: FnfProblem[];
  settings: Record<string, unknown>;
}

export interface FnfListFilters {
  status?: FnfStatus;
  reason?: SeparationReason;
  overdue?: boolean;
}
