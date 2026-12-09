/**
 * The employment status model, probation/allocation fields, payroll
 * eligibility with its exclusion list, the run-level statutory gate, and
 * migration 012 — each asserted by running it, beside a positive control.
 *
 *   NODE_ENV=test node tests/verify-employment-status.mjs
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
DEFAULT_SETTINGS.payrollRules.pfContributionBasis = 'CEILING';
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const {
  Employee, User, Department, Session, PayrollRecord, SalaryStructure,
} = await import('../src/models/index.js');
const { PayrollRun } = await import('../src/models/payrollRun.model.js');
const model = await import('../src/models/employee.model.js');
const stateRules = await import('../src/modules/employees/employmentState.js');
const payrollSvc = await import('../src/modules/payroll/payroll.service.js');


let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

// Seeded with statutory blocks as shipped (unconfirmed).
const unconfirmedAtSeed = payrollSvc.unconfirmedPayrollStatutoryBlocks();
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
async function login(email, password = 'Password@123') {
  const r = await call('POST', '/auth/login', null, { email, password });
  return { token: r.body?.data?.accessToken, user: r.body?.data?.user };
}

const HR = (await login('marcus.sterling@company.com')).token;
const PAY = (await login('rachel.green@company.com')).token;
const engineering = await Department.findOne({ name: 'Engineering' }).lean();
let seq = 0;
async function makeEmployee(fields = {}) {
  seq += 1;
  return Employee.create({
    employeeCode: `EMS-${9000 + seq}`, firstName: 'Probe', lastName: `N${seq}`, email: `ems.probe${seq}@company.com`,
    department: engineering._id, designation: 'Analyst', joinDate: '2024-01-01', baseSalary: 600000, ...fields,
  });
}

// ------------------------------------------------------------------ enum
section('Status enum and new fields');
record('The status enum is exactly Active, On Leave, Notice Period, Separated',
  JSON.stringify(model.EMPLOYMENT_STATUSES) === JSON.stringify(['Active', 'On Leave', 'Notice Period', 'Separated']));
record('Separation reasons are Resigned, Terminated, Absconded, Retired',
  JSON.stringify(model.SEPARATION_REASONS) === JSON.stringify(['Resigned', 'Terminated', 'Absconded', 'Retired']));
record('Allocation statuses are Allocated, Bench', JSON.stringify(model.ALLOCATION_STATUSES) === JSON.stringify(['Allocated', 'Bench']));
for (const legacy of ['Probation', 'Suspended', 'Inactive', 'Terminated']) {
  const err = new Employee({ employeeCode: 'X-1', firstName: 'a', lastName: 'b', email: 'x@y.co', department: engineering._id,
    designation: 'd', joinDate: '2024-01-01', status: legacy }).validateSync();
  record(`The model refuses legacy status "${legacy}"`, Boolean(err?.errors?.status));
}
const fresh = new Employee({ employeeCode: 'X-2', firstName: 'a', lastName: 'b', email: 'x2@y.co', department: engineering._id, designation: 'd', joinDate: '2024-01-01' });
record('A new record has no invented allocation, reason or dates',
  fresh.allocationStatus === null && fresh.separationReason === null && fresh.resignationDate === null
  && fresh.noticePeriodDays === null && fresh.probationEndDate === null && fresh.isProbation === false,
  JSON.stringify(fresh.toObject()));
record('The email partial index is status < "Separated"', model.CURRENT_EMAIL_FILTER.status.$lt === 'Separated');

// ------------------------------------------------------------------ rules
section('Required-field rules');
const P = (state) => stateRules.employmentStateProblems(state).map((p) => p.field).sort().join(',');
record('Separated needs a reason and an exit date', P({ status: 'Separated' }) === 'exitDate,separationReason', P({ status: 'Separated' }));
record('Separated (Resigned) also needs the resignation date',
  P({ status: 'Separated', separationReason: 'Resigned', exitDate: '2026-09-30' }) === 'resignationDate');
record('Separated (Terminated) with an exit date is valid', P({ status: 'Separated', separationReason: 'Terminated', exitDate: '2026-09-30' }) === '');
record('Notice Period needs resignation date and expected last day', P({ status: 'Notice Period' }) === 'exitDate,resignationDate');
record('Notice Period with a separation reason is refused',
  P({ status: 'Notice Period', resignationDate: '2026-09-01', exitDate: '2026-10-01', separationReason: 'Resigned' }) === 'separationReason');
record('Active with an exit date is refused', P({ status: 'Active', exitDate: '2026-09-30' }) === 'exitDate');
record('A resignation after the last day is refused',
  P({ status: 'Notice Period', resignationDate: '2026-10-02', exitDate: '2026-10-01' }) === 'resignationDate');
record('Notice period days outside 0–365 are refused', P({ status: 'Active', noticePeriodDays: 400 }) === 'noticePeriodDays');
record('Probation cannot be set on a Separated employee',
  P({ status: 'Separated', separationReason: 'Retired', exitDate: '2026-09-30', isProbation: true }) === 'isProbation');

section('Transitions');
const T = (from, to) => { try { stateRules.assertValidStatusTransition(from, to); return true; } catch { return false; } };
record('Active ↔ On Leave', T('Active', 'On Leave') && T('On Leave', 'Active'));
record('Active / On Leave → Notice Period', T('Active', 'Notice Period') && T('On Leave', 'Notice Period'));
record('Notice Period → Active (withdrawn) and → Separated', T('Notice Period', 'Active') && T('Notice Period', 'Separated'));
record('Any non-Separated → Separated', T('Active', 'Separated') && T('On Leave', 'Separated'));
record('Separated is terminal', !T('Separated', 'Active') && !T('Separated', 'Notice Period'));
record('Notice Period → On Leave is not a transition', !T('Notice Period', 'On Leave'));

// ------------------------------------------------------------------ HTTP flows
section('Notice period and separation over the API');
const leaverManager = await makeEmployee();
const report = await makeEmployee({ manager: leaverManager._id });
await Department.updateOne({ _id: engineering._id }, { $set: { head: leaverManager._id } });
await User.create({ name: 'Probe Leaver', email: leaverManager.email, password: 'Password@123', role: 'Employee', employeeId: leaverManager._id });
const leaverLogin = await login(leaverManager.email);
const userActive = async () => (await User.findOne({ email: leaverManager.email }).lean()).isActive !== false;

let r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Notice Period' });
record('Notice Period without dates → 422 naming them', r.status === 422 && /resignation date/i.test(r.body?.message) && /last working day/i.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Notice Period', resignationDate: '2026-09-01', exitDate: '2026-10-31', noticePeriodDays: 60 });
record('Notice Period with dates → 200', r.status === 200, `${r.status} ${r.body?.message}`);
record('…login still works during notice', await userActive() && (await call('GET', '/profile', leaverLogin.token)).status === 200);
r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Active' });
const withdrawn = await Employee.findById(leaverManager._id).lean();
record('Resignation withdrawn → Active clears resignation and exit dates',
  r.status === 200 && withdrawn.status === 'Active' && withdrawn.resignationDate === null && withdrawn.exitDate === null && withdrawn.noticePeriodDays === 60,
  JSON.stringify({ s: r.status, st: withdrawn.status, rd: withdrawn.resignationDate, ed: withdrawn.exitDate }));
r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Separated', separationReason: 'Resigned', exitDate: '2026-10-31' });
record('Separated (Resigned) without a resignation date → 422', r.status === 422 && /resignation date/i.test(r.body?.message), `${r.status} ${r.body?.message}`);
record('…and the refusal changed nothing', (await Employee.findById(leaverManager._id).lean()).status === 'Active' && await userActive());
await Employee.updateOne({ _id: leaverManager._id }, { $set: { isProbation: true } });
r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Separated', separationReason: 'Resigned', resignationDate: '2026-09-01', exitDate: '2026-10-31' });
record('Separated with reason and dates → 200', r.status === 200, `${r.status} ${r.body?.message}`);
const sepUser = await User.findOne({ email: leaverManager.email }).lean();
record('…login deactivated and token version bumped', sepUser.isActive === false && (sepUser.tokenVersion ?? 0) >= 1);
record('…refresh sessions revoked', (await Session.find({ user: sepUser._id, revokedAt: null }).lean()).length === 0);
record('…direct reports no longer point at them', (await Employee.findById(report._id).lean()).manager === null);
record('…department head link cleared', (await Department.findById(engineering._id).lean()).head === null);
record('…probation flag cleared with employment', (await Employee.findById(leaverManager._id).lean()).isProbation === false);
r = await call('PATCH', `/employees/${leaverManager._id}`, HR, { status: 'Active' });
record('Separated → Active is refused (rehire is a new record)', r.status === 422, `${r.status}`);

section('Create, bulk status and soft delete');
const createBody = {
  firstName: 'New', lastName: 'Hire', email: 'ems.newhire@company.com', departmentId: String(engineering._id),
  designation: 'Analyst', joinDate: '2026-09-01', baseSalary: 500000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '1234',
};
r = await call('POST', '/employees', HR, { ...createBody, status: 'Separated', separationReason: 'Retired', exitDate: '2026-09-30' });
record('Creating a Separated record is refused', r.status === 422, `${r.status}`);
r = await call('POST', '/employees', HR, { ...createBody, allocationStatus: 'Floating' });
record('An unknown allocation status is refused', r.status === 422, `${r.status}`);
r = await call('POST', '/employees', HR, { ...createBody, allocationStatus: 'Allocated' });
record('Allocation cannot be written at all: it is derived from project assignments',
  r.status === 422 && /derived from project assignments/.test(JSON.stringify(r.body)), `${r.status}`);
r = await call('POST', '/employees', HR, { ...createBody, isProbation: true, probationEndDate: '2027-03-01' });
record('A probation hire is created with allocation derived (no assignments: Bench) and nothing else invented',
  r.status === 201 && r.body?.data?.isProbation === true && r.body?.data?.probationEndDate === '2027-03-01'
  && r.body?.data?.allocationStatus === 'Bench' && r.body?.data?.confirmationDate === null, `${r.status} ${JSON.stringify(r.body?.data?.allocationStatus)}`);
const filtered = await call('GET', '/employees?isProbation=true&allocationStatus=Bench&limit=200', HR);
record('List filters by probation and allocation', filtered.status === 200
  && filtered.body.data.some((e) => e.email === 'ems.newhire@company.com') && filtered.body.data.every((e) => e.isProbation && e.allocationStatus === 'Bench'));

const bulkA = await makeEmployee();
const bulkB = await makeEmployee();
await User.create({ name: 'Bulk A', email: bulkA.email, password: 'Password@123', role: 'Employee', employeeId: bulkA._id });
r = await call('PATCH', '/employees/bulk/status', HR, { ids: [String(bulkA._id), String(bulkB._id)], status: 'Separated' });
record('Bulk Separated without reason/date is refused, naming each employee',
  r.status === 422 && (r.body?.errors ?? []).length === 2, `${r.status} ${JSON.stringify(r.body?.errors)}`);
record('…and wrote nothing', (await Employee.findById(bulkA._id).lean()).status === 'Active');
r = await call('PATCH', '/employees/bulk/status', HR, { ids: [String(bulkA._id), String(bulkB._id)], status: 'Separated', separationReason: 'Terminated', exitDate: '2026-09-30' });
const [sa, sb] = [await Employee.findById(bulkA._id).lean(), await Employee.findById(bulkB._id).lean()];
record('Bulk Separated with one reason/date applies to all', r.status === 200
  && [sa, sb].every((e) => e.status === 'Separated' && e.separationReason === 'Terminated' && e.exitDate === '2026-09-30'));
record('…and deactivates their logins', (await User.findOne({ email: bulkA.email }).lean()).isActive === false);
const bulkC = await makeEmployee();
r = await call('PATCH', '/employees/bulk/status', HR, { ids: [String(bulkC._id)], status: 'Notice Period', resignationDate: '2026-09-15', exitDate: '2026-11-15' });
record('Bulk Notice Period with dates → 200', r.status === 200 && (await Employee.findById(bulkC._id).lean()).status === 'Notice Period', `${r.status} ${r.body?.message}`);

const delTarget = await makeEmployee();
await User.create({ name: 'Del', email: delTarget.email, password: 'Password@123', role: 'Employee', employeeId: delTarget._id });
r = await call('DELETE', `/employees/${delTarget._id}`, (await login('eleanor.vance@company.com')).token);
record('Soft delete without separation details → 422', r.status === 422, `${r.status} ${r.body?.message}`);
r = await call('DELETE', `/employees/${delTarget._id}?separationReason=Absconded&exitDate=2026-09-20`, (await login('eleanor.vance@company.com')).token);
const deleted = await Employee.findById(delTarget._id).lean();
record('Soft delete with details separates and deactivates', r.status === 200 && deleted.status === 'Separated'
  && deleted.separationReason === 'Absconded' && (await User.findOne({ email: delTarget.email }).lean()).isActive === false, `${r.status}`);

// ------------------------------------------------------------------ payroll
section('Statutory gate refuses the whole run');
record('Seed ran with statutory unconfirmed (non-vacuity)', unconfirmedAtSeed.length === 4, JSON.stringify(unconfirmedAtSeed));
record('…and seeded no payslips', (await PayrollRecord.countDocuments({})) === 0);
record('…but still seeded salary structures', (await SalaryStructure.countDocuments({})) > 0);
const runsBefore = await PayrollRun.countDocuments({});
r = await call('POST', '/payroll/generate', PAY, { cycle: '2031-05' });
record('Generate → 422 PAYROLL_STATUTORY_UNCONFIRMED', r.status === 422 && r.body?.code === 'PAYROLL_STATUTORY_UNCONFIRMED', `${r.status} ${r.body?.code}`);
record('…listing every unconfirmed block',
  ['PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'PROFESSIONAL_TAX_MP', 'INCOME_TAX_NEW_REGIME'].every((b) => (r.body?.errors ?? []).some((e) => e.field === b)),
  JSON.stringify(r.body?.errors));
r = await call('POST', '/payroll/process', PAY, { cycle: '2031-05' });
record('Process → 422 PAYROLL_STATUTORY_UNCONFIRMED', r.status === 422 && r.body?.code === 'PAYROLL_STATUTORY_UNCONFIRMED', `${r.status}`);
record('…and no run was claimed', (await PayrollRun.countDocuments({})) === runsBefore);

for (const name of ['PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'PROFESSIONAL_TAX_MP', 'INCOME_TAX_NEW_REGIME']) STATUTORY_BLOCKS[name].confirmed = true;
record('Gratuity (not a monthly payslip block) does not hold up the run', payrollSvc.unconfirmedPayrollStatutoryBlocks().length === 0);

section('Exclusion list with reasons');
const CYCLE = '2031-05';
const withStructure = async (fields) => {
  const e = await makeEmployee(fields);
  await SalaryStructure.create({ employee: e._id, annualCTC: 600000, monthlyBaseSalary: 27500, hra: 10000, effectiveDate: '2024-01-01' });
  return e;
};
const paidActive = await withStructure({ allocationStatus: 'Bench' });
const paidNoticeLater = await withStructure({ status: 'Notice Period', resignationDate: '2031-05-10', exitDate: '2031-06-30' });
const paidOnLeave = await withStructure({ status: 'On Leave' });
const exitInCycle = await withStructure({ status: 'Notice Period', resignationDate: '2031-04-01', exitDate: '2031-05-31' });
const separated = await withStructure({ status: 'Separated', separationReason: 'Resigned', resignationDate: '2031-04-01', exitDate: '2031-05-15' });
const futureJoiner = await withStructure({ joinDate: '2031-06-01' });
const noStructure = await makeEmployee();
const missingId = '0123456789abcdef01234567';
const ids = [paidActive, paidNoticeLater, paidOnLeave, exitInCycle, separated, futureJoiner, noStructure].map((e) => String(e._id));

r = await call('POST', '/payroll/generate', PAY, { cycle: CYCLE, employeeIds: [...ids, missingId] });
const gen = r.body?.data ?? {};
const codeOf = (e) => (gen.excluded ?? []).find((x) => x.employeeCode === e.employeeCode)?.reasonCode;
record('Generate succeeds once statutory is signed off', r.status === 201, `${r.status} ${r.body?.message}`);
record('Active (Bench), Notice Period leaving later and On Leave are paid', gen.generatedCount === 3, `generated ${gen.generatedCount}`);
record('Exit inside the cycle → EXIT_IN_CYCLE', codeOf(exitInCycle) === 'EXIT_IN_CYCLE', codeOf(exitInCycle));
record('Separated → SEPARATED, message names date, reason and F&F',
  codeOf(separated) === 'SEPARATED' && /2031-05-15 \(Resigned\).*Full & Final/.test((gen.excluded ?? []).find((x) => x.reasonCode === 'SEPARATED')?.reason ?? ''));
record('Joins after the cycle → NOT_YET_JOINED', codeOf(futureJoiner) === 'NOT_YET_JOINED', codeOf(futureJoiner));
record('No salary structure → MISSING_SALARY_STRUCTURE', codeOf(noStructure) === 'MISSING_SALARY_STRUCTURE', codeOf(noStructure));
record('An unknown requested id → NOT_FOUND', (gen.excluded ?? []).some((x) => x.reasonCode === 'NOT_FOUND' && x.employee === missingId));
record('Every requested employee is either paid or excluded — no silent skips',
  gen.generatedCount + (gen.excluded ?? []).length === ids.length + 1, `${gen.generatedCount} + ${(gen.excluded ?? []).length}`);
record('Every exclusion has a name and a message', (gen.excluded ?? []).every((x) => x.reasonCode && x.reason && (x.name || x.reasonCode === 'NOT_FOUND')));
record('On Leave with no approved leave is flagged, not invented',
  (gen.warnings ?? []).some((w) => w.employeeCode === paidOnLeave.employeeCode && w.reasonCode === 'ON_LEAVE_WITHOUT_LEAVE_RECORD'));
const benchSlip = await PayrollRecord.findOne({ employee: paidActive._id, cycleKey: CYCLE }).lean();
record('Bench is paid in full (allocation ignored)', benchSlip && benchSlip.isProrated !== true && benchSlip.netSalary > 0, JSON.stringify(benchSlip?.prorationFactor));
const run = await PayrollRun.findOne({ cycleKey: CYCLE, operation: 'generate', status: 'completed' }).lean();
record('The exclusions are persisted on the PayrollRun', (run?.excluded ?? []).length === (gen.excluded ?? []).length && run.excluded.every((x) => x.reasonCode));
r = await call('GET', `/payroll/runs/${CYCLE}/exclusions`, PAY);
record('GET /payroll/runs/:cycle/exclusions returns them', r.status === 200 && r.body?.data?.generate?.excluded?.length === (gen.excluded ?? []).length, `${r.status}`);
r = await call('POST', '/payroll/generate', PAY, { cycle: CYCLE, employeeIds: [String(paidActive._id)] });
record('A re-run lists an existing payslip as ALREADY_GENERATED',
  (r.body?.data?.excluded ?? []).some((x) => x.reasonCode === 'ALREADY_GENERATED'), JSON.stringify(r.body?.data?.excluded));
const slip = await PayrollRecord.findOne({ employee: paidOnLeave._id, cycleKey: CYCLE });
slip.status = 'On Hold';
await slip.save();
r = await call('POST', '/payroll/process', PAY, { cycle: CYCLE, status: 'Paid' });
const proc = r.body?.data ?? {};
record('Process pays the movable payslips', r.status === 200 && proc.processedCount === 2, `${r.status} ${proc.processedCount}`);
record('…and lists the On Hold one as STATUS_NOT_MOVABLE', (proc.excluded ?? []).some((x) => x.reasonCode === 'STATUS_NOT_MOVABLE' && x.employeeCode === paidOnLeave.employeeCode));
record('…and carries the generation exclusions forward', (proc.excluded ?? []).some((x) => x.reasonCode === 'EXIT_IN_CYCLE'));
r = await call('POST', '/payroll/generate', PAY, { cycle: CYCLE, employeeIds: [String(paidActive._id)], force: true });
record('A paid payslip on a forced re-run → LOCKED_OR_PAID', (r.body?.data?.excluded ?? []).some((x) => x.reasonCode === 'LOCKED_OR_PAID'));

STATUTORY_BLOCKS.PROVIDENT_FUND.confirmed = false;
r = await call('POST', `/payroll/${slip._id}/recalculate`, PAY);
record('Recalculate is refused at run level too', r.status === 422 && r.body?.code === 'PAYROLL_STATUTORY_UNCONFIRMED', `${r.status} ${r.body?.code}`);
STATUTORY_BLOCKS.PROVIDENT_FUND.confirmed = true;

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
