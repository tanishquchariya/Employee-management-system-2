/**
 * Statutory constants for the Indian financial year.
 *
 * Single-tenant, India-only, for AL KHOMASI. There is deliberately no
 * multi-country abstraction and no settings UI for anything in this file: these
 * are legal values, not preferences, and an HR administrator must not be able
 * to edit a tax slab or a contribution rate through a form.
 *
 * Everything here changes with the Union Budget or a statutory notification, so
 * the file is DATED. When the numbers change, add a new block for the new
 * financial year rather than editing the old one — payslips already issued were
 * computed under the rules in force at the time, and rewriting history here
 * would silently change what a past payslip claims.
 *
 * ---------------------------------------------------------------------------
 * PROVENANCE
 *
 * Every constant below carries a `source` and `verifiedOn`. Figures supplied
 * and cross-checked 12 September 2026 for FY 2026-27.
 *
 * `confirmed: false` means NOT YET SIGNED OFF by whoever files the returns. A
 * block is used by no calculation while it is false — `statutoryPosture` on
 * each payslip reports which blocks are still unconfirmed, and the payslip
 * displays "Not a statutory payslip" until they all are.
 *
 * Two values are marked `verified: false` INDIVIDUALLY and must be excluded
 * from any computation even after their block is signed off:
 *   - PROVIDENT_FUND.adminCharges  (EPFO notification unreachable; Scheme 2026
 *     changed how charges apply above the ceiling)
 *   - INCOME_TAX_NEW_REGIME.surcharge  (bands need CA confirmation)
 * ---------------------------------------------------------------------------
 *
 * NOTE ON GOVERNING LAW: the Labour Codes came into force on 21 November 2025,
 * and provident fund is now administered under the Code on Social Security,
 * 2020 rather than the EPF & MP Act, 1952. Rates and ceilings below are
 * unaffected; any UI text citing the 1952 Act should be reviewed.
 */

/** The financial year these constants apply to. India runs April–March. */
export const FINANCIAL_YEAR = '2026-27';
export const FINANCIAL_YEAR_START_MONTH = 4;

/** When the figures in this file were last checked against a live source. */
export const VERIFIED_ON = '2026-09-12';

/**
 * Income tax — NEW REGIME ONLY.
 *
 * No old regime, no per-employee election, no 80C declarations. If that ever
 * changes it is a significant piece of work, not a config edit: the old regime
 * needs investment declarations, proof collection and a different exemption
 * model.
 *
 * PREVIOUS CONTENTS OF THIS BLOCK WERE STALE. It held the FY 2023-24 era slabs
 * (nil to ₹3,00,000, rebate threshold ₹7,00,000) under an FY 2026-27 filename.
 * Those slabs are also widely published as "AY 2026-27", which is FY 2025-26 —
 * an easy way to be a year behind without noticing. The slabs below were
 * confirmed as current for FY 2026-27 (AY 2027-28) on the verification date.
 *
 * `upTo: null` is the final, open-ended slab.
 */
export const INCOME_TAX_NEW_REGIME = {
  financialYear: FINANCIAL_YEAR,
  confirmed: false,
  regime: 'NEW',
  source: 'Finance Act slabs for FY 2026-27 (AY 2027-28), new regime; cross-checked against ClearTax and Tax Atlas',
  verifiedOn: VERIFIED_ON,

  /** Salaried standard deduction, applied before the slabs. */
  standardDeduction: 75000,

  slabs: [
    { upTo: 400000, ratePercent: 0 },
    { upTo: 800000, ratePercent: 5 },
    { upTo: 1200000, ratePercent: 10 },
    { upTo: 1600000, ratePercent: 15 },
    { upTo: 2000000, ratePercent: 20 },
    { upTo: 2400000, ratePercent: 25 },
    { upTo: null, ratePercent: 30 },
  ],

  /**
   * Section 87A rebate.
   *
   * Zero tax up to ₹12,00,000 taxable, which is ₹12,75,000 gross for a salaried
   * employee once the ₹75,000 standard deduction is applied.
   */
  rebate: {
    section: '87A',
    taxableIncomeThreshold: 1200000,
    maxAmount: 60000,
    effectiveGrossForSalaried: 1275000,
  },

  /**
   * Marginal relief just above the rebate threshold.
   *
   * MUST be implemented. Without it, taxable income of ₹12,10,000 attracts
   * ₹63,960 of tax on ₹10,000 of additional income — take-home falls by about
   * ₹54,000 as salary rises. Measured, not estimated: relief brings that to
   * ₹10,400 on the same ₹10,000.
   *
   * RELIEF IS APPLIED TO TAX BEFORE CESS, and cess is then levied on the
   * relieved figure. So total outgo is the excess × 1.04 and a SMALL RESIDUAL
   * DIP REMAINS — ₹40 at ₹12,01,000, ₹400 at ₹12,10,000: 4% of the excess.
   * It is not zero, and saying relief removes the dip entirely would be wrong.
   *
   * NEEDS CA CONFIRMATION: whether relief is intended to absorb the cess too,
   * which would remove the residual dip. Applying it before cess is the literal
   * reading and the safer error — it slightly OVER-deducts, which the employee
   * recovers at filing, whereas absorbing the cess would slightly UNDER-deduct
   * and leave the employer short on a filed return. `appliedOn` states the
   * choice in the data, so revisiting it is a visible change rather than a
   * silent reordering of two lines of code.
   */
  marginalRelief: {
    applies: true,
    aboveTaxableIncome: 1200000,
    rule: 'tax before cess is capped at (taxableIncome - 1200000); cess is then applied',
    appliedOn: 'TAX_BEFORE_CESS',
    residualDipEqualsCessOnExcess: true,
    needsCaConfirmation: true,
  },

  /** Health and Education Cess, applied on tax after rebate. */
  cessPercent: 4,

  /**
   * Surcharge on high incomes.
   *
   * NOT VERIFIED — bands and the new-regime cap need CA confirmation before
   * any use. Recorded so the requirement is not lost, excluded from
   * computation. Nobody at al-khomasi may currently be in these bands, which is
   * exactly how a wrong band ships unnoticed.
   */
  surcharge: {
    verified: false,
    excludeFromComputation: true,
    note: 'Applies above ₹50 lakh; capped at 25% under the new regime. Confirm exact bands with the CA.',
    indicativeBands: [
      { aboveTaxableIncome: 5000000, ratePercent: 10 },
      { aboveTaxableIncome: 10000000, ratePercent: 15 },
      { aboveTaxableIncome: 20000000, ratePercent: 25 },
    ],
  },

  /**
   * The new regime is not "no deductions".
   *
   * Employer NPS contribution under section 80CCD(2) remains deductible. Not
   * currently offered by al-khomasi; recorded so the engine is not written on
   * the false assumption that the new regime permits nothing.
   */
  permittedDeductions: ['80CCD(2) — employer NPS contribution'],
};

/**
 * Employees' Provident Fund.
 *
 * The employer's share forms part of CTC and does NOT reduce net pay, so it
 * must never be added to the employee's deduction total. Only the employee's
 * 12% is a payslip deduction.
 */
export const PROVIDENT_FUND = {
  financialYear: FINANCIAL_YEAR,
  confirmed: false,
  source: 'EPFO contribution rates; EPF Scheme 2026 for above-ceiling treatment',
  verifiedOn: VERIFIED_ON,

  /** Statutory wage ceiling for mandatory contribution. */
  wageCeiling: 15000,

  employeeRatePercent: 12,
  employerRatePercent: 12,

  /** Maximum mandatory contribution from each side, at the ceiling. */
  maxMandatoryMonthlyEachSide: 1800,

  /**
   * The employer's 12% splits between the Pension Scheme and PF.
   *
   * COMPUTE THE PF SHARE AS A RESIDUAL, not as an independent 3.67%.
   *
   * At the ceiling, 8.33% of ₹15,000 is ₹1,249.50 but EPFO applies a ₹1,250
   * cap, while 3.67% of ₹15,000 is ₹550.50. Taking both rates independently
   * gives ₹1,250 + ₹550.50 = ₹1,800.50 — fifty paise more than the ₹1,800
   * mandatory maximum, on every payslip, for every employee. Deriving the PF
   * share as (employer total − EPS) makes the two halves sum correctly by
   * construction.
   */
  employerPensionShare: {
    scheme: 'EPS',
    ratePercent: 8.33,
    monthlyCap: 1250,
  },
  employerPfShare: {
    derivation: 'employerTotalContribution - employerPensionShare',
    indicativeRatePercent: 3.67,
  },

  /**
   * Employees' Deposit Linked Insurance.
   *
   * Employer-only. There is no employee share — it must never appear as a
   * payslip deduction.
   */
  edli: {
    ratePercent: 0.5,
    monthlyCap: 75,
    payableBy: 'EMPLOYER',
    employeeSharePercent: 0,
  },

  /**
   * EPF administrative charges.
   *
   * NOT VERIFIED — excluded from computation.
   *
   * Secondary sources give 0.50% with a ₹500/month minimum (₹75 for
   * non-functioning establishments), effective June 2018. EPFO's own
   * notification page could not be reached to confirm it, and EPF Scheme 2026
   * introduced separate admin charges on wages carrying voluntary
   * above-ceiling contributions without quantifying them in any reachable
   * source. The rate has been revised more than once.
   *
   * Employer cost only — never a payslip line — so this blocks employer-cost
   * reporting, not payslip generation.
   */
  adminCharges: {
    verified: false,
    excludeFromComputation: true,
    indicativeRatePercent: 0.5,
    indicativeMonthlyMinimum: 500,
    indicativeMonthlyMinimumNonFunctioning: 75,
    note: 'Confirm rate, minimum, and Scheme 2026 treatment of above-ceiling wages against the current EPFO notification.',
  },

  /**
   * Whether to contribute above the ceiling is POLICY, not statute.
   *
   * Under EPF Scheme 2026 any contribution on wages above ₹15,000 is voluntary
   * for both sides, and the employer is not required to match it unless it has
   * agreed to. Most Indian employers contribute on full basic; "most" is not a
   * decision, and the two choices give materially different employer cost per
   * employee.
   *
   * So it is NOT recorded here. It belongs in organisation settings as an
   * explicit policy flag, and the engine must REFUSE to compute PF while that
   * flag is unset rather than assume either basis. An unset flag is a loud
   * failure; a defaulted one is a wrong number on a payslip that looks right.
   */
  contributionBasis: {
    source: 'POLICY — organisation settings, not statute',
    allowedValues: ['CEILING', 'FULL_BASIC'],
    statutoryDefault: null,
    note: 'Above-ceiling contribution is voluntary under EPF Scheme 2026. Engine must refuse while unset.',
  },
};

/**
 * Employees' State Insurance.
 *
 * AL KHOMASI is ESI-registered.
 */
export const EMPLOYEE_STATE_INSURANCE = {
  financialYear: FINANCIAL_YEAR,
  confirmed: false,
  source: 'ESIC contribution rates, unchanged since 1 July 2019',
  verifiedOn: VERIFIED_ON,

  employeeRatePercent: 0.75,
  employerRatePercent: 3.25,

  /**
   * ₹21,000 is an ELIGIBILITY THRESHOLD, NOT A CAP.
   *
   * This is the single most dangerous constant in the file. PF caps its base at
   * ₹15,000; ESI does not cap anything. Once an employee is covered, both
   * contributions are computed on FULL GROSS WAGES — capping the base at
   * ₹21,000 the way PF caps at ₹15,000 under-deducts on every covered
   * employee, every month, and the shortfall is the employer's liability.
   */
  eligibilityGrossWageLimit: 21000,
  eligibilityGrossWageLimitDisabled: 25000,
  contributionBasis: 'FULL_GROSS_WAGES',
  contributionBasisIsCapped: false,

  /**
   * Contribution periods lock coverage for their whole duration.
   *
   * An employee whose wages cross ₹21,000 in January remains covered until
   * 31 March. Eligibility is therefore period-aware, not a monthly threshold
   * check — a monthly check would drop someone mid-period and understate the
   * contribution.
   */
  contributionPeriods: [
    { name: 'April–September', startMonth: 4, endMonth: 9 },
    { name: 'October–March', startMonth: 10, endMonth: 3 },
  ],
  coverageContinuesToPeriodEnd: true,

  /**
   * Low-wage exemption.
   *
   * The EMPLOYEE share is exempt; the EMPLOYER still contributes its 3.25%.
   * Exempting both would understate the employer's liability.
   */
  lowWageExemption: {
    dailyAverageWageUpTo: 176,
    employeeShareExempt: true,
    employerShareStillPayable: true,
  },
};

/**
 * Professional Tax — MADHYA PRADESH ONLY.
 *
 * PT is levied by the state and follows where the employee works. AL KHOMASI is
 * registered in MP and there is no per-state logic by decision. If the company
 * later employs people in another state this becomes real work, not an extra
 * row: rates, bases and filing differ, and some states do not levy PT at all.
 *
 * PREVIOUS CONTENTS OF THIS BLOCK WERE WRONG. It held MONTHLY GROSS bands
 * (₹18,750 / ₹25,000 / ₹33,333 — annual figures divided by twelve). MP is one
 * of the states that bands on ANNUAL income, so monthly-gross bands put
 * employees in the wrong band whenever monthly pay varies.
 */
export const PROFESSIONAL_TAX_MP = {
  financialYear: FINANCIAL_YEAR,
  state: 'Madhya Pradesh',
  confirmed: false,
  source: 'MP Vritti Kar (professional tax) annual income bands',
  verifiedOn: VERIFIED_ON,

  /** MP bands on ANNUAL income, unlike most states which use monthly gross. */
  basis: 'ANNUAL_INCOME',

  /**
   * `monthlyAmount` applies to months 1–11; `finalMonthAmount` is the 12th, set
   * so the year totals `annualTotal` exactly (11 × 166 + 174 = 2,000;
   * 11 × 208 + 212 = 2,500). `upTo: null` is the top band.
   */
  slabs: [
    { upTo: 225000, monthlyAmount: 0, finalMonthAmount: 0, annualTotal: 0 },
    { upTo: 300000, monthlyAmount: 125, finalMonthAmount: 125, annualTotal: 1500 },
    { upTo: 400000, monthlyAmount: 166, finalMonthAmount: 174, annualTotal: 2000 },
    { upTo: null, monthlyAmount: 208, finalMonthAmount: 212, annualTotal: 2500 },
  ],

  /** ₹2,500 a year is the constitutional maximum for professional tax. */
  annualStatutoryMaximum: 2500,

  /**
   * Estimate annual income at the start of the year, deduct monthly, re-band if
   * income changes mid-year, and settle the difference in the 12th month. The
   * 12th-month figure is therefore a BALANCING amount, not a fixed rate — a
   * mid-year change makes it differ from `finalMonthAmount`.
   */
  collection: {
    estimateAt: 'FINANCIAL_YEAR_START',
    reassessOnIncomeChange: true,
    balanceInMonth: 12,
  },
};

/**
 * Gratuity — eligibility tracking only.
 *
 * Displayed on the employee record, never included in a payslip: gratuity is
 * paid on exit, not monthly.
 */
export const GRATUITY = {
  confirmed: false,
  source: 'Payment of Gratuity Act, 1972',
  verifiedOn: VERIFIED_ON,
  qualifyingYears: 5,
  daysWagesPerYear: 15,
  /** Divisor used in the statutory formula (26 working days a month). */
  monthlyWorkingDaysDivisor: 26,
};

/**
 * Every statutory block, so a caller can assert they have all been confirmed
 * before the payroll engine relies on them.
 */
export const STATUTORY_BLOCKS = {
  INCOME_TAX_NEW_REGIME,
  PROVIDENT_FUND,
  EMPLOYEE_STATE_INSURANCE,
  PROFESSIONAL_TAX_MP,
  GRATUITY,
};

/** True only when every block has been reviewed and marked confirmed. */
export function statutoryConstantsConfirmed() {
  return Object.values(STATUTORY_BLOCKS).every((block) => block.confirmed === true);
}

/** The blocks still awaiting sign-off, for reporting. */
export function unconfirmedStatutoryBlocks() {
  return Object.entries(STATUTORY_BLOCKS)
    .filter(([, block]) => block.confirmed !== true)
    .map(([name]) => name);
}

/**
 * Individual constants that stay excluded from computation even once their
 * block is signed off, because the figure itself is unverified.
 *
 * Block-level `confirmed` is too coarse for this: signing off PF should not
 * quietly enable an admin-charges rate nobody checked.
 */
export function unverifiedStatutoryValues() {
  const flagged = [];
  if (PROVIDENT_FUND.adminCharges.verified !== true) {
    flagged.push('PROVIDENT_FUND.adminCharges');
  }
  if (INCOME_TAX_NEW_REGIME.surcharge.verified !== true) {
    flagged.push('INCOME_TAX_NEW_REGIME.surcharge');
  }
  return flagged;
}

export default STATUTORY_BLOCKS;
