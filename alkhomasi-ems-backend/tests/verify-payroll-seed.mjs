/**
 * The payroll seed step does not use literal documents — it feeds real data
 * through calculatePayslip and stores the result. So it is checked by running
 * the engine and validating its actual output against the schema.
 */
import mongoose from 'mongoose';
import { PayrollRecord } from '../src/models/payroll.model.js';
import { calculatePayslip } from '../src/engines/payroll.engine.js';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';
import { STATUTORY_BLOCKS } from '../src/config/statutory.india.fy2026-27.js';

/*
 * Statutory blocks signed off and the PF basis chosen IN MEMORY for this run
 * only; the shipped config stays unconfirmed, and without this the engine
 * refuses every payslip below.
 */
for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;
DEFAULT_SETTINGS.payrollRules.pfContributionBasis = 'CEILING';

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        ${detail}`); }
}

const employee = {
  _id: new mongoose.Types.ObjectId(),
  firstName: 'David', lastName: 'Kim', employeeCode: 'EMP-1007',
  designation: 'Software Engineer', department: { name: 'Engineering' },
  joinDate: '2023-02-13', exitDate: null, status: 'Active',
  baseSalary: 118000, employmentType: 'Full-Time',
};

const monthly = 118000 / 12;
const structure = {
  employee: employee._id, annualCTC: 118000,
  monthlyBaseSalary: Math.round(monthly * 0.55 * 100) / 100,
  hra: Math.round(monthly * 0.2 * 100) / 100,
  transportAllowance: Math.round(monthly * 0.08 * 100) / 100,
  medicalAllowance: Math.round(monthly * 0.07 * 100) / 100,
  specialAllowance: Math.round(monthly * 0.1 * 100) / 100,
  effectiveDate: '2023-02-13',
};

console.log('\n=== Payroll seed step (engine output vs schema) ===');

const payslip = calculatePayslip({
  employee, structure, cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules,
  attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unpaidLeaveDays: 0, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
});

const doc = new PayrollRecord({
  ...payslip, employee: employee._id, status: 'Paid', isLocked: true,
  lockedAt: new Date().toISOString(), lockedBy: 'Seed',
  statusAtProcessing: 'Active', paymentMethod: 'Direct Deposit', paymentDate: '2026-07-28',
});
const err = doc.validateSync();
check('Generated payslip satisfies the PayrollRecord schema',
  !err, err ? Object.entries(err.errors).map(([k, v]) => `${k}: ${v.message}`).join('; ') : '');

check('Payslip has a positive gross', payslip.grossSalary > 0, `gross=${payslip.grossSalary}`);
check('Payslip has a positive net', payslip.netSalary > 0, `net=${payslip.netSalary}`);
check('Net does not exceed gross', payslip.netSalary <= payslip.grossSalary,
  `net=${payslip.netSalary} gross=${payslip.grossSalary}`);
check('cycleKey is set on the record', doc.cycleKey === '2026-07', `got ${doc.cycleKey}`);

// Gross must reconcile with its components, or the payslip is internally inconsistent.
const components = payslip.baseSalary + (payslip.allowances?.totalAllowances ?? 0) + (payslip.overtimePay ?? 0);
check('Gross reconciles with base + allowances + overtime',
  Math.abs(components - payslip.grossSalary) < 1.5,
  `components=${components.toFixed(2)} gross=${payslip.grossSalary}`);

const ded = payslip.deductions ?? {};
// The current deduction lines (Social Security / Medicare were removed; ESI and PT added).
const dedSum = (ded.tax ?? 0) + (ded.providentFund ?? 0) + (ded.healthInsurance ?? 0)
  + (ded.employeeStateInsurance ?? 0) + (ded.professionalTax ?? 0)
  + (ded.otherDeductions ?? 0) + (ded.uncollectedRelief ?? 0);
check('Net reconciles with gross minus deductions',
  Math.abs((payslip.grossSalary - dedSum) - payslip.netSalary) < 1.5,
  `gross-deductions=${(payslip.grossSalary - dedSum).toFixed(2)} net=${payslip.netSalary}`);

// The STORED document, not just the engine output: a strict schema without the
// ESI/PT paths silently dropped both, so a saved payslip did not add up.
const saved = doc.toObject().deductions ?? {};
const savedSum = (saved.tax ?? 0) + (saved.providentFund ?? 0) + (saved.healthInsurance ?? 0)
  + (saved.employeeStateInsurance ?? 0) + (saved.professionalTax ?? 0)
  + (saved.otherDeductions ?? 0) + (saved.uncollectedRelief ?? 0);
check('Stored payslip keeps ESI and professional tax as deduction lines',
  saved.employeeStateInsurance === ded.employeeStateInsurance && saved.professionalTax === ded.professionalTax,
  `stored=${JSON.stringify(saved)}`);
check('Stored deduction lines add up to the stored total',
  Math.abs(savedSum - saved.totalDeductions) < 0.011, `lines=${savedSum} total=${saved.totalDeductions}`);

// A terminated mid-cycle employee must prorate, not pay a full month.
const leaver = { ...employee, exitDate: '2026-07-15', status: 'Separated', separationReason: 'Resigned' };
const leaverSlip = calculatePayslip({
  employee: leaver, structure, cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unpaidLeaveDays: 0, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
});
check('Mid-cycle leaver is paid less than a full month',
  leaverSlip.netSalary < payslip.netSalary,
  `leaver=${leaverSlip.netSalary} full=${payslip.netSalary}`);

// Unpaid leave must reduce net pay.
const withLop = calculatePayslip({
  employee, structure, cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unpaidLeaveDays: 3, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
});
check('Unpaid leave reduces net pay', withLop.netSalary < payslip.netSalary,
  `withLOP=${withLop.netSalary} clean=${payslip.netSalary}`);

// A zero-salary employee (the Guest persona) must not produce NaN.
const guestSlip = calculatePayslip({
  employee: { ...employee, baseSalary: 0 },
  structure: { ...structure, annualCTC: 0, monthlyBaseSalary: 0, hra: 0, transportAllowance: 0, medicalAllowance: 0, specialAllowance: 0 },
  cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unpaidLeaveDays: 0, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
});
check('Zero-salary employee yields exactly 0 net, never negative',
  Number.isFinite(guestSlip.netSalary) && guestSlip.netSalary === 0, `net=${guestSlip.netSalary}`);
check('Uncollected deduction shortfall is recorded, not dropped',
  (guestSlip.deductions?.uncollectedDeductions ?? 0) > 0,
  `uncollected=${guestSlip.deductions?.uncollectedDeductions}`);

// Full unpaid leave is the realistic path to a zero-gross cycle.
const fullLop = calculatePayslip({
  employee, structure, cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unpaidLeaveDays: 31, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
});
check('An employee on full unpaid leave is never paid a negative amount',
  fullLop.netSalary >= 0, `net=${fullLop.netSalary}`);

// A missing structure is REFUSED per employee (no invented basic), not a crash.
let noStructOk = false, noStructErr = '';
try {
  const s = calculatePayslip({
    employee, structure: null, cycleKey: '2026-07',
    payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
    unpaidLeaveDays: 0, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
  });
  noStructErr = `computed net=${s.netSalary} from no structure`;
} catch (e) {
  noStructOk = e?.name === 'PayrollRefusal' && e.field === 'monthlyBaseSalary';
  noStructErr = `${e?.name}: ${e.message}`;
}
check('Employee with no salary structure is refused, not defaulted', noStructOk, noStructErr);

console.log(`\n  PASSED: ${passed}    FAILED: ${failed}\n`);
process.exit(failed ? 1 : 0);
