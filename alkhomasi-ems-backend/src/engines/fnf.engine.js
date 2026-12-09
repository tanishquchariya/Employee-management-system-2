/**
 * Full & Final settlement computation. Pure: every input is supplied by the
 * service, nothing is read here.
 *
 * Every line carries its basis in words. A line that cannot be computed —
 * unsigned rules, a missing setting, missing data — is returned BLOCKED with
 * the reasons and no amount; it is never filled with a guess. Totals cover the
 * computed lines only and say whether they are complete.
 */
import { roundMoney, formatCurrency } from '../utils/currency.js';
import { daysBetweenInclusive, daysInMonth, shiftDateKey, monthLabel } from '../utils/dates.js';
import { countWorkingDays, isWeekend, isHoliday } from './attendance.engine.js';
import { calculateLeaveBalances, CARRY_STATUS } from './leave.engine.js';
import * as payroll from './payroll.engine.js';
import { FNF_GRATUITY, FNF_TAX_EXEMPTIONS, fnfBlockProblems, FNF_BLOCKS } from '../config/fnf.india.js';
import { unconfirmedStatutoryBlocks } from '../config/statutory.india.fy2026-27.js';

/** A YYYY-MM-DD key as DD/MM/YYYY for the statement text (India locale). */
const dmy = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(String(key ?? '')) ? String(key).split('-').reverse().join('/') : key);

const round2 = roundMoney;

/** Settings keys an F&F needs before it can be finalised, with what each means. */
export const FNF_REQUIRED_SETTINGS = Object.freeze({
  noticePeriodDefaultDays: 'Default notice period (days)',
  noticeServedDayCount: 'How notice days served are counted',
  noticeRecoveryBasis: 'Notice recovery pay basis',
  noticeRecoveryDivisor: 'Notice recovery divisor',
  leaveEncashmentBasis: 'Leave encashment pay basis',
  leaveEncashmentDivisor: 'Leave encashment divisor',
  dueDateWorkingDays: 'F&F due date (working days after the last working day)',
});

/** Payroll statutory blocks that also gate F&F (same set as the monthly run). */
export const FNF_PAYROLL_STATUTORY_BLOCKS = Object.freeze({
  PROVIDENT_FUND: 'Provident Fund (PF)',
  EMPLOYEE_STATE_INSURANCE: 'Employee State Insurance (ESI)',
  PROFESSIONAL_TAX_MP: 'Professional Tax',
  INCOME_TAX_NEW_REGIME: 'Income Tax (TDS)',
});

const unset = (v) => v === null || v === undefined || v === '';

/** `{ field, message }` for every required F&F setting that is not set. */
export function missingFnfSettings(fnfRules = {}) {
  return Object.entries(FNF_REQUIRED_SETTINGS)
    .filter(([key]) => unset(fnfRules[key]))
    .map(([key, label]) => ({ field: `fnfRules.${key}`, message: `${label} is not set (Settings › fnfRules).` }));
}

/**
 * Everything that stops an F&F being submitted or approved, independent of the
 * statement itself: unsigned payroll statutory blocks, unsigned or incomplete
 * F&F blocks, and unset organisation settings.
 */
export function finaliseGateProblems(fnfRules = {}) {
  const problems = [];
  for (const name of unconfirmedStatutoryBlocks()) {
    if (Object.hasOwn(FNF_PAYROLL_STATUTORY_BLOCKS, name)) {
      problems.push({ field: name, message: `${FNF_PAYROLL_STATUTORY_BLOCKS[name]} is not signed off (config/statutory.india.fy2026-27.js).` });
    }
  }
  for (const name of Object.keys(FNF_BLOCKS)) problems.push(...fnfBlockProblems(name));
  problems.push(...missingFnfSettings(fnfRules));
  return problems;
}

/** `dateKey` plus `n` working days, skipping configured weekends and holidays. */
export function addWorkingDays(dateKey, n, attendanceRules = {}) {
  const weekendDays = attendanceRules.weekendDays || ['Saturday', 'Sunday'];
  const holidays = attendanceRules.holidays || [];
  let cursor = dateKey;
  let added = 0;
  while (added < n) {
    cursor = shiftDateKey(cursor, 1);
    if (!isWeekend(cursor, weekendDays) && !isHoliday(cursor, holidays)) added += 1;
  }
  return cursor;
}

/** Due date from the configured rule, or null when it is not set. */
export function fnfDueDate(lastWorkingDay, fnfRules = {}, attendanceRules = {}) {
  const n = fnfRules.dueDateWorkingDays;
  if (!lastWorkingDay || !Number.isInteger(n) || n < 0) return null;
  return addWorkingDays(lastWorkingDay, n, attendanceRules);
}

export function isOverdue(settlement, today) {
  return Boolean(settlement?.dueDate) && settlement.dueDate < today && !['Paid', 'Cancelled'].includes(settlement.status);
}

/** Completed years, months and days of service from join date to last working day, both inclusive. */
export function serviceLength(joinDate, lastWorkingDay) {
  const end = shiftDateKey(lastWorkingDay, 1);
  const [jy, jm, jd] = joinDate.split('-').map(Number);
  const anniversary = (years, months) => {
    const total = (jm - 1) + months;
    const y = jy + years + Math.floor(total / 12);
    const m = (total % 12) + 1;
    const d = Math.min(jd, new Date(Date.UTC(y, m, 0)).getUTCDate());
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  let years = 0;
  while (anniversary(years + 1, 0) <= end) years += 1;
  let months = 0;
  while (months < 11 && anniversary(years, months + 1) <= end) months += 1;
  const from = anniversary(years, months);
  const days = from < end ? daysBetweenInclusive(from, end) - 1 : 0;
  return { years, months, days };
}

const describeService = (s) => `${s.years} year(s) ${s.months} month(s) ${s.days} day(s)`;

export const DA_NOT_RECORDED = 'DA is not recorded on the salary structure, so a Basic + DA basis cannot be computed. '
  + 'Record the monthly DA on the salary structure (0 if none is paid).';

/** Basic + DA, or a problem when DA is not recorded. An explicit DA of 0 counts as recorded. */
export function basicPlusDa(structure, symbol) {
  if (structure?.dearnessAllowance == null) return { problem: { field: 'dearnessAllowance', message: DA_NOT_RECORDED } };
  const amount = round2(structure.monthlyBaseSalary + structure.dearnessAllowance);
  const fmt = (v) => formatCurrency(v, symbol, { maximumFractionDigits: 2 });
  return { amount, label: `Basic ${fmt(structure.monthlyBaseSalary)} + DA ${fmt(structure.dearnessAllowance)}` };
}

/** Monthly amount for a configured basis, or a problem naming why it cannot be had. */
export function monthlyBasis(basis, structure, symbol) {
  if (!structure || structure.monthlyBaseSalary == null) {
    return { problem: { field: 'salaryStructure', message: 'The employee has no salary structure, so basic pay is not known.' } };
  }
  if (basis === 'BASIC') {
    return { amount: structure.monthlyBaseSalary, label: `Basic ${formatCurrency(structure.monthlyBaseSalary, symbol, { maximumFractionDigits: 2 })}` };
  }
  if (basis === 'GROSS') {
    const gross = round2(structure.monthlyBaseSalary + (structure.hra || 0) + (structure.transportAllowance || 0)
      + (structure.medicalAllowance || 0) + (structure.specialAllowance || 0) + (structure.dearnessAllowance ?? 0));
    return { amount: gross, label: `monthly gross ${formatCurrency(gross, symbol, { maximumFractionDigits: 2 })}` };
  }
  if (basis === 'BASIC_DA') {
    const wages = basicPlusDa(structure, symbol);
    return wages.problem ? { problem: wages.problem } : { amount: wages.amount, label: wages.label };
  }
  return { problem: { field: 'basis', message: 'The pay basis is not set.' } };
}

/** Divisor value for a configured rule, in the exit month. */
export function divisorFor(rule, cycleKey, attendanceRules) {
  if (rule === '26' || rule === '30') return { value: Number(rule), label: `${rule} days` };
  if (rule === 'CALENDAR_DAYS') { const v = daysInMonth(cycleKey); return { value: v, label: `${v} calendar days in ${monthLabel(cycleKey)}` }; }
  if (rule === 'WORKING_DAYS') { const v = countWorkingDays(cycleKey, attendanceRules); return { value: v, label: `${v} working days in ${monthLabel(cycleKey)}` }; }
  return { problem: { field: 'divisor', message: 'The divisor is not set.' } };
}

function line(fields) {
  return {
    amount: null, blocked: false, blockedReasons: [], basis: '', ...fields,
  };
}
function blockedLine(fields, reasons) {
  return line({ ...fields, amount: null, blocked: true, blockedReasons: reasons });
}

/**
 * Computes the statement.
 *
 * @param {object} p
 * @param {object} p.employee           lean employee
 * @param {object|null} p.structure     salary structure
 * @param {object} p.settings           { payrollRules, attendanceRules, leaveRules, fnfRules }
 * @param {object|null} p.salaryInputs  exit-month inputs from payroll collectInputs
 * @param {object|null} p.exitPayslip   an existing payslip for the exit month, if any
 * @param {object[]} p.leaveRequests    the employee's leave requests
 * @param {object[]} p.openingBalances  the employee's recorded opening carry-forward balances
 * @param {object[]} p.adjustments      approved, unapplied payroll adjustments
 * @param {object} p.settlement         { manualLines, noticeWaiver, gratuityForfeiture }
 */
export function computeSettlement({
  employee, structure, settings, salaryInputs = null, exitPayslip = null,
  leaveRequests = [], openingBalances = [], adjustments = [], pendingAdjustments = 0, settlement = {},
}) {
  const { payrollRules = {}, attendanceRules = {}, leaveRules = {}, fnfRules = {} } = settings;
  const symbol = payrollRules.currencySymbol || '₹';
  const money = (v) => formatCurrency(v, symbol, { maximumFractionDigits: 2 });
  const exitDate = employee.exitDate;
  const cycleKey = exitDate.slice(0, 7);
  const reason = employee.separationReason || null;
  const lines = [];
  const warnings = [];
  const noStructure = !structure || structure.monthlyBaseSalary == null;

  // ---------------------------------------------------------- exit-month salary
  let salaryGross = null;
  let salaryComputedHere = false;
  let earnings = null;
  if (exitPayslip) {
    salaryGross = exitPayslip.grossSalary ?? null;
    lines.push(line({
      key: 'salary', section: 'earning', category: 'salary', label: `Salary for ${monthLabel(cycleKey)}`, amount: 0,
      basis: `Already on the ${monthLabel(cycleKey)} payslip (${exitPayslip.status}, gross ${money(exitPayslip.grossSalary)}); not paid again here.`,
    }));
  } else if (noStructure) {
    lines.push(blockedLine({ key: 'salary', section: 'earning', category: 'salary', label: `Salary for ${monthLabel(cycleKey)}` },
      [{ field: 'salaryStructure', message: 'The employee has no salary structure, so the exit-month salary cannot be computed.' }]));
  } else {
    earnings = payroll.calculateEarnings({
      employee, structure, cycleKey, payrollRules, attendanceRules,
      unpaidLeaveDays: salaryInputs?.unpaidLeaveDays ?? 0,
      unexcusedAbsenceDays: salaryInputs?.unexcusedAbsenceDays ?? 0,
      approvedOvertimeHours: salaryInputs?.approvedOvertimeHours ?? 0,
      adjustments: [],
    });
    salaryGross = earnings.grossSalary;
    salaryComputedHere = true;
    const cycleStart = `${cycleKey}-01`;
    const from = employee.joinDate > cycleStart ? employee.joinDate : cycleStart;
    const dim = daysInMonth(cycleKey);
    const active = daysBetweenInclusive(from, exitDate);
    const share = `× ${active}/${dim} days (${dmy(from)} to ${dmy(exitDate)})`;
    lines.push(line({
      key: 'salary.basic', section: 'earning', category: 'salary', label: 'Basic salary (to last working day)',
      amount: earnings.proratedBase, basis: `${money(earnings.monthlyBase)} monthly basic ${share}`,
    }));
    const parts = [
      ['salary.hra', 'House rent allowance', structure.hra, earnings.allowances.hra],
      ['salary.transport', 'Transport allowance', structure.transportAllowance, earnings.allowances.transport],
      ['salary.medical', 'Medical allowance', structure.medicalAllowance, earnings.allowances.medical],
      ['salary.special', 'Special allowance', structure.specialAllowance, earnings.allowances.specialAllowance],
      ['salary.da', 'Dearness allowance (DA)', structure.dearnessAllowance, earnings.allowances.dearnessAllowance],
    ];
    for (const [key, label, monthly, amount] of parts) {
      if (monthly > 0) lines.push(line({ key, section: 'earning', category: 'salary', label, amount, basis: `${money(monthly)} monthly ${share}` }));
    }
    if (earnings.overtimePayAmount > 0) {
      lines.push(line({
        key: 'salary.overtime', section: 'earning', category: 'salary', label: 'Approved overtime', amount: earnings.overtimePayAmount,
        basis: `${salaryInputs?.approvedOvertimeHours ?? 0} h × ${money(earnings.overtimeRatePerHour)}`,
      }));
    }
    if (earnings.lopDeductionAmount > 0) {
      lines.push(line({
        key: 'lop', section: 'deduction', category: 'salary', label: 'Loss of pay', amount: earnings.lopDeductionAmount,
        basis: `${earnings.totalLopDays} day(s) × ${money(earnings.dailyRate)} (${money(earnings.monthlyBase)} ÷ ${earnings.standardWorkingDays} days)`,
      }));
    }
  }

  // ---------------------------------------------------------- leave encashment
  let leaveEncashmentTotal = 0;
  let leaveEncashmentBlocked = false;
  const encashable = (leaveRules.leaveTypes || []).filter((t) => t.allowEncashment === true);
  if (!encashable.length) {
    warnings.push('No leave type is marked for encashment, so no leave is encashed.');
  } else {
    const problems = [...fnfBlockProblems('FNF_LEAVE_ENCASHMENT')];
    for (const key of ['leaveEncashmentBasis', 'leaveEncashmentDivisor']) {
      if (unset(fnfRules[key])) problems.push({ field: `fnfRules.${key}`, message: `${FNF_REQUIRED_SETTINGS[key]} is not set (Settings › fnfRules).` });
    }
    const basis = unset(fnfRules.leaveEncashmentBasis) ? null : monthlyBasis(fnfRules.leaveEncashmentBasis, structure, symbol);
    const divisor = unset(fnfRules.leaveEncashmentDivisor) ? null : divisorFor(fnfRules.leaveEncashmentDivisor, cycleKey, attendanceRules);
    if (basis?.problem) problems.push(basis.problem);
    if (divisor?.problem) problems.push(divisor.problem);

    const upToExit = leaveRequests.filter((r) => String(r.startDate) <= exitDate);
    // The exit year's balance, days carried in from earlier years included.
    const balances = calculateLeaveBalances({
      leaveRequests: upToExit,
      leaveRules: { leaveTypes: encashable, carryForwardFromYear: leaveRules.carryForwardFromYear ?? null },
      fiscalYear: exitDate.slice(0, 4),
      openingBalances,
      joinDate: employee.joinDate ?? null,
    });
    for (const balance of balances) {
      const key = `leave.${balance.leaveType}`;
      const label = `Leave encashment — ${balance.leaveTypeName}`;
      const own = [...problems];
      if (balance.pendingDays > 0) {
        own.push({ field: `leave.${balance.leaveType}.pending`, message: `${balance.pendingDays} day(s) of ${balance.leaveTypeName} are still pending a decision; decide them so the balance is final.` });
      }
      // Never encash a balance whose carried-in days are unknown.
      if (balance.carryStatus === CARRY_STATUS.NOT_RECORDED) {
        own.push({
          field: `leave.${balance.leaveType}.openingBalance`,
          message: `The ${balance.leaveTypeName} carried forward into ${balance.carryForwardFromYear} is not recorded for ${employee.employeeCode ?? 'this employee'}, `
            + `so the ${balance.leaveYear} balance is not known. Record the opening balance (Leave › Balances).`,
        });
      }
      if (balance.carryStatus === CARRY_STATUS.NOT_CONFIGURED) {
        warnings.push(`Carry-forward is not set up (Settings › Leave Rules), so the ${balance.leaveTypeName} encashed is this year's quota balance only, with no days carried in.`);
      }
      if (own.length) { leaveEncashmentBlocked = true; lines.push(blockedLine({ key, section: 'earning', category: 'leaveEncashment', label }, own)); continue; }
      const days = Math.max(0, balance.remainingDays);
      const rate = round2(basis.amount / divisor.value);
      const amount = round2(days * rate);
      leaveEncashmentTotal = round2(leaveEncashmentTotal + amount);
      const carried = balance.carriedInDays > 0 ? ` (quota ${balance.quotaDays} + ${balance.carriedInDays} carried in)` : '';
      lines.push(line({
        key, section: 'earning', category: 'leaveEncashment', label, amount,
        basis: days > 0
          ? `${days} day(s) × ${money(rate)} (${basis.label} ÷ ${divisor.label}); balance as of ${dmy(exitDate)}${carried}`
          : `No unused balance as of ${dmy(exitDate)} (${balance.usedDays} of ${balance.totalDays} day(s) used)`,
      }));
    }
  }

  // ---------------------------------------------------------- gratuity
  let gratuityAmount = 0;
  let gratuityBlocked = false;
  const service = serviceLength(employee.joinDate, exitDate);
  {
    const key = 'gratuity';
    const label = 'Gratuity';
    const forfeited = settlement.gratuityForfeiture && reason === 'Terminated';
    if (forfeited) {
      const f = settlement.gratuityForfeiture;
      lines.push(line({ key, section: 'earning', category: 'gratuity', label, amount: 0,
        basis: `Forfeited by ${f.by} on ${new Date(f.at).toISOString().slice(0, 10)}: ${f.reason}` }));
    } else {
      const problems = [...fnfBlockProblems('FNF_GRATUITY')];
      if (!reason) problems.push({ field: 'separationReason', message: 'The separation reason is not recorded; mark the employee Separated with a reason.' });
      if (noStructure) problems.push({ field: 'salaryStructure', message: 'The employee has no salary structure, so last drawn wages are not known.' });
      const withDa = Array.isArray(FNF_GRATUITY.wagesComponents) && FNF_GRATUITY.wagesComponents.includes('DA');
      const daWages = withDa && !noStructure ? basicPlusDa(structure, symbol) : null;
      if (daWages?.problem) problems.push(daWages.problem);
      if (problems.length) {
        gratuityBlocked = true;
        lines.push(blockedLine({ key, section: 'earning', category: 'gratuity', label }, problems));
      } else if (service.years < FNF_GRATUITY.qualifyingYears) {
        lines.push(line({ key, section: 'earning', category: 'gratuity', label, amount: 0,
          basis: `Not eligible: ${describeService(service)} of service is less than ${FNF_GRATUITY.qualifyingYears} year(s).` }));
      } else {
        const roundsUp = FNF_GRATUITY.partYearRounding === 'MONTHS_ABOVE'
          && (service.months > FNF_GRATUITY.partYearMonthsThreshold
            || (service.months === FNF_GRATUITY.partYearMonthsThreshold && service.days > 0));
        const years = service.years + (roundsUp ? 1 : 0);
        const wages = daWages ? daWages.amount : structure.monthlyBaseSalary;
        const raw = round2((wages * FNF_GRATUITY.daysWagesPerYear * years) / FNF_GRATUITY.monthlyWorkingDaysDivisor);
        gratuityAmount = Math.min(raw, FNF_GRATUITY.ceiling);
        lines.push(line({ key, section: 'earning', category: 'gratuity', label, amount: gratuityAmount,
          basis: `${FNF_GRATUITY.daysWagesPerYear}/${FNF_GRATUITY.monthlyWorkingDaysDivisor} × ${money(wages)} last drawn `
            + `${daWages ? `basic + DA (${daWages.label})` : 'basic'} × ${years} year(s)`
            + ` (${describeService(service)}${roundsUp ? `, part year over ${FNF_GRATUITY.partYearMonthsThreshold} months counted` : ''})`
            + (raw > gratuityAmount ? `; capped at the ceiling of ${money(FNF_GRATUITY.ceiling)} from ${money(raw)}` : '') }));
      }
    }
  }

  // ---------------------------------------------------------- adjustments and manual lines
  let taxableOther = 0;
  for (const a of adjustments) {
    const bonus = a.type === 'Bonus';
    if (bonus) taxableOther = round2(taxableOther + a.amount);
    lines.push(line({
      key: `adjustment.${a.id}`, section: bonus ? 'earning' : 'deduction', category: 'adjustment',
      label: `${a.category} (approved adjustment)`, amount: round2(a.amount),
      basis: `Approved payroll adjustment for ${a.payrollCycle}${a.reason ? ` — ${a.reason}` : ''}`,
    }));
  }
  if (pendingAdjustments > 0) {
    warnings.push(`${pendingAdjustments} payroll adjustment(s) for this employee are still pending approval and are not included.`);
  }
  for (const m of settlement.manualLines ?? []) {
    const earning = m.kind === 'earning';
    if (earning && m.type !== 'reimbursement') taxableOther = round2(taxableOther + m.amount);
    lines.push(line({
      key: `manual.${m.id}`, section: earning ? 'earning' : 'deduction', category: earning ? m.type : `recovery.${m.type}`,
      label: `${m.type[0].toUpperCase()}${m.type.slice(1)}${earning ? '' : ' recovery'}: ${m.description}`, amount: round2(m.amount),
      basis: `Entered by ${m.by}${m.reference ? `; reference ${m.reference}` : ''}`, manualLineId: m.id,
    }));
  }

  // ---------------------------------------------------------- notice recovery
  {
    const key = 'noticeRecovery';
    const label = 'Notice period shortfall recovery';
    const flag = { Resigned: 'noticeRecoveryResigned', Terminated: 'noticeRecoveryTerminated', Absconded: 'noticeRecoveryAbsconded' }[reason];
    const w = settlement.noticeWaiver;
    if (!reason) {
      lines.push(blockedLine({ key, section: 'deduction', category: 'noticeRecovery', label },
        [{ field: 'separationReason', message: 'The separation reason is not recorded; it decides whether notice recovery applies.' }]));
    } else if (reason === 'Retired') {
      lines.push(line({ key, section: 'deduction', category: 'noticeRecovery', label, amount: 0, basis: 'Not applicable on retirement.' }));
    } else if (fnfRules[flag] !== true) {
      lines.push(line({ key, section: 'deduction', category: 'noticeRecovery', label, amount: 0,
        basis: `Not applied for ${reason} (organisation setting).` }));
    } else if (w) {
      lines.push(line({ key, section: 'deduction', category: 'noticeRecovery', label, amount: 0,
        basis: `Waived by ${w.by} on ${new Date(w.at).toISOString().slice(0, 10)}: ${w.reason}` }));
    } else {
      const problems = [...fnfBlockProblems('FNF_NOTICE_RECOVERY')];
      const required = employee.noticePeriodDays ?? fnfRules.noticePeriodDefaultDays;
      if (unset(required)) problems.push({ field: 'fnfRules.noticePeriodDefaultDays', message: 'The employee has no notice period and the organisation default is not set.' });
      for (const k of ['noticeServedDayCount', 'noticeRecoveryBasis', 'noticeRecoveryDivisor']) {
        if (unset(fnfRules[k])) problems.push({ field: `fnfRules.${k}`, message: `${FNF_REQUIRED_SETTINGS[k]} is not set (Settings › fnfRules).` });
      }
      const basis = unset(fnfRules.noticeRecoveryBasis) ? null : monthlyBasis(fnfRules.noticeRecoveryBasis, structure, symbol);
      const divisor = unset(fnfRules.noticeRecoveryDivisor) ? null : divisorFor(fnfRules.noticeRecoveryDivisor, cycleKey, attendanceRules);
      if (basis?.problem) problems.push(basis.problem);
      if (divisor?.problem) problems.push(divisor.problem);
      if (problems.length) {
        lines.push(blockedLine({ key, section: 'deduction', category: 'noticeRecovery', label }, problems));
      } else {
        const inclusive = fnfRules.noticeServedDayCount === 'CALENDAR_INCLUSIVE';
        const served = employee.resignationDate
          ? Math.max(0, daysBetweenInclusive(employee.resignationDate, exitDate) - (inclusive ? 0 : 1))
          : 0;
        const shortfall = Math.max(0, required - served);
        const rate = round2(basis.amount / divisor.value);
        const servedText = employee.resignationDate
          ? `${served} served (${dmy(employee.resignationDate)} to ${dmy(exitDate)}, calendar days ${inclusive ? 'inclusive' : 'exclusive'})`
          : '0 served (no notice recorded)';
        lines.push(line({ key, section: 'deduction', category: 'noticeRecovery', label, amount: round2(shortfall * rate),
          basis: `${shortfall} day(s) short × ${money(rate)} (${basis.label} ÷ ${divisor.label}); required ${required}`
            + `${employee.noticePeriodDays == null ? ' (organisation default)' : ''}, ${servedText}` }));
      }
    }
  }

  // ---------------------------------------------------------- statutory deductions
  const refusal = (key, label, error) => blockedLine({ key, section: 'deduction', category: 'statutory', label },
    [{ field: error.field || key, message: error.reason || error.message }]);
  const statutory = (key, label, fn) => {
    try { return fn(); } catch (error) {
      if (error instanceof payroll.PayrollRefusal) { lines.push(refusal(key, label, error)); return undefined; }
      throw error;
    }
  };
  if (salaryComputedHere) {
    const pf = statutory('pf', 'Provident fund (employee)', () => payroll.computeProvidentFund({
      proratedBase: earnings.proratedBase, structure, payrollRules, employeeCode: employee.employeeCode,
    }));
    if (pf) {
      lines.push(line({ key: 'pf', section: 'deduction', category: 'statutory', label: 'Provident fund (employee)', amount: pf.amount,
        basis: `${pf.ratePercent}% of ${money(pf.wageBase)}${pf.ceilingApplied ? ' (wage ceiling applied)' : ''}` }));
    }
    const esi = statutory('esi', 'ESI (employee)', () => payroll.computeEmployeeStateInsurance({
      grossWages: earnings.grossSalary, cycleKey,
      coveredAtPeriodStart: salaryInputs?.esiCoveredAtPeriodStart ?? null,
      dailyAverageWage: earnings.standardWorkingDays ? round2(earnings.grossSalary / earnings.standardWorkingDays) : 0,
      enhancedLimitApplies: employee.esiEnhancedWageLimit ?? null, employeeCode: employee.employeeCode,
    }));
    if (esi) {
      lines.push(line({ key: 'esi', section: 'deduction', category: 'statutory', label: 'ESI (employee)', amount: esi.employeeContribution,
        basis: esi.covered ? `ESI on exit-month gross ${money(esi.wageBase)}` : (esi.reason || 'Not covered') }));
    }
    const pt = statutory('pt', 'Professional tax', () => payroll.computeProfessionalTaxMP({
      annualIncome: round2(earnings.grossSalary * 12), cycleKey,
      paidToDateThisFinancialYear: salaryInputs?.professionalTaxPaidToDate ?? 0, employeeCode: employee.employeeCode,
    }));
    if (pt) {
      lines.push(line({ key: 'pt', section: 'deduction', category: 'statutory', label: 'Professional tax', amount: pt.amount,
        basis: `${pt.state} band for annual income ${money(pt.annualIncome)}${pt.isBalancingMonth ? ' (balancing month)' : ''}` }));
    }
  }

  // TDS: the month's salary tax as the engine assesses it, plus the marginal
  // annual tax on the taxable lump sum (after the configured exemptions).
  {
    const key = 'tds';
    const label = 'Income tax (TDS)';
    const problems = [];
    const lumpSumNeedsExemptions = gratuityAmount > 0 || leaveEncashmentTotal > 0;
    if (lumpSumNeedsExemptions) problems.push(...fnfBlockProblems('FNF_TAX_EXEMPTIONS'));
    if (gratuityBlocked || leaveEncashmentBlocked) {
      problems.push({ field: 'tds.dependsOn', message: 'TDS depends on the gratuity and leave encashment lines, which are blocked.' });
    }
    if (salaryGross == null) problems.push({ field: 'tds.salary', message: 'The exit-month salary is not known, so annual income cannot be estimated.' });
    if (problems.length) {
      lines.push(blockedLine({ key, section: 'deduction', category: 'statutory', label }, problems));
    } else {
      const leaveExempt = lumpSumNeedsExemptions ? Math.min(leaveEncashmentTotal, FNF_TAX_EXEMPTIONS.leaveEncashmentExemptionCap) : 0;
      const gratuityExempt = lumpSumNeedsExemptions ? Math.min(gratuityAmount, FNF_TAX_EXEMPTIONS.gratuityExemptionCap) : 0;
      const lumpSum = round2(taxableOther + (leaveEncashmentTotal - leaveExempt) + (gratuityAmount - gratuityExempt));
      const annualBase = round2(salaryGross * 12);
      const tax = statutory(key, label, () => {
        const base = payroll.computeIncomeTaxNewRegime({ annualGrossIncome: annualBase, employeeCode: employee.employeeCode });
        const withLump = payroll.computeIncomeTaxNewRegime({ annualGrossIncome: round2(annualBase + lumpSum), employeeCode: employee.employeeCode });
        return { base, withLump };
      });
      if (tax) {
        const monthly = salaryComputedHere ? tax.base.monthlyTax : 0;
        const onLump = round2(Math.max(0, tax.withLump.annualTax - tax.base.annualTax));
        lines.push(line({ key, section: 'deduction', category: 'statutory', label, amount: round2(monthly + onLump),
          basis: `${salaryComputedHere ? `${money(monthly)} on the exit-month salary` : 'Exit-month salary taxed on its payslip'}`
            + ` + ${money(onLump)} on taxable lump sum ${money(lumpSum)}`
            + ` (exempt: leave encashment ${money(leaveExempt)}, gratuity ${money(gratuityExempt)}; reimbursements not taxed)`
            + `, annual income estimated as ${money(salaryGross)} × 12` }));
      }
    }
  }

  // ---------------------------------------------------------- totals
  const sum = (section) => round2(lines.filter((l) => l.section === section && !l.blocked).reduce((s, l) => s + l.amount, 0));
  const totalEarnings = sum('earning');
  const totalDeductions = sum('deduction');
  const net = round2(totalEarnings - totalDeductions);
  const blockedLines = lines.filter((l) => l.blocked);
  return {
    computedAt: new Date().toISOString(),
    cycleKey,
    service,
    lines,
    totals: {
      totalEarnings,
      totalDeductions,
      net,
      netPayable: net > 0 ? net : 0,
      netRecoverable: net < 0 ? round2(-net) : 0,
      direction: net > 0 ? 'PAYABLE' : net < 0 ? 'RECOVERABLE' : 'NIL',
      complete: blockedLines.length === 0,
      blockedLineCount: blockedLines.length,
    },
    warnings,
  };
}

export default { computeSettlement, finaliseGateProblems, missingFnfSettings, addWorkingDays, fnfDueDate, isOverdue, serviceLength };
