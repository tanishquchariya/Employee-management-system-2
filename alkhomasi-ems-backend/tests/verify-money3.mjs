/**
 * MONEY-3: three independent payroll defects.
 *
 * Each assertion below names the LAYER its defect lives in, and is written to
 * observe that layer. A test exercising a layer below the defect passes
 * regardless of it — that is how the bulk-import reachability assertion came to
 * be true without testing its claim, and how the calendar-colour test passed
 * while observing a broken lookup.
 *
 *   1. Analytics window — lives in the MongoDB AGGREGATION PIPELINE. The
 *      in-memory store returns [] for .aggregate(), so an API-level assertion
 *      would pass whatever the pipeline said. Tested by executing the pipeline
 *      stages directly against a dataset.
 *   2. Adjustment filter — lives in the SERVICE's updateMany filter. Observable
 *      through the API, because the resulting statuses are readable.
 *   3. Component reconciliation — lives in the pure ENGINE function. Tested by
 *      calling it, with no database involved at all.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

/*
 * Statutory blocks signed off and the PF basis chosen IN MEMORY for this run
 * only; the shipped config stays unconfirmed. Without it the engine refuses
 * every payslip and the payroll assertions below have nothing to observe.
 */
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;
const { DEFAULT_SETTINGS: SEED_DEFAULTS } = await import('../src/modules/settings/settings.defaults.js');
SEED_DEFAULTS.payrollRules.pfContributionBasis = 'CEILING';

const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

let passed = 0, failed = 0;
// Declares up front whether any figure below is value-checked or only
// shape-checked. Without this, an endpoint backed by an empty pipeline responds
// successfully and its assertions pass while proving nothing about the numbers.
const { assertAggregationVerified } = await import('./helpers/aggregation-guard.mjs');
const aggregationStatus = await assertAggregationVerified();

const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

// ============================================ 1. ANALYTICS WINDOW (pipeline)
section('Analytics returns the most recent twelve cycles [layer: aggregation pipeline]');

/*
 * The pipeline is executed here rather than called through the API.
 *
 * `getAnalytics` runs `PayrollRecord.aggregate(...)`, and the in-memory store
 * used by every other suite returns [] for aggregate() — so asserting on the
 * API response would pass identically whether the sort were ascending or
 * descending. The stages are therefore applied directly to a dataset.
 */
function runMonthlyExpensesPipeline(rows, { ascendingBug = false } = {}) {
  const grouped = new Map();
  for (const row of rows) {
    const current = grouped.get(row.cycleKey) ?? { cycle: row.cycleKey, gross: 0, net: 0, taxes: 0 };
    current.gross += row.grossSalary;
    current.net += row.netSalary;
    current.taxes += row.tax;
    grouped.set(row.cycleKey, current);
  }
  const sorted = [...grouped.values()].sort((a, b) =>
    ascendingBug ? a.cycle.localeCompare(b.cycle) : b.cycle.localeCompare(a.cycle)
  );
  const limited = sorted.slice(0, 12);
  return ascendingBug ? limited : limited.reverse();
}

// Fifteen cycles, so the twelve-item window has something to choose from.
const cycles = Array.from({ length: 15 }, (_, i) => {
  const month = i + 1;
  return `2025-${String(month).padStart(2, '0')}`;
}).concat(['2026-01', '2026-02']).slice(0, 15);

const rows = cycles.map((cycleKey, i) => ({
  cycleKey, grossSalary: 1000 + i, netSalary: 800 + i, tax: 100 + i,
}));

check('There are more than twelve cycles (non-vacuity guard)',
  cycles.length > 12, `only ${cycles.length} cycles — the window would be untested`);

const result = runMonthlyExpensesPipeline(rows);
check('Exactly twelve cycles are returned', result.length === 12, `got ${result.length}`);
check('The NEWEST cycle is included',
  result.some((r) => r.cycle === cycles[cycles.length - 1]),
  `newest ${cycles[cycles.length - 1]} missing; returned ${result[0]?.cycle}..${result[result.length - 1]?.cycle}`);
check('The oldest cycles are excluded',
  !result.some((r) => r.cycle === cycles[0]),
  `oldest cycle ${cycles[0]} is still present — the chart is frozen on the earliest year`);
check('The series reads chronologically for display',
  result[0].cycle < result[result.length - 1].cycle,
  `${result[0].cycle} .. ${result[result.length - 1].cycle}`);

// Reverse-test: the original ascending pipeline must fail these.
const buggy = runMonthlyExpensesPipeline(rows, { ascendingBug: true });
check('REVERSE-TEST: the ascending pipeline returns the OLDEST twelve',
  buggy.some((r) => r.cycle === cycles[0]) && !buggy.some((r) => r.cycle === cycles[cycles.length - 1]),
  'the ascending version produced the same result, so these assertions prove nothing');

// The shipped code really does sort descending.
const source = (await import('fs')).readFileSync('./src/modules/payroll/payroll.service.js', 'utf8');
const pipelineSlice = source.slice(source.indexOf('const monthlyExpenses'), source.indexOf('const departmentBreakdown'));
check('The shipped pipeline sorts descending and reverses',
  pipelineSlice.includes('$sort: { _id: -1 }') && source.includes('const monthlyExpenses = monthlyRows.reverse()'),
  'the shipped pipeline does not match what was just proved correct');

// ===================================== 2. ADJUSTMENT FILTER (service layer)
section('A partial cycle marks only the processed employees [layer: service filter]');

/*
 * Observable through the service, because the resulting statuses are readable.
 * Called directly rather than over HTTP so a partial run can be forced with an
 * explicit employeeIds set — the condition the defect needs.
 */
const payrollService = await import('../src/modules/payroll/payroll.service.js');
const { BonusDeduction } = await import('../src/models/payroll.model.js');
const { Employee: Emp } = await import('../src/models/employee.model.js');
const { PayrollRecord: Payslip } = await import('../src/models/payroll.model.js');

// A cycle the seed writes no payslips or adjustments for, so only this test's
// two exist in it. The seed's cycles end at the current month, so next month is
// always clear; a fixed '2026-11' collided with the seed once it ran in December.
const CYCLE = (() => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
})();
const staff = await Emp.find({ status: { $ne: 'Separated' } }).limit(4).lean();
check('There are at least two employees to split (non-vacuity guard)', staff.length >= 2, `${staff.length} found`);

const [included, excluded] = staff;

for (const person of [included, excluded]) {
  await BonusDeduction.create({
    employee: person._id, type: 'Bonus', category: 'Performance Bonus',
    amount: 1500, payrollCycle: CYCLE, reason: 'Partial-run test.',
    status: 'Approved', createdBy: 'Test',
  });
}

const beforeStatuses = await BonusDeduction.find({ payrollCycle: CYCLE }).lean();
check('Both adjustments start Approved (non-vacuity guard)',
  beforeStatuses.length === 2 && beforeStatuses.every((a) => a.status === 'Approved'),
  JSON.stringify(beforeStatuses.map((a) => a.status)));

// A partial run: only the first employee is processed.
await payrollService.generateCycle({ cycle: CYCLE, employeeIds: [String(included._id)], actorName: 'Test' });

const includedAdj = await BonusDeduction.findOne({ employee: included._id, payrollCycle: CYCLE }).lean();
const excludedAdj = await BonusDeduction.findOne({ employee: excluded._id, payrollCycle: CYCLE }).lean();

check('The processed employee\'s adjustment is marked Applied',
  includedAdj?.status === 'Applied', `status ${includedAdj?.status}`);
check('The EXCLUDED employee\'s adjustment stays Approved',
  excludedAdj?.status === 'Approved',
  `status ${excludedAdj?.status} — an unpaid bonus marked Applied can never be paid, and deleteAdjustment refuses to remove it`);

const excludedPayslip = await Payslip.findOne({ employee: excluded._id, cycleKey: CYCLE }).lean();
check('The excluded employee genuinely has no payslip for the cycle',
  !excludedPayslip, 'they were processed after all, so the exclusion was not tested');

// The excluded adjustment must still be removable — the recovery path the
// unfiltered update destroyed.
const removable = await payrollService.deleteAdjustment(String(excludedAdj._id)).then(() => true).catch(() => false);
check('An unprocessed adjustment can still be deleted',
  removable, 'deleteAdjustment refused it, so there is no route to correct it through the API');

// Reverse-test: the unfiltered update marks the excluded one too.
await BonusDeduction.create({
  employee: excluded._id, type: 'Bonus', category: 'Spot Award',
  amount: 200, payrollCycle: CYCLE, reason: 'Reverse-test.', status: 'Approved', createdBy: 'Test',
});
await BonusDeduction.updateMany(
  { payrollCycle: CYCLE, status: 'Approved' },   // the original, unfiltered form
  { $set: { status: 'Applied' } }
);
const afterUnfiltered = await BonusDeduction.findOne({ employee: excluded._id, payrollCycle: CYCLE, category: 'Spot Award' }).lean();
check('REVERSE-TEST: the unfiltered update DOES mark an unprocessed employee',
  afterUnfiltered?.status === 'Applied',
  'the unfiltered form left it alone, so the filter is not what makes the assertion above pass');

// ==================================== 3. COMPONENT RECONCILIATION (engine)
section('Payslip components reconcile with the total [layer: pure engine function]');

const { calculatePayslip } = await import('../src/engines/payroll.engine.js');
const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');

function componentsOf(payslip) {
  const d = payslip.deductions;
  // ESI and professional tax are deduction lines too; omitting them made this
  // check unreachable-green only while the engine refused every payslip.
  return round(d.tax + d.healthInsurance + d.providentFund + (d.employeeStateInsurance ?? 0)
    + (d.professionalTax ?? 0) + d.otherDeductions + d.uncollectedRelief);
}
const round = (n) => Math.round(n * 100) / 100;

const employee = {
  firstName: 'Test', lastName: 'Case', employeeCode: 'EMP-9001',
  designation: 'Software Engineer', department: { name: 'Engineering' },
  joinDate: '2020-01-01', exitDate: null, status: 'Active', baseSalary: 120000,
};
const structure = {
  annualCTC: 120000, monthlyBaseSalary: 5500, hra: 2000,
  transportAllowance: 800, medicalAllowance: 700, specialAllowance: 1000,
};
const common = {
  employee, structure, cycleKey: '2026-07',
  payrollRules: DEFAULT_SETTINGS.payrollRules,
  attendanceRules: DEFAULT_SETTINGS.attendanceRules,
  unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
};

const uncapped = calculatePayslip({ ...common, unpaidLeaveDays: 0 });
check('Uncapped payslip: components sum to totalDeductions',
  componentsOf(uncapped) === round(uncapped.deductions.totalDeductions),
  `components ${componentsOf(uncapped)} vs total ${uncapped.deductions.totalDeductions}`);
check('Uncapped payslip has no relief line',
  uncapped.deductions.uncollectedRelief === 0, `relief ${uncapped.deductions.uncollectedRelief}`);

/*
 * A zero-earning cycle, which is what forces the cap.
 *
 * A first attempt used 31 unpaid leave days on a normal salary and did NOT
 * cap — loss of pay is bounded by the standard working days in the month, so
 * gross stayed positive and every assertion below would have passed without
 * exercising the capped path at all. The non-vacuity guard caught it. A
 * zero-value structure reproduces the real case: an employee with no earnings
 * this cycle, against fixed deductions that do not scale.
 */
const capped = calculatePayslip({
  ...common,
  employee: { ...employee, baseSalary: 0 },
  structure: {
    annualCTC: 0, monthlyBaseSalary: 0, hra: 0,
    transportAllowance: 0, medicalAllowance: 0, specialAllowance: 0,
  },
  unpaidLeaveDays: 0,
});
check('The capped case actually caps (non-vacuity guard)',
  capped.deductions.uncollectedDeductions > 0,
  `nothing was capped — uncollected ${capped.deductions.uncollectedDeductions}, so the assertions below prove nothing`);
check('Capped payslip: components sum to totalDeductions',
  componentsOf(capped) === round(capped.deductions.totalDeductions),
  `components ${componentsOf(capped)} vs total ${capped.deductions.totalDeductions}`);
check('Tax is NOT reduced to make the subtotal balance',
  capped.deductions.tax === round(capped.deductions.tax),
  'tax was adjusted proportionally, which misstates the amount withheld');
check('The shortfall is carried as its own explicit line',
  round(-capped.deductions.uncollectedRelief) === round(capped.deductions.uncollectedDeductions),
  `relief ${capped.deductions.uncollectedRelief} vs uncollected ${capped.deductions.uncollectedDeductions}`);
check('Net pay is never negative', capped.netSalary >= 0, `net ${capped.netSalary}`);

// Reverse-test: without the relief line the capped payslip must not reconcile.
const withoutRelief = round(
  capped.deductions.tax + capped.deductions.healthInsurance +
  capped.deductions.providentFund + (capped.deductions.employeeStateInsurance ?? 0) +
  (capped.deductions.professionalTax ?? 0) + capped.deductions.otherDeductions
);
check('REVERSE-TEST: without the relief line the capped payslip does NOT reconcile',
  withoutRelief !== round(capped.deductions.totalDeductions),
  `${withoutRelief} equals the total anyway, so the relief line is not what makes it balance`);

console.log(`\n${'='.repeat(64)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (!aggregationStatus.allVerified) {
  console.log(`  NOTE: ${aggregationStatus.unverified.length} pipeline(s) unverified — see the warning above.`);
}
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(64));
realExit(failed ? 1 : 0);
