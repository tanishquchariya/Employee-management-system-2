import { describe, expect, it } from 'vitest';
import { buildPayslipHtml, disbursementText, payslipDeductions, payslipEarnings, unreconciled } from './payslipFormat';
import type { PayrollRecord } from '../types/payroll';

// The seeded EMP-1042 October payslip, as the API stores it after the ESI/PT fix.
const payslip = (over: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'p1', payrollCycle: 'October 2026', cycleKey: '2026-10', employeeId: 'e1', employeeName: 'Anil <Deshmukh>',
  employeeCode: 'EMP-1042', designation: 'HR Executive', departmentName: 'Human Resources', baseSalary: 14999,
  allowances: { hra: 3000, transport: 1300, medical: 700, bonus: 0, specialAllowance: 501, dearnessAllowance: null, totalAllowances: 5501 },
  deductions: { tax: 0, healthInsurance: 0, providentFund: 1799.88, employeeStateInsurance: 153.75, professionalTax: 125, otherDeductions: 0, totalDeductions: 2078.63 },
  grossSalary: 20500, netSalary: 18421.37, paymentDate: '2026-10-28', paymentMethod: 'Bank Transfer', status: 'Pending', bankAccount: '',
  ...over,
});

describe('payslip lines', () => {
  it('earnings and deductions reconcile to the stored totals', () => {
    const p = payslip();
    expect(unreconciled(payslipEarnings(p), p.grossSalary)).toBe(0);
    expect(unreconciled(payslipDeductions(p), p.deductions.totalDeductions)).toBe(0);
  });

  it('reads ESI and PT from the breakdown on payslips stored before the deductions held them', () => {
    const p = payslip({
      deductions: { tax: 0, healthInsurance: 0, providentFund: 1799.88, otherDeductions: 0, totalDeductions: 2078.63 },
      calculationBreakdown: { statutoryDeductions: { incomeTax: 0, providentFund: 1799.88, healthInsurance: 0, employeeStateInsurance: 153.75, professionalTax: 125 } } as PayrollRecord['calculationBreakdown'],
    });
    const labels = payslipDeductions(p).map((l) => l.label);
    expect(labels).toContain("Employees' State Insurance (ESI)");
    expect(labels).toContain('Professional tax (Madhya Pradesh)');
    expect(unreconciled(payslipDeductions(p), p.deductions.totalDeductions)).toBe(0);
  });

  it('shows DA only when recorded, including an explicit zero', () => {
    expect(payslipEarnings(payslip()).some((l) => l.label.includes('Dearness'))).toBe(false);
    const withZero = payslip({ allowances: { ...payslip().allowances, dearnessAllowance: 0 } });
    expect(payslipEarnings(withZero).find((l) => l.label.includes('Dearness'))?.amount).toBe(0);
  });

  it('never claims a payslip was disbursed before it is Paid', () => {
    expect(disbursementText({ status: 'Pending' })).toBe('Not yet disbursed');
    expect(disbursementText({ status: 'Processing' })).toBe('Not yet disbursed');
    expect(disbursementText({ status: 'On Hold' })).toMatch(/not disbursed/);
    expect(disbursementText({ status: 'Paid', isLocked: true })).toBe('Paid and locked');
  });
});

describe('buildPayslipHtml', () => {
  it('escapes names, prints amount in words and shows missing values as missing', () => {
    const html = buildPayslipHtml(payslip(), { title: 'Alkhomasi Software Pvt. Ltd.' });
    expect(html).toContain('Anil &lt;Deshmukh&gt;');
    expect(html).not.toContain('Anil <Deshmukh>');
    expect(html).toContain('Rupees Eighteen Thousand Four Hundred Twenty One and Thirty Seven Paise Only');
    expect(html).toContain('Bank account: Not recorded');
    expect(html).toContain('Registered address not recorded');
    expect(html).toContain('Not yet disbursed');
    expect(html).not.toMatch(/undefined|NaN|\$/);
  });
});
