/**
 * DATA-1: leave type vocabulary is uniform, and stays uniform.
 *
 * The defect was that `leaveType` held two vocabularies — `create()` stored the
 * code, the seed stored the display name — and every consumer matched on one or
 * the other. Nothing errored. Loss of pay silently returned zero, balances
 * showed the full quota unused, the quota check read those same balances and so
 * silently passed, and the dashboard chart counted only seeded rows.
 *
 * These assertions exist because none of the above raised anything: the system
 * was confidently wrong, so correctness has to be asserted rather than observed.
 */
import '../src/models/index.js';
import { installMemoryDatabase, unexercised } from './helpers/memory-db.mjs';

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

const { LeaveRequest } = await import('../src/models/leave.model.js');
const { SystemSettings } = await import('../src/models/settings.model.js');
// Request-level statuses are derived from the model, never hardcoded. These
// listed 'Approved', which the enum no longer contains — so the fixtures below
// stopped being counted as granted and the assertions failed against correct
// behaviour. Per-STEP statuses (managerApproval / hrApproval) keep 'Approved':
// that is a different field with its own vocabulary.
const { LEAVE_FINAL_APPROVED } = await import('../src/models/leave.model.js');
const engine = await import('../src/engines/leave.engine.js');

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

const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
const { leaveRules } = settings;
const configuredCodes = new Set(leaveRules.leaveTypes.map((t) => t.code));
const configuredNames = new Set(leaveRules.leaveTypes.map((t) => t.name));

// ------------------------------------------------------ Storage uniformity
section('Every stored leave type is a configured CODE');

const distinct = await LeaveRequest.distinct('leaveType');
check('Seed produced leave requests (non-vacuity guard)',
  distinct.length > 0, 'no leave requests exist, so the assertions below prove nothing');
check('distinct(leaveType) returns only configured codes',
  distinct.every((v) => configuredCodes.has(v)),
  `non-code values stored: ${distinct.filter((v) => !configuredCodes.has(v)).join(', ')}`);

/*
 * The guard that fails if ANY write path produces a display name. Checked
 * separately from the code assertion above so the failure message names the
 * actual problem rather than reporting an unrecognised value.
 */
check('No stored value is a display NAME',
  !distinct.some((v) => configuredNames.has(v)),
  `display names stored: ${distinct.filter((v) => configuredNames.has(v)).join(', ')} — a write path is still storing names`);

const rows = await LeaveRequest.find({}).select('leaveType leaveTypeName').lean();
check('Every row carries leaveTypeName alongside the code',
  rows.every((r) => !!r.leaveTypeName),
  `${rows.filter((r) => !r.leaveTypeName).length} row(s) have no display name`);
check('leaveTypeName always matches the code it accompanies',
  rows.every((r) => leaveRules.leaveTypes.find((t) => t.code === r.leaveType)?.name === r.leaveTypeName));

// -------------------------------------------- API and seed indistinguishable
section('An API-created request is indistinguishable from a seeded one');

const david = await login('david.kim@company.com');
// Dates relative to today, so the advance-notice rule never expires the fixture.
const { readFileSync } = await import('fs');
const { todayKey, shiftDateKey, dayNameOf } = await import('../src/utils/dates.js');
const HOLIDAYS = new Set([...readFileSync('src/modules/settings/settings.defaults.js', 'utf8').matchAll(/date: '(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]));
function workingMonday(from) {
  let d = from;
  while (dayNameOf(d) !== 'Monday' || [0, 1, 2].some((i) => HOLIDAYS.has(shiftDateKey(d, i)))) d = shiftDateKey(d, 1);
  return d;
}
const firstWeek = workingMonday(shiftDateKey(todayKey(), 14));
const secondWeek = workingMonday(shiftDateKey(firstWeek, 7));
const seededRow = await LeaveRequest.findOne({ leaveType: 'EL' }).select('leaveType leaveTypeName').lean();

// The client submits DISPLAY NAMES, as the apply dialog does today.
const createdViaApi = await call('POST', '/leave', david.accessToken, {
  leaveType: 'Earned / Privilege Leave',
  startDate: firstWeek, endDate: shiftDateKey(firstWeek, 2),
  reason: 'Created through the API using the display name the client submits.',
});
check('A request submitted with a display name is accepted',
  createdViaApi.status === 201, `got ${createdViaApi.status}: ${createdViaApi.body?.message}`);

const apiRow = await LeaveRequest.findById(createdViaApi.body?.data?.id).select('leaveType leaveTypeName').lean();
check('The API stored the CODE, not the submitted name',
  apiRow?.leaveType === 'EL', `stored "${apiRow?.leaveType}"`);
check('API-created and seeded rows are identical in storage',
  apiRow?.leaveType === seededRow?.leaveType && apiRow?.leaveTypeName === seededRow?.leaveTypeName,
  `api=${JSON.stringify(apiRow)} seed=${JSON.stringify(seededRow)}`);

// A code submitted directly must resolve identically.
const createdWithCode = await call('POST', '/leave', david.accessToken, {
  leaveType: 'EL', startDate: secondWeek, endDate: shiftDateKey(secondWeek, 1),
  reason: 'Created through the API using the canonical code.',
});
const codeRow = await LeaveRequest.findById(createdWithCode.body?.data?.id).select('leaveType leaveTypeName').lean();
check('Submitting a code stores the same value as submitting a name',
  codeRow?.leaveType === apiRow?.leaveType && codeRow?.leaveTypeName === apiRow?.leaveTypeName);

// -------------------------------------------------- Ambiguous input refused
section('An ambiguous leave type is refused, not resolved to the first match');

/*
 * `findLeaveTypeRule` accepts display names because that is what the client
 * submits, and falls back to a substring pass. That pass requires exactly ONE
 * candidate: returning the first of several would mean adding a leave type
 * whose name contains an existing one silently changes what existing input
 * resolves to.
 *
 * Tested through the API, because that is the layer this matcher serves. The
 * migration uses the strict `normaliseLeaveType` instead, so a migration-level
 * test cannot observe this at all.
 */
const ambiguousNeedle = 'Leave';
const matchingTypes = leaveRules.leaveTypes.filter((t) => t.name.toLowerCase().includes(ambiguousNeedle.toLowerCase()));
check(`"${ambiguousNeedle}" matches more than one configured type (non-vacuity guard)`,
  matchingTypes.length > 1,
  `matches ${matchingTypes.length} type(s) — the ambiguity this asserts about does not exist`);

const ambiguous = await call('POST', '/leave', david.accessToken, {
  leaveType: ambiguousNeedle,
  startDate: '2026-10-05', endDate: '2026-10-06',
  reason: 'Ambiguous type: substring-matches more than one configured leave type.',
});
/*
 * The refusal REASON is asserted, not merely the status.
 *
 * `status >= 400` passed even with fuzzy matching restored: "Leave" resolved to
 * Sick Leave and was then refused for wanting a medical certificate —
 * a different rule entirely. The assertion was true and testing nothing, so it
 * checks that the type itself was rejected as unconfigured.
 */
check('An ambiguous leave type is refused AS UNCONFIGURED',
  ambiguous.status >= 400 && /not a configured leave type/i.test(String(ambiguous.body?.message ?? '')),
  `got ${ambiguous.status}: "${ambiguous.body?.message}" — if this refusal is about anything other than the type, ` +
  'the value resolved to a type the employee did not choose');

// An unambiguous substring must still resolve, or the strictness has simply
// broken name-based submission.
const unambiguousNeedle = 'Compensatory';
check(`"${unambiguousNeedle}" matches exactly one type (non-vacuity guard)`,
  leaveRules.leaveTypes.filter((t) => t.name.toLowerCase().includes(unambiguousNeedle.toLowerCase())).length === 1);

const unambiguous = await call('POST', '/leave', david.accessToken, {
  leaveType: unambiguousNeedle,
  startDate: '2026-10-12', endDate: '2026-10-13',
  reason: 'Unambiguous partial name, which the client legitimately submits.',
});
check('An unambiguous partial name still resolves',
  unambiguous.status === 201, `got ${unambiguous.status}: ${unambiguous.body?.message}`);
check('...and it stored the CODE for the matched type',
  unambiguous.body?.data?.leaveType === 'COMP',
  `stored ${JSON.stringify(unambiguous.body?.data?.leaveType)}`);

// ------------------------------------------------------------- Read side
section('Read paths count code-stored rows (verified, not assumed)');

const year = new Date().getFullYear();
const balanceRows = [{ leaveType: 'EL', startDate: `${year}-05-04`, endDate: `${year}-05-08`, totalDays: 5, status: LEAVE_FINAL_APPROVED }];
const balances = engine.calculateLeaveBalances({ leaveRequests: balanceRows, leaveRules, fiscalYear: year });
const annual = balances.find((b) => b.leaveType === 'EL');
check('calculateLeaveBalances counts a code-stored request',
  annual?.usedDays === 5, `usedDays=${annual?.usedDays}`);

// The negative direction: a name-stored row is NOT counted. This is why the
// migration is required, and why leaving one write path on names would matter.
const nameRows = [{ leaveType: 'Earned / Privilege Leave', startDate: `${year}-05-04`, endDate: `${year}-05-08`, totalDays: 5, status: LEAVE_FINAL_APPROVED }];
const nameBalances = engine.calculateLeaveBalances({ leaveRequests: nameRows, leaveRules, fiscalYear: year });
check('A name-stored request is NOT counted (why the migration is needed)',
  nameBalances.find((b) => b.leaveType === 'EL')?.usedDays === 0,
  'a name-stored row was counted, so this assertion no longer demonstrates the defect');

const quota = leaveRules.leaveTypes.find((t) => t.code === 'EL').annualQuotaDays;
const consumed = [{ leaveType: 'EL', startDate: `${year}-02-02`, endDate: `${year}-03-06`, totalDays: quota, status: LEAVE_FINAL_APPROVED }];
let quotaBlocked = false;
try {
  engine.validateLeaveRequest({
    employee: { joinDate: '2020-01-01' }, leaveType: 'EL',
    startDate: `${year}-07-06`, endDate: `${year}-07-10`, halfDay: 'None',
    reason: 'exceeds quota', existingRequests: consumed,
    leaveRules, attendanceRules: settings.attendanceRules,
  });
} catch { quotaBlocked = true; }
check('The quota check enforces against code-stored usage', quotaBlocked,
  'the quota check allowed a request beyond the annual entitlement');

// ------------------------------------------------------ Dashboard symptom
section('The dashboard leave chart is populated (the original symptom)');

const eleanor = await login('eleanor.vance@company.com');
const dashboard = (await call('GET', '/dashboard', eleanor.accessToken)).body?.data;
const leaveStats = dashboard?.leaveStats ?? [];

/*
 * leaveStats is summed by an aggregation pipeline, which the in-memory store
 * stubs to []. There the CODE-matching rule is executed on the pure mapper
 * instead, and the end-to-end value checks are reported as unverified.
 */
const statsAggregated = unexercised.has('LeaveRequest.aggregate');
if (statsAggregated) {
  const { leaveStatsFromTotals } = await import('../src/modules/dashboard/dashboard.module.js');
  const typesNow = (await import('../src/modules/settings/settings.service.js'));
  const rules = (await typesNow.getSettings()).leaveRules.leaveTypes ?? [];
  const totals = rules.slice(0, 2).map((t, i) => ({ _id: t.code, days: i + 2 }));
  const mapped = leaveStatsFromTotals(rules, [...totals, { _id: 'Some Display Name', days: 9 }]);
  check('leaveStats maps per-CODE totals onto display names (pure mapper)',
    mapped.length === 2 && mapped.every((m, i) => m.name === rules[i].name && m.value === i + 2),
    JSON.stringify(mapped));
  console.log('  UNVERIFIED  leaveStats values — aggregation is stubbed by the in-memory store; shape checked only.');
} else {
  check('leaveStats is non-empty', leaveStats.length > 0,
    'the chart is empty — this was the original symptom of the vocabulary split');
  check('leaveStats totals are all positive', leaveStats.every((s) => s.value > 0), JSON.stringify(leaveStats));
}
check('leaveStats labels are display names, not codes',
  leaveStats.every((s) => configuredNames.has(s.name)),
  `got labels: ${leaveStats.map((s) => s.name).join(', ')}`);

// The chart must reflect API-created data specifically, not only seeded rows —
// counting only seeded rows was the exact shape of the original defect.
const approvedApi = await LeaveRequest.findByIdAndUpdate(
  createdViaApi.body?.data?.id, { $set: { status: LEAVE_FINAL_APPROVED } }, { new: true }
);
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
invalidateSettingsCache();
const afterApproval = (await call('GET', '/dashboard', eleanor.accessToken)).body?.data?.leaveStats ?? [];
const annualStat = afterApproval.find((s) => s.name === 'Earned / Privilege Leave');
const beforeStat = leaveStats.find((s) => s.name === 'Earned / Privilege Leave');
if (!statsAggregated) {
  check('Approving an API-created request increases the chart total',
    (annualStat?.value ?? 0) > (beforeStat?.value ?? 0),
    `${beforeStat?.value} -> ${annualStat?.value} after approving a ${approvedApi?.totalDays}-day API request`);
}

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
