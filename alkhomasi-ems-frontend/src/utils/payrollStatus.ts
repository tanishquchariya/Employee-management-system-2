import type { PayrollStatus } from '../types/payroll';

/**
 * The payslip moves the server allows (PAYROLL_STATUS_TRANSITIONS in the
 * backend payroll.service.js). Paid is terminal. The server stays the
 * authority; this only decides which controls to offer.
 */
const TRANSITIONS: Record<PayrollStatus, PayrollStatus[]> = {
  Pending: ['Processing', 'On Hold', 'Paid'],
  Processing: ['Paid', 'On Hold', 'Pending'],
  'On Hold': ['Pending', 'Processing'],
  Paid: [],
};

export function nextPayrollStatuses(from: PayrollStatus): PayrollStatus[] {
  return TRANSITIONS[from] ?? [];
}

/** A revision's change as a signed percentage; a cut was shown as "+-5%" in green. */
export function incrementLabel(percent: number): { text: string; variant: 'success' | 'destructive' | 'secondary' } {
  if (!Number.isFinite(percent)) return { text: '—', variant: 'secondary' };
  if (percent > 0) return { text: `+${percent}%`, variant: 'success' };
  if (percent < 0) return { text: `${percent}%`, variant: 'destructive' };
  return { text: '0%', variant: 'secondary' };
}
