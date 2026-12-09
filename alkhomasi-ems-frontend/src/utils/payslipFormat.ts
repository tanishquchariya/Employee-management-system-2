/**
 * Payslip lines and the printable payslip document. Every figure comes from the
 * stored payslip; nothing is computed here except which lines to show.
 */
import { formatCurrency, formatDate } from '../lib/utils';
import { formatAppDateTime } from '../features/shared/formatters';
import { amountInWords } from './amountInWords';
import { escapeHtml } from './fnfStatementHtml';
import { paymentMethodLabel, type PayrollRecord } from '../types/payroll';

export interface PayslipLine {
  label: string;
  amount: number;
}

/** Earnings in payslip order. Optional components appear only when recorded. */
export function payslipEarnings(p: PayrollRecord): PayslipLine[] {
  const a = p.allowances;
  const lines: PayslipLine[] = [
    { label: 'Basic salary', amount: p.baseSalary },
    { label: 'House Rent Allowance (HRA)', amount: a.hra },
    { label: 'Transport allowance', amount: a.transport },
    { label: 'Medical allowance', amount: a.medical },
  ];
  if (a.specialAllowance) lines.push({ label: 'Special allowance', amount: a.specialAllowance });
  if (a.dearnessAllowance != null) lines.push({ label: 'Dearness Allowance (DA)', amount: a.dearnessAllowance });
  if (a.bonus) lines.push({ label: 'Bonus, incentives & overtime', amount: a.bonus });
  return lines;
}

/**
 * ESI and professional tax, from the deductions or (payslips stored before the
 * deductions held them) from the calculation breakdown. Undefined = not on record.
 */
function statutoryShare(p: PayrollRecord, key: 'employeeStateInsurance' | 'professionalTax'): number | undefined {
  const own = p.deductions[key];
  if (typeof own === 'number') return own;
  const fromBreakdown = p.calculationBreakdown?.statutoryDeductions?.[key];
  return typeof fromBreakdown === 'number' ? fromBreakdown : undefined;
}

/** Deductions in payslip order; zero optional lines are left out, so the lines sum to the total. */
export function payslipDeductions(p: PayrollRecord): PayslipLine[] {
  const d = p.deductions;
  const lines: PayslipLine[] = [
    { label: 'Income tax (TDS)', amount: d.tax },
    { label: 'Provident Fund (EPF), employee share', amount: d.providentFund },
  ];
  const esi = statutoryShare(p, 'employeeStateInsurance');
  if (esi) lines.push({ label: "Employees' State Insurance (ESI)", amount: esi });
  const pt = statutoryShare(p, 'professionalTax');
  if (pt) lines.push({ label: 'Professional tax (Madhya Pradesh)', amount: pt });
  if (d.healthInsurance) lines.push({ label: 'Health insurance premium', amount: d.healthInsurance });
  if (d.otherDeductions) lines.push({ label: 'Loss of pay & other deductions', amount: d.otherDeductions });
  const relief = d.uncollectedRelief;
  if (relief) lines.push({ label: 'Not collected this cycle (exceeds gross pay)', amount: relief });
  return lines;
}

/** The difference between the listed lines and the stored total, rounded to paise (0 when they agree). */
export function unreconciled(lines: PayslipLine[], total: number): number {
  const sum = lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
  return Math.round((total - sum) * 100) / 100;
}

/** Disbursement wording that never claims money went out before the payslip is Paid. */
export function disbursementText(p: Pick<PayrollRecord, 'status' | 'isLocked'>): string {
  if (p.status === 'Paid') return 'Paid and locked';
  if (p.status === 'On Hold') return 'On hold — not disbursed';
  return 'Not yet disbursed';
}

const rows = (lines: PayslipLine[]) => lines
  .map((l) => `<tr><td>${escapeHtml(l.label)}</td><td class="amt">${escapeHtml(formatCurrency(l.amount))}</td></tr>`)
  .join('');

/** A self-contained HTML payslip for printing or saving as PDF. */
export function buildPayslipHtml(p: PayrollRecord, org: { title: string; pan?: string; address?: string }): string {
  const earnings = payslipEarnings(p);
  const deductions = payslipDeductions(p);
  const blocks = p.calculationBreakdown?.statutoryPosture?.unconfirmedBlocks ?? [];
  const b = p.calculationBreakdown;
  const warning = blocks.length
    ? `<div class="warn">NOT A STATUTORY PAYSLIP — awaiting confirmation: ${escapeHtml(blocks.join(', '))}</div>`
    : '';
  const attendance = b
    ? `<div class="grid">
  <div>Days worked / standard: ${escapeHtml(`${b.actualWorkingDays} / ${b.standardWorkingDays}`)}</div>
  <div>Loss of pay: ${escapeHtml(String(b.totalLopDays) + ' day(s), ' + formatCurrency(b.lopDeductionAmount))}</div>
  <div>Overtime: ${escapeHtml(String(b.overtimeHours) + ' hour(s), ' + formatCurrency(b.overtimePayAmount))}</div>
</div>`
    : '';
  return `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8" />
<title>Payslip — ${escapeHtml(p.employeeName)} (${escapeHtml(p.employeeCode)}) — ${escapeHtml(p.payrollCycle)}</title>
<style>
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0; } h2 { font-size: 13px; margin: 16px 0 6px; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; } td { border-bottom: 1px solid #ddd; padding: 4px 6px; }
  .amt { text-align: right; white-space: nowrap; } .muted { color: #666; } .total td { font-weight: 700; border-top: 2px solid #111; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 16px; margin-top: 10px; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .net { margin-top: 14px; padding: 10px; border: 2px solid #111; } .warn { margin-top: 10px; padding: 8px; border: 1px solid #a40000; color: #a40000; }
</style></head><body>
<h1>${escapeHtml(org.title)}</h1>
<div class="muted">${escapeHtml(org.address || 'Registered address not recorded')}${org.pan ? ` · PAN ${escapeHtml(org.pan)}` : ''}</div>
<div style="margin-top:6px">Payslip for <strong>${escapeHtml(p.payrollCycle)}</strong> — ${escapeHtml(p.status)} (${escapeHtml(disbursementText(p))})</div>
<div class="grid">
  <div>Employee: <strong>${escapeHtml(p.employeeName)}</strong> (${escapeHtml(p.employeeCode)})</div>
  <div>Designation: ${escapeHtml(p.designation || 'Not recorded')}</div>
  <div>Department: ${escapeHtml(p.departmentName || 'Not recorded')}</div>
  <div>Payment date: ${escapeHtml(p.paymentDate ? formatDate(p.paymentDate) : 'Not set')}</div>
  <div>Method: ${escapeHtml(paymentMethodLabel(p.paymentMethod))}</div>
  <div>Bank account: ${escapeHtml(p.bankAccount || 'Not recorded')}</div>
</div>
${attendance}
${warning}
<div class="cols">
<div><h2>Earnings</h2><table><tbody>${rows(earnings)}<tr class="total"><td>Gross earnings</td><td class="amt">${escapeHtml(formatCurrency(p.grossSalary))}</td></tr></tbody></table></div>
<div><h2>Deductions</h2><table><tbody>${rows(deductions)}<tr class="total"><td>Total deductions</td><td class="amt">${escapeHtml(formatCurrency(p.deductions.totalDeductions))}</td></tr></tbody></table></div>
</div>
<div class="net"><div style="font-size:15px">Net pay: <strong>${escapeHtml(formatCurrency(p.netSalary))}</strong></div>
<div>${escapeHtml(amountInWords(p.netSalary))}</div></div>
<p class="muted">Computer-generated payslip; no signature required. Printed ${escapeHtml(formatAppDateTime(new Date()))} IST.</p>
</body></html>`;
}
