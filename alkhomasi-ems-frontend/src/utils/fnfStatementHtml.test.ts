import { describe, expect, it } from 'vitest';
import { buildFnfStatementHtml, escapeHtml } from './fnfStatementHtml';
import type { FnfSettlement } from '../types/fnf';

const settlement = (over: Partial<FnfSettlement> = {}): FnfSettlement => ({
  id: 's1', employeeId: 'e1', employeeName: 'Asha <Rao>', employeeCode: 'EMP-1', designation: 'Analyst', departmentName: 'Finance',
  joinDate: '2019-06-01', status: 'Draft', separationReason: 'Resigned', lastWorkingDay: '2026-09-18', dueDate: '2026-09-22',
  overdue: false, manualLines: [], noticeWaiver: null, gratuityForfeiture: null, hold: null, amountInWords: '',
  preparedBy: 'HR', submittedBy: null, submittedAt: null, approvedBy: null, approvedAt: null, paidBy: null,
  paymentDate: null, paymentReference: null, cancelReason: null, createdAt: '2026-09-20T00:00:00Z',
  trail: [{ action: 'Created', fromStatus: null, toStatus: 'Draft', note: '', by: 'HR', at: '2026-09-20T00:00:00Z' }],
  computation: {
    computedAt: '2026-09-20T00:00:00Z',
    lines: [
      { key: 'salary.basic', section: 'earning', category: 'salary', label: 'Basic salary', amount: 15600, basis: '₹26,000 × 18/30 days', blocked: false, blockedReasons: [] },
      { key: 'gratuity', section: 'earning', category: 'gratuity', label: 'Gratuity', amount: null, basis: '', blocked: true, blockedReasons: [{ field: 'c', message: 'Ceiling not set.' }] },
      { key: 'noticeRecovery', section: 'deduction', category: 'noticeRecovery', label: 'Notice recovery', amount: 25600, basis: '30 day(s) short', blocked: false, blockedReasons: [] },
    ],
    totals: { totalEarnings: 15600, totalDeductions: 25600, net: -10000, netPayable: 0, netRecoverable: 10000, direction: 'RECOVERABLE', complete: false, blockedLineCount: 1 },
  },
  ...over,
});

describe('buildFnfStatementHtml', () => {
  it('escapes names so a record cannot inject markup', () => {
    expect(escapeHtml('<b>&"\'')).toBe('&lt;b&gt;&amp;&quot;&#39;');
    const html = buildFnfStatementHtml(settlement(), 'Acme');
    expect(html).toContain('Asha &lt;Rao&gt;');
    expect(html).not.toContain('Asha <Rao>');
  });

  it('prints each line with its basis and a blocked line as blocked, never as zero', () => {
    const html = buildFnfStatementHtml(settlement(), 'Acme');
    expect(html).toContain('₹26,000 × 18/30 days');
    expect(html).toContain('Ceiling not set.');
    expect(html).toMatch(/Gratuity<\/td>[\s\S]*?Blocked/);
    expect(html).toContain('PROVISIONAL: 1 line(s) are blocked');
  });

  it('states a recoverable net in words', () => {
    const html = buildFnfStatementHtml(settlement(), 'Acme');
    expect(html).toContain('Net recoverable from employee');
    expect(html).toContain('Rupees Ten Thousand Only');
  });

  it('shows missing data as missing', () => {
    const html = buildFnfStatementHtml(settlement({ designation: '', dueDate: null, computation: null }), 'Acme');
    expect(html).toContain('Designation: Not recorded');
    expect(html).toContain('Due date: Not set');
    expect(html).toContain('has not been computed');
  });
});
