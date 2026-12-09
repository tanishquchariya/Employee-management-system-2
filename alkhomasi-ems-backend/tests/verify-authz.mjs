/**
 * Negative-path authorization tests.
 *
 * The existing e2e suite asserts what each role CAN reach. That inversion is
 * the gap that let nine authorization defects through: every one of them was a
 * 200 where a 403 belonged, and no test asked the question.
 *
 * Two disciplines this file holds to:
 *
 * 1. Every refusal assertion checks 403 SPECIFICALLY, never merely "not 200".
 *    An endpoint that 422s because a required query parameter is missing would
 *    satisfy a loose assertion while the permission check is wide open — and
 *    would keep satisfying it if the fix later regressed. Requests here carry
 *    valid parameters so the only reason to refuse is authorization.
 *
 * 2. Positive controls sit beside every refusal. Asserting only the refusal
 *    would pass with the endpoint broken for everyone, which is not a fix.
 */
import '../src/models/index.js';
import { installMemoryDatabase, assertIndexConstraintsVerified } from './helpers/memory-db.mjs';

installMemoryDatabase();

/*
 * Names every declared unique constraint this store cannot enforce, before any
 * assertion runs. A test relying on one of those to refuse a duplicate has not
 * been exercised, and would otherwise report green — which is exactly how
 * PayrollRun's concurrency guard came to pass while refusing nothing.
 *
 * Reports rather than throws: the other assertions here are still worth running.
 */
assertIndexConstraintsVerified();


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
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

let passed = 0;
let failed = 0;
const failures = [];

function record(name, ok, detail) {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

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

/**
 * Asserts a refusal. A 422 here is a FAILURE, not a pass: it means the request
 * was rejected for its shape before authorization was ever consulted, so the
 * test proves nothing about permissions.
 */
async function mustRefuse(label, method, path, token, body) {
  const r = await call(method, path, token, body);
  if (r.status === 422) {
    record(`${label} → 403`, false,
      `got 422 (schema validation, NOT authorization) — the request is malformed, so this ` +
      `assertion cannot prove the permission check works. Fix the request, not the assertion.`);
    return r;
  }
  record(`${label} → 403`, r.status === 403, `got ${r.status}: ${r.body?.message ?? ''}`);
  return r;
}

/** Asserts the same shape of request succeeds for someone entitled to it. */
async function mustAllow(label, method, path, token, body) {
  const r = await call(method, path, token, body);
  record(`${label} → 200`, r.status === 200 || r.status === 201, `got ${r.status}: ${r.body?.message ?? ''}`);
  return r;
}

async function login(email) {
  const r = await call('POST', '/auth/login', null, { email, password: 'Password@123' });
  return { token: r.body?.data?.accessToken, user: r.body?.data?.user };
}

const eleanor = await login('eleanor.vance@company.com'); // Super Admin
const marcus = await login('marcus.sterling@company.com'); // HR Admin
const ethan = await login('ethan.wright@company.com');     // HR Executive
const sophia = await login('sophia.chen@company.com');     // Department Manager
const rachel = await login('rachel.green@company.com');    // Payroll Manager
const lucas = await login('lucas.moreno@company.com');     // Team Lead
const david = await login('david.kim@company.com');        // Employee
const alex = await login('alex.rivera@guest.com');         // Guest

const SA = eleanor.token;
const month = new Date().toISOString().slice(0, 7);

// Fixtures: a colleague outside David's reach, and a department that is not Sophia's.
const allEmployees = (await call('GET', '/employees?limit=100', SA)).body?.data ?? [];
const allLeave = (await call('GET', '/leave?limit=200', SA)).body?.data ?? [];

const davidEmployee = allEmployees.find((e) => String(e.id) === String(david.user.employeeId));
const engineering = davidEmployee?.departmentName;
const colleagueLeave = allLeave.find((l) => String(l.employeeId) !== String(david.user.employeeId));
const outsideEngineering = allEmployees.find((e) => e.departmentName && e.departmentName !== engineering);
const insideEngineering = allEmployees.find(
  (e) => e.departmentName === engineering && String(e.id) !== String(sophia.user.employeeId)
);

console.log(`\nFixtures: David is in ${engineering}; probing against ${outsideEngineering?.departmentName}.`);

// ---------------------------------------------------------------- A1, A2
section('Employee cannot read colleagues\' leave (A1, A2)');

await mustRefuse('David reads a colleague\'s leave request',
  'GET', `/leave/${colleagueLeave.id}`, david.token);
await mustAllow('Super Admin reads the same request',
  'GET', `/leave/${colleagueLeave.id}`, SA);

const ownLeave = allLeave.find((l) => String(l.employeeId) === String(david.user.employeeId));
if (ownLeave) {
  await mustAllow('David reads his OWN leave request (self-service intact)',
    'GET', `/leave/${ownLeave.id}`, david.token);
}

await mustRefuse('David reads a colleague\'s leave balances',
  'GET', `/leave/balances?employeeId=${outsideEngineering.id}`, david.token);
await mustAllow('David reads his OWN balances',
  'GET', '/leave/balances', david.token);

// -------------------------------------------------------------- A5 / AUTH-3
section('Leave calendar is scoped AND redacted (A5, AUTH-3)');

/*
 * Redaction is exercised against Sophia, not David.
 *
 * David has self scope, so his colleague set is empty — and `[].every(...)` is
 * true, so every redaction assertion would pass while proving nothing. Sophia
 * has department scope and therefore genuinely receives colleagues' events,
 * which is where redaction has to hold. A non-vacuity guard below fails the run
 * if that set is ever empty.
 */
// Relative to today, like the seed's leave history. Fixed months ('2026-08',
// '2026-09') found nothing once the seed ran more than a few months later.
const calendarMonths = [-1, 0, 1, -2, -3, -4].map((offset) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 7);
});
let sophiaCalEvents = [];
let redactionMonth = month;
for (const candidate of calendarMonths) {
  const attempt = await call('GET', `/leave/calendar?month=${candidate}`, sophia.token);
  const events = (attempt.body?.data ?? []).filter((e) => !e.isPublicHoliday && e.employeeId);
  const colleagues = events.filter((e) => String(e.employeeId) !== String(sophia.user.employeeId));
  if (colleagues.length) { sophiaCalEvents = events; redactionMonth = candidate; break; }
}

const davidCal = await call('GET', `/leave/calendar?month=${redactionMonth}`, david.token);
const davidEvents = (davidCal.body?.data ?? []).filter((e) => !e.isPublicHoliday);
const davidColleagues = davidEvents.filter(
  (e) => e.employeeId && String(e.employeeId) !== String(david.user.employeeId)
);

record('David\'s calendar returns events', davidCal.status === 200, `status=${davidCal.status}`);
record('David (self scope) receives NO colleague events at all',
  davidColleagues.length === 0, `${davidColleagues.length} colleague event(s) reached a self-scoped user`);

/*
 * Redaction is asserted on the WIRE, not on what the UI chooses to display.
 * A frontend-only hide would still ship leaveType and reason to the browser,
 * where anyone can read them in the network tab — so these assertions check the
 * response body itself.
 */
const colleagues = sophiaCalEvents.filter((e) => String(e.employeeId) !== String(sophia.user.employeeId));

// Guard against a vacuous pass: every assertion below uses `every()`, which is
// true for an empty array. If there is nothing to redact, the suite must fail
// rather than report success.
record('There ARE colleague events to redact (non-vacuity guard)',
  colleagues.length > 0,
  'no colleague events in any probed month — the redaction assertions below would pass vacuously');

record('Colleague events carry NO leaveType',
  colleagues.length > 0 && colleagues.every((e) => e.leaveType === undefined),
  JSON.stringify(colleagues.find((e) => e.leaveType !== undefined)));
record('Colleague events carry NO leaveTypeName',
  colleagues.length > 0 && colleagues.every((e) => e.leaveTypeName === undefined));
record('Colleague events carry NO reason',
  colleagues.length > 0 && colleagues.every((e) => e.reason === undefined));
record('Colleague events carry NO status',
  colleagues.length > 0 && colleagues.every((e) => e.status === undefined),
  JSON.stringify(colleagues.find((e) => e.status !== undefined)));

// Colour is derived per leave type, so a real colour is a disclosure.
/*
 * Derived from the CONFIGURED leave types rather than hardcoded.
 *
 * This was a fixed list of hex values, and passed only because the type lookup
 * was failing and falling back to a hex default — the configured colours are
 * Tailwind classes. It was asserting on the fallback, not on a type-derived
 * colour, so it would have passed even if colours had never been redacted.
 */
const configuredSettings = (await call('GET', '/settings', SA)).body?.data;
const typeColours = new Set(
  (configuredSettings?.leaveRules?.leaveTypes ?? []).map((t) => t.color).filter(Boolean)
);
record('Colleague events carry NO type-derived colour',
  colleagues.every((e) => !typeColours.has(e.color)),
  `leaked colour: ${colleagues.find((e) => typeColours.has(e.color))?.color}`);
record('Colleague events share one neutral colour',
  new Set(colleagues.map((e) => e.color)).size <= 1,
  `${new Set(colleagues.map((e) => e.color)).size} distinct colours`);

record('Colleague events still carry name and dates',
  colleagues.every((e) => e.employeeName && e.startDate && e.endDate),
  'a redacted event is missing the fields the calendar needs to render');
record('Colleague event titles contain no leave type',
  colleagues.every((e) => e.title === e.employeeName),
  `title leaked: "${colleagues.find((e) => e.title !== e.employeeName)?.title}"`);
record('Colleague events are flagged isRedacted',
  colleagues.every((e) => e.isRedacted === true));

/*
 * Pending requests must not appear at all — that someone has APPLIED for leave
 * is itself sensitive, before it is granted.
 *
 * A pending request is planted inside the probed month and department, because
 * relying on the seed to contain one made this assertion vacuous: mutation
 * testing removed the approved-only filter entirely and this still passed,
 * since there was nothing pending in scope to leak.
 */
const engineeringColleague = allEmployees.find(
  (e) => e.departmentName === engineering && String(e.id) !== String(sophia.user.employeeId)
);
const plantedPending = await call('POST', '/leave', SA, {
  employeeId: engineeringColleague.id,
  leaveType: 'EL',
  startDate: `${redactionMonth}-11`,
  endDate: `${redactionMonth}-12`,
  reason: 'Planted pending request: must not appear on a colleague calendar.',
});
record('A pending colleague request exists in scope (non-vacuity guard)',
  plantedPending.status === 201,
  `could not plant one (${plantedPending.status}: ${plantedPending.body?.message}) — the assertion below would prove nothing`);

const calendarAfterPlant = (await call('GET', `/leave/calendar?month=${redactionMonth}`, sophia.token)).body?.data ?? [];
const colleaguesAfterPlant = calendarAfterPlant.filter(
  (e) => !e.isPublicHoliday && e.employeeId && String(e.employeeId) !== String(sophia.user.employeeId)
);

const allLeaveForCal = (await call('GET', `/leave?limit=200`, SA)).body?.data ?? [];
// Derived from the model, not a hardcoded copy. This listed ['Approved',
// 'HR Approved'] — values the enum no longer contains — so after the status
// unification every record counted as "pending" and the assertion failed
// against correct behaviour. A test comparing against a fossil tests the fossil.
const { LEAVE_GRANTED_STATUSES } = await import('../src/models/leave.model.js');
const pendingIds = new Set(
  allLeaveForCal.filter((l) => !LEAVE_GRANTED_STATUSES.includes(l.status)).map((l) => String(l.id))
);
record('There ARE pending requests to exclude (non-vacuity guard)',
  pendingIds.size > 0, 'nothing is pending anywhere, so the exclusion is untested');
record('No non-approved colleague request appears on the calendar',
  colleaguesAfterPlant.every((e) => !pendingIds.has(String(e.id))),
  `leaked ${colleaguesAfterPlant.filter((e) => pendingIds.has(String(e.id))).length} non-approved request(s)`);
record('The specific planted pending request is absent',
  !colleaguesAfterPlant.some((e) => String(e.id) === String(plantedPending.body?.data?.id)),
  'a request that is merely applied-for was disclosed to a colleague');

// Own events keep everything.
// Own records must keep everything the colleague records lose.
const ownAnywhere = [];
for (const candidate of calendarMonths) {
  const r = await call('GET', `/leave/calendar?month=${candidate}`, david.token);
  ownAnywhere.push(...(r.body?.data ?? []).filter(
    (e) => !e.isPublicHoliday && String(e.employeeId) === String(david.user.employeeId)
  ));
}
record('David has own calendar events to compare against (non-vacuity guard)',
  ownAnywhere.length > 0, 'no own events in any probed month');
record('Own events keep full detail (type, status, isOwn)',
  ownAnywhere.length > 0 && ownAnywhere.every((e) => e.leaveType !== undefined && e.status !== undefined && e.isOwn === true),
  JSON.stringify(ownAnywhere[0]));
record('Own events keep their type-derived colour',
  ownAnywhere.length > 0 && ownAnywhere.some((e) => typeColours.has(e.color)),
  `colours seen: ${[...new Set(ownAnywhere.map((e) => e.color))].join(', ')}`);

// Scope still applies on top of redaction.
const sophiaCal = await call('GET', `/leave/calendar?month=${month}`, sophia.token);
const sophiaEvents = (sophiaCal.body?.data ?? []).filter((e) => !e.isPublicHoliday && e.employeeId);
const outOfDept = sophiaEvents.filter((e) => e.departmentName && e.departmentName !== engineering);
record('Sophia\'s calendar contains no other department\'s events',
  sophiaCal.status === 200 && outOfDept.length === 0,
  `${outOfDept.length} out-of-department event(s)` +
  (outOfDept[0] ? `: ${outOfDept[0].employeeName} (${outOfDept[0].departmentName})` : ''));
record('A department approver is NOT exempt from redaction',
  colleagues.length > 0 && colleagues.every((e) => e.leaveType === undefined),
  'a department approver received unredacted colleague detail on the calendar');

// ---------------------------------------------------------------- A3, A8
section('Attendance reports are scoped (A3, A8)');

// Valid month parameter — a 422 here would mean the assertion tests nothing.
await mustRefuse('David reads the org monthly attendance report',
  'GET', `/attendance/monthly-report?month=${month}`, david.token);
await mustAllow('HR Admin reads the same report',
  'GET', `/attendance/monthly-report?month=${month}`, marcus.token);

const sophiaReport = await call('GET', `/attendance/monthly-report?month=${month}`, sophia.token);
const reportRows = sophiaReport.body?.data?.rows ?? sophiaReport.body?.data ?? [];
const foreignRows = Array.isArray(reportRows)
  ? reportRows.filter((r) => r.departmentName && r.departmentName !== engineering)
  : [];
record('Sophia\'s monthly report covers only her department',
  sophiaReport.status === 200 && foreignRows.length === 0,
  `status=${sophiaReport.status}, ${foreignRows.length} out-of-department row(s)`);

await mustRefuse('David reads the org daily attendance summary',
  'GET', '/attendance/summary', david.token);

// ------------------------------------------------------------------- A8b
section('Client-supplied departmentId is intersected, not honoured (A8b)');

await mustRefuse('Sophia targets another department\'s late entries',
  'GET', `/attendance/late-entries?departmentId=${outsideEngineering.departmentId}`, sophia.token);
await mustAllow('Sophia reads her OWN department\'s late entries',
  'GET', `/attendance/late-entries?departmentId=${davidEmployee.departmentId}`, sophia.token);
await mustAllow('HR Admin may target any department',
  'GET', `/attendance/late-entries?departmentId=${outsideEngineering.departmentId}`, marcus.token);

// ------------------------------------- Accounts with no employee record
section('An account not linked to an employee record is refused, not widened');

/*
 * All eight demo personas are linked to an employee, so this branch of
 * resolveDataScope was never executed by any test — mutation testing showed the
 * refusal could be replaced with an org-wide scope and every assertion still
 * passed. An unlinked account is therefore created here.
 *
 * It matters because falling through to org-wide is the worst possible
 * direction: an account with no identity would see everything.
 */
const unlinkedEmail = 'unlinked.account@company.com';
const createdUnlinked = await call('POST', '/users', SA, {
  name: 'Unlinked Account', email: unlinkedEmail, password: 'Password@123',
  role: 'Employee',
});
record('An account with no employee record can be created (non-vacuity guard)',
  createdUnlinked.status === 201,
  `got ${createdUnlinked.status}: ${createdUnlinked.body?.message} — the branch below stays untested`);

const unlinkedLogin = await login(unlinkedEmail);
record('The unlinked account can authenticate',
  !!unlinkedLogin.token, 'could not sign in, so the scope branch is still untested');

/*
 * A new account must change its password first, and that refusal is also a
 * 403 — without this step the assertions below observed the password gate,
 * never the scope branch (mutation testing found them hollow).
 */
const unlinkedChanged = unlinkedLogin.token
  ? await call('POST', '/auth/change-password', unlinkedLogin.token,
    { currentPassword: 'Password@123', newPassword: 'Unl1nked!Passw0rd-2026' })
  : null;
const unlinked = { token: unlinkedChanged?.body?.data?.accessToken };
record('The unlinked account clears the password-change gate (non-vacuity guard)',
  !!unlinked.token, `got ${unlinkedChanged?.status}: ${unlinkedChanged?.body?.message}`);

if (unlinked.token) {
  const leaveForUnlinked = await call('GET', '/leave?limit=10', unlinked.token);
  record('An unlinked account is REFUSED leave records, not given all of them',
    leaveForUnlinked.status === 403 && leaveForUnlinked.body?.code !== 'PASSWORD_CHANGE_REQUIRED',
    `got ${leaveForUnlinked.status} ${leaveForUnlinked.body?.code ?? ''} with ${leaveForUnlinked.body?.data?.length ?? 0} record(s) — ` +
    'falling through to org-wide would show an identity-less account everything');

  const attendanceForUnlinked = await call('GET', '/attendance?limit=10', unlinked.token);
  record('An unlinked account is refused attendance records',
    attendanceForUnlinked.status === 403 && attendanceForUnlinked.body?.code !== 'PASSWORD_CHANGE_REQUIRED',
    `got ${attendanceForUnlinked.status} ${attendanceForUnlinked.body?.code ?? ''}`);
}

// --------------------------------- Assigned manager decides on leave (#8)
section('Leave is decided by the assigned manager, not any same-department lead');

/*
 * The check was `isDirectManager || sameDepartment`, which made the assigned
 * manager irrelevant whenever the approver shared the department — so a Team
 * Lead could sign off leave for someone reporting to a different manager.
 *
 * The department fallback is retained for employees with NO assigned manager:
 * a strict managerId-only rule would leave those requests unapprovable by
 * anyone below org-wide, which is a worse failure than the one being fixed.
 */
const engineeringStaff = allEmployees.filter((e) => e.departmentName === engineering);
const withManager = [];
for (const emp of engineeringStaff) {
  const detail = (await call('GET', `/employees/${emp.id}`, SA)).body?.data;
  if (detail?.managerId) withManager.push({ ...emp, managerId: String(detail.managerId) });
}
record('An employee with an assigned manager exists (non-vacuity guard)',
  withManager.length > 0, 'no employee has a manager set, so the assertion below proves nothing');

if (withManager.length) {
  const subject = withManager.find((e) => String(e.managerId) !== String(lucas.user.employeeId))
    ?? withManager[0];

  const applied = await call('POST', '/leave', SA, {
    employeeId: subject.id, leaveType: 'EL',
    startDate: '2026-11-23', endDate: '2026-11-24',
    reason: 'Approver-identity test.',
  });
  record('A leave request can be raised for that employee', applied.status === 201,
    `got ${applied.status}: ${applied.body?.message}`);

  const byNonManager = await call('PATCH', `/leave/${applied.body?.data?.id}/decision`, lucas.token, {
    stage: 'Manager', action: 'Approve', comments: 'Not their manager.',
  });
  record('A same-department lead who is NOT the assigned manager is refused',
    byNonManager.status === 403,
    `got ${byNonManager.status} — approval by someone the employee does not report to`);
  record('...and the refusal explains why',
    /reports to another manager/i.test(String(byNonManager.body?.message ?? '')),
    `"${byNonManager.body?.message}"`);

  const byHr = await call('PATCH', `/leave/${applied.body?.data?.id}/decision`, marcus.token, {
    stage: 'HR', action: 'Approve', comments: 'HR acting in the manager\'s absence.',
  });
  record('An org-wide approver can still act', byHr.status === 200, `got ${byHr.status}`);
}

// ------------------------------------------------- Guest has no directory (#9)
section('Guest cannot read the employee directory');

record('Guest is refused the employee list',
  (await call('GET', '/employees?limit=5', alex.token)).status === 403,
  'an external read-only role could read names, dates of birth and phone numbers');
record('Guest is refused an individual employee record',
  (await call('GET', `/employees/${allEmployees[0].id}`, alex.token)).status === 403);
record('Guest can still read department structure (no personal data)',
  (await call('GET', '/departments?limit=5', alex.token)).status === 200,
  'structure carries no PII and is what an external auditor legitimately sees');

// ------------------------------------- Bypass roles are never narrowed
section('A role that bypasses permission checks is never confined by scope');

/*
 * The hole that let the Super Admin defect through.
 *
 * `userHasPermission` returns true for a bypass role on EVERY permission, so
 * matching a narrowing permission with it confined the role the bypass exists
 * to make unrestricted. Super Admin could not edit or delete an employee
 * outside its own department, while create stayed global because it resolves no
 * scope — an inconsistency that made the defect look like a rule.
 *
 * The previous tests exercised the role being narrowed (Department Manager) and
 * the role expected to stay wide (HR Admin), and never the role that bypasses
 * the mechanism entirely. This asserts the whole matrix instead: every
 * unrestricted role against every scoped write, so the class is covered rather
 * than the instance.
 */
const BYPASS_ROLES = [
  { label: 'Super Admin', session: eleanor },
  { label: 'HR Admin', session: marcus },
];

const scopedWrites = [
  { label: 'edit', method: 'PATCH', path: (id) => `/employees/${id}`, body: { location: 'Remote' } },
  { label: 'read reporting line', method: 'GET', path: (id) => `/employees/${id}/direct-reports` },
];

const outOfDeptTargets = allEmployees.filter(
  (e) => e.departmentName && e.departmentName !== engineering
);
record('There are out-of-department employees to act on (non-vacuity guard)',
  outOfDeptTargets.length >= scopedWrites.length * BYPASS_ROLES.length,
  `${outOfDeptTargets.length} available`);

let targetIndex = 0;
for (const role of BYPASS_ROLES) {
  // Each role's own department, so "out of department" is relative to them.
  const self = allEmployees.find((e) => String(e.id) === String(role.session.user.employeeId));
  const ownDepartment = self?.departmentName;

  for (const write of scopedWrites) {
    const target = outOfDeptTargets.find(
      (e, i) => i >= targetIndex && e.departmentName !== ownDepartment
    ) ?? outOfDeptTargets[0];
    targetIndex += 1;

    const result = await call(write.method, write.path(target.id), role.session.token, write.body);
    record(`${role.label} may ${write.label} an employee outside ${ownDepartment ?? 'their department'}`,
      result.status === 200,
      `got ${result.status}: ${result.body?.message} — an unrestricted role was confined by scope`);
  }
}

// Deleting is asserted separately: it is destructive, so it runs once against a
// target the other assertions have finished with.
const deleteTarget = outOfDeptTargets[outOfDeptTargets.length - 1];
// A soft delete separates the employee, so it carries the separation details.
const deleteResult = await call('DELETE', `/employees/${deleteTarget.id}?separationReason=Terminated&exitDate=2026-10-01`, SA);
record('Super Admin may delete an employee outside their department',
  deleteResult.status === 200,
  `got ${deleteResult.status}: ${deleteResult.body?.message}`);

// The narrowing must still work for the roles it was written for, or the fix
// has simply removed scoping instead of correcting who it applies to.
const stillNarrowed = await call('PATCH', `/employees/${outOfDeptTargets[0].id}`, sophia.token, { location: 'X' });
record('A department-scoped role is STILL confined (the fix did not remove scoping)',
  stillNarrowed.status === 403,
  `got ${stillNarrowed.status} — narrowing was removed rather than corrected`);

// ------------------------------------------- Unresolvable filter direction
section('An unresolvable department filter cannot widen a scoped result');

/*
 * The frontend resolves the department control's name to an id; an unknown name
 * resolves to undefined and the request goes out unfiltered. That is only safe
 * if server scope confines the result on its own. Asserted by employee id
 * rather than by a departmentName field, and with a non-vacuity guard: an empty
 * result would satisfy "nothing outside the department" while proving nothing.
 */
const engineeringRoster = new Set(
  allEmployees.filter((e) => e.departmentName === engineering).map((e) => String(e.id))
);
const unfilteredLate = (await call('GET', '/attendance/late-entries', sophia.token)).body?.data ?? [];
const lateEmployeeIds = [...new Set(unfilteredLate.map((r) => String(r.employeeId)))];

record("Sophia's unfiltered late entries return records (non-vacuity guard)",
  lateEmployeeIds.length > 0, 'no rows returned — the confinement assertion below would pass vacuously');
record("An unfiltered request is still confined to the caller's department",
  lateEmployeeIds.length > 0 && lateEmployeeIds.every((id) => engineeringRoster.has(id)),
  `outside department: ${lateEmployeeIds.filter((id) => !engineeringRoster.has(id)).join(', ')}`);

const orgWideLate = (await call('GET', '/attendance/late-entries', marcus.token)).body?.data ?? [];
record('An org-wide caller sees strictly more than a department-scoped one',
  orgWideLate.length > unfilteredLate.length,
  `HR Admin ${orgWideLate.length} vs Sophia ${unfilteredLate.length} — equal counts would mean scoping is not applied`);

// ------------------------------------------------- A6 / directory policy
section('Employee directory reads are org-wide; mutations are department-scoped');

// Reads: not scoped. A directory of who works here is not per-person data.
const sophiaReadsOther = await mustAllow('Sophia reads an out-of-department employee (directory)',
  'GET', `/employees/${outsideEngineering.id}`, sophia.token);
record('...with compensation stripped',
  !('baseSalary' in (sophiaReadsOther.body?.data ?? {})),
  `baseSalary leaked: ${sophiaReadsOther.body?.data?.baseSalary}`);

await mustAllow('David (Employee) reads any employee (directory)',
  'GET', `/employees/${outsideEngineering.id}`, david.token);
await mustAllow('HR Admin reads any employee',
  'GET', `/employees/${outsideEngineering.id}`, marcus.token);
await mustAllow('HR Executive reads an employee in any department',
  'GET', `/employees/${outsideEngineering.id}`, ethan.token);

// Mutations: scoped. Editing or terminating someone is a management action.
await mustRefuse('Sophia EDITS an out-of-department employee',
  'PATCH', `/employees/${outsideEngineering.id}`, sophia.token, { designation: 'Reassigned' });
await mustRefuse('Sophia removes an out-of-department employee',
  'DELETE', `/employees/${outsideEngineering.id}`, sophia.token);
await mustRefuse('Sophia reads an out-of-department employee\'s reporting line',
  'GET', `/employees/${outsideEngineering.id}/direct-reports`, sophia.token);
await mustAllow('HR Admin edits any employee',
  'PATCH', `/employees/${outsideEngineering.id}`, marcus.token, { location: 'Hybrid' });

/*
 * The department guard, exercised where it actually bites.
 *
 * In the default matrix, Department Manager holds no `employees.edit`, so its
 * mutation refusals above are the route guard firing, not the scope guard —
 * asserting only those would leave the scope guard untested. An administrator
 * granting `employees.edit` through the Permissions tab is a supported action
 * and is precisely when the scope guard becomes load-bearing, so the test
 * grants it, checks both directions, and puts the matrix back.
 */
section('Department scope holds when a department role is granted edit rights');

const originalDeptMgr = [...(((await call('GET', '/roles/matrix', SA)).body?.data ?? {})['Department Manager'] ?? [])];
await call('PUT', '/roles/Department%20Manager/permissions', SA, {
  permissions: [...originalDeptMgr, 'employees.edit'],
});

/*
 * This check is ALSO the permission cache's only end-to-end test.
 *
 * The grant above and the edit below are deliberately adjacent with no delay:
 * the permission lookup is cached for 30 seconds and the only thing that
 * clears it is a post-write hook on the Role schema (`role.module.js` has no
 * direct `invalidatePermissionCache()` call, on purpose — one mechanism, not
 * two). So a 403 here does not mean the scope guard is wrong; it means the
 * write did not invalidate the cache.
 *
 * It failed for exactly that reason until 2026-09-25, and the fault was in
 * `tests/helpers/memory-db.mjs`, which ran `execPre` on the save path and never called
 * `execPost` on ANY path. The hooks were registered, correct, and unit-tested
 * by `tests/verify-permission-cache.mjs` — which runs them directly — and never
 * fired by a write.
 */
if (insideEngineering) {
  await mustAllow('Sophia (now with employees.edit) edits an IN-department employee',
    'PATCH', `/employees/${insideEngineering.id}`, sophia.token, { location: 'Remote' });
}
await mustRefuse('Sophia (now with employees.edit) still cannot edit OUT of department',
  'PATCH', `/employees/${outsideEngineering.id}`, sophia.token, { location: 'Remote' });

// Granting edit must not have granted salary edit along with it.
const salaryBeforeDeptEdit = (await call('GET', `/employees/${insideEngineering.id}`, SA)).body?.data?.baseSalary;
await call('PATCH', `/employees/${insideEngineering.id}`, sophia.token, { baseSalary: 777777 });
const salaryAfterDeptEdit = (await call('GET', `/employees/${insideEngineering.id}`, SA)).body?.data?.baseSalary;
record('Department Manager with edit rights still cannot write salary',
  salaryBeforeDeptEdit === salaryAfterDeptEdit,
  `${salaryBeforeDeptEdit} -> ${salaryAfterDeptEdit}`);

await call('PUT', '/roles/Department%20Manager/permissions', SA, { permissions: originalDeptMgr });

// The permission must be read directly, not inferred from other domains.
section('employees.view_dept is declared, not derived');

const catalogue = (await call('GET', '/roles/catalog', SA)).body?.data;
record('employees.view_dept appears in the permission catalogue',
  (catalogue?.permissions ?? []).some((p) => p.key === 'employees.view_dept'),
  'missing from the catalogue, so it cannot be edited in the Permissions tab');

const matrix = (await call('GET', '/roles/matrix', SA)).body?.data ?? {};
record('Department Manager and Team Lead hold employees.view_dept',
  (matrix['Department Manager'] ?? []).includes('employees.view_dept')
  && (matrix['Team Lead'] ?? []).includes('employees.view_dept'),
  `DM=${(matrix['Department Manager'] ?? []).includes('employees.view_dept')} TL=${(matrix['Team Lead'] ?? []).includes('employees.view_dept')}`);
record('HR Admin and HR Executive do NOT hold it',
  !(matrix['HR Admin'] ?? []).includes('employees.view_dept')
  && !(matrix['HR Executive'] ?? []).includes('employees.view_dept'));

/*
 * Regression guard for the reason this permission replaced a derivation.
 *
 * The previous rule inferred department scope from permissions in OTHER
 * domains, so granting HR Executive `attendance.view` through the Permissions
 * tab would have silently changed who could modify employee records. Scope must
 * now be unaffected by any permission other than employees.view_dept.
 */
section('Cross-domain permission changes do not move employee scope');

const originalHrExec = [...(matrix['HR Executive'] ?? [])];
await call('PUT', '/roles/HR%20Executive/permissions', SA, {
  permissions: originalHrExec.filter((p) => p !== 'attendance.view'),
});
await mustAllow('HR Executive still edits any employee after losing attendance.view',
  'PATCH', `/employees/${outsideEngineering.id}`, ethan.token, { location: 'Onsite' });
await call('PUT', '/roles/HR%20Executive/permissions', SA, { permissions: originalHrExec });

// ---------------------------------------------------- AUTH-2 (salary write)
section('Salary is not writable by roles that cannot read it (AUTH-2)');

const salaryTarget = insideEngineering ?? outsideEngineering;
const originalSalary = (await call('GET', `/employees/${salaryTarget.id}`, SA)).body?.data?.baseSalary;

const ethanSees = (await call('GET', `/employees/${salaryTarget.id}`, ethan.token)).body?.data;
record('HR Executive cannot READ baseSalary',
  !('baseSalary' in (ethanSees ?? {})), `saw ${ethanSees?.baseSalary}`);

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THIS BLOCK ASSERTED BEHAVIOUR THAT WAS DELIBERATELY REMOVED IN PHASE 2E.
 *
 * It expected `status === 200` with the detail "fields should drop silently,
 * not 403", and a fourth check that the non-sensitive `designation` applied
 * anyway. Both describe the OLD rule. `assertNoSensitiveChanges` in
 * employee.service.js refuses the request:
 *
 *   "an HR Executive correcting a salary was told it had worked when it had
 *    not. Where a fix can either make the value present or make the failure
 *    loud, the loud one is correct."
 *
 * So the suite carried two failures that were the test being wrong, and a
 * run reading 91/3 trained everyone to treat three failures as the resting
 * state — which is where the next real failure would have landed.
 *
 * The rule has two halves and this now tests both, because only testing the
 * refusal would pass against a guard that refused everything:
 *
 *   A REAL CHANGE to a sensitive field  → 403, and NOTHING applies, not even
 *                                          the legitimate field beside it.
 *   AN UNCHANGED ECHO of the same field → accepted, field dropped. The edit
 *                                          drawer submits the whole form, so
 *                                          refusing echoes would break
 *                                          ordinary editing while protecting
 *                                          nothing.
 * ─────────────────────────────────────────────────────────────────────────
 */
const originalDesignation = (await call('GET', `/employees/${salaryTarget.id}`, SA)).body?.data?.designation;

const ethanWrite = await call('PATCH', `/employees/${salaryTarget.id}`, ethan.token, {
  designation: 'Senior Software Engineer', baseSalary: 999999, accountNumber: '00000000',
});
record('HR Executive\'s attempt to CHANGE salary is refused',
  ethanWrite.status === 403,
  `got ${ethanWrite.status}: ${ethanWrite.body?.message ?? ''} — a silently discarded salary `
  + 'correction reports success for work that did not happen (Phase 2e)');
record('...and the refusal names the fields and the permission',
  /baseSalary/.test(ethanWrite.body?.message ?? '')
  && /accountNumber/.test(ethanWrite.body?.message ?? '')
  && /View Compensation Data/.test(ethanWrite.body?.message ?? ''),
  `message was: ${ethanWrite.body?.message ?? '(none)'}`);

const afterEthan = (await call('GET', `/employees/${salaryTarget.id}`, SA)).body?.data;
record('...baseSalary is UNCHANGED',
  afterEthan?.baseSalary === originalSalary,
  `${originalSalary} -> ${afterEthan?.baseSalary}`);
record('...accountNumber is unchanged',
  afterEthan?.accountNumber !== '00000000',
  `accountNumber became ${afterEthan?.accountNumber}`);
record('...and the whole request was refused, so designation did NOT apply either',
  afterEthan?.designation === originalDesignation,
  `designation moved ${originalDesignation} -> ${afterEthan?.designation}, so the refusal was partial`);

/*
 * The other half of the boundary. Without this, a guard that refused every
 * payload mentioning a sensitive key would pass every check above.
 */
const ethanEcho = await call('PATCH', `/employees/${salaryTarget.id}`, ethan.token, {
  designation: 'Staff Software Engineer',
  baseSalary: originalSalary,
  accountNumber: afterEthan?.accountNumber,
});
record('An UNCHANGED echo of a sensitive field is accepted, not refused',
  ethanEcho.status === 200,
  `got ${ethanEcho.status}: ${ethanEcho.body?.message ?? ''} — the edit drawer submits the `
  + 'whole form, so refusing echoes breaks ordinary editing');

const afterEcho = (await call('GET', `/employees/${salaryTarget.id}`, SA)).body?.data;
record('...and the non-sensitive field in that request DID apply',
  afterEcho?.designation === 'Staff Software Engineer',
  `designation is ${afterEcho?.designation}`);
record('...while baseSalary still holds its original value',
  afterEcho?.baseSalary === originalSalary,
  `${originalSalary} -> ${afterEcho?.baseSalary}`);

// The positive direction: without this, the above would pass with the endpoint
// broken for everyone.
const marcusWrite = await call('PATCH', `/employees/${salaryTarget.id}`, marcus.token, { baseSalary: 123456 });
const afterMarcus = (await call('GET', `/employees/${salaryTarget.id}`, SA)).body?.data;
record('HR Admin (holds view_salary) CAN write baseSalary',
  marcusWrite.status === 200 && afterMarcus?.baseSalary === 123456,
  `status=${marcusWrite.status}, salary=${afterMarcus?.baseSalary}`);

// -------------------------------------------------------------------- A9
section('Overtime and correction queues are scoped (A9)');

const sophiaOt = await call('GET', '/attendance/overtime', sophia.token);
const otRows = sophiaOt.body?.data ?? [];
const foreignOt = otRows.filter((o) => o.departmentName && o.departmentName !== engineering);
record('Sophia\'s overtime queue holds only her department',
  sophiaOt.status === 200 && foreignOt.length === 0,
  `${foreignOt.length} out-of-department request(s)` +
  (foreignOt[0] ? `: ${foreignOt[0].employeeName} (${foreignOt[0].departmentName})` : ''));

const davidOt = await call('GET', '/attendance/overtime', david.token);
const davidForeignOt = (davidOt.body?.data ?? []).filter(
  (o) => String(o.employeeId) !== String(david.user.employeeId)
);
record('David\'s overtime queue holds only his own requests',
  davidOt.status === 200 && davidForeignOt.length === 0,
  `${davidForeignOt.length} colleague request(s) leaked`);

const davidCorr = await call('GET', '/attendance/corrections', david.token);
const davidForeignCorr = (davidCorr.body?.data ?? []).filter(
  (c) => String(c.employeeId) !== String(david.user.employeeId)
);
record('David\'s correction queue holds only his own requests',
  davidCorr.status === 200 && davidForeignCorr.length === 0,
  `${davidForeignCorr.length} colleague request(s) leaked`);

// -------------------------------------------------------------------- E1
section('Organisation payroll totals require payroll.view (E1)');

await mustRefuse('David reads the org payroll summary',
  'GET', `/payroll/summary?cycle=${month}`, david.token);
await mustAllow('Payroll Manager reads the org payroll summary',
  'GET', `/payroll/summary?cycle=${month}`, rachel.token);
await mustRefuse('Guest reads the org payroll summary',
  'GET', `/payroll/summary?cycle=${month}`, alex.token);

// ------------------------------------------------------------- Dashboard
section('Dashboard leave queue is scoped');

const sophiaDash = (await call('GET', '/dashboard', sophia.token)).body?.data ?? {};
const queue = sophiaDash.pendingLeaveRequests ?? [];
const engineeringIds = new Set(
  allEmployees.filter((e) => e.departmentName === engineering).map((e) => String(e.id))
);
const foreignQueue = queue.filter((q) => q.employeeId && !engineeringIds.has(String(q.employeeId)));
record('Sophia\'s dashboard queue holds only her department',
  foreignQueue.length === 0,
  `${foreignQueue.length} out-of-department request(s)` +
  (foreignQueue[0] ? `: ${foreignQueue[0].employee ?? foreignQueue[0].name}` : ''));

// ------------------------------------------------------- Team Lead parity
section('Team Lead is department-scoped, same as Department Manager');

await mustAllow('Lucas (Team Lead) READS an out-of-department employee (directory)',
  'GET', `/employees/${outsideEngineering.id}`, lucas.token);
await mustRefuse('Lucas EDITS an out-of-department employee',
  'PATCH', `/employees/${outsideEngineering.id}`, lucas.token, { designation: 'Reassigned' });
await mustRefuse('Lucas targets another department\'s late entries',
  'GET', `/attendance/late-entries?departmentId=${outsideEngineering.departmentId}`, lucas.token);

// -------------------------------------------------- HR stays org-wide
section('HR Executive and HR Admin remain org-wide for reads');

await mustAllow('HR Executive reads the org monthly report',
  'GET', `/attendance/monthly-report?month=${month}`, ethan.token);
await mustAllow('HR Admin reads the org leave list',
  'GET', '/leave?limit=50', marcus.token);

// -------------------------------------------------------- Self-service
section('Self-service is intact for every role');

await mustAllow('David reads his own attendance calendar',
  'GET', `/attendance/calendar?month=${month}`, david.token);
await mustAllow('David reads his own dashboard', 'GET', '/dashboard', david.token);
await mustAllow('David reads his own profile', 'GET', '/profile', david.token);
await mustAllow('David lists his own leave', 'GET', '/leave?limit=50', david.token);
await mustRefuse('David reads another employee\'s attendance calendar',
  'GET', `/attendance/calendar?month=${month}&employeeId=${outsideEngineering.id}`, david.token);

console.log(`\n${'='.repeat(64)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((f) => console.log(`  - ${f}`));
}
console.log('='.repeat(64));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
