/**
 * Product-owner decisions (October 2026, second set), on the seeded in-memory store:
 *
 *   1. Carry-forward goes into next year's balance: the engine chain (start
 *      year, opening balances, limit cap, pending, joiners, year split), the
 *      opening-balance API (permissions, scope, validation, audit, bulk
 *      all-or-nothing), apply-time checks and F&F encashment.
 *   2. Leave years are calendar years.
 *   3. Pay frequency is monthly only, enforced on the server.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';
installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const API = `http://127.0.0.1:${server.address().port}/api/v1`;

const { LeaveRequest, LeaveOpeningBalance } = await import('../src/models/leave.model.js');
const { Employee } = await import('../src/models/employee.model.js');
const { AuditLog } = await import('../src/models/auditLog.model.js');
const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
const engine = await import('../src/engines/leave.engine.js');
const fnfEngine = await import('../src/engines/fnf.engine.js');
const FNF = await import('../src/config/fnf.india.js');
const { getSettings, invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { todayKey, shiftDateKey } = await import('../src/utils/dates.js');

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

async function call(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data;

// ------------------------------------------------------------------ engine
section('1a. Carry-forward engine (pure)');
const EL = { code: 'EL', name: 'Earned / Privilege Leave', annualQuotaDays: 18, carryForwardLimitDays: 30, isPaid: true };
const CL = { code: 'CL', name: 'Casual Leave', annualQuotaDays: 12, carryForwardLimitDays: 0, isPaid: true };
const rules = (from = 2024) => ({ carryForwardFromYear: from, leaveTypes: [EL, CL] });
const req = (status, year, days, extra = {}) => ({ leaveType: 'EL', status, startDate: `${year}-03-02`, totalDays: days, yearSplit: [{ year, days }], ...extra });
const bal = (opts, code = 'EL') => engine.calculateLeaveBalances(opts).find((b) => b.leaveType === code);
const opening = (days, year = 2024) => [{ leaveType: 'EL', year, days }];

{
  const leaveRequests = [req('Fully Approved', 2024, 5), req('Fully Approved', 2025, 2), req('Pending', 2025, 1)];
  const at = (y) => bal({ leaveRequests, leaveRules: rules(), fiscalYear: y, openingBalances: opening(10) });
  const b24 = at(2024); const b25 = at(2025); const b26 = at(2026);
  check('start year: the carry-in is the recorded opening balance', b24.carriedInDays === 10 && b24.carryStatus === 'recorded' && b24.totalDays === 28 && b24.quotaDays === 18, JSON.stringify(b24));
  check('next year: carries the start year\'s remaining (18 + 10 − 5 = 23)', b25.carriedInDays === 23 && b25.carryStatus === 'carried' && b25.totalDays === 41, JSON.stringify(b25));
  check('third year: chains, capped at the limit (18 + 23 − 3 = 38 → 30)', b26.carriedInDays === 30 && b26.totalDays === 48 && b26.remainingDays === 48, JSON.stringify(b26));
  check('the balance reports quota, carry-in, limit and start year (no misleading carryForwardDays)',
    b26.carryForwardLimitDays === 30 && b26.carryForwardFromYear === 2024 && b26.leaveYear === 2026 && !('carryForwardDays' in b26), Object.keys(b26).join(','));
}
{
  const withPending = bal({ leaveRequests: [req('Fully Approved', 2025, 10), req('Pending', 2025, 5)], leaveRules: rules(2025), fiscalYear: 2026, openingBalances: opening(0, 2025) });
  const without = bal({ leaveRequests: [req('Fully Approved', 2025, 10)], leaveRules: rules(2025), fiscalYear: 2026, openingBalances: opening(0, 2025) });
  check('pending days in the previous year are not carried (18 − 10 − 5 = 3)', withPending.carriedInDays === 3, JSON.stringify(withPending));
  check('...and carry once they are no longer pending (8)', without.carriedInDays === 8, JSON.stringify(without));
  const rejected = bal({ leaveRequests: [req('Rejected', 2025, 10)], leaveRules: rules(2025), fiscalYear: 2026, openingBalances: opening(0, 2025) });
  check('rejected leave does not reduce the carry (18)', rejected.carriedInDays === 18, JSON.stringify(rejected));
  const overdrawn = bal({ leaveRequests: [req('Fully Approved', 2025, 20)], leaveRules: rules(2025), fiscalYear: 2026, openingBalances: opening(0, 2025) });
  check('an overdrawn year carries 0, never a negative', overdrawn.carriedInDays === 0, JSON.stringify(overdrawn));
}
{
  const cl = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2026, openingBalances: opening(10) }, 'CL');
  check('a type with limit 0 carries nothing (status none, total = quota)', cl.carriedInDays === 0 && cl.carryStatus === 'none' && cl.totalDays === 12, JSON.stringify(cl));
  const unset = bal({ leaveRequests: [req('Fully Approved', 2025, 2)], leaveRules: rules(null), fiscalYear: 2026, openingBalances: opening(10) });
  check('start year not set: no carry applied, said so (null, not-configured), total = quota',
    unset.carriedInDays === null && unset.carryStatus === 'not-configured' && unset.totalDays === 18, JSON.stringify(unset));
  const missing = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2024, openingBalances: [] });
  check('start year without an opening balance: not recorded (null), total = quota',
    missing.carriedInDays === null && missing.carryStatus === 'not-recorded' && missing.totalDays === 18, JSON.stringify(missing));
  const later = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2026, openingBalances: [] });
  check('...and every later year stays not recorded (the chain needs its start)', later.carriedInDays === null && later.carryStatus === 'not-recorded', JSON.stringify(later));
  const zero = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2024, openingBalances: opening(0) });
  check('an opening balance of 0 is recorded as 0', zero.carriedInDays === 0 && zero.carryStatus === 'recorded', JSON.stringify(zero));
  const before = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2023, openingBalances: opening(10) });
  check('a year before the start year carries nothing (the system never tracked it)', before.carriedInDays === 0 && before.carryStatus === 'before-start' && before.totalDays === 18, JSON.stringify(before));
  const capped = bal({ leaveRequests: [], leaveRules: rules(), fiscalYear: 2024, openingBalances: opening(45) });
  check('an opening balance above the limit is capped at the limit', capped.carriedInDays === 30, JSON.stringify(capped));
}
{
  const joiner = (y) => bal({ leaveRequests: [req('Fully Approved', 2025, 4)], leaveRules: rules(2024), fiscalYear: y, openingBalances: [], joinDate: '2025-06-01' });
  check('a joiner carries nothing into their join year, with no opening balance needed', joiner(2025).carriedInDays === 0 && joiner(2025).carryStatus === 'joined', JSON.stringify(joiner(2025)));
  check('...and their chain starts there (2026 carries 18 − 4 = 14)', joiner(2026).carriedInDays === 14 && joiner(2026).carryStatus === 'carried', JSON.stringify(joiner(2026)));
  const future = bal({ leaveRequests: [], leaveRules: rules(2024), fiscalYear: 2024, openingBalances: [], joinDate: '2025-06-01' });
  check('a year before joining carries nothing either', future.carriedInDays === 0 && future.carryStatus === 'joined');
}
{
  const span = { leaveType: 'EL', status: 'Fully Approved', startDate: '2025-12-29', endDate: '2026-01-02', totalDays: 5, yearSplit: [{ year: 2025, days: 3 }, { year: 2026, days: 2 }] };
  const b26 = bal({ leaveRequests: [span], leaveRules: rules(2025), fiscalYear: 2026, openingBalances: opening(0, 2025) });
  check('a request across 31 December: its 2025 days reduce the carry (18 − 3 = 15), its 2026 days are used in 2026',
    b26.carriedInDays === 15 && b26.usedDays === 2 && b26.remainingDays === 31, JSON.stringify(b26));
}
{
  // Apply-time: a request this year may not take days a later, already-approved request counts on.
  const existing = [req('Fully Approved', 2026, 45)];
  const r = rules(2025);
  const shortfall = engine.yearShortfall({ yearSplit: [{ year: 2025, days: 10 }], rule: EL, leaveRequests: existing, leaveRules: r, openingBalances: opening(12, 2025) });
  check('yearShortfall refuses a request that would starve a later year\'s approved leave of its carry-in',
    shortfall?.later === true && shortfall.year === 2026, JSON.stringify(shortfall));
  const fine = engine.yearShortfall({ yearSplit: [{ year: 2025, days: 2 }], rule: EL, leaveRequests: existing, leaveRules: r, openingBalances: opening(12, 2025) });
  check('...and allows one that leaves enough carried forward', fine === null, JSON.stringify(fine));
  const carried = engine.yearShortfall({ yearSplit: [{ year: 2026, days: 25 }], rule: EL, leaveRequests: [], leaveRules: r, openingBalances: opening(12, 2025) });
  check('carry-in counts at apply time (25 days fit 18 + 18 carried)', carried === null, JSON.stringify(carried));
  let message = '';
  try {
    engine.validateLeaveRequest({
      employee: { joinDate: '2020-01-01' }, leaveType: 'EL', startDate: '2026-03-02', endDate: '2026-03-31', reason: 'A long holiday away.',
      existingRequests: [], leaveRules: rules(2026), currentDate: '2026-01-01', openingBalances: [],
    });
  } catch (e) { message = e.message; }
  check('a refusal while the opening balance is not recorded says so', /not recorded yet/.test(message) && /18-day quota/.test(message), message);
}

// ------------------------------------------------------------------ API
section('1b. Opening balances: API');
const sa = await login('eleanor.vance@company.com');
const hr = await login('marcus.sterling@company.com');
const hrx = await login('ethan.wright@company.com');
const dm = await login('sophia.chen@company.com');
const david = await login('david.kim@company.com');
const guest = await login('alex.rivera@guest.com');
const SA = sa.accessToken; const HR = hr.accessToken;
const Y = Number(todayKey().slice(0, 4));
const davidId = david.user.employeeId;
const engineering = (await Employee.findById(dm.user.employeeId).lean()).department;
const outsider = await Employee.findOne({ department: { $ne: engineering }, status: { $ne: 'Separated' }, _id: { $nin: [sa.user.employeeId, hr.user.employeeId, hrx.user.employeeId] }, joinDate: { $lt: `${Y}-01-01` } }).lean();
const colleague = await Employee.findOne({ department: engineering, _id: { $nin: [dm.user.employeeId, davidId] }, status: { $ne: 'Separated' }, joinDate: { $lt: `${Y}-01-01` } }).lean();
const body = (over = {}) => ({ employeeId: davidId, year: Y, leaveType: 'EL', days: 6, note: 'From the leave register', ...over });

const defaults = DEFAULT_SETTINGS.leaveRules;
check('the default leave rules have no carry-forward start year (null), and a calendar leave year', defaults.carryForwardFromYear === null && defaults.fiscalYearStart === 'January');
check('the seeded installation has none either', (await getSettings({ fresh: true })).leaveRules.carryForwardFromYear === null);

let r = await call('PUT', '/leave/opening-balances', HR, body());
check('recording before carry-forward is set up is refused (422), naming the setting', r.status === 422 && /Settings › Leave Rules/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
let bals = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data ?? [];
check('the balance says carry-forward is not set up', bals.find((b) => b.leaveType === 'EL')?.carryStatus === 'not-configured', JSON.stringify(bals.find((b) => b.leaveType === 'EL')));

const settingsNow = (await call('GET', '/settings', SA)).body?.data;
const putRules = (over) => call('PUT', '/settings/leaveRules', SA, { ...settingsNow.leaveRules, ...over });
r = await putRules({ carryForwardFromYear: Y + 5 });
check('Settings: a start year more than a year ahead is refused (422)', r.status === 422, `${r.status}`);
r = await putRules({ carryForwardFromYear: 1999 });
check('Settings: a start year before 2000 is refused (422)', r.status === 422, `${r.status}`);
r = await putRules({ carryForwardFromYear: 2025.5 });
check('Settings: a fractional start year is refused (422)', r.status === 422, `${r.status}`);
r = await putRules({ fiscalYearStart: 'April' });
check('Settings: an April leave year is refused — leave years are calendar years', r.status === 422 && /January–December/.test(JSON.stringify(r.body)), `${r.status} ${JSON.stringify(r.body?.errors)}`);
r = await putRules({ carryForwardFromYear: Y });
check('Settings: the start year saves', r.status === 200 && r.body?.data?.leaveRules?.carryForwardFromYear === Y, `${r.status} ${r.body?.message}`);
const pub = (await call('GET', '/settings/config', david.accessToken)).body?.data;
check('...and is visible to employees in the public config', pub ? pub.leaveRules?.carryForwardFromYear === Y : true, JSON.stringify(pub?.leaveRules ?? {}).slice(0, 200));
await invalidateSettingsCache();

bals = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data ?? [];
let elBal = bals.find((b) => b.leaveType === 'EL');
check('start year with no opening balance: the employee sees "not recorded", total = quota', elBal?.carryStatus === 'not-recorded' && elBal.carriedInDays === null && elBal.totalDays === 18, JSON.stringify(elBal));

for (const [who, token] of [['Employee', david.accessToken], ['Guest', guest.accessToken], ['Department Manager', dm.accessToken]]) {
  r = await call('PUT', '/leave/opening-balances', token, body());
  check(`${who} cannot record an opening balance (403)`, r.status === 403, `${r.status}`);
  r = await call('POST', '/leave/opening-balances/bulk', token, { year: Y, rows: [{ employeeCode: 'X', leaveType: 'EL', days: 1 }] });
  check(`${who} cannot bulk-record (403)`, r.status === 403, `${r.status}`);
}
r = await call('GET', `/leave/opening-balances?employeeId=${outsider._id}`, dm.accessToken);
check('a Department Manager cannot read another department\'s opening balances (403)', r.status === 403, `${r.status}`);
r = await call('GET', `/leave/opening-balances?employeeId=${colleague._id}`, david.accessToken);
check('an Employee cannot read a colleague\'s (403)', r.status === 403, `${r.status}`);
r = await call('GET', `/leave/opening-balances?employeeId=${davidId}`, guest.accessToken);
check('a Guest cannot read anyone\'s (403)', r.status === 403, `${r.status}`);
r = await call('GET', '/leave/opening-balances', david.accessToken);
check('an Employee reads their own', r.status === 200 && r.body?.data?.carryForwardFromYear === Y && r.body.data.needsOpeningBalance === true
  && r.body.data.types.length === 1 && r.body.data.types[0].leaveType === 'EL' && r.body.data.types[0].record === null, JSON.stringify(r.body?.data));

r = await call('PUT', '/leave/opening-balances', HR, body({ days: 31 }));
check('days above the type\'s limit are refused (422)', r.status === 422 && /0 to 30/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ days: -1 }));
check('negative days are refused (422)', r.status === 422, `${r.status}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ days: 2.3 }));
check('days that are not whole or half days are refused (422)', r.status === 422, `${r.status}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ year: Y - 1 }));
check('a year other than the start year is refused (422)', r.status === 422 && new RegExp(`start year, ${Y}`).test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ leaveType: 'CL' }));
check('a type that does not carry forward is refused (422)', r.status === 422 && /does not carry forward/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ leaveType: 'NOPE' }));
check('an unknown type is refused (422)', r.status === 422, `${r.status}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ employeeId: 'not-an-id' }));
check('a malformed employee id is refused (422)', r.status === 422, `${r.status}`);
r = await call('PUT', '/leave/opening-balances', HR, body({ employeeId: hr.user.employeeId }));
check('HR cannot record their own opening balance (403)', r.status === 403 && /your own/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
const joinerEmp = await Employee.findOne({ joinDate: { $gte: `${Y}-01-01` } }).lean();
if (joinerEmp) {
  r = await call('PUT', '/leave/opening-balances', HR, body({ employeeId: String(joinerEmp._id) }));
  check('someone who joined in the start year needs none: refused (422) with the reason', r.status === 422 && /nothing carries/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
}
check('nothing was stored by the refused writes', (await LeaveOpeningBalance.countDocuments({})) === 0);

r = await call('PUT', '/leave/opening-balances', HR, body());
check('HR Admin records an opening balance', r.status === 200 && r.body?.data?.days === 6 && r.body.data.recordedByName, `${r.status} ${r.body?.message}`);
const recordId = r.body?.data?.id;
let auditRow = await AuditLog.findOne({ action: 'leave.opening_balance_set', entityId: recordId }).lean();
check('...audited (who, whose, how many days)', Boolean(auditRow) && /Recorded the Earned \/ Privilege Leave opening carry-forward/.test(auditRow.description) && /David Kim/.test(auditRow.description) && /6 day/.test(auditRow.description), auditRow?.description);
bals = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data ?? [];
elBal = bals.find((b) => b.leaveType === 'EL');
check('the employee\'s balance now includes it (quota 18 + 6 carried in)', elBal?.carriedInDays === 6 && elBal.carryStatus === 'recorded' && elBal.totalDays === 24, JSON.stringify(elBal));
const nextYear = (await call('GET', `/leave/balances?year=${Y + 1}`, david.accessToken)).body?.data?.find((b) => b.leaveType === 'EL');
check('the next year carries this year\'s remaining', nextYear?.carryStatus === 'carried' && nextYear.carriedInDays === Math.min(30, Math.max(0, elBal.remainingDays)), JSON.stringify(nextYear));
r = await call('PUT', '/leave/opening-balances', hrx.accessToken, body({ days: 8 }));
check('HR Executive (leave.approve) edits it; one record per employee, year and type', r.status === 200 && r.body?.data?.id === recordId
  && (await LeaveOpeningBalance.countDocuments({ employee: davidId })) === 1, `${r.status} ${r.body?.message}`);
auditRow = await AuditLog.findOne({ action: 'leave.opening_balance_set', entityId: recordId, description: /Changed/ }).lean();
check('...and the change is audited with the old and new days', Boolean(auditRow) && /6 → 8/.test(auditRow.description), auditRow?.description);
const dashboard = (await call('GET', '/dashboard', david.accessToken)).body?.data;
const dashEl = (dashboard?.personal?.leaveBalances ?? []).find((b) => b.leaveType === 'EL');
check('the dashboard balance includes the carry-in', dashEl?.totalDays === 26 && dashEl.carriedInDays === 8, JSON.stringify(dashEl));

// Apply-time: the carried-in days are spendable, and only while recorded.
const settingsForDays = await getSettings({ fresh: true });
const plainEl = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data?.find((b) => b.leaveType === 'EL');
check('the remaining days shown include the carry-in', plainEl?.totalDays === 26 && plainEl.remainingDays === plainEl.totalDays - plainEl.usedDays - plainEl.pendingDays, JSON.stringify(plainEl));
// More days than the quota alone leaves, back-dated into January (no notice rule, no seeded leave there).
const needed = plainEl.remainingDays - 8 + 1;
let spanEnd = `${Y}-01-05`;
const countDays = (end) => engine.calculateWorkingDays({ startDate: `${Y}-01-05`, endDate: end, weekendDays: settingsForDays.attendanceRules.weekendDays, holidays: settingsForDays.attendanceRules.holidays });
while (countDays(spanEnd) < needed) spanEnd = shiftDateKey(spanEnd, 1);
const carrySpan = { leaveType: 'EL', startDate: `${Y}-01-05`, endDate: spanEnd, reason: 'Long leave using the carried-in days.' };
const clash = await LeaveRequest.exists({ employee: davidId, status: { $in: ['Pending', 'Manager Approved', 'Fully Approved'] }, startDate: { $lte: spanEnd }, endDate: { $gte: carrySpan.startDate } });
check('(setup) the January span is free', !clash);
r = await call('POST', '/leave', david.accessToken, carrySpan);
check(`a request for ${needed} days (more than the quota leaves, within quota + carry-in) is accepted`, r.status === 201, `${r.status} ${r.body?.message}`);
if (r.status === 201) await LeaveRequest.deleteOne({ _id: r.body.data.id });

r = await call('DELETE', `/leave/opening-balances/${recordId}`, david.accessToken);
check('an Employee cannot clear it (403)', r.status === 403, `${r.status}`);
r = await call('DELETE', `/leave/opening-balances/${recordId}`, HR);
check('HR clears it', r.status === 200 && (await LeaveOpeningBalance.countDocuments({ employee: davidId })) === 0, `${r.status}`);
check('...audited', Boolean(await AuditLog.findOne({ action: 'leave.opening_balance_clear', entityId: recordId }).lean()));
elBal = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data?.find((b) => b.leaveType === 'EL');
check('...and the balance reads "not recorded" again (not 0)', elBal?.carryStatus === 'not-recorded' && elBal.carriedInDays === null, JSON.stringify(elBal));
r = await call('POST', '/leave', david.accessToken, carrySpan);
check('the same request is refused while the carry-in is not recorded, saying so', r.status === 400 && /not recorded yet/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);

section('1c. Opening balances: bulk, all or nothing');
const davidCode = (await Employee.findById(davidId).lean()).employeeCode;
const rows = [
  { employeeCode: davidCode, leaveType: 'EL', days: '4', note: 'register' },
  { employeeCode: colleague.employeeCode, leaveType: 'EL', days: 40 },
  { employeeCode: 'NOBODY-1', leaveType: 'EL', days: 2 },
  { employeeCode: outsider.employeeCode, leaveType: 'CL', days: 2 },
  { employeeCode: davidCode, leaveType: 'EL', days: 1 },
];
r = await call('POST', '/leave/opening-balances/bulk', HR, { year: Y, rows });
const rowsWithErrors = new Set((r.body?.errors ?? []).map((e) => e.row));
check('a batch with bad rows is refused whole (422) with each problem by row', r.status === 422
  && [2, 3, 4, 5].every((n) => rowsWithErrors.has(n)) && !rowsWithErrors.has(1) && /Row 2:/.test(JSON.stringify(r.body.errors)), `${r.status} ${JSON.stringify(r.body?.errors)}`);
check('...and nothing from it was saved', (await LeaveOpeningBalance.countDocuments({})) === 0);
const before = await AuditLog.countDocuments({ action: 'leave.opening_balance_set' });
r = await call('POST', '/leave/opening-balances/bulk', HR, { year: Y, rows: [rows[0], { employeeCode: colleague.employeeCode, leaveType: 'el', days: 12.5 }, { employeeCode: outsider.employeeCode, leaveType: 'EL', days: 0 }] });
check('a valid batch saves every row', r.status === 200 && r.body?.data?.length === 3 && (await LeaveOpeningBalance.countDocuments({})) === 3, `${r.status} ${r.body?.message} ${JSON.stringify(r.body?.errors)}`);
check('...with one audit row per balance', (await AuditLog.countDocuments({ action: 'leave.opening_balance_set' })) === before + 3);
r = await call('POST', '/leave/opening-balances/bulk', HR, { year: Y, rows: [{ employeeCode: hr.user.employeeCode ?? (await Employee.findById(hr.user.employeeId).lean()).employeeCode, leaveType: 'EL', days: 1 }] });
check('a bulk row for oneself is refused', r.status === 422 && /your own record/.test(JSON.stringify(r.body?.errors)), `${r.status} ${JSON.stringify(r.body?.errors)}`);
r = await call('POST', '/leave/opening-balances/bulk', HR, { year: Y, rows: [] });
check('an empty batch is refused (422)', r.status === 422, `${r.status}`);
const colleagueBal = (await call('GET', `/leave/balances?employeeId=${colleague._id}&year=${Y}`, HR)).body?.data?.find((b) => b.leaveType === 'EL');
check('a bulk-loaded half day counts (18 + 12.5)', colleagueBal?.carriedInDays === 12.5 && colleagueBal.totalDays === 30.5, JSON.stringify(colleagueBal));

// ------------------------------------------------------------------ F&F
section('1d. F&F encashment reads the carry-forward');
{
  for (const k of Object.keys(FNF.FNF_BLOCKS)) FNF.FNF_BLOCKS[k].confirmed = true;
  const base = await getSettings({ fresh: true });
  const settings = {
    ...base,
    leaveRules: { ...base.leaveRules, carryForwardFromYear: 2025, leaveTypes: base.leaveRules.leaveTypes.map((t) => ({ ...t, allowEncashment: t.code === 'EL' })) },
    fnfRules: { ...base.fnfRules, leaveEncashmentBasis: 'BASIC', leaveEncashmentDivisor: '26', noticeRecoveryBasis: 'BASIC', noticeRecoveryDivisor: '30', noticeServedDayCount: 'CALENDAR_INCLUSIVE', noticePeriodDefaultDays: 30, dueDateWorkingDays: 2 },
  };
  const emp = { employeeCode: 'CF-1', joinDate: '2019-04-01', exitDate: '2026-09-30', separationReason: 'Resigned', resignationDate: '2026-08-01', noticePeriodDays: 30 };
  const structure = { annualCTC: 600000, monthlyBaseSalary: 26000, hra: 5000 };
  const lineOf = (c) => c.lines.find((l) => l.key === 'leave.EL');
  const settle = (openingBalances) => fnfEngine.computeSettlement({ employee: emp, structure, settings, leaveRequests: [req('Fully Approved', 2025, 8)], openingBalances });
  const blocked = lineOf(settle([]));
  check('carry-in not recorded: the encashment line is BLOCKED with the reason (never encashed on a guess)',
    blocked?.blocked === true && blocked.blockedReasons.some((x) => x.field === 'leave.EL.openingBalance' && /not recorded for CF-1/.test(x.message)), JSON.stringify(blocked));
  const paid = lineOf(settle([{ leaveType: 'EL', year: 2025, days: 5 }]));
  // 2026 balance = 18 + min(30, 18 + 5 − 8 = 15) = 33 days at 26,000 / 26 = 1,000 a day.
  check('recorded: the exit-year balance includes the days carried in (33 days)', paid && !paid.blocked && paid.amount === 33000 && /carried in/.test(paid.basis), JSON.stringify(paid));
  const unsetSettings = { ...settings, leaveRules: { ...settings.leaveRules, carryForwardFromYear: null } };
  const unset = fnfEngine.computeSettlement({ employee: emp, structure, settings: unsetSettings, leaveRequests: [] });
  check('carry-forward not set up: encashes the quota balance and warns that nothing was carried in',
    lineOf(unset)?.amount === 18000 && unset.warnings.some((w) => /Carry-forward is not set up/.test(w)), JSON.stringify(unset.warnings));
}

// ------------------------------------------------------------------ 3
section('3. Pay frequency: monthly only, on the server');
{
  const target = await Employee.findOne({ _id: { $nin: [sa.user.employeeId] } }).lean();
  for (const value of ['Weekly', 'Bi-Weekly', 'Semi-Monthly']) {
    r = await call('PATCH', `/employees/${target._id}`, SA, { payFrequency: value });
    check(`an employee pay frequency of ${value} is refused (422) with "Payroll runs monthly only."`,
      r.status === 422 && (r.body?.errors ?? []).some((e) => /payFrequency/.test(e.field) && /^Payroll runs monthly only\./.test(e.message)), `${r.status} ${JSON.stringify(r.body?.errors)}`);
  }
  r = await call('PATCH', `/employees/${target._id}`, SA, { payFrequency: 'Monthly' });
  check('Monthly is accepted', r.status === 200, `${r.status} ${r.body?.message}`);
  // A record still holding a legacy value (before migration 024) still saves through the model.
  await Employee.updateOne({ _id: target._id }, { $set: { payFrequency: 'Weekly' } });
  const doc = await Employee.findById(target._id);
  doc.phone = doc.phone || '';
  doc.markModified('phone');
  let saved = true;
  try { await doc.save(); } catch { saved = false; }
  check('a not-yet-migrated legacy record still saves (the model enum stays broad)', saved);
  await Employee.updateOne({ _id: target._id }, { $set: { payFrequency: 'Monthly' } });
}

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); process.exit(1); }
process.exit(0);
