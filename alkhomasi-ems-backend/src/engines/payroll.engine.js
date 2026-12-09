import { monthLabel } from '../utils/dates.js';
import { roundMoney } from '../utils/currency.js';
import { countWorkingDays } from './attendance.engine.js';
import {
  PROVIDENT_FUND,
  EMPLOYEE_STATE_INSURANCE,
  INCOME_TAX_NEW_REGIME,
  PROFESSIONAL_TAX_MP,
  statutoryConstantsConfirmed,
  unconfirmedStatutoryBlocks,
  unverifiedStatutoryValues,
} from '../config/statutory.india.fy2026-27.js';

/**
 * Raised when a payslip cannot be computed for one employee.
 *
 * Carries the employee and a reason so cycle generation can put them on a
 * worklist rather than failing the whole run. A refusal is a deliberate
 * outcome, not an error condition: the alternative is a specific-looking
 * figure computed from an unratified rate, which gets reconciled against an
 * ECR filing and a bank transfer.
 */
export class PayrollRefusal extends Error {
  constructor(reason, { employeeCode = '', field = '' } = {}) {
    super(reason);
    this.name = 'PayrollRefusal';
    this.reason = reason;
    this.employeeCode = employeeCode;
    this.field = field;
  }
}

/**
 * Which ESI contribution period a cycle falls in.
 *
 * April-September and October-March. The period matters because coverage is
 * locked for its whole duration: an employee whose wages rise above the limit
 * in January stays covered until 31 March.
 */
export function esiContributionPeriod(cycleKey) {
  const month = Number(String(cycleKey).slice(5, 7));
  const year = Number(String(cycleKey).slice(0, 4));
  if (month >= 4 && month <= 9) {
    return { name: 'April–September', startMonth: 4, endMonth: 9, startYear: year, endYear: year };
  }
  // October–March straddles the calendar year.
  return month >= 10
    ? { name: 'October–March', startMonth: 10, endMonth: 3, startYear: year, endYear: year + 1 }
    : { name: 'October–March', startMonth: 10, endMonth: 3, startYear: year - 1, endYear: year };
}

/**
 * Employees' State Insurance.
 *
 * Three rules that are each easy to get wrong, and each wrong in a direction
 * that costs the employer rather than the employee:
 *
 *  1. ₹21,000 is an ELIGIBILITY THRESHOLD, NOT A CAP. Once an employee is
 *     covered, both contributions are computed on FULL GROSS WAGES. Capping the
 *     base at ₹21,000 the way PF caps at ₹15,000 under-deducts every month, and
 *     the shortfall is the employer's liability.
 *
 *  2. COVERAGE IS PERIOD-LOCKED. `coveredAtPeriodStart` is supplied by the
 *     caller from the earliest payslip in the current contribution period,
 *     because the engine cannot see history. A monthly threshold check would
 *     drop someone in January the moment a raise landed.
 *
 *  3. The LOW-WAGE EXEMPTION is one-sided. Below the daily-average threshold
 *     the EMPLOYEE share is exempt; the employer still contributes. Exempting
 *     both understates the employer's liability.
 */
export function computeEmployeeStateInsurance({
  grossWages,
  cycleKey,
  coveredAtPeriodStart = null,
  dailyAverageWage = null,
  /*
   * true / false / null. `null` is "not determined", and is refused above
   * when — and only when — the wages fall in the band where it decides
   * coverage. It was `isDisabled = false`, which answered the question
   * silently and always in the direction that removes coverage.
   */
  enhancedLimitApplies = null,
  employeeCode = '',
}) {
  if (EMPLOYEE_STATE_INSURANCE.confirmed !== true) {
    throw new PayrollRefusal(
      'Statutory ESI constants have not been signed off, so ESI cannot be computed. '
      + 'Confirm the EMPLOYEE_STATE_INSURANCE block in config/statutory.india.fy2026-27.js.',
      { employeeCode, field: 'EMPLOYEE_STATE_INSURANCE.confirmed' }
    );
  }

  /*
   * ───────────────────────────────────────────────────────────────────────
   * THE ENHANCED LIMIT WAS UNREACHABLE, AND THE DEFAULT HID IT.
   *
   * `isDisabled = false` was a parameter default. `payroll.service.js` never
   * passed it — neither call site — and the Employee model had no field it
   * could have been read from. So the ₹25,000 limit existed in the config,
   * was implemented correctly here, and could not fire for anybody.
   *
   * It is not a rounding difference. Measured across the band:
   *
   *   gross 21,001   standard: NOT covered   enhanced: covered, ₹157.51
   *   gross 24,999   standard: NOT covered   enhanced: covered, ₹187.49
   *
   * An employee entitled to the enhanced limit and earning inside that band
   * was treated as outside ESI entirely — losing medical benefit for
   * themselves and their dependants — and the employer under-contributed.
   * Nothing reported it, because `false` is a perfectly ordinary answer.
   *
   * So the flag is now THREE-VALUED and unknown is refused WHERE IT CHANGES
   * THE ANSWER. Outside the band the two limits agree and the question does
   * not arise, so payroll is not blocked for the whole organisation to
   * resolve a datum that is irrelevant to almost all of it.
   * ───────────────────────────────────────────────────────────────────────
   */
  const standardLimit = EMPLOYEE_STATE_INSURANCE.eligibilityGrossWageLimit;
  const enhancedLimit = EMPLOYEE_STATE_INSURANCE.eligibilityGrossWageLimitDisabled;
  const insideDisputedBand = grossWages > standardLimit && grossWages <= enhancedLimit;

  if (enhancedLimitApplies === null && insideDisputedBand) {
    throw new PayrollRefusal(
      `Gross wages of ${grossWages} fall between the standard ESI eligibility limit `
      + `(${standardLimit}) and the enhanced limit (${enhancedLimit}), and it is not recorded `
      + 'whether the enhanced limit applies to this employee. The two answers differ by whether '
      + 'they are covered by ESI at all, so it cannot be assumed. Record it on the employee '
      + 'record.',
      { employeeCode, field: 'esiEnhancedWageLimit' }
    );
  }

  const limit = enhancedLimitApplies === true ? enhancedLimit : standardLimit;

  const period = esiContributionPeriod(cycleKey);
  const eligibleOnWages = grossWages <= limit;

  /*
   * `coveredAtPeriodStart === null` means the caller could not determine it —
   * no earlier payslip in this period. That is the first month of a period, so
   * this month's wages decide, which is correct.
   */
  const covered = coveredAtPeriodStart === null ? eligibleOnWages : (coveredAtPeriodStart || eligibleOnWages);

  if (!covered) {
    return {
      covered: false,
      contributionPeriod: period.name,
      employeeContribution: 0,
      employerContribution: 0,
      wageBase: 0,
      reason: `Gross wages of ${grossWages} exceed the ESI eligibility limit of ${limit}.`,
    };
  }

  // Full gross, deliberately uncapped. See rule 1 above.
  const wageBase = round2(grossWages);
  const employerContribution = round2((wageBase * EMPLOYEE_STATE_INSURANCE.employerRatePercent) / 100);

  const exemptByLowWage = dailyAverageWage !== null
    && dailyAverageWage <= EMPLOYEE_STATE_INSURANCE.lowWageExemption.dailyAverageWageUpTo;

  const employeeContribution = exemptByLowWage
    ? 0
    : round2((wageBase * EMPLOYEE_STATE_INSURANCE.employeeRatePercent) / 100);

  return {
    covered: true,
    contributionPeriod: period.name,
    coverageLockedToPeriodEnd: coveredAtPeriodStart === true && !eligibleOnWages,
    wageBase,
    wageBaseIsCapped: false,
    employeeContribution,
    employerContribution,
    employeeShareExemptByLowWage: exemptByLowWage,
  };
}

/**
 * Income tax under the new regime, with the rebate, marginal relief and cess.
 *
 * Assessed annually and divided back to the month, which is what makes slab
 * boundaries behave correctly.
 *
 * REFUSES rather than under-taxing when income reaches the surcharge bands.
 * Surcharge is recorded in the statutory config as `verified: false` and
 * excluded from computation, so anyone at or above ₹50 lakh would otherwise get
 * a figure that is silently too low — a specific number, on a TDS return, that
 * nobody checked. Refusing names the employee; understating does not.
 */
export function computeIncomeTaxNewRegime({ annualGrossIncome, employeeCode = '' }) {
  const rules = INCOME_TAX_NEW_REGIME;

  if (rules.confirmed !== true) {
    throw new PayrollRefusal(
      'Statutory income tax constants have not been signed off, so TDS cannot be computed. '
      + 'Confirm the INCOME_TAX_NEW_REGIME block in config/statutory.india.fy2026-27.js.',
      { employeeCode, field: 'INCOME_TAX_NEW_REGIME.confirmed' }
    );
  }

  const surchargeFloor = rules.surcharge?.indicativeBands?.[0]?.aboveTaxableIncome ?? Infinity;
  const taxableIncome = round2(Math.max(0, annualGrossIncome - rules.standardDeduction));

  if (rules.surcharge?.excludeFromComputation && taxableIncome > surchargeFloor) {
    throw new PayrollRefusal(
      `Taxable income of ${taxableIncome} is in the surcharge range, and the surcharge bands are `
      + 'recorded as unverified and excluded from computation. Computing TDS without the surcharge '
      + 'would understate the deduction on a filed return. Confirm the bands with the CA first.',
      { employeeCode, field: 'INCOME_TAX_NEW_REGIME.surcharge' }
    );
  }

  // Progressive: each slab charges only the portion of income inside it.
  const appliedTaxSlabs = [];
  let lowerBound = 0;
  let taxBeforeRebate = 0;

  for (const slab of rules.slabs) {
    const upper = slab.upTo ?? Infinity;
    const amountInSlab = Math.max(0, Math.min(taxableIncome, upper) - lowerBound);
    if (amountInSlab > 0) {
      const taxInSlab = round2((amountInSlab * slab.ratePercent) / 100);
      taxBeforeRebate = round2(taxBeforeRebate + taxInSlab);
      appliedTaxSlabs.push({
        tierName: `${lowerBound} – ${slab.upTo ?? 'above'}`,
        taxableAmountInSlab: round2(amountInSlab),
        ratePercent: slab.ratePercent,
        taxAmount: taxInSlab,
      });
    }
    lowerBound = upper;
    if (taxableIncome <= upper) break;
  }

  // Section 87A: no tax at or below the threshold, capped at the rebate amount.
  const rebate = taxableIncome <= rules.rebate.taxableIncomeThreshold
    ? Math.min(taxBeforeRebate, rules.rebate.maxAmount)
    : 0;

  let taxAfterRebate = round2(taxBeforeRebate - rebate);

  /*
   * Marginal relief.
   *
   * Without it, taxable income of ₹12,10,000 attracts more additional tax than
   * the additional ₹10,000 of income — take-home falls as salary rises, which
   * an employee will notice and report. Relief caps the tax at the amount by
   * which income exceeds the rebate threshold.
   */
  let marginalReliefApplied = 0;
  if (rules.marginalRelief?.applies && taxableIncome > rules.marginalRelief.aboveTaxableIncome) {
    const excessOverThreshold = round2(taxableIncome - rules.marginalRelief.aboveTaxableIncome);
    if (taxAfterRebate > excessOverThreshold) {
      marginalReliefApplied = round2(taxAfterRebate - excessOverThreshold);
      taxAfterRebate = excessOverThreshold;
    }
  }

  const cess = round2((taxAfterRebate * rules.cessPercent) / 100);
  const annualTax = round2(taxAfterRebate + cess);

  return {
    regime: 'NEW',
    annualGrossIncome: round2(annualGrossIncome),
    standardDeduction: rules.standardDeduction,
    taxableIncome,
    taxBeforeRebate,
    rebateApplied: rebate,
    marginalReliefApplied,
    /*
     * Stated, not implied. Relief caps tax BEFORE cess, so total outgo is the
     * excess × 1.04 and a residual dip of 4% of the excess remains. Recording
     * the basis makes a later change of interpretation a visible data change.
     */
    marginalReliefBasis: rules.marginalRelief?.appliedOn ?? null,
    cessPercent: rules.cessPercent,
    cess,
    annualTax,
    monthlyTax: round2(annualTax / 12),
    appliedTaxSlabs,
    surchargeExcluded: Boolean(rules.surcharge?.excludeFromComputation),
  };
}

/**
 * Madhya Pradesh professional tax.
 *
 * MP bands on ANNUAL income, unlike most states which use monthly gross — so
 * the band is chosen once from the estimated annual figure, not recomputed from
 * each month's pay.
 *
 * The 12th month is a BALANCING amount, not a fixed rate. `paidToDate` is
 * supplied by the caller from the payslips already issued this financial year;
 * the final month collects whatever is left to reach the band's annual total.
 * That is what makes a mid-year income change come out right — recomputing
 * `finalMonthAmount` from the band alone would be wrong for anyone who moved
 * band, and would quietly breach the ₹2,500 constitutional ceiling or fall
 * short of it.
 */
export function computeProfessionalTaxMP({
  annualIncome,
  cycleKey,
  paidToDateThisFinancialYear = 0,
  employeeCode = '',
}) {
  if (PROFESSIONAL_TAX_MP.confirmed !== true) {
    throw new PayrollRefusal(
      'Madhya Pradesh professional tax constants have not been signed off, so PT cannot be computed. '
      + 'Confirm the PROFESSIONAL_TAX_MP block in config/statutory.india.fy2026-27.js.',
      { employeeCode, field: 'PROFESSIONAL_TAX_MP.confirmed' }
    );
  }

  const band = PROFESSIONAL_TAX_MP.slabs.find((slab) => slab.upTo === null || annualIncome <= slab.upTo);
  if (!band) {
    throw new PayrollRefusal(
      `No Madhya Pradesh professional tax band matches an annual income of ${annualIncome}.`,
      { employeeCode, field: 'PROFESSIONAL_TAX_MP.slabs' }
    );
  }

  const month = Number(String(cycleKey).slice(5, 7));
  // Month 12 of the April–March financial year is March.
  const isFinalMonthOfFinancialYear = month === 3;

  let amount;
  if (!isFinalMonthOfFinancialYear) {
    amount = band.monthlyAmount;
  } else {
    // Whatever remains to reach the band's annual total, never negative and
    // never above the constitutional maximum.
    amount = round2(Math.max(0, band.annualTotal - paidToDateThisFinancialYear));
  }

  const cappedAmount = Math.min(amount, PROFESSIONAL_TAX_MP.annualStatutoryMaximum);

  return {
    state: PROFESSIONAL_TAX_MP.state,
    basis: PROFESSIONAL_TAX_MP.basis,
    annualIncome: round2(annualIncome),
    bandUpTo: band.upTo,
    bandAnnualTotal: band.annualTotal,
    isBalancingMonth: isFinalMonthOfFinancialYear,
    paidToDateThisFinancialYear: round2(paidToDateThisFinancialYear),
    amount: cappedAmount,
  };
}

/**
 * Provident fund — STATUTORY, not per-employee configuration.
 *
 * PF is 12% of the lesser of basic and the statutory wage ceiling, or of full
 * basic, depending on the organisation's above-ceiling policy. That policy is
 * the only configurable part; the rate and the ceiling are law and come from
 * the dated statutory config.
 *
 * The salary structure's `providentFundPercent` is now an EXCEPTION OVERRIDE
 * ONLY, honoured solely when a reason has been recorded alongside it. It used
 * to be the primary source with a schema `default: 12`, which meant every
 * structure carried a rate nobody had chosen — a persisted value with no
 * author, indistinguishable from a deliberate configuration, and applied to
 * full basic with no ceiling. Two seeded employees above the ceiling were
 * deducted ₹3,200 and ₹1,920 against a capped ₹1,800.
 *
 * Refuses per employee rather than returning a plausible number.
 */
export function computeProvidentFund({ proratedBase, structure, payrollRules = {}, employeeCode = '' }) {
  const overrideRate = structure?.providentFundPercent;
  const overrideReason = String(structure?.providentFundOverrideReason ?? '').trim();

  // A recorded exception. The reason is what makes it an override rather than
  // a leftover default, so both are required.
  if (overrideRate != null && overrideReason !== '') {
    return {
      amount: round2((proratedBase * overrideRate) / 100),
      ratePercent: overrideRate,
      source: 'STRUCTURE_OVERRIDE',
      overrideReason,
      wageBase: proratedBase,
      ceilingApplied: false,
    };
  }

  if (overrideRate != null && overrideReason === '') {
    throw new PayrollRefusal(
      'The salary structure carries a provident fund rate with no recorded reason, so it cannot be told apart '
      + 'from a leftover default. Either remove the rate so statutory PF applies, or record why this employee '
      + 'is an exception.',
      { employeeCode, field: 'structure.providentFundPercent' }
    );
  }

  if (PROVIDENT_FUND.confirmed !== true) {
    throw new PayrollRefusal(
      'Statutory provident fund constants have not been signed off, so PF cannot be computed. '
      + 'Confirm the PROVIDENT_FUND block in config/statutory.india.fy2026-27.js.',
      { employeeCode, field: 'PROVIDENT_FUND.confirmed' }
    );
  }

  const basis = payrollRules.pfContributionBasis;
  if (basis !== 'CEILING' && basis !== 'FULL_BASIC') {
    throw new PayrollRefusal(
      'The provident fund contribution basis has not been set. Contribution on wages above the '
      + `₹${PROVIDENT_FUND.wageCeiling.toLocaleString('en-IN')} ceiling is voluntary under EPF Scheme 2026, so `
      + 'the organisation must choose CEILING or FULL_BASIC in payroll settings. There is no safe default: the '
      + 'two give materially different deductions and employer cost.',
      { employeeCode, field: 'payrollRules.pfContributionBasis' }
    );
  }

  const ceilingApplied = basis === 'CEILING';
  const wageBase = ceilingApplied
    ? Math.min(proratedBase, PROVIDENT_FUND.wageCeiling)
    : proratedBase;

  return {
    amount: round2((wageBase * PROVIDENT_FUND.employeeRatePercent) / 100),
    ratePercent: PROVIDENT_FUND.employeeRatePercent,
    source: 'STATUTORY',
    contributionBasis: basis,
    wageBase: round2(wageBase),
    ceilingApplied,
  };
}

/**
 * The employer's provident fund contribution, for employer-cost reporting.
 *
 * NEVER a payslip deduction — it is part of CTC and does not reduce net pay.
 *
 * The PF share is derived as (employer total − EPS), not as an independent
 * 3.67%. At the ceiling, the capped EPS of ₹1,250 plus 3.67% of ₹15,000
 * (₹550.50) is ₹1,800.50 — fifty paise over the ₹1,800 mandatory maximum, on
 * every payslip. Deriving the residual makes the halves sum exactly.
 */
export function computeEmployerProvidentFund({ wageBase }) {
  const total = Math.round((wageBase * PROVIDENT_FUND.employerRatePercent) / 100);
  /*
   * EPS rounded to whole rupees before the residual is taken.
   *
   * 8.33% of the ₹15,000 ceiling is ₹1,249.50, but EPFO publishes the split at
   * the ceiling as ₹1,250 pension / ₹550 PF, and ECR is filed in whole rupees.
   * Rounding the pension share first and deriving the PF share from it
   * reproduces the published figures AND keeps the two halves summing to the
   * ₹1,800 maximum exactly.
   */
  const pensionUncapped = (wageBase * PROVIDENT_FUND.employerPensionShare.ratePercent) / 100;
  const pension = Math.round(Math.min(pensionUncapped, PROVIDENT_FUND.employerPensionShare.monthlyCap));
  const edli = Math.round(Math.min(
    (wageBase * PROVIDENT_FUND.edli.ratePercent) / 100,
    PROVIDENT_FUND.edli.monthlyCap
  ));

  return {
    total,
    pensionShare: pension,
    pfShare: total - pension,
    edli,
    /*
     * Admin charges are deliberately absent. The rate and its ₹500 minimum
     * could not be confirmed against the EPFO notification, and EPF Scheme
     * 2026 adds unquantified charges on above-ceiling wages, so employer cost
     * is reported incomplete rather than with an unverified line.
     */
    adminChargesExcluded: true,
  };
}

/**
 * Payroll calculation engine.
 *
 * Produces a full, auditable breakdown for one employee for one cycle:
 * proration, loss-of-pay, overtime, slab-based income tax, and statutory
 * deductions. Every rate and threshold is read from
 * SystemSettings.payrollRules — nothing is hard-coded — and the breakdown is
 * stored alongside the payslip so any figure can be explained after the fact.
 */

const round2 = roundMoney;

/**
 * Progressive slab tax. Each slab is charged only on the portion of income that
 * falls inside it, which is what makes the effective rate lower than the top
 * marginal rate. Falls back to a flat withholding rate if no slabs configured.
 */
export function calculateSlabTax(annualTaxableIncome, taxSlabs = [], flatFallbackPercent = 0) {
  if (!taxSlabs.length) {
    const tax = (annualTaxableIncome * flatFallbackPercent) / 100;
    return {
      totalTax: round2(tax),
      appliedTaxSlabs: [
        {
          tierName: `Flat withholding (${flatFallbackPercent}%)`,
          taxableAmountInSlab: round2(annualTaxableIncome),
          ratePercent: flatFallbackPercent,
          taxAmount: round2(tax),
        },
      ],
    };
  }

  const ordered = [...taxSlabs].sort((a, b) => (a.minIncome ?? 0) - (b.minIncome ?? 0));
  const applied = [];
  let totalTax = 0;

  for (const slab of ordered) {
    const min = slab.minIncome ?? 0;
    const max = slab.maxIncome ?? Infinity;
    if (annualTaxableIncome <= min) break;

    const amountInSlab = Math.min(annualTaxableIncome, max) - min;
    if (amountInSlab <= 0) continue;

    const taxAmount = (amountInSlab * (slab.taxRatePercent ?? 0)) / 100;
    totalTax += taxAmount;

    applied.push({
      tierName: slab.tierName,
      taxableAmountInSlab: round2(amountInSlab),
      ratePercent: slab.taxRatePercent ?? 0,
      taxAmount: round2(taxAmount),
    });
  }

  return { totalTax: round2(totalTax), appliedTaxSlabs: applied };
}

/**
 * Proration factor for employees who joined or left mid-cycle. Someone who
 * starts on the 20th should not receive a full month's salary.
 */
export function calculateProration({ employee, cycleKey, standardWorkingDays }) {
  const [year, month] = cycleKey.split('-').map(Number);
  const cycleStart = `${cycleKey}-01`;
  const cycleEnd = `${cycleKey}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

  // A payroll run iterates many employees; if one record has gone missing
  // mid-run, treat that payslip as unprorated rather than aborting the cycle.
  if (!employee) {
    return { isProrated: false, prorationFactor: 1, actualWorkingDays: standardWorkingDays, prorationReason: undefined };
  }

  /*
   * Outside the employment window entirely: nothing is payable. This returned
   * a factor of 1, so a future joiner or someone who left before the cycle
   * received a full month.
   */
  const notYetJoined = employee.joinDate && employee.joinDate > cycleEnd;
  const alreadyLeft = employee.exitDate && employee.exitDate < cycleStart;
  if (notYetJoined || alreadyLeft) {
    return {
      isProrated: true,
      prorationFactor: 0,
      actualWorkingDays: 0,
      prorationReason: notYetJoined
        ? `No salary is payable because the employee joins on ${employee.joinDate}, after this cycle.`
        : `No salary is payable because the employee exited on ${employee.exitDate}, before this cycle.`,
    };
  }

  const joined = employee.joinDate && employee.joinDate > cycleStart && employee.joinDate <= cycleEnd;
  const exited = employee.exitDate && employee.exitDate >= cycleStart && employee.exitDate < cycleEnd;

  if (!joined && !exited) {
    return { isProrated: false, prorationFactor: 1, actualWorkingDays: standardWorkingDays, prorationReason: undefined };
  }

  const daysInMonth = new Date(year, month, 0).getDate();
  const startDay = joined ? Number(employee.joinDate.slice(-2)) : 1;
  const endDay = exited ? Number(employee.exitDate.slice(-2)) : daysInMonth;
  const activeDays = Math.max(0, endDay - startDay + 1);
  const factor = daysInMonth ? activeDays / daysInMonth : 1;

  const reasons = [];
  if (joined) reasons.push(`joined on ${employee.joinDate}`);
  if (exited) reasons.push(`exited on ${employee.exitDate}`);

  return {
    isProrated: true,
    prorationFactor: Math.round(factor * 10000) / 10000,
    actualWorkingDays: round2(standardWorkingDays * factor),
    prorationReason: `Salary prorated because the employee ${reasons.join(' and ')}.`,
  };
}

/**
 * The earnings half of a payslip: proration, loss of pay, overtime, allowances
 * and gross. Shared by the monthly payslip and the Full & Final exit-month
 * salary, so both apply one set of rules.
 */
export function calculateEarnings({
  employee,
  structure,
  cycleKey,
  payrollRules = {},
  attendanceRules = {},
  unpaidLeaveDays = 0,
  unexcusedAbsenceDays = 0,
  approvedOvertimeHours = 0,
  adjustments = [],
}) {
  const standardWorkingDays =
    payrollRules.lopCalculationBasis === 'CalendarDays'
      ? new Date(Number(cycleKey.slice(0, 4)), Number(cycleKey.slice(5, 7)), 0).getDate()
      : payrollRules.standardWorkDaysPerMonth || countWorkingDays(cycleKey, attendanceRules);

  /*
   * ───────────────────────────────────────────────────────────────────────
   * NO STRUCTURE MEANS NO BASIC. IT DOES NOT MEAN "ALL OF IT".
   *
   * This read `structure?.monthlyBaseSalary || Math.round(employee.baseSalary
   * / 12)`. The fallback takes the employee's whole monthly CTC as basic —
   * a 100% split — for anyone with no salary structure, and basic is the
   * wage base for provident fund, ESI and gratuity. So the employees the
   * system knew least about got the largest statutory deductions, computed
   * from a number nobody had set, and nothing anywhere said so.
   *
   * The `|| 0` inside it made it worse: an employee with no structure AND no
   * baseSalary produced a basic of zero and a payslip that computed cleanly.
   *
   * Basic comes from one place now — `payrollRules.basicPercentOfCTC`,
   * applied by `deriveMonthlyBasic` when the structure is written. A missing
   * structure is refused per employee, in the same shape as the other
   * refusals in this engine.
   * ───────────────────────────────────────────────────────────────────────
   */
  if (structure?.monthlyBaseSalary == null) {
    throw new PayrollRefusal(
      'This employee has no salary structure, so basic salary — the wage base for provident '
        + 'fund, ESI and gratuity — is not known. Create the salary structure before running '
        + 'the cycle.',
      { employeeCode: employee.employeeCode ?? '', field: 'monthlyBaseSalary' }
    );
  }

  const monthlyBase = structure.monthlyBaseSalary;

  const proration = calculateProration({ employee, cycleKey, standardWorkingDays });
  const proratedBase = round2(monthlyBase * proration.prorationFactor);

  // ----- Loss of pay -----
  /*
   * Clamped to the days actually payable this cycle, and the amount to the
   * prorated base, so loss of pay can never exceed what was earned. Unclamped,
   * a full month of unpaid leave deducted more than the basic and produced a
   * negative gross, which failed validation mid-run.
   */
  const requestedLopDays = payrollRules.allowLossOfPayDeductions
    ? Math.max(0, unpaidLeaveDays) + Math.max(0, unexcusedAbsenceDays)
    : 0;
  const totalLopDays = Math.min(requestedLopDays, proration.actualWorkingDays);
  const dailyRate = standardWorkingDays ? round2(monthlyBase / standardWorkingDays) : 0;
  const lopDeductionAmount = Math.min(round2(dailyRate * totalLopDays), proratedBase);

  // ----- Overtime -----
  // payrollRules.overtimeRateMultiplier is the single overtime rate; with hours to pay and no rate, refuse rather than assume one.
  const multiplier = payrollRules.overtimeRateMultiplier;
  const multiplierSet = typeof multiplier === 'number' && multiplier >= 1;
  if (approvedOvertimeHours > 0 && !multiplierSet) {
    throw new PayrollRefusal(
      'Approved overtime cannot be paid: the overtime rate multiplier (Settings › Payroll Rules) is not set.',
      { employeeCode: employee.employeeCode ?? '', field: 'payrollRules.overtimeRateMultiplier' }
    );
  }
  const overtimeRatePerHour = multiplierSet
    ? round2((dailyRate / (attendanceRules.standardWorkHoursPerDay || 8)) * multiplier)
    : 0;
  const overtimePayAmount = round2(overtimeRatePerHour * approvedOvertimeHours);

  // ----- Allowances -----
  const bonusAdjustments = adjustments.filter((a) => a.type === 'Bonus').reduce((sum, a) => sum + a.amount, 0);
  const deductionAdjustments = adjustments.filter((a) => a.type === 'Deduction').reduce((sum, a) => sum + a.amount, 0);

  const hra = round2((structure?.hra || 0) * proration.prorationFactor);
  const transport = round2((structure?.transportAllowance || 0) * proration.prorationFactor);
  const medical = round2((structure?.medicalAllowance || 0) * proration.prorationFactor);
  const special = round2((structure?.specialAllowance || 0) * proration.prorationFactor);
  // DA is an earning when recorded; an unrecorded DA stays null, not 0.
  const dearness = structure?.dearnessAllowance == null ? null : round2(structure.dearnessAllowance * proration.prorationFactor);
  const bonus = round2(bonusAdjustments + overtimePayAmount);

  const allowances = {
    hra, transport, medical, specialAllowance: special, dearnessAllowance: dearness, bonus,
    totalAllowances: round2(hra + transport + medical + special + (dearness ?? 0) + bonus),
  };

  const grossSalary = round2(proratedBase + allowances.totalAllowances - lopDeductionAmount);

  return {
    standardWorkingDays,
    monthlyBase,
    proration,
    proratedBase,
    totalLopDays,
    dailyRate,
    lopDeductionAmount,
    overtimeRatePerHour,
    overtimePayAmount,
    deductionAdjustments,
    allowances,
    grossSalary,
  };
}

/**
 * Computes a complete payslip.
 *
 * Inputs are the employee, their salary structure, the attendance and unpaid
 * leave actually recorded for the cycle, any approved bonuses/deductions, and
 * the current rule set. Returns the persisted payslip shape.
 */
export function calculatePayslip({
  employee,
  structure,
  cycleKey,
  payrollRules = {},
  attendanceRules = {},
  unpaidLeaveDays = 0,
  unexcusedAbsenceDays = 0,
  approvedOvertimeHours = 0,
  adjustments = [],
  /*
   * Statutory history the engine cannot see for itself.
   *
   * `esiCoveredAtPeriodStart` comes from the earliest payslip in the current
   * ESI contribution period; null means this is the first month of a period, so
   * this month's wages decide. `professionalTaxPaidToDate` is the PT already
   * deducted this financial year, which the March balancing month needs.
   *
   * Both are supplied rather than inferred, because guessing them wrong is
   * silent: coverage would lapse mid-period and PT would over- or under-collect
   * against the ₹2,500 ceiling.
   */
  esiCoveredAtPeriodStart = null,
  professionalTaxPaidToDate = 0,
  /*
   * Whether the ENHANCED ESI eligibility limit applies to this employee.
   * Read from the employee record by the caller; `null` means not determined,
   * which `computeEmployeeStateInsurance` refuses on only inside the band
   * where it changes the answer.
   */
  esiEnhancedWageLimit = null,
}) {
  const {
    standardWorkingDays, proration, proratedBase, totalLopDays, dailyRate, lopDeductionAmount,
    overtimeRatePerHour, overtimePayAmount, deductionAdjustments, allowances, grossSalary,
  } = calculateEarnings({
    employee, structure, cycleKey, payrollRules, attendanceRules,
    unpaidLeaveDays, unexcusedAbsenceDays, approvedOvertimeHours, adjustments,
  });

  // ----- Statutory deductions -----
  /*
   * Throws PayrollRefusal rather than returning a figure it cannot justify.
   * Cycle generation catches it per employee and adds them to the worklist, so
   * properly configured employees still generate.
   */
  const pf = computeProvidentFund({ proratedBase, structure, payrollRules, employeeCode: employee?.employeeCode });
  const providentFund = pf.amount;
  const employerPf = computeEmployerProvidentFund({ wageBase: pf.wageBase });
  const healthInsurance = round2(structure?.healthInsuranceMonthly ?? payrollRules.healthInsuranceDeduction ?? 0);
  /*
   * Social Security and Medicare have been REMOVED.
   *
   * They are United States federal deductions with no Indian equivalent, and
   * they were still being taken from every payslip after the interface was
   * relabelled in rupees — so a payslip read "₹625.17 Social Security" for an
   * employee in Gwalior. Deleting them is the only correct answer; setting the
   * rates to zero would have left the lines on the payslip.
   *
   * The Indian statutory model (PF wage ceiling, ESI, TDS under the new
   * regime, MP professional tax) IS applied below, from the dated statutory
   * config. Each block refuses until it is signed off, and `statutoryPosture`
   * records on the payslip which blocks and values are still unconfirmed.
   */

  /*
   * Employees' State Insurance. Computed on FULL gross, and only for covered
   * employees — see computeEmployeeStateInsurance for the three rules.
   *
   * `dailyAverageWage` uses the cycle's actual working days, so the low-wage
   * exemption is assessed on what the employee really earned per day rather
   * than on a notional 30-day month.
   */
  const dailyAverageWage = standardWorkingDays ? round2(grossSalary / standardWorkingDays) : 0;
  const esi = computeEmployeeStateInsurance({
    grossWages: grossSalary,
    cycleKey,
    coveredAtPeriodStart: esiCoveredAtPeriodStart,
    dailyAverageWage,
    enhancedLimitApplies: esiEnhancedWageLimit,
    employeeCode: employee?.employeeCode,
  });

  /*
   * Income tax — from the DATED STATUTORY CONFIG, not payrollRules.taxSlabs.
   *
   * The settings slabs are company-configured withholding tiers and were still
   * the generic placeholders (0-1500, 15000+). They are no longer consulted for
   * TDS.
   *
   * The annual figure is gross × 12 and the standard deduction is applied
   * inside the tax function. It used to be `(gross - providentFund) × 12`:
   * deducting the employee's own PF contribution before tax is an OLD-REGIME
   * 80C-style relief and is NOT available under the new regime, so it
   * under-taxed every employee.
   *
   * Professional tax is likewise NOT deducted from taxable income here. Section
   * 16(iii) relief is, as far as I can establish, unavailable under the new
   * regime — but I have not confirmed that, so the safer error is taken: not
   * deducting it slightly OVER-withholds, which the employee recovers at
   * filing. Flagged for CA confirmation.
   */
  const tax = computeIncomeTaxNewRegime({
    annualGrossIncome: round2(grossSalary * 12),
    employeeCode: employee?.employeeCode,
  });
  const incomeTax = tax.monthlyTax;
  const appliedTaxSlabs = tax.appliedTaxSlabs;

  /* Madhya Pradesh professional tax, banded on ANNUAL income. */
  const professionalTax = computeProfessionalTaxMP({
    annualIncome: round2(grossSalary * 12),
    cycleKey,
    paidToDateThisFinancialYear: professionalTaxPaidToDate,
    employeeCode: employee?.employeeCode,
  });

  const rawTotalDeductions = round2(
    incomeTax
    + healthInsurance
    + providentFund
    + esi.employeeContribution
    + professionalTax.amount
    + deductionAdjustments
  );

  /**
   * Deductions are capped at gross pay.
   *
   * Fixed-amount deductions (health insurance, loan repayments) do not scale
   * with earnings, so an employee who earned nothing this cycle — full unpaid
   * leave, a mid-cycle joiner with no paid days, a zero-salary record — would
   * otherwise finish with a negative payslip, which means billing someone for
   * having worked. The shortfall is recorded rather than silently dropped so
   * payroll can decide whether to carry it forward.
   */
  const totalDeductions = Math.min(rawTotalDeductions, grossSalary);
  const uncollectedDeductions = round2(Math.max(0, rawTotalDeductions - grossSalary));

  /*
   * Components reconcile against the total, on capped and uncapped payslips
   * alike.
   *
   * The cap applied to the total while `tax`, `providentFund` and
   * `healthInsurance` continued to report their uncapped values, so a capped
   * payslip's line items summed to more than the total it claimed. Anyone
   * checking the arithmetic found it wrong.
   *
   * The shortfall is recorded as its OWN line rather than reduced
   * proportionally across the components. Proportional reduction would restate
   * the tax withheld as a smaller number than was actually assessed, and tax
   * withheld is reported to authorities — a figure that must not be quietly
   * adjusted to make a subtotal balance. `uncollectedRelief` is the explicit
   * amount not taken this cycle.
   */
  const deductions = {
    tax: round2(incomeTax),
    healthInsurance,
    providentFund,
    /** Employee share only. The employer's 3.25% is never a payslip deduction. */
    employeeStateInsurance: esi.employeeContribution,
    professionalTax: professionalTax.amount,
    otherDeductions: round2(deductionAdjustments),
    // Negative of the shortfall: components + this line == totalDeductions.
    uncollectedRelief: round2(-uncollectedDeductions),
    totalDeductions: round2(totalDeductions),
    uncollectedDeductions,
  };

  const netSalary = round2(grossSalary - deductions.totalDeductions);

  const calculationBreakdown = {
    standardWorkingDays,
    actualWorkingDays: proration.actualWorkingDays,
    prorationFactor: proration.prorationFactor,
    isProrated: proration.isProrated,
    prorationReason: proration.prorationReason,
    unpaidLeaveDays,
    unexcusedAbsenceDays,
    totalLopDays,
    dailyRate,
    lopDeductionAmount,
    overtimeHours: approvedOvertimeHours,
    overtimeRatePerHour,
    overtimePayAmount,
    /*
     * Taxable income AFTER the standard deduction, from the tax computation
     * itself rather than recomputed here. It used to be
     * `(gross - providentFund) × 12`, which both double-counted an
     * old-regime relief and gave the breakdown a different figure from the one
     * the tax was actually assessed on.
     */
    taxableIncome: tax.taxableIncome,
    appliedTaxSlabs,
    statutoryDeductions: {
      incomeTax,
      providentFund,
      healthInsurance,
      employeeStateInsurance: esi.employeeContribution,
      professionalTax: professionalTax.amount,
    },
    /** How each statutory figure was arrived at, so any payslip can be explained. */
    incomeTaxBasis: tax,
    employeeStateInsuranceBasis: esi,
    professionalTaxBasis: professionalTax,
    /** How the PF figure was arrived at, so any payslip can be explained. */
    providentFundBasis: pf,
    /** Employer cost, never deducted from the employee. */
    employerContributions: {
      providentFund: employerPf,
      employeeStateInsurance: esi.employerContribution,
    },
    /*
     * What statutory model produced these figures.
     *
     * Recorded on every payslip so the limitation travels with the data rather
     * than living only in a comment. `statutoryConstantsConfirmed()` was written
     * for exactly this and had no callers.
     */
    statutoryPosture: {
      indianStatutoryEngineApplied: true,
      statutoryConstantsConfirmed: statutoryConstantsConfirmed(),
      unconfirmedBlocks: unconfirmedStatutoryBlocks(),
      unverifiedValues: unverifiedStatutoryValues(),
      note: statutoryConstantsConfirmed()
        ? 'PF, ESI, TDS (new regime) and MP professional tax were computed from the '
          + 'dated FY 2026-27 statutory config, whose blocks are all signed off.'
        : 'PF, ESI, TDS (new regime) and MP professional tax were computed from the '
          + 'dated FY 2026-27 statutory config, but not every block is signed off — see '
          + 'unconfirmedBlocks. Do not treat these figures as a compliant Indian payslip '
          + 'until they are.',
    },
  };

  return {
    payrollCycle: monthLabel(cycleKey),
    cycleKey,
    baseSalary: proratedBase,
    allowances,
    deductions,
    grossSalary,
    netSalary,
    calculationBreakdown,
  };
}

/** Payment date derived from the configured pay day, clamped to month length. */
export function resolvePaymentDate(cycleKey, payrollRules = {}) {
  const [year, month] = cycleKey.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const payDay = Math.min(payrollRules.payDayOfMonth || 28, daysInMonth);
  return `${cycleKey}-${String(payDay).padStart(2, '0')}`;
}

export function buildAuditEntry({ cycleKey, action, performedBy, details, previousStatus = null, newStatus = null }) {
  return {
    id: `pay-audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    payrollCycle: monthLabel(cycleKey),
    action,
    performedBy: performedBy || 'System',
    performedAt: new Date().toISOString(),
    details: details || '',
    previousStatus,
    newStatus,
  };
}

export default { calculatePayslip, calculateEarnings, calculateSlabTax, calculateProration, resolvePaymentDate, buildAuditEntry };
