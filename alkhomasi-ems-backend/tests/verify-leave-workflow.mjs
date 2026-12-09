/**
 * Leave approval workflow — canonical statuses and a working decision payload.
 *
 * Layer: the leave SERVICE and ENGINE for status transitions, and the frontend
 * REPOSITORY for the payload shape. The payload defect (#2) lived in the
 * client, so it is asserted against the shape the client builds; the workflow
 * defect (#3) lives in the engine and is asserted through the API.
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

const { LeaveRequest, LEAVE_STATUSES, LEAVE_FINAL_APPROVED } = await import('../src/models/leave.model.js');
const { SystemSettings } = await import('../src/models/settings.model.js');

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

const admin = await login('eleanor.vance@company.com');
const sophia = await login('sophia.chen@company.com');
const david = await login('david.kim@company.com');

// --------------------------------------------------------- Canonical enum
section('The status vocabulary is canonical and shared');

check('The enum is exactly the canonical lifecycle',
  JSON.stringify(LEAVE_STATUSES) === JSON.stringify(['Pending', 'Manager Approved', 'Fully Approved', 'Rejected', 'Cancelled']),
  JSON.stringify(LEAVE_STATUSES));
check('The ambiguous "Approved" value is gone',
  !LEAVE_STATUSES.includes('Approved'),
  '"Approved" was written by both a single-tier finalisation and a two-tier terminal state');
check('"HR Approved" is gone', !LEAVE_STATUSES.includes('HR Approved'));

const stored = await LeaveRequest.distinct('status');
check('Seeded requests exist (non-vacuity guard)', stored.length > 0);
check('Every stored status is canonical',
  stored.every((s) => LEAVE_STATUSES.includes(s)),
  `non-canonical stored: ${stored.filter((s) => !LEAVE_STATUSES.includes(s)).join(', ')}`);

// ------------------------------------------------------- The decision path
section('A manager decision succeeds and records the HR position explicitly');

const applied = await call('POST', '/leave', david.accessToken, {
  leaveType: 'EL', startDate: '2026-12-14', endDate: '2026-12-16',
  reason: 'Workflow test: manager decision.',
});
check('A leave request can be applied for', applied.status === 201, `got ${applied.status}: ${applied.body?.message}`);
const leaveId = applied.body?.data?.id;

/*
 * The payload the FIXED client builds: `stage` is the stage the request is at
 * (not derived from the target status), and `comments` is a STRING.
 *
 * Previously the client derived stage from the outcome — sending "HR" for a
 * manager approval — and passed the record's comment ARRAY as `comments`, so
 * every approval from the UI failed with "Expected string, received array".
 */
const decision = await call('PATCH', `/leave/${leaveId}/decision`, sophia.accessToken, {
  stage: 'Manager', action: 'Approve', comments: 'Approved — cover arranged.',
});
check('A manager decision with a string comment is accepted',
  decision.status === 200, `got ${decision.status}: ${JSON.stringify(decision.body?.errors ?? decision.body?.message)}`);

const arrayComment = await call('PATCH', `/leave/${leaveId}/decision`, sophia.accessToken, {
  stage: 'Manager', action: 'Approve', comments: [],
});
check('An ARRAY comment is still rejected (the original client bug)',
  arrayComment.status === 422,
  `got ${arrayComment.status} — the server should refuse the shape the broken client sent`);

const record = await LeaveRequest.findById(leaveId).lean();
const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
const levels = settings.leaveRules.approvalLevelsRequired;

check('The stored status is canonical',
  LEAVE_STATUSES.includes(record?.status), `stored "${record?.status}"`);

if (levels === 1) {
  check('Single-tier policy finalises at the manager stage',
    record?.status === LEAVE_FINAL_APPROVED, `status "${record?.status}"`);
  check('...and the HR step says NOT REQUIRED, not Pending',
    record?.hrApproval?.status === 'Not Required',
    `hrApproval.status is "${record?.hrApproval?.status}" — a request reading as approved while HR shows ` +
    'Pending cannot be told apart from one still awaiting HR');
} else {
  check('Two-tier policy stops at Manager Approved',
    record?.status === 'Manager Approved', `status "${record?.status}"`);
  check('...and the HR step is still Pending',
    record?.hrApproval?.status === 'Pending');
}

check('A finalised request is never left with a silently pending HR step',
  record?.status !== LEAVE_FINAL_APPROVED || record?.hrApproval?.status !== 'Pending',
  'status says approved while HR shows Pending — the ambiguity this change removes');

// ------------------------------------------------------ Two-tier enforced
section('Under two-tier policy a manager decision does NOT finalise');

const original = settings.leaveRules;
await call('PUT', '/settings/leaveRules', admin.accessToken, { ...original, approvalLevelsRequired: 2 });

const applied2 = await call('POST', '/leave', david.accessToken, {
  leaveType: 'EL', startDate: '2026-12-21', endDate: '2026-12-22',
  reason: 'Workflow test: two-tier.',
});
const id2 = applied2.body?.data?.id;
await call('PATCH', `/leave/${id2}/decision`, sophia.accessToken, {
  stage: 'Manager', action: 'Approve', comments: 'Manager sign-off.',
});
const afterManager = await LeaveRequest.findById(id2).lean();

check('A manager decision leaves the request at Manager Approved',
  afterManager?.status === 'Manager Approved',
  `status "${afterManager?.status}" — a manager decision must not finalise when HR sign-off is required`);
check('The HR step remains genuinely Pending',
  afterManager?.hrApproval?.status === 'Pending', `"${afterManager?.hrApproval?.status}"`);

const hrDecision = await call('PATCH', `/leave/${id2}/decision`, admin.accessToken, {
  stage: 'HR', action: 'Approve', comments: 'HR sign-off.',
});
check('An HR decision then finalises it', hrDecision.status === 200, `got ${hrDecision.status}`);
const afterHr = await LeaveRequest.findById(id2).lean();
check('The final status is Fully Approved', afterHr?.status === LEAVE_FINAL_APPROVED, `"${afterHr?.status}"`);

await call('PUT', '/settings/leaveRules', admin.accessToken, original);

section('GET /leave/calendar needs a bounded window');
{
  const bare = await call('GET', '/leave/calendar', admin.accessToken);
  check('Without a month or range → 422 (not every leave ever filed)', bare.status === 422
    && JSON.stringify(bare.body).includes('Choose the month'), `got ${bare.status} ${JSON.stringify(bare.body?.errors)}`);
  const badMonth = await call('GET', '/leave/calendar?month=2026-13', admin.accessToken);
  check('A month that does not exist → 422', badMonth.status === 422, `got ${badMonth.status}`);
  const month = await call('GET', `/leave/calendar?month=${afterHr.startDate.slice(0, 7)}`, admin.accessToken);
  check('With a month → 200 and the month\'s leave', month.status === 200
    && (month.body?.data ?? []).some((e) => e.id === String(id2)), `got ${month.status}`);
  const outside = (month.body?.data ?? []).filter((e) => !e.isPublicHoliday
    && (e.endDate < `${afterHr.startDate.slice(0, 7)}-01` || e.startDate > `${afterHr.startDate.slice(0, 7)}-31`));
  check('…and nothing outside that month', outside.length === 0, JSON.stringify(outside.slice(0, 2)));
  const range = await call('GET', '/leave/calendar?from=2026-01-01&to=2026-03-31', admin.accessToken);
  check('A from/to range of three months → 200', range.status === 200, `got ${range.status} ${JSON.stringify(range.body?.errors)}`);
  const tooLong = await call('GET', '/leave/calendar?from=2026-01-01&to=2026-04-15', admin.accessToken);
  check('A range longer than three months → 422', tooLong.status === 422, `got ${tooLong.status}`);
  const halfRange = await call('GET', '/leave/calendar?from=2026-01-01', admin.accessToken);
  check('A range missing its end → 422', halfRange.status === 422, `got ${halfRange.status}`);
  const backwards = await call('GET', '/leave/calendar?from=2026-03-01&to=2026-01-01', admin.accessToken);
  check('A backwards range → 422', backwards.status === 422, `got ${backwards.status}`);
}

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
