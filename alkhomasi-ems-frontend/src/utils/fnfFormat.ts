/**
 * Presentation helpers for Full & Final settlements. Pure, so they are unit
 * tested; nothing here computes money — every figure comes from the server.
 */
import { amountInWords } from './amountInWords';
import type { FnfLine, FnfProblem, FnfStatus, FnfTotals } from '../types/fnf';

export const FNF_STATUS_LABEL: Record<FnfStatus, string> = {
  Draft: 'Draft',
  Submitted: 'Submitted to finance',
  Approved: 'Approved',
  Paid: 'Paid',
  OnHold: 'On hold',
  Cancelled: 'Cancelled',
};

export type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'success' | 'warning' | 'info' | 'outline';

export function fnfStatusVariant(status: FnfStatus): BadgeVariant {
  switch (status) {
    case 'Paid': return 'success';
    case 'Approved': return 'info';
    case 'Submitted': return 'default';
    case 'OnHold': return 'warning';
    case 'Cancelled': return 'secondary';
    default: return 'outline';
  }
}

export interface NetSummary {
  label: string;
  amount: number;
  words: string;
  recoverable: boolean;
}

/**
 * Net position in plain words. A shortfall is shown as an amount recoverable
 * from the employee, never as a negative payable.
 */
export function netSummary(totals: FnfTotals | null | undefined): NetSummary | null {
  if (!totals) return null;
  if (totals.direction === 'RECOVERABLE') {
    return { label: 'Net recoverable from employee', amount: totals.netRecoverable, words: amountInWords(totals.netRecoverable), recoverable: true };
  }
  if (totals.direction === 'PAYABLE') {
    return { label: 'Net payable to employee', amount: totals.netPayable, words: amountInWords(totals.netPayable), recoverable: false };
  }
  return { label: 'Nothing payable or recoverable', amount: 0, words: amountInWords(0), recoverable: false };
}

/** Lines split into the two sides of the statement, in server order. */
export function splitLines(lines: FnfLine[] = []): { earnings: FnfLine[]; deductions: FnfLine[] } {
  return {
    earnings: lines.filter((l) => l.section === 'earning'),
    deductions: lines.filter((l) => l.section === 'deduction'),
  };
}

/** Every distinct blocked reason across the lines, labelled with its line. */
export function blockedReasons(lines: FnfLine[] = []): FnfProblem[] {
  const seen = new Set<string>();
  const out: FnfProblem[] = [];
  for (const line of lines) {
    for (const reason of line.blockedReasons ?? []) {
      if (seen.has(reason.message)) continue;
      seen.add(reason.message);
      out.push({ field: `${line.label}`, message: reason.message });
    }
  }
  return out;
}

export type FnfAction =
  | 'recompute' | 'addLine' | 'waiveNotice' | 'forfeitGratuity' | 'revokeWaiver' | 'revokeForfeiture' | 'releaseHold'
  | 'submit' | 'cancel' | 'approve' | 'returnToDraft' | 'markPaid';

/** Which actions the viewer may offer, from status and permissions. The server decides. */
export function availableActions(
  status: FnfStatus,
  { canPrepare, canApprove, reason, waived = false, forfeited = false }: {
    canPrepare: boolean; canApprove: boolean; reason: string | null; waived?: boolean; forfeited?: boolean;
  }
): FnfAction[] {
  const actions: FnfAction[] = [];
  if (canPrepare && status === 'Draft') {
    actions.push('recompute', 'addLine');
    // A recorded waiver/forfeiture is revoked rather than recorded again.
    if (waived) actions.push('revokeWaiver');
    else if (reason && reason !== 'Retired') actions.push('waiveNotice');
    if (forfeited) actions.push('revokeForfeiture');
    else if (reason === 'Terminated') actions.push('forfeitGratuity');
    actions.push('submit');
  }
  if (canPrepare && status === 'OnHold') actions.push('releaseHold');
  if (canPrepare && ['Draft', 'Submitted', 'OnHold'].includes(status)) actions.push('cancel');
  if (canApprove && status === 'Submitted') actions.push('approve');
  if ((status === 'Submitted' && (canPrepare || canApprove)) || (status === 'Approved' && canApprove)) actions.push('returnToDraft');
  if (canApprove && status === 'Approved') actions.push('markPaid');
  return actions;
}

const TRAIL_LABEL: Record<string, string> = {
  Created: 'Created',
  Recomputed: 'Recomputed',
  LineAdded: 'Line added',
  LineRemoved: 'Line removed',
  NoticeRecoveryWaived: 'Notice recovery waived',
  GratuityForfeited: 'Gratuity forfeited',
  NoticeWaiverRevoked: 'Notice waiver revoked',
  GratuityForfeitureRevoked: 'Gratuity forfeiture revoked',
  HoldReleased: 'Hold released',
  Submitted: 'Submitted',
  Approved: 'Approved',
  ReturnedToDraft: 'Returned to draft',
  Paid: 'Marked paid',
  Cancelled: 'Cancelled',
};

export function trailLabel(action: string): string {
  return TRAIL_LABEL[action] ?? action;
}

/** "3 years 2 months 5 days" from the server's service length. */
export function serviceText(service?: { years: number; months: number; days: number }): string {
  if (!service) return 'Not computed';
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [part(service.years, 'year'), part(service.months, 'month'), part(service.days, 'day')].join(' ');
}
