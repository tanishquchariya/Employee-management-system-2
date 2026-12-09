/**
 * Full & Final settlement — rules finance must sign off.
 *
 * Same pattern as config/statutory.india.fy2026-27.js: every block starts
 * `confirmed: false`, and a block that is not confirmed is used by no
 * calculation. Ceilings and exemption caps are `null` until finance records
 * them; nothing here is a guessed figure. A Draft F&F still computes and shows
 * each dependent line as blocked, naming what is missing; submit and approve
 * refuse until every block is confirmed and complete.
 *
 * Organisation policy (notice default days, divisors, due-date rule, per-reason
 * notice recovery) is NOT here — it lives in system settings (`fnfRules`).
 */
import { GRATUITY } from './statutory.india.fy2026-27.js';

/**
 * Gratuity: 15/26 × last drawn wages × counted years, capped at the ceiling.
 * The formula constants are the ones already recorded in the statutory GRATUITY
 * block; the rest is for finance to set.
 */
export const FNF_GRATUITY = {
  confirmed: false,
  source: 'Payment of Gratuity Act, 1972 / Code on Social Security, 2020 — to be confirmed by finance',
  daysWagesPerYear: GRATUITY.daysWagesPerYear,
  monthlyWorkingDaysDivisor: GRATUITY.monthlyWorkingDaysDivisor,
  /** Minimum completed years of continuous service to be eligible. */
  qualifyingYears: GRATUITY.qualifyingYears,
  /**
   * How a part year counts towards the amount: 'NONE' (completed years only)
   * or 'MONTHS_ABOVE' (a part year longer than `partYearMonthsThreshold`
   * months counts as a whole year). Null until finance decides.
   */
  partYearRounding: null,
  partYearMonthsThreshold: null,
  /** Wages the formula uses: ['BASIC'] or ['BASIC', 'DA']. Null until set. */
  wagesComponents: null,
  /** Statutory ceiling on the amount, in rupees. Null until finance records it. */
  ceiling: null,
};

/** Leave encashment on exit. Basis and divisor are organisation settings. */
export const FNF_LEAVE_ENCASHMENT = {
  confirmed: false,
  source: 'Organisation leave policy — basis and divisor in Settings › fnfRules',
};

/** Notice period shortfall recovery. Days, basis, divisor and per-reason flags are settings. */
export const FNF_NOTICE_RECOVERY = {
  confirmed: false,
  source: 'Organisation notice policy — values in Settings › fnfRules',
};

/**
 * Income-tax exemptions applied to the F&F lump sum before TDS.
 * Exempt amount = min(amount, cap). Both caps null until finance records them.
 */
export const FNF_TAX_EXEMPTIONS = {
  confirmed: false,
  source: 'Income-tax Act, 1961 — s.10(10) gratuity, s.10(10AA) leave encashment',
  gratuityExemptionCap: null,
  leaveEncashmentExemptionCap: null,
};

export const FNF_BLOCKS = {
  FNF_GRATUITY,
  FNF_LEAVE_ENCASHMENT,
  FNF_NOTICE_RECOVERY,
  FNF_TAX_EXEMPTIONS,
};

export const FNF_BLOCK_LABELS = Object.freeze({
  FNF_GRATUITY: 'Gratuity rules',
  FNF_LEAVE_ENCASHMENT: 'Leave encashment rules',
  FNF_NOTICE_RECOVERY: 'Notice recovery rules',
  FNF_TAX_EXEMPTIONS: 'F&F income-tax exemptions',
});

/** Problems with one block as `{ field, message }`: unconfirmed, or a required value unset. */
export function fnfBlockProblems(name) {
  const block = FNF_BLOCKS[name];
  const label = FNF_BLOCK_LABELS[name];
  const problems = [];
  if (block.confirmed !== true) {
    problems.push({ field: `${name}.confirmed`, message: `${label} are not signed off by finance (config/fnf.india.js).` });
  }
  const need = (key, ok, what) => {
    if (!ok) problems.push({ field: `${name}.${key}`, message: `${label}: ${what} is not set (config/fnf.india.js).` });
  };
  if (name === 'FNF_GRATUITY') {
    need('qualifyingYears', Number.isFinite(block.qualifyingYears) && block.qualifyingYears >= 0, 'the qualifying years of service');
    need('partYearRounding', ['NONE', 'MONTHS_ABOVE'].includes(block.partYearRounding), 'the part-year rounding rule');
    if (block.partYearRounding === 'MONTHS_ABOVE') {
      need('partYearMonthsThreshold', Number.isInteger(block.partYearMonthsThreshold)
        && block.partYearMonthsThreshold >= 0 && block.partYearMonthsThreshold < 12, 'the part-year month threshold');
    }
    need('wagesComponents', Array.isArray(block.wagesComponents) && block.wagesComponents.length > 0
      && block.wagesComponents.every((c) => c === 'BASIC' || c === 'DA') && block.wagesComponents.includes('BASIC'),
    'the wages definition (BASIC, or BASIC + DA)');
    need('ceiling', Number.isFinite(block.ceiling) && block.ceiling > 0, 'the statutory ceiling');
  }
  if (name === 'FNF_TAX_EXEMPTIONS') {
    need('gratuityExemptionCap', Number.isFinite(block.gratuityExemptionCap) && block.gratuityExemptionCap >= 0, 'the gratuity exemption cap');
    need('leaveEncashmentExemptionCap', Number.isFinite(block.leaveEncashmentExemptionCap) && block.leaveEncashmentExemptionCap >= 0,
      'the leave encashment exemption cap');
  }
  return problems;
}

export function unconfirmedFnfBlocks() {
  return Object.keys(FNF_BLOCKS).filter((name) => FNF_BLOCKS[name].confirmed !== true);
}

export default FNF_BLOCKS;
