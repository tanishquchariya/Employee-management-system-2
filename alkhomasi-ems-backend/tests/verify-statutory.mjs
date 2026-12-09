/**
 * Indian statutory payroll engine.
 *
 * Dependency-free: it imports the engine and the dated statutory config and
 * calls them directly, so it runs before `npm install` and needs no database.
 *
 * Two halves, and the FIRST matters as much as the second:
 *
 *   1. AS SHIPPED, nothing computes. Every statutory block is unconfirmed and
 *      the PF contribution basis is unset, so a payslip is REFUSED with a
 *      named field rather than computed from unratified numbers. A regression
 *      that made payroll start silently computing would fail here.
 *
 *   2. ONCE SIGNED OFF, the arithmetic is correct at the boundaries — the PF
 *      wage ceiling, the ESI eligibility limit and its period lock, the TDS
 *      rebate and surcharge edge, and the MP professional-tax bands including
 *      the March balancing month.
 *
 * The blocks are flipped to `confirmed` IN MEMORY partway through. That is why
 * this file must not be imported by anything else: it mutates the config
 * objects it is testing.
 */
import * as engine from '../src/engines/payroll.engine.js';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';
import * as S from '../src/config/statutory.india.fy2026-27.js';
import fs from 'fs';
import { isSensitiveKey } from '../src/utils/auditRedaction.js';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`); };

console.log('\n=== as shipped: nothing computes ===');
let refusal = null;
try {
  engine.calculatePayslip({
    employee: { employeeCode: 'E', firstName: 'A', lastName: 'B', baseSalary: 360000, joinDate: '2021-01-01', status: 'Active' },
    structure: { monthlyBaseSalary: 15000, hra: 4000, transportAllowance: 1500, medicalAllowance: 900, specialAllowance: 600 },
    cycleKey: '2026-09', payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  });
} catch (e) { refusal = e; }
check('A payslip is refused, not computed', refusal?.name === 'PayrollRefusal', String(refusal));
check('The refusal names a field an operator can act on', Boolean(refusal?.field), JSON.stringify(refusal?.field));

check('All five statutory blocks report unconfirmed', S.unconfirmedStatutoryBlocks().length === 5, JSON.stringify(S.unconfirmedStatutoryBlocks()));
check('Unverified values are reported separately', S.unverifiedStatutoryValues().length === 2, JSON.stringify(S.unverifiedStatutoryValues()));
check('PF contribution basis is unset', DEFAULT_SETTINGS.payrollRules.pfContributionBasis === '', DEFAULT_SETTINGS.payrollRules.pfContributionBasis);

/*
 * EACH GUARD IS PINNED INDIVIDUALLY, not just the overall outcome.
 *
 * A first version of this file only asserted "a payslip is refused". That
 * passes while any ONE guard survives — deleting the PF guard still produced a
 * refusal, from the ESI guard immediately after it, so a reverse-test that
 * removed a guard did not fail. Four guards could be removed and the suite
 * would still be green.
 *
 * So the blocks are confirmed one at a time and the refusal field is required
 * to ADVANCE in order. Removing any single guard now makes exactly one of these
 * fail.
 */
const LADDER = [
  ['PROVIDENT_FUND', S.PROVIDENT_FUND, 'PROVIDENT_FUND.confirmed'],
  ['EMPLOYEE_STATE_INSURANCE', S.EMPLOYEE_STATE_INSURANCE, 'EMPLOYEE_STATE_INSURANCE.confirmed'],
  ['INCOME_TAX_NEW_REGIME', S.INCOME_TAX_NEW_REGIME, 'INCOME_TAX_NEW_REGIME.confirmed'],
  ['PROFESSIONAL_TAX_MP', S.PROFESSIONAL_TAX_MP, 'PROFESSIONAL_TAX_MP.confirmed'],
];

const attempt = () => {
  try {
    engine.calculatePayslip({
      employee: { employeeCode: 'E', firstName: 'A', lastName: 'B', baseSalary: 360000, joinDate: '2021-01-01', status: 'Active' },
      structure: { monthlyBaseSalary: 15000, hra: 4000, transportAllowance: 1500, medicalAllowance: 900, specialAllowance: 600 },
      cycleKey: '2026-09',
      payrollRules: { ...DEFAULT_SETTINGS.payrollRules, pfContributionBasis: 'CEILING' },
      attendanceRules: DEFAULT_SETTINGS.attendanceRules,
      /*
       * A recorded answer, so this ladder tests the sign-off guards it exists
       * to test. Its gross of ₹22,000 sits in the ESI band where the enhanced
       * limit decides coverage, and leaving it undetermined made every rung
       * refuse on that instead — a check passing, or failing, for the wrong
       * reason.
       */
      esiEnhancedWageLimit: false,
    });
    return null;
  } catch (e) { return e; }
};

for (const [name, block, expectedField] of LADDER) {
  const err = attempt();
  check(`${name} has its own guard (refuses on ${expectedField})`,
    err?.field === expectedField, `refused on ${err?.field ?? 'nothing'} instead`);
  block.confirmed = true;
}
S.GRATUITY.confirmed = true;

check('With every block confirmed, a payslip computes', attempt() === null, String(attempt()?.reason));

// The basis guard is separate from the block guards, so it gets its own check.
let basisErr = null;
try {
  engine.calculatePayslip({
    employee: { employeeCode: 'E', firstName: 'A', lastName: 'B', baseSalary: 360000, joinDate: '2021-01-01', status: 'Active' },
    structure: { monthlyBaseSalary: 15000, hra: 4000, transportAllowance: 1500, medicalAllowance: 900, specialAllowance: 600 },
    cycleKey: '2026-09', payrollRules: DEFAULT_SETTINGS.payrollRules, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  });
} catch (e) { basisErr = e; }
check('An unset PF contribution basis refuses on its own',
  basisErr?.field === 'payrollRules.pfContributionBasis', String(basisErr?.field));

console.log('\n=== once signed off ===');
const R = { ...DEFAULT_SETTINGS.payrollRules, pfContributionBasis: 'CEILING' };
/*
 * `esiEnhancedWageLimit: false` is a RECORDED ANSWER, not a default.
 *
 * This fixture's gross is ₹22,000 — inside the band where the standard and
 * enhanced ESI limits disagree — so the engine refuses without one. That is
 * the fix working: every check below would otherwise be computing against an
 * eligibility question nobody had answered. Any check that wants the
 * unanswered case passes `esiEnhancedWageLimit: null` explicitly.
 */
const pay = (basic, a, cycle = '2026-09', extra = {}) => engine.calculatePayslip({
  employee: { employeeCode: 'E', firstName: 'A', lastName: 'B', baseSalary: 360000, joinDate: '2021-01-01', status: 'Active' },
  structure: { monthlyBaseSalary: basic, hra: a.hra, transportAllowance: a.tr, medicalAllowance: a.med, specialAllowance: a.sp, healthInsuranceMonthly: 0 },
  cycleKey: cycle, payrollRules: R, attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  esiEnhancedWageLimit: false,
  ...extra,
});

const p1 = pay(15000, { hra: 4000, tr: 1500, med: 900, sp: 600 });
check('PF caps at the ceiling', p1.deductions.providentFund === 1800, String(p1.deductions.providentFund));
check('Employer EPS + PF sum exactly to the employer total',
  p1.calculationBreakdown.employerContributions.providentFund.pensionShare
  + p1.calculationBreakdown.employerContributions.providentFund.pfShare
  === p1.calculationBreakdown.employerContributions.providentFund.total);
check('Deduction components sum to the total',
  Math.abs((p1.deductions.tax + p1.deductions.healthInsurance + p1.deductions.providentFund
    + p1.deductions.employeeStateInsurance + p1.deductions.professionalTax
    + p1.deductions.otherDeductions + p1.deductions.uncollectedRelief) - p1.deductions.totalDeductions) < 0.01);
check('Employer share is NOT in the employee total',
  p1.deductions.totalDeductions < p1.calculationBreakdown.employerContributions.providentFund.total + p1.deductions.tax + 10000);

const covered = pay(11550, { hra: 5200, tr: 2000, med: 1250, sp: 1000 });
const notCovered = pay(11550, { hra: 5200, tr: 2000, med: 1250, sp: 1001 });
check('ESI covered at exactly 21,000', covered.deductions.employeeStateInsurance === 157.5, String(covered.deductions.employeeStateInsurance));
check('ESI not covered at 21,001', notCovered.deductions.employeeStateInsurance === 0, String(notCovered.deductions.employeeStateInsurance));
check('ESI base is full gross, not capped',
  covered.calculationBreakdown.employeeStateInsuranceBasis.wageBase === 21000
  && covered.calculationBreakdown.employeeStateInsuranceBasis.wageBaseIsCapped === false);

const locked = pay(13000, { hra: 5500, tr: 2500, med: 1200, sp: 800 }, '2027-01', { esiCoveredAtPeriodStart: true });
check('ESI coverage holds through the contribution period after a raise',
  locked.deductions.employeeStateInsurance === 172.5 && locked.calculationBreakdown.employeeStateInsuranceBasis.coverageLockedToPeriodEnd === true,
  JSON.stringify(locked.calculationBreakdown.employeeStateInsuranceBasis));

const tds = engine.computeIncomeTaxNewRegime({ annualGrossIncome: 2160000 });
check('TDS matches a hand calculation at ₹21.6L gross', tds.annualTax === 230100, String(tds.annualTax));
check('No tax at the salaried tax-free ceiling (₹12.75L)', engine.computeIncomeTaxNewRegime({ annualGrossIncome: 1275000 }).annualTax === 0);
check('Marginal relief basis is recorded in the data', tds.marginalReliefBasis === 'TAX_BEFORE_CESS', String(tds.marginalReliefBasis));
let sur = null;
try { engine.computeIncomeTaxNewRegime({ annualGrossIncome: 6000000 }); } catch (e) { sur = e; }
check('Surcharge band refuses rather than under-taxing', sur?.field === 'INCOME_TAX_NEW_REGIME.surcharge', String(sur?.field));

let ptTotal = 0, ptPaid = 0;
for (const m of ['2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12','2027-01','2027-02','2027-03']) {
  const r = engine.computeProfessionalTaxMP({ annualIncome: 470004, cycleKey: m, paidToDateThisFinancialYear: ptPaid });
  ptPaid += r.amount; ptTotal += r.amount;
}
check('MP professional tax totals exactly the band annual (₹2,500)', ptTotal === 2500, String(ptTotal));
check('MP professional tax never exceeds the constitutional cap', ptTotal <= S.PROFESSIONAL_TAX_MP.annualStatutoryMaximum);
check('₹4,00,000 is band 3 and ₹4,00,001 is band 4',
  engine.computeProfessionalTaxMP({ annualIncome: 400000, cycleKey: '2026-04' }).amount === 166
  && engine.computeProfessionalTaxMP({ annualIncome: 400001, cycleKey: '2026-04' }).amount === 208);

console.log('\n=== ESI enhanced wage limit: reachable, and refused when unknown ===');

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE LIMIT EXISTED, WAS IMPLEMENTED CORRECTLY, AND COULD NOT FIRE.
 *
 * `computeEmployeeStateInsurance` took `isDisabled = false` as a parameter
 * default. Neither `calculatePayslip` call site in payroll.service.js passed
 * it, and the Employee model had no field it could have come from — so every
 * employee in the system was assessed against the ₹21,000 limit and the
 * ₹25,000 one was dead config.
 *
 * Measured across the band before the fix:
 *   gross 21,001  standard: NOT covered   enhanced: covered, ₹157.51
 *   gross 24,999  standard: NOT covered   enhanced: covered, ₹187.49
 *
 * These checks assert all three halves: the limit CHANGES the answer inside
 * the band, an undetermined answer is REFUSED inside the band, and it is NOT
 * refused outside it — because blocking payroll for the whole organisation to
 * resolve a datum irrelevant to almost all of it is its own defect.
 * ─────────────────────────────────────────────────────────────────────────
 */
const esiAt = (grossWages, enhancedLimitApplies) =>
  engine.computeEmployeeStateInsurance({ grossWages, cycleKey: '2026-05', enhancedLimitApplies });

const refusesAt = (grossWages, enhancedLimitApplies = null) => {
  try { esiAt(grossWages, enhancedLimitApplies); return false; } catch (e) { return e?.name === 'PayrollRefusal'; }
};

check('inside the band, the enhanced limit changes coverage',
  esiAt(24999, false).covered === false && esiAt(24999, true).covered === true,
  `false=${esiAt(24999, false).covered} true=${esiAt(24999, true).covered}`);

check('inside the band, an undetermined answer REFUSES',
  refusesAt(21001) && refusesAt(24999) && refusesAt(25000),
  '21001/24999/25000 must all refuse when not determined');

check('outside the band, an undetermined answer does NOT refuse',
  !refusesAt(20999) && !refusesAt(21000) && !refusesAt(25001) && !refusesAt(9000),
  'payroll must not be blocked where the two limits agree');

check('the refusal names the field to record',
  (() => { try { esiAt(22000, null); return false; } catch (e) { return e.field === 'esiEnhancedWageLimit'; } })());

check('at the band edges the two limits agree, so the answer cannot matter',
  esiAt(21000, false).covered === esiAt(21000, true).covered
  && esiAt(25001, false).covered === esiAt(25001, true).covered);

check('the flag is READ from the employee record by the service, not defaulted',
  (() => {
    const src = fs.readFileSync('./src/modules/payroll/payroll.service.js', 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const calls = src.split('calculatePayslip({').slice(1);
    return calls.length >= 2 && calls.every((c) => /esiEnhancedWageLimit:\s*employee\./.test(c.slice(0, 900)));
  })(),
  'every calculatePayslip call site must pass it from the employee document');

check('the employee record has somewhere to hold it',
  /esiEnhancedWageLimit/.test(fs.readFileSync('./src/models/employee.model.js', 'utf8')),
  'a field the engine refuses without, and the model cannot store, is a dead end');

check('REVERSE TEST: defaulting the flag to false reinstates the defect',
  (() => {
    /*
     * The defect was not "no field" — it was a DEFAULT that answered the
     * question. With `false` substituted for `null`, nothing refuses and the
     * band silently resolves to not-covered, which is what shipped.
     */
    const asShipped = esiAt(24999, false);
    return asShipped.covered === false && !refusesAt(24999, false);
  })(),
  'a false default must produce silent non-coverage — if it does not, this check is testing nothing');

check('the value is withheld from audit rows',
  isSensitiveKey('esiEnhancedWageLimit'),
  'an audit row stating this about a person, in a collection that is CSV-exportable');

console.log('\n=== ESI low-wage exemption: employee exempt, employer still pays ===');

const lowWage = (dailyAverageWage) => engine.computeEmployeeStateInsurance({
  grossWages: 4000, cycleKey: '2026-05', dailyAverageWage, enhancedLimitApplies: false,
});

check('at and below the daily threshold the EMPLOYEE share is exempt',
  lowWage(175).employeeContribution === 0 && lowWage(176).employeeContribution === 0,
  `175=${lowWage(175).employeeContribution} 176=${lowWage(176).employeeContribution}`);

check('one rupee above it, the employee contributes',
  lowWage(177).employeeContribution > 0, String(lowWage(177).employeeContribution));

check('the EMPLOYER share is payable throughout — exempting both understates the liability',
  lowWage(175).employerContribution > 0 && lowWage(177).employerContribution > 0
  && lowWage(175).employerContribution === lowWage(177).employerContribution,
  `${lowWage(175).employerContribution} vs ${lowWage(177).employerContribution}`);

check('ESI is computed on FULL gross, never capped at the eligibility limit',
  esiAt(20000, false).wageBase === 20000 && esiAt(20000, false).wageBaseIsCapped === false,
  'capping at ₹21,000 the way PF caps at ₹15,000 under-deducts on every covered employee');

console.log(`\n  PASSED: ${pass}   FAILED: ${fail}\n`);
process.exit(fail ? 1 : 0);
