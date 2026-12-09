/**
 * Differential guard for the batched payroll input collection.
 *
 * The claim: `collectInputsBatch` returns, for every employee, EXACTLY what
 * `collectInputs` returns for that employee alone. Asserted by running both
 * over the same fixture and comparing, rather than by reading the batched one
 * and believing it — batching a per-row query into a grouped one is precisely
 * the change that gives a different answer for the rows with no data, and here
 * those answers decide money.
 *
 * The fixture stub is shared by both implementations, so any way in which it
 * differs from real MongoDB affects them equally and cancels out. What this
 * cannot show is that either matches real MongoDB; `tests/verify-authz.mjs` and the
 * in-memory layer cover that once node_modules exists.
 *
 *     npm test -- verify-payroll-batch
 *
 * Runs in its own process, like the other stub-backed suites.
 */
import { register } from 'node:module';
register(new URL('./stubs/audit/loader-fixture.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';

const db = await import('./stubs/audit/stub-fixture-db.mjs');
const svc = await import('../src/modules/payroll/payroll.service.js');
await import('../src/modules/payroll/payrollRun.js');
const { PROCESS_CHUNK_SIZE } = svc;
/*
 * The granted status is imported, not typed. 'Approved' looks right and is not:
 * the enum is 'Fully Approved', and a hand-written fixture using the wrong
 * value would have made every unpaid-leave assertion pass on zero days —
 * agreeing with a batch implementation that had stopped counting leave at all.
 */
const { LEAVE_FINAL_APPROVED } = await import('../src/models/leave.model.js');

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    const result = await fn();
    if (result === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${result}`); console.log(`  FAIL ${name} — ${result}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const CYCLE = '2026-08';

/*
 * Employees chosen so that every default path is exercised:
 *   E1  everything present
 *   E2  no salary structure, no leave, no overtime, no adjustments, no history
 *   E3  prior payslips in the ESI period AND the financial year
 *   E4  leave spanning a month boundary — only the in-cycle days may count
 *   E5  half-day unpaid leave (one on a weekend), and absences on leave days
 */
const EMPLOYEES = [{ _id: 'E1' }, { _id: 'E2' }, { _id: 'E3' }, { _id: 'E4' }, { _id: 'E5' }];

function loadFixture() {
  db.resetFixtures();
  db.setFixture('SystemSettings', [{
    key: 'SYSTEM',
    leaveRules: { leaveTypes: [{ code: 'LOP', isPaid: false }, { code: 'EL', isPaid: true }] },
    payrollRules: {}, attendanceRules: {},
  }]);
  db.setFixture('SalaryStructure', [
    { employee: 'E1', basicSalary: 50000 },
    { employee: 'E3', basicSalary: 30000 },
    { employee: 'E4', basicSalary: 20000 },
  ]);
  db.setFixture('LeaveRequest', [
    { employee: 'E1', leaveType: 'LOP', status: LEAVE_FINAL_APPROVED, startDate: '2026-08-03', endDate: '2026-08-05' },
    { employee: 'E1', leaveType: 'EL', status: LEAVE_FINAL_APPROVED, startDate: '2026-08-10', endDate: '2026-08-12' },
    // Spans July into August: only the August WORKING days may count (1-2 Aug is a weekend).
    { employee: 'E4', leaveType: 'LOP', status: LEAVE_FINAL_APPROVED, startDate: '2026-07-30', endDate: '2026-08-04' },
    // Half-day unpaid on a Monday counts 0.5; a half-day on a Saturday counts nothing.
    { employee: 'E5', leaveType: 'LOP', status: LEAVE_FINAL_APPROVED, startDate: '2026-08-10', endDate: '2026-08-10', halfDay: 'First Half' },
    { employee: 'E5', leaveType: 'LOP', status: LEAVE_FINAL_APPROVED, startDate: '2026-08-15', endDate: '2026-08-15', halfDay: 'Second Half' },
    { employee: 'E5', leaveType: 'EL', status: LEAVE_FINAL_APPROVED, startDate: '2026-08-11', endDate: '2026-08-11' },
    // Not granted, and entirely outside the cycle: neither may count.
    { employee: 'E5', leaveType: 'LOP', status: 'Pending', startDate: '2026-08-12', endDate: '2026-08-12' },
    { employee: 'E5', leaveType: 'LOP', status: LEAVE_FINAL_APPROVED, startDate: '2026-06-01', endDate: '2026-06-05' },
  ]);
  db.setFixture('OvertimeRequest', [
    { employee: 'E1', status: 'Approved', date: '2026-08-04', hours: 3 },
    { employee: 'E1', status: 'Approved', date: '2026-08-06', hours: 2 },
    { employee: 'E3', status: 'Approved', date: '2026-08-09', hours: 1.5 },
    { employee: 'E1', status: 'Pending', date: '2026-08-11', hours: 99 },
  ]);
  db.setFixture('BonusDeduction', [
    { employee: 'E1', payrollCycle: CYCLE, status: 'Approved', type: 'Bonus', amount: 5000, category: 'Performance' },
    { employee: 'E1', payrollCycle: CYCLE, status: 'Applied', type: 'Deduction', amount: 250, category: 'Canteen' },
    { employee: 'E3', payrollCycle: CYCLE, status: 'Rejected', type: 'Bonus', amount: 900, category: 'X' },
  ]);
  db.setFixture('AttendanceRecord', [
    { employee: 'E1', date: '2026-08-06', status: 'Absent' },
    { employee: 'E1', date: '2026-08-07', status: 'Absent' },
    // Saturday: never chargeable.
    { employee: 'E1', date: '2026-08-08', status: 'Absent' },
    // Covered by the unpaid leave of 3-5 Aug: charged through the leave, not twice.
    { employee: 'E1', date: '2026-08-04', status: 'Absent' },
    { employee: 'E1', date: '2026-08-09', status: 'Present' },
    { employee: 'E3', date: '2026-08-14', status: 'Absent' },
    // Half-day leave leaves half the day chargeable; a paid-leave day none of it.
    { employee: 'E5', date: '2026-08-10', status: 'Absent' },
    { employee: 'E5', date: '2026-08-11', status: 'Absent' },
  ]);
  db.setFixture('PayrollRecord', [
    /* E3: two payslips in the ESI period. The EARLIEST establishes coverage,
     * and the two disagree on purpose — taking the latest would give `false`. */
    { employee: 'E3', cycleKey: '2026-04', calculationBreakdown: { employeeStateInsuranceBasis: { covered: true } }, deductions: { professionalTax: 200 } },
    { employee: 'E3', cycleKey: '2026-07', calculationBreakdown: { employeeStateInsuranceBasis: { covered: false } }, deductions: { professionalTax: 208 } },
    { employee: 'E1', cycleKey: '2026-06', calculationBreakdown: { employeeStateInsuranceBasis: {} }, deductions: { professionalTax: 150 } },
  ]);
}

console.log('Differential: batched vs per-employee');

await check('the fixture actually produces non-default values', async () => {
  // Non-vacuity. If every employee came back with defaults, the comparison
  // below would pass on a batch implementation that returned a constant.
  loadFixture();
  const single = await svc.collectInputs({ _id: 'E1' }, CYCLE);
  const interesting = [
    single.structure !== undefined && single.structure !== null,
    single.unpaidLeaveDays > 0,
    single.unexcusedAbsenceDays > 0,
    single.approvedOvertimeHours > 0,
    single.adjustments.length > 0,
  ];
  return interesting.every(Boolean)
    || `E1 came back mostly empty: ${JSON.stringify(single)}`;
});

await check('every employee gets identical inputs from both implementations', async () => {
  loadFixture();
  const singles = new Map();
  for (const e of EMPLOYEES) singles.set(String(e._id), await svc.collectInputs(e, CYCLE));
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);

  const differences = [];
  for (const e of EMPLOYEES) {
    const k = String(e._id);
    const a = JSON.stringify(singles.get(k));
    const b = JSON.stringify(batched.get(k));
    if (a !== b) differences.push(`${k}: single ${a} vs batched ${b}`);
  }
  return differences.length === 0 || differences.join(' | ');
});

await check('ESI coverage comes from the EARLIEST payslip in the period', async () => {
  /*
   * E3 has two payslips in the period whose `covered` values disagree.
   * Coverage is set on entry to the period and locked, so the earlier one wins;
   * taking the latest reports the current wage position instead and drops
   * someone's coverage mid-period.
   */
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  return batched.get('E3').esiCoveredAtPeriodStart === true
    || `expected true from the 2026-04 payslip, got ${batched.get('E3').esiCoveredAtPeriodStart}`;
});

await check('an employee with no payslip history gets null, not false', async () => {
  /*
   * `null` means "this month's wages decide"; `false` means "known not covered
   * and locked for the period". A Map miss coerced to a boolean would give
   * false and silently drop the employee out of ESI.
   */
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  const value = batched.get('E2').esiCoveredAtPeriodStart;
  return value === null || `expected null, got ${JSON.stringify(value)}`;
});

await check('professional tax paid-to-date is 0, never undefined', async () => {
  // undefined reaching the engine makes the March balancing month collect the
  // full annual band a second time.
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  const value = batched.get('E2').professionalTaxPaidToDate;
  return value === 0 || `expected 0, got ${JSON.stringify(value)}`;
});

await check('professional tax sums every prior payslip in the financial year', async () => {
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  return batched.get('E3').professionalTaxPaidToDate === 408
    || `expected 200 + 208 = 408, got ${batched.get('E3').professionalTaxPaidToDate}`;
});

await check('a missing salary structure is null, exactly as findOne returns it', async () => {
  /*
   * This check originally asserted `undefined`, because that is what the
   * batched implementation happened to produce and what I had written in its
   * comment. `findOne().lean()` returns NULL, so the two implementations
   * disagreed and the check agreed with the wrong one.
   *
   * Pinned to the single implementation's own output rather than to a literal,
   * so the expectation cannot drift away from the authority again.
   */
  loadFixture();
  const single = await svc.collectInputs({ _id: 'E2' }, CYCLE);
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  const value = batched.get('E2').structure;
  if (value !== single.structure) {
    return `batched gave ${JSON.stringify(value)}, collectInputs gives ${JSON.stringify(single.structure)}`;
  }
  // Non-vacuity: both agreeing on `undefined` would mean the reference itself
  // had changed, so the absent value must still be falsy-but-present.
  return value === null || `both agree on ${JSON.stringify(value)}, which is not what findOne returns`;
});

await check('leave spanning a month boundary counts only the in-cycle days', async () => {
  // E4's request runs 30 July to 4 August. 1-2 August is a weekend, so two working days fall in the cycle.
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  return batched.get('E4').unpaidLeaveDays === 2
    || `expected 2 (3 and 4 August), got ${batched.get('E4').unpaidLeaveDays}`;
});

await check('half-day unpaid leave counts 0.5, and nothing on a weekend', async () => {
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  return batched.get('E5').unpaidLeaveDays === 0.5
    || `expected 0.5 (only the Monday half-day), got ${batched.get('E5').unpaidLeaveDays}`;
});

await check('an absence on a leave day is not charged twice', async () => {
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  return batched.get('E5').unexcusedAbsenceDays === 0.5
    || `expected 0.5 (half of the half-day-leave Monday, none of the paid-leave Tuesday), got ${batched.get('E5').unexcusedAbsenceDays}`;
});

await check('paid leave and unapproved overtime are excluded', async () => {
  loadFixture();
  const batched = await svc.collectInputsBatch(EMPLOYEES, CYCLE);
  const e1 = batched.get('E1');
  const problems = [];
  if (e1.unpaidLeaveDays !== 3) problems.push(`unpaid leave ${e1.unpaidLeaveDays}, expected 3 (the EL request must not count)`);
  if (e1.approvedOvertimeHours !== 5) problems.push(`overtime ${e1.approvedOvertimeHours}, expected 5 (the Pending request must not count)`);
  if (e1.unexcusedAbsenceDays !== 2) problems.push(`absences ${e1.unexcusedAbsenceDays}, expected 2 (the Present day, the Saturday and the leave day must not count)`);
  if (e1.adjustments.length !== 2) problems.push(`${e1.adjustments.length} adjustments, expected 2 (the Rejected one must not count)`);
  return problems.length === 0 || problems.join('; ');
});

console.log('\nQuery count');

await check('the batch issues a fixed number of queries regardless of headcount', async () => {
  /*
   * Counted from the source rather than at runtime: the fixture stub does not
   * log, and adding logging to it would be a second thing to keep honest. What
   * matters structurally is that no query sits inside a per-employee loop.
   */
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const start = code.indexOf('export async function collectInputsBatch');
  const body = code.slice(start, code.indexOf('\n}', start));
  const loops = [...body.matchAll(/for\s*\(/g)].length;
  const awaitsInLoops = /for\s*\([^)]*\)\s*\{[^}]*await\s/.test(body);
  if (awaitsInLoops) return 'the batch awaits inside a loop, which is the per-employee pattern it replaces';
  return loops > 0 || 'no folding loops found; the batch may not be grouping at all';
});

await check('generateCycle no longer collects inputs per employee', async () => {
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const start = code.indexOf('async function runGenerateCycle');
  const body = code.slice(start, code.indexOf('\n}\n', start));
  if (/await collectInputs\(/.test(body)) {
    return 'generateCycle still awaits collectInputs per employee';
  }
  return /collectInputsBatch\(/.test(body) || 'generateCycle does not use the batched collector';
});

await check('inputs are collected only for employees that will be computed', async () => {
  // Fetching inputs for a locked or already-Paid payslip is work whose result is
  // discarded, and on a re-run that is most of the cycle.
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  return /collectInputsBatch\(toCompute,/.test(code)
    || 'the batch is handed every employee rather than only those needing computation';
});

console.log('\nIdempotency and concurrency');

await check('a run is claimed before any work happens', async () => {
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const problems = [];
  for (const [fn, op] of [['generateCycle', 'generate'], ['processCycle', 'process']]) {
    const start = code.indexOf(`export async function ${fn}(`);
    if (start === -1) { problems.push(`${fn} missing`); continue; }
    const body = code.slice(start, code.indexOf('\n}', start));
    if (!body.includes(`operation: '${op}'`) || !body.includes('claimRun(')) problems.push(`${fn} does not claim a run`);
    if (!/completeRun\(/.test(body)) problems.push(`${fn} never records completion`);
    if (!/failRun\(/.test(body)) problems.push(`${fn} never releases the claim on failure`);
  }
  return problems.length === 0 || problems.join('; ');
});

await check('the concurrency claim is decided by a unique index, not a read-then-write', async () => {
  /*
   * "Check whether a run exists, then create one" has a window between the two
   * in which a second request does the same — which is the race being closed.
   */
  const model = stripComments(read('src/models/payrollRun.model.js'));
  if (!/unique: true/.test(model)) return 'the run collection has no unique index';
  if (!/partialFilterExpression: \{ status: 'running' \}/.test(model)) {
    return 'the uniqueness is not restricted to running rows, so a completed run would block the next one';
  }
  const claim = stripComments(read('src/modules/payroll/payrollRun.js'));
  /*
   * Scoped to the CATCH BLOCK. Checking the file for `code === 11000` matched
   * the `isDuplicateKey` helper even after the catch was changed to rethrow
   * unconditionally — the helper was still defined, just never called.
   */
  const catchStart = claim.indexOf('} catch (error) {', claim.indexOf('export async function claimRun'));
  if (catchStart === -1) return 'claimRun does not catch the create failure at all';
  const catchBody = claim.slice(catchStart, claim.indexOf('\n}', catchStart));
  if (!/isDuplicateKey\(error\)/.test(catchBody)) {
    return 'the catch does not distinguish a duplicate-key refusal from a real error';
  }
  return /ApiError\.conflict/.test(catchBody)
    || 'a refused claim does not become a 409, so the index refusal would surface as a 500';
});

await check('a completed run replays its stored result instead of re-running', async () => {
  const claim = stripComments(read('src/modules/payroll/payrollRun.js'));
  if (!/PayrollRunReplay/.test(claim)) return 'no replay path exists';
  const svcCode = stripComments(read('src/modules/payroll/payroll.service.js'));
  const caught = [...svcCode.matchAll(/error instanceof PayrollRunReplay/g)].length;
  return caught >= 2
    || `the replay is converted to a result in ${caught} of 2 entry points; uncaught it reaches the error middleware as a 500`;
});

await check('a replayed run is not audited as fresh work', async () => {
  // Recording a replay as a generation puts a second "generated N payslips" row
  // in the trail for work that happened once.
  const controller = stripComments(read('src/modules/payroll/payroll.controller.js'));
  /*
   * Scoped to the generateCycle handler, and BOTH branches are required. A
   * file-wide search for `result.replayed` still matched when the description
   * had been flattened to a constant, because the severity line mentioned it.
   */
  const start = controller.indexOf('export const generateCycle');
  if (start === -1) return 'the generateCycle handler is missing';
  const body = controller.slice(start, controller.indexOf('\n});', start));
  const problems = [];
  if (!/description: result\.replayed/.test(body)) problems.push('the audit description does not branch on a replay');
  if (!/severity: result\.replayed/.test(body)) problems.push('a replay is recorded at the same severity as real work');
  return problems.length === 0 || problems.join('; ');
});

await check('an abandoned run cannot block the cycle forever', async () => {
  const claim = stripComments(read('src/modules/payroll/payrollRun.js'));
  const model = stripComments(read('src/models/payrollRun.model.js'));
  if (!/TAKEOVER_AFTER_MS/.test(model)) return 'no takeover window is defined';
  if (!/startedAt: \{ \$lt: staleBefore \}/.test(claim)) return 'stale running rows are never released';
  // The window must be long enough that a takeover cannot fire mid-run, which
  // would recreate the double-run this exists to prevent.
  const m = /TAKEOVER_AFTER_MS = (\d+) \* 60 \* 1000/.exec(model);
  return (m && Number(m[1]) >= 10)
    || `the takeover window is ${m ? m[1] : '?'} minutes; too short and it fires while the first run is still working`;
});

console.log('\nChunked processing');

await check('processCycle opens one transaction per chunk, measured', async () => {
  /*
   * Counted by running it, not by reading it. The first version of this check
   * asserted that `PROCESS_CHUNK_SIZE` appeared in the function body — a
   * mutation that replaced the chunk stride with the whole list left the
   * constant in the return statement, so the check passed on a single
   * transaction for the entire cycle. Presence is not behaviour.
   */
  const count = 250;
  const records = Array.from({ length: count }, (_, i) => ({
    _id: `P${i}`, employee: `E${i}`, cycleKey: CYCLE, status: 'Pending', isLocked: false,
    auditTrail: { push: () => {} },
    save: async () => {},
  }));
  db.resetFixtures();
  db.setFixture('SystemSettings', [{ key: 'SYSTEM', payrollRules: {}, attendanceRules: {}, leaveRules: { leaveTypes: [] } }]);
  db.setFixture('PayrollRecord', records);
  db.resetTransactions();

  // The run-level statutory gate is not under test here; sign off in memory only.
  const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
  const saved = Object.fromEntries(Object.entries(STATUTORY_BLOCKS).map(([k, b]) => [k, b.confirmed]));
  for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;
  let result;
  try {
    result = await svc.processCycle({ cycle: CYCLE, status: 'Paid', actorName: 'T' });
  } finally {
    for (const [k, v] of Object.entries(saved)) STATUTORY_BLOCKS[k].confirmed = v;
  }
  const expected = Math.ceil(count / PROCESS_CHUNK_SIZE);
  if (db.transactionLog.length !== expected) {
    return `${db.transactionLog.length} transaction(s) for ${count} records at a chunk size of ${PROCESS_CHUNK_SIZE}; expected ${expected}`;
  }
  if (expected < 2) return `the fixture produced only ${expected} chunk(s); the check would pass without chunking`;
  return result.processedCount === count
    || `processed ${result.processedCount} of ${count}`;
});

await check('the chunk size is well inside MongoDB transaction limits', async () => {
  return PROCESS_CHUNK_SIZE > 0 && PROCESS_CHUNK_SIZE <= 500
    || `chunk size ${PROCESS_CHUNK_SIZE} risks the 16MB oplog entry and 60s lifetime limits`;
});

await check('the retried-transaction double-count is handled', async () => {
  /*
   * `withTransaction` RETRIES its callback on a transient error. A counter
   * incremented inside the callback and never reset counts the retried records
   * twice, reporting more payslips processed than exist.
   */
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const start = code.indexOf('async function runProcessCycle');
  const body = code.slice(start, code.indexOf('\n}\n', start));
  if (/processedCount \+= 1;/.test(body)) {
    return 'processedCount is incremented inside the transaction callback; a retry counts records twice';
  }
  return /let inThisAttempt = 0;/.test(body)
    || 'no per-attempt counter; a transaction retry would inflate the reported count';
});

await check('partial progress is reported rather than swallowed', async () => {
  // Chunking gives up cycle-level atomicity. That is only defensible if a
  // failure says how far it got and the operation can be resumed.
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const start = code.indexOf('async function runProcessCycle');
  const body = code.slice(start, code.indexOf('\n}\n', start));
  return /already processed/.test(body) && /Re-run to continue/.test(body)
    || 'a mid-cycle failure does not report how many payslips were already committed';
});

await check('a resumed run skips what is already locked', async () => {
  const code = stripComments(read('src/modules/payroll/payroll.service.js'));
  const start = code.indexOf('async function runProcessCycle');
  const body = code.slice(start, code.indexOf('\n}\n', start));
  return /records\.filter\(\(record\) => !record\.isLocked\)/.test(body)
    || 'locked records are not excluded, so a resumed run would re-process them';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
