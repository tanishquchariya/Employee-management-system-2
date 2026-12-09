import { describe, expect, it } from 'vitest';
import {
  netSummary, splitLines, blockedReasons, availableActions, fnfStatusVariant, trailLabel, serviceText,
} from './fnfFormat';
import type { FnfLine, FnfTotals } from '../types/fnf';

const totals = (over: Partial<FnfTotals>): FnfTotals => ({
  totalEarnings: 0, totalDeductions: 0, net: 0, netPayable: 0, netRecoverable: 0,
  direction: 'NIL', complete: true, blockedLineCount: 0, ...over,
});

const line = (over: Partial<FnfLine>): FnfLine => ({
  key: 'k', section: 'earning', category: 'salary', label: 'Line', amount: 0, basis: '', blocked: false, blockedReasons: [], ...over,
});

describe('netSummary', () => {
  it('shows a payable net in words', () => {
    const s = netSummary(totals({ net: 12345.5, netPayable: 12345.5, direction: 'PAYABLE' }));
    expect(s?.label).toBe('Net payable to employee');
    expect(s?.amount).toBe(12345.5);
    expect(s?.words).toBe('Rupees Twelve Thousand Three Hundred Forty Five and Fifty Paise Only');
    expect(s?.recoverable).toBe(false);
  });

  it('shows a shortfall as recoverable, never as a negative payable', () => {
    const s = netSummary(totals({ net: -250000, netRecoverable: 250000, direction: 'RECOVERABLE' }));
    expect(s?.label).toBe('Net recoverable from employee');
    expect(s?.amount).toBe(250000);
    expect(s?.words).toBe('Rupees Two Lakh Fifty Thousand Only');
    expect(s?.recoverable).toBe(true);
  });

  it('is null without totals rather than a zero', () => {
    expect(netSummary(null)).toBeNull();
  });
});

describe('lines', () => {
  it('splits earnings and deductions in order', () => {
    const { earnings, deductions } = splitLines([
      line({ key: 'a' }), line({ key: 'b', section: 'deduction' }), line({ key: 'c' }),
    ]);
    expect(earnings.map((l) => l.key)).toEqual(['a', 'c']);
    expect(deductions.map((l) => l.key)).toEqual(['b']);
  });

  it('lists each blocked reason once, labelled with its line', () => {
    const reasons = blockedReasons([
      line({ label: 'Gratuity', blocked: true, amount: null, blockedReasons: [{ field: 'x', message: 'Ceiling not set.' }] }),
      line({ label: 'TDS', blocked: true, amount: null, blockedReasons: [{ field: 'x', message: 'Ceiling not set.' }, { field: 'y', message: 'Caps not set.' }] }),
    ]);
    expect(reasons).toEqual([
      { field: 'Gratuity', message: 'Ceiling not set.' },
      { field: 'TDS', message: 'Caps not set.' },
    ]);
  });
});

describe('availableActions', () => {
  const hr = { canPrepare: true, canApprove: false };
  const finance = { canPrepare: false, canApprove: true };

  it('offers HR editing and submit on a draft', () => {
    expect(availableActions('Draft', { ...hr, reason: 'Resigned' })).toEqual(['recompute', 'addLine', 'waiveNotice', 'submit', 'cancel']);
  });

  it('offers forfeiture only for a termination and no waiver on retirement', () => {
    expect(availableActions('Draft', { ...hr, reason: 'Terminated' })).toContain('forfeitGratuity');
    expect(availableActions('Draft', { ...hr, reason: 'Retired' })).not.toContain('waiveNotice');
  });

  it('offers revocation instead of a second waiver or forfeiture, on a draft only', () => {
    const draft = availableActions('Draft', { ...hr, reason: 'Terminated', waived: true, forfeited: true });
    expect(draft).toContain('revokeWaiver');
    expect(draft).toContain('revokeForfeiture');
    expect(draft).not.toContain('waiveNotice');
    expect(draft).not.toContain('forfeitGratuity');
    expect(availableActions('Submitted', { ...hr, reason: 'Terminated', waived: true, forfeited: true })).not.toContain('revokeWaiver');
    expect(availableActions('Draft', { ...finance, reason: 'Terminated', waived: true, forfeited: true })).toEqual([]);
  });

  it('gives finance approve and return, not submit', () => {
    expect(availableActions('Submitted', { ...finance, reason: 'Resigned' })).toEqual(['approve', 'returnToDraft']);
    expect(availableActions('Draft', { ...finance, reason: 'Resigned' })).toEqual([]);
  });

  it('lets only finance pay or reopen an approved settlement', () => {
    expect(availableActions('Approved', { ...finance, reason: 'Resigned' })).toEqual(['returnToDraft', 'markPaid']);
    expect(availableActions('Approved', { ...hr, reason: 'Resigned' })).toEqual([]);
  });

  it('offers release on hold and nothing once paid or cancelled', () => {
    expect(availableActions('OnHold', { ...hr, reason: 'Absconded' })).toEqual(['releaseHold', 'cancel']);
    expect(availableActions('Paid', { canPrepare: true, canApprove: true, reason: 'Resigned' })).toEqual([]);
    expect(availableActions('Cancelled', { canPrepare: true, canApprove: true, reason: 'Resigned' })).toEqual([]);
  });
});

describe('labels', () => {
  it('maps status to a badge variant', () => {
    expect(fnfStatusVariant('Paid')).toBe('success');
    expect(fnfStatusVariant('OnHold')).toBe('warning');
  });

  it('labels trail actions and service length', () => {
    expect(trailLabel('ReturnedToDraft')).toBe('Returned to draft');
    expect(trailLabel('Unknown')).toBe('Unknown');
    expect(serviceText({ years: 7, months: 1, days: 0 })).toBe('7 years 1 month 0 days');
    expect(serviceText(undefined)).toBe('Not computed');
  });
});
