/**
 * End-to-end API exercise.
 *
 * Boots the real Express app over an in-memory store, loads the real seed, then
 * signs in as each demo account and calls the endpoints the frontend calls —
 * over real HTTP, through the real middleware, RBAC and controllers.
 *
 * What this does NOT cover: MongoDB's own behaviour. Aggregation pipelines
 * return empty (they are listed at the end as unexercised), and transactions
 * commit trivially. Anything depending on those needs a live database.
 */
import '../src/models/index.js';
import { installMemoryDatabase, assertIndexConstraintsVerified, unexercised } from './helpers/memory-db.mjs';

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


/*
 * Statutory blocks signed off IN MEMORY for this run only; the shipped config
 * stays unconfirmed. Without it the engine refuses every payslip, and the
 * payroll flows below would be asserting against an empty cycle.
 */
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;
const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
DEFAULT_SETTINGS.payrollRules.pfContributionBasis = 'CEILING';

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');

// The seed exits the process on success; intercept that.
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

let passed = 0, failed = 0;
const skipped = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

async function call(method, path, { token, body } = {}) {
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
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}

/** Asserts a GET returns 200 and reports the payload size. */
async function ok(label, path, token, expectArray = false) {
  const r = await call('GET', path, { token });
  const data = r.body?.data;
  const count = Array.isArray(data) ? data.length : data ? 1 : 0;
  check(`${label.padEnd(46)} GET ${path.split('?')[0]}`,
    r.status === 200 && (!expectArray || Array.isArray(data)),
    `status=${r.status} message=${r.body?.message ?? ''}`);
  return { ...r, count };
}

// ------------------------------------------------------------------ Auth
section('Authentication — all eight demo accounts');

const ACCOUNTS = [
  ['eleanor.vance@company.com', 'Super Admin'],
  ['marcus.sterling@company.com', 'HR Admin'],
  ['ethan.wright@company.com', 'HR Executive'],
  ['sophia.chen@company.com', 'Department Manager'],
  ['rachel.green@company.com', 'Payroll Manager'],
  ['lucas.moreno@company.com', 'Team Lead'],
  ['david.kim@company.com', 'Employee'],
  ['alex.rivera@guest.com', 'Guest'],
];

const tokens = {};
for (const [email, role] of ACCOUNTS) {
  const r = await call('POST', '/auth/login', { body: { email, password: 'Password@123' } });
  const user = r.body?.data?.user;
  check(`Login as ${role.padEnd(20)} (${email})`,
    r.status === 200 && !!r.body?.data?.accessToken && user?.role === role,
    `status=${r.status} role=${user?.role} msg=${r.body?.message}`);
  if (r.body?.data?.accessToken) tokens[role] = r.body.data.accessToken;
}

const SA = tokens['Super Admin'];
const EMP = tokens['Employee'];
const GUEST = tokens['Guest'];
const MGR = tokens['Department Manager'];
const PAY = tokens['Payroll Manager'];

check('Wrong password is rejected',
  (await call('POST', '/auth/login', { body: { email: 'david.kim@company.com', password: 'WrongPass@1' } })).status === 401);
check('Unknown email gives the same generic failure (no account enumeration)',
  (await call('POST', '/auth/login', { body: { email: 'nobody@nowhere.com', password: 'Password@123' } })).status === 401);

const me = await call('GET', '/auth/me', { token: SA });
check('GET /auth/me returns the signed-in user', me.status === 200 && me.body?.data?.user?.email === 'eleanor.vance@company.com',
  `status=${me.status}`);
check('user.id is the employee id (the contract the UI relies on)',
  me.body?.data?.user?.id === me.body?.data?.user?.employeeId,
  `id=${me.body?.data?.user?.id} employeeId=${me.body?.data?.user?.employeeId}`);

// -------------------------------------------------------------- Employees
section('Employees — the exact calls the list page makes');

const empList = await ok('Employee list, default sort', '/employees?page=1&limit=10&sortBy=fullName&sortOrder=asc', SA, true);
check('Employee list is populated', empList.count > 0, `got ${empList.count} rows`);
check('Employee list carries pagination meta',
  !!empList.body?.meta && typeof empList.body.meta.totalItems === 'number',
  JSON.stringify(empList.body?.meta));
check('Employee rows include fullName', typeof empList.body?.data?.[0]?.fullName === 'string' && empList.body.data[0].fullName.includes(' '),
  JSON.stringify(empList.body?.data?.[0]?.fullName));
check('Employee rows include departmentName', typeof empList.body?.data?.[0]?.departmentName === 'string');

const firstEmployeeId = empList.body?.data?.[0]?.id;
await ok('Employee detail by id', `/employees/${firstEmployeeId}`, SA);
await ok('Employee list, search filter', '/employees?search=chen&page=1&limit=10', SA, true);
await ok('Employee list, status filter', '/employees?status=Active&page=1&limit=10', SA, true);

for (const key of ['firstName', 'lastName', 'email', 'joinDate', 'designation', 'department', 'status', 'baseSalary', 'employeeCode', 'createdAt']) {
  const r = await call('GET', `/employees?sortBy=${key}&sortOrder=desc&limit=5`, { token: SA });
  check(`Employee sort by ${key.padEnd(14)} accepted`, r.status === 200, `status=${r.status} ${r.body?.errors?.[0]?.message ?? ''}`);
}

const salaryVisible = await call('GET', '/employees?limit=1', { token: SA });
check('Super Admin sees baseSalary', 'baseSalary' in (salaryVisible.body?.data?.[0] ?? {}));
const salaryHidden = await call('GET', '/employees?limit=1', { token: GUEST });
check('Guest does NOT see baseSalary', !('baseSalary' in (salaryHidden.body?.data?.[0] ?? {})),
  JSON.stringify(Object.keys(salaryHidden.body?.data?.[0] ?? {})));

// ------------------------------------------------------------ Other pages
section('Every remaining page the UI loads');

await ok('Departments list', '/departments?limit=100', SA, true);
await ok('Designations list', '/designations', SA, true);
await ok('Attendance list', '/attendance?limit=200', SA, true);
await ok('Attendance today (self)', '/attendance/today', EMP);
await ok('Attendance shifts', '/attendance/shifts', SA, true);
await ok('Attendance overtime queue', '/attendance/overtime', SA, true);
await ok('Attendance corrections queue', '/attendance/corrections', SA, true);
await ok('Leave list', '/leave?limit=200', SA, true);
await ok('Leave balances (self)', '/leave/balances', EMP);
await ok('Leave calendar', `/leave/calendar?month=${new Date().toISOString().slice(0, 7)}`, SA);
await ok('Leave notifications', '/leave/notifications', EMP, true);
await ok('Payroll list', '/payroll?limit=200', SA, true);
await ok('Payroll summary', '/payroll/summary', PAY);
await ok('Salary structures', '/payroll/salary-structures', PAY, true);
await ok('Salary history', '/payroll/salary-history', PAY, true);
await ok('Payroll adjustments', '/payroll/adjustments', PAY, true);
await ok('Performance reviews', '/performance/reviews?limit=200', SA, true);
await ok('Performance goals', '/performance/goals?limit=200', SA, true);
await ok('Performance feedback', '/performance/feedback', SA, true);
await ok('Performance promotions', '/performance/promotions', SA, true);
await ok('Appraisal cycles', '/performance/cycles', SA, true);
await ok('Notifications', '/notifications?limit=200', SA, true);
await ok('Notification stats', '/notifications/stats', SA);
await ok('Settings (full)', '/settings', SA);
await ok('Roles list', '/roles', SA, true);
await ok('Permission matrix', '/roles/matrix', SA);
await ok('Permission catalogue', '/roles/catalog', SA);
await ok('Users list', '/users?limit=50', SA, true);
await ok('Profile (self)', '/profile', EMP);
await ok('Profile documents', '/profile/documents', EMP, true);
await ok('Profile timeline', '/profile/timeline', EMP, true);
await ok('Trainees', '/trainees?limit=200', SA, true);
await ok('Trainee batches', '/trainees/batches', SA, true);
await ok('Certificate templates', '/certificates/templates', SA, true);
await ok('Issued certificates', '/certificates?limit=200', SA, true);
await ok('Audit log', '/audit-logs?limit=50', SA, true);
await ok('Dashboard', '/dashboard', SA);
await ok('Dashboard (employee view)', '/dashboard', EMP);
await ok('Global search', '/dashboard/search?q=chen', SA);
await ok('Reports data bundle', '/reports/data', SA);
await ok('Saved reports', '/reports/saved', SA, true);
await ok('Scheduled reports', '/reports/scheduled', SA, true);

const publicConfig = await call('GET', '/config');
check('Public /config is reachable without a token', publicConfig.status === 200, `status=${publicConfig.status}`);

// ----------------------------------------------------------------- Writes
section('Write operations');

const created = await call('POST', '/employees', {
  token: SA,
  body: {
    firstName: 'Test', lastName: 'Candidate', email: 'test.candidate@company.com',
    phone: '9876543210',
    departmentId: empList.body?.data?.[0]?.departmentId,
    pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '234567890123', uan: '100200300400',
    designation: 'Software Engineer', employmentType: 'Full-Time',
    joinDate: '2026-01-05', baseSalary: 90000,
  },
});
check('Create employee', created.status === 201, `status=${created.status} ${created.body?.message} ${JSON.stringify(created.body?.errors ?? '')}`);
const newId = created.body?.data?.id;

const dup = await call('POST', '/employees', {
  token: SA,
  body: {
    firstName: 'Test', lastName: 'Candidate', email: 'test.candidate@company.com',
    departmentId: empList.body?.data?.[0]?.departmentId,
    pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '234567890123', uan: '100200300400',
    designation: 'Software Engineer', employmentType: 'Full-Time', joinDate: '2026-01-05',
    // baseSalary is required on create. Omitting it made this request fail
    // VALIDATION before the duplicate check ran, so the assertion would have
    // passed on a 409 for the wrong reason had the status test been loose.
    baseSalary: 88000,
  },
});
check('Duplicate email is rejected with a conflict', dup.status === 409, `status=${dup.status}`);

const patched = await call('PATCH', `/employees/${newId}`, { token: SA, body: { designation: 'Senior Software Engineer' } });
check('Update employee', patched.status === 200 && patched.body?.data?.designation === 'Senior Software Engineer', `status=${patched.status}`);

const clockIn = await call('POST', '/attendance/clock-in', { token: EMP, body: {} });
check('Clock in', [200, 201, 409].includes(clockIn.status), `status=${clockIn.status} ${clockIn.body?.message}`);

const applyLeave = await call('POST', '/leave', {
  token: EMP,
  body: { leaveType: 'Earned / Privilege Leave', startDate: '2026-12-01', endDate: '2026-12-03', reason: 'Planned family holiday abroad.' },
});
check('Apply for leave', applyLeave.status === 201, `status=${applyLeave.status} ${applyLeave.body?.message} ${JSON.stringify(applyLeave.body?.errors ?? '')}`);

const badLeave = await call('POST', '/leave', {
  token: EMP,
  body: { leaveType: 'Annual Paid Time Off (PTO)', startDate: '2026-12-10', endDate: '2026-12-01', reason: 'Reversed dates should fail.' },
});
check('Leave with reversed dates is rejected', badLeave.status === 422, `status=${badLeave.status}`);

const announce = await call('POST', '/notifications', {
  token: SA, body: { title: 'E2E test announcement', message: 'Posted by the verification suite.', category: 'announcement', priority: 'low' },
});
check('Publish announcement', announce.status === 201, `status=${announce.status} ${announce.body?.message}`);

const settingsWrite = await call('PUT', '/settings/theme', {
  token: SA, body: { mode: 'dark', accentColor: 'indigo', density: 'comfortable', showCompanyLogo: true, enableAnimations: true, sidebarCollapsedByDefault: false },
});
check('Update a settings section', settingsWrite.status === 200, `status=${settingsWrite.status} ${settingsWrite.body?.message}`);

const badSettings = await call('PUT', '/settings/attendanceRules', {
  token: SA, body: { standardWorkHoursPerDay: 8, shiftStartTime: '25:00', shiftEndTime: '18:00', gracePeriodMinutes: 15, halfDayHoursThreshold: 4, overtimeThresholdHours: 8, overtimeRateMultiplier: 1.5, weekendDays: ['Saturday'], autoClockOutEnabled: false, autoClockOutTime: '22:00', requireGeofencing: false },
});
check('Invalid settings are rejected', badSettings.status === 422, `status=${badSettings.status}`);

// ------------------------------------------------------------------ RBAC
section('Authorisation enforced over real HTTP');

const guestPayroll = await call('GET', '/payroll?limit=10', { token: GUEST });
check('Guest cannot list org payroll', guestPayroll.status === 403, `status=${guestPayroll.status}`);
const guestSettings = await call('GET', '/settings', { token: GUEST });
check('Guest cannot read settings', guestSettings.status === 403, `status=${guestSettings.status}`);
const guestUsers = await call('GET', '/users', { token: GUEST });
check('Guest cannot list user accounts', guestUsers.status === 403, `status=${guestUsers.status}`);
const empDelete = await call('DELETE', `/employees/${newId}`, { token: EMP });
check('Employee cannot delete an employee', empDelete.status === 403, `status=${empDelete.status}`);
const empRoles = await call('PUT', '/roles/Employee/permissions', { token: EMP, body: { permissions: ['payroll.manage'] } });
check('Employee cannot rewrite the permission matrix', empRoles.status === 403, `status=${empRoles.status}`);
const noToken = await call('GET', '/employees');
check('Anonymous request is rejected', noToken.status === 401, `status=${noToken.status}`);
const mgrEmployees = await call('GET', '/employees?limit=100', { token: MGR });
check('Department Manager can list employees', mgrEmployees.status === 200, `status=${mgrEmployees.status}`);

// --------------------------------------------------------------- Sessions
section('Session lifecycle');

const loginForLogout = await call('POST', '/auth/login', { body: { email: 'david.kim@company.com', password: 'Password@123' } });
const tempToken = loginForLogout.body?.data?.accessToken;
const tempRefresh = loginForLogout.body?.data?.refreshToken;
check('Token works before logout', (await call('GET', '/auth/me', { token: tempToken })).status === 200);

const loggedOut = await call('POST', '/auth/logout', { token: tempToken, body: { refreshToken: tempRefresh } });
check('Logout succeeds', loggedOut.status === 200, `status=${loggedOut.status}`);

const reuse = await call('POST', '/auth/refresh', { body: { refreshToken: tempRefresh } });
check('Refresh token cannot be reused after logout (session really ends)', reuse.status === 401,
  `status=${reuse.status} — a 200 here would mean logout did not terminate the session`);


// ------------------------------------------- Imports must not invent data
section('Bulk import rejects incomplete rows instead of back-filling them');

const incompleteImport = await call('POST', '/employees/bulk-import', {
  token: SA,
  body: { employees: [{ firstName: 'No', lastName: 'Designation', email: 'no.designation@company.com',
    departmentId: empList.body?.data?.[0]?.departmentId }] },
});
check('A row missing designation and joinDate is rejected, not defaulted',
  incompleteImport.status === 422, `status=${incompleteImport.status}`);
check('The rejection names the missing fields',
  JSON.stringify(incompleteImport.body?.errors ?? '').includes('designation'),
  JSON.stringify(incompleteImport.body?.errors ?? ''));

const completeImport = await call('POST', '/employees/bulk-import', {
  token: SA,
  body: { employees: [{ firstName: 'Complete', lastName: 'Row', email: 'complete.row@company.com',
    departmentId: empList.body?.data?.[0]?.departmentId, designation: 'Software Engineer',
    employmentType: 'Full-Time', joinDate: '2026-02-01', baseSalary: 600000 }] },
});
check('A complete row imports successfully',
  [200, 201].includes(completeImport.status), `status=${completeImport.status} ${completeImport.body?.message}`);

// ------------------------------------------------- Dashboard is real data
section('Dashboard blocks carry real data, not placeholders');

const dash = await call('GET', '/dashboard', { token: SA });
const D = dash.body?.data ?? {};

check('Dashboard responds', dash.status === 200, `status=${dash.status}`);
check('Headcount is derived from seeded employees',
  D.organisation?.headcount > 0, `headcount=${D.organisation?.headcount}`);
check('Growth trend has 6 monthly points',
  Array.isArray(D.growthTrend) && D.growthTrend.length === 6, `len=${D.growthTrend?.length}`);
check('Growth trend headcount is non-zero (computed from join dates)',
  D.growthTrend?.some((p) => p.headcount > 0), JSON.stringify(D.growthTrend?.[5]));
check('Attendance trend has 7 daily points',
  Array.isArray(D.attendanceTrend) && D.attendanceTrend.length === 7, `len=${D.attendanceTrend?.length}`);
check('Attendance trend reflects seeded records',
  D.attendanceTrend?.some((p) => p.present + p.remote + p.leave + p.absent > 0),
  JSON.stringify(D.attendanceTrend?.slice(-2)));
check('Department analytics cover the seeded departments',
  Array.isArray(D.departmentAnalytics) && D.departmentAnalytics.length === 6, `len=${D.departmentAnalytics?.length}`);
check('Department analytics compute real utilisation',
  D.departmentAnalytics?.every((d) => /^\d+%$/.test(d.utilization)),
  JSON.stringify(D.departmentAnalytics?.[0]));
check('Department headcounts are real',
  D.departmentAnalytics?.some((d) => d.count > 0), JSON.stringify(D.departmentAnalytics?.[0]));
check('New joiners list is populated from employees',
  Array.isArray(D.newJoiners) && D.newJoiners.length > 0 && !!D.newJoiners[0].name,
  JSON.stringify(D.newJoiners?.[0]));
check('New joiners carry the fields the card renders',
  D.newJoiners?.every((j) => 'name' in j && 'role' in j && 'department' in j && 'status' in j && 'startDate' in j));
check('Announcements come from published notifications',
  Array.isArray(D.announcements) && D.announcements.every((a) => 'title' in a && 'category' in a && 'date' in a && 'author' in a),
  JSON.stringify(D.announcements?.[0]));
check('Upcoming holidays come from settings',
  Array.isArray(D.upcomingHolidays) && D.upcomingHolidays.every((h) => 'name' in h && 'date' in h && 'duration' in h),
  JSON.stringify(D.upcomingHolidays?.[0]));
check('Recent activity is drawn from the audit log',
  Array.isArray(D.recentActivity), `type=${typeof D.recentActivity}`);
check('Leave stats are grouped by configured leave type',
  Array.isArray(D.leaveStats) && D.leaveStats.every((l) => 'name' in l && 'value' in l && 'color' in l),
  JSON.stringify(D.leaveStats));
check('Pending leave queue carries the fields the approval card renders',
  Array.isArray(D.pendingLeaveRequests)
    && D.pendingLeaveRequests.every((r) => 'employee' in r && 'department' in r && 'dates' in r && 'type' in r),
  JSON.stringify(D.pendingLeaveRequests?.[0]));

const mgrDash = await call('GET', '/dashboard', { token: MGR });
const M = mgrDash.body?.data ?? {};
check('Manager dashboard includes a real team roster',
  Array.isArray(M.team) && M.team.length > 0 && !!M.team[0].name, `len=${M.team?.length}`);
check('Team members carry presence and OKR progress',
  M.team?.every((t) => 'presence' in t && 'okrProgress' in t && 'pendingLeaveRequests' in t),
  JSON.stringify(M.team?.[0]));
check('Team presence uses the four labels the board renders',
  M.team?.every((t) => ['In Office', 'Remote', 'On Leave', 'Out of Office'].includes(t.presence)),
  [...new Set(M.team?.map((t) => t.presence))].join(', '));
check('Team OKR breakdown sums to a sensible total',
  Array.isArray(M.teamOkr) && M.teamOkr.reduce((sum, b) => sum + b.value, 0) <= 100,
  JSON.stringify(M.teamOkr));

const teamEndpoint = await call('GET', '/dashboard/team', { token: MGR });
check('GET /dashboard/team returns the roster the team page renders',
  teamEndpoint.status === 200 && Array.isArray(teamEndpoint.body?.data) && teamEndpoint.body.data.length > 0,
  `status=${teamEndpoint.status} len=${teamEndpoint.body?.data?.length}`);

const empDash = await call('GET', '/dashboard', { token: EMP });
check('Employee dashboard gets holidays but not org analytics',
  Array.isArray(empDash.body?.data?.upcomingHolidays) && !empDash.body?.data?.departmentAnalytics,
  `holidays=${empDash.body?.data?.upcomingHolidays?.length} deptAnalytics=${!!empDash.body?.data?.departmentAnalytics}`);
check('Guest dashboard exposes no organisation analytics',
  !(await call('GET', '/dashboard', { token: GUEST })).body?.data?.departmentAnalytics);


// ------------------------------------- Attendance record invariants (#17)
section('An attendance record cannot describe an impossible state');

const { AttendanceRecord: AttModel, normaliseTimeOfDay } = await import('../src/models/attendance.model.js');
const { Employee: EmpModel } = await import('../src/models/employee.model.js');
const invariantEmployee = await EmpModel.findOne({}).lean();

/*
 * A record was observed with checkOut set AND isOnBreak true — a break still
 * running after the shift ended. It also mixed time formats: checkIn "03:51 PM"
 * against checkOut "15:51", which could not be compared without knowing which
 * was which, and produced workHours 0.
 *
 * Both are enforced on save, so every write path is covered rather than the one
 * route that happened to be found.
 */
const impossible = await AttModel.create({
  employee: invariantEmployee._id,
  // A date the seed never writes, so the (employee, date) unique index cannot collide.
  date: '2001-01-02',
  checkIn: '03:51 PM',
  checkOut: '15:51',
  isOnBreak: true,
  breakStartTime: '01:00 PM',
  status: 'Present',
});

check('A break cannot still be running after clock-out',
  impossible.isOnBreak === false && impossible.breakStartTime === null,
  `isOnBreak=${impossible.isOnBreak}, breakStartTime=${impossible.breakStartTime}`);
check('Stored times share one format',
  /AM|PM/.test(impossible.checkIn) && /AM|PM/.test(impossible.checkOut),
  `checkIn="${impossible.checkIn}" checkOut="${impossible.checkOut}"`);
check('A 24-hour checkOut is converted, not mangled',
  impossible.checkOut === '03:51 PM', `got "${impossible.checkOut}"`);
check('normaliseTimeOfDay handles midnight and noon',
  normaliseTimeOfDay('00:30') === '12:30 AM' && normaliseTimeOfDay('12:05') === '12:05 PM',
  `${normaliseTimeOfDay('00:30')} / ${normaliseTimeOfDay('12:05')}`);

await AttModel.deleteOne({ _id: impossible._id });

// ------------------------------------------ Seed depth: no empty screens
section('Seed provides enough data to exercise every screen');

/** Asserts an endpoint returns a non-empty collection. */
async function populated(label, path, token, min = 1) {
  const r = await call('GET', path, { token });
  const data = r.body?.data;
  const count = Array.isArray(data) ? data.length : 0;
  check(`${label.padEnd(42)} has ${min}+ record(s)`, r.status === 200 && count >= min,
    `status=${r.status} count=${count}`);
  return count;
}

await populated('Employees', '/employees?limit=100', SA, 30);
await populated('Departments', '/departments?limit=100', SA, 6);
await populated('Designations', '/designations', SA, 10);
await populated('Attendance records', '/attendance?limit=200', SA, 100);
check('Attendance list rejects a limit above the documented cap',
  (await call('GET', '/attendance?limit=500', { token: SA })).status === 422);
await populated('Shifts', '/attendance/shifts', SA, 3);
await populated('Overtime requests', '/attendance/overtime', SA, 3);
await populated('Correction requests', '/attendance/corrections', SA, 3);
await populated('Leave requests', '/leave?limit=100', SA, 5);
await populated('Payslips', '/payroll?limit=200', SA, 50);
await populated('Salary structures', '/payroll/salary-structures', PAY, 30);
await populated('Payroll adjustments', '/payroll/adjustments', PAY, 3);
await populated('Performance reviews', '/performance/reviews?limit=100', SA, 5);
await populated('Performance goals', '/performance/goals?limit=100', SA, 5);
await populated('Continuous feedback', '/performance/feedback', SA, 3);
await populated('Promotions', '/performance/promotions', SA, 2);
await populated('Appraisal cycles', '/performance/cycles', SA, 1);
await populated('Notifications', '/notifications?limit=100', SA, 3);
await populated('Users', '/users?limit=50', SA, 8);
await populated('Roles', '/roles', SA, 8);
await populated('Trainees', '/trainees?limit=100', SA, 2);
await populated('Trainee batches', '/trainees/batches', SA, 1);
await populated('Certificate templates', '/certificates/templates', SA, 1);
await populated('Issued certificates', '/certificates?limit=100', SA, 3);
await populated('Saved reports', '/reports/saved', SA, 3);
await populated('Scheduled reports', '/reports/scheduled', SA, 2);
await populated('Audit log', '/audit-logs?limit=100', SA, 5);

// Blocks that were previously empty because the seed lacked the source data.
const seededDash = (await call('GET', '/dashboard', { token: SA })).body?.data ?? {};
check('Birthdays and anniversaries are populated (dates of birth are seeded)',
  Array.isArray(seededDash.celebrations) && seededDash.celebrations.length > 0,
  `count=${seededDash.celebrations?.length}`);
check('Recent activity feed is populated from the audit trail',
  Array.isArray(seededDash.recentActivity) && seededDash.recentActivity.length > 0,
  `count=${seededDash.recentActivity?.length}`);
check('Announcements are populated',
  Array.isArray(seededDash.announcements) && seededDash.announcements.length > 0,
  `count=${seededDash.announcements?.length}`);
// Leave stats come from an aggregation, which the in-memory store cannot run:
// there, only the shape is checkable, and the value check is reported unverified.
{
  const { LeaveRequest: LeaveForStats } = await import('../src/models/leave.model.js');
  const aggregationWorks = (await LeaveForStats.aggregate([{ $group: { _id: null, n: { $sum: 1 } } }])).length > 0;
  if (aggregationWorks) {
    check('Leave stats cover more than one leave type',
      Array.isArray(seededDash.leaveStats) && seededDash.leaveStats.length >= 2,
      JSON.stringify(seededDash.leaveStats));
  } else {
    check('Leave stats are an array (values unverified: no aggregation here)',
      Array.isArray(seededDash.leaveStats), JSON.stringify(seededDash.leaveStats));
    unexercised.add('dashboard leaveStats values (aggregation)');
  }
}

// Distribution matters as much as volume: a single status everywhere means
// filters and decision flows cannot be exercised.
const leaveAll = (await call('GET', '/leave?limit=200', { token: SA })).body?.data ?? [];
check('Leave requests span multiple statuses',
  new Set(leaveAll.map((l) => l.status)).size >= 3,
  [...new Set(leaveAll.map((l) => l.status))].join(', '));

const otAll = (await call('GET', '/attendance/overtime', { token: SA })).body?.data ?? [];
check('Overtime requests span approved, pending and rejected',
  new Set(otAll.map((o) => o.status)).size >= 3,
  [...new Set(otAll.map((o) => o.status))].join(', '));

const attAll = (await call('GET', '/attendance?limit=200', { token: SA })).body?.data ?? [];
check('Attendance spans multiple statuses',
  new Set(attAll.map((a) => a.status)).size >= 3,
  [...new Set(attAll.map((a) => a.status))].join(', '));

const payAll = (await call('GET', '/payroll?limit=200', { token: SA })).body?.data ?? [];
check('Payroll covers multiple cycles',
  new Set(payAll.map((p) => p.cycleKey)).size >= 3,
  [...new Set(payAll.map((p) => p.cycleKey))].join(', '));
check('Payroll includes both paid and pending payslips',
  new Set(payAll.map((p) => p.status)).size >= 2,
  [...new Set(payAll.map((p) => p.status))].join(', '));

const empAll = (await call('GET', '/employees?limit=100', { token: SA })).body?.data ?? [];
check('Employees are spread across every department',
  new Set(empAll.map((e) => e.departmentName)).size >= 6,
  [...new Set(empAll.map((e) => e.departmentName))].join(', '));
check('Pagination works beyond the first page',
  ((await call('GET', '/employees?page=2&limit=10', { token: SA })).body?.data ?? []).length > 0);

// ------------------------------------- Business-logic safety (payroll etc.)
section('Payslip status transitions lock and refuse');

const { PayrollRecord: PayModel, BonusDeduction: AdjModel } = await import('../src/models/payroll.model.js');
const payrollSvc = await import('../src/modules/payroll/payroll.service.js');
const pendingSlips = await PayModel.find({ status: 'Pending', isLocked: { $ne: true } }).lean();
check('There are Pending payslips to exercise (non-vacuity guard)', pendingSlips.length >= 3, `count=${pendingSlips.length}`);

{
  const [toPay, toHold] = pendingSlips;
  const paid = await call('PATCH', `/payroll/${toPay._id}/status`, { token: PAY, body: { status: 'Paid' } });
  check('Marking a payslip Paid succeeds', paid.status === 200, `status=${paid.status} ${paid.body?.message}`);
  const stored = await PayModel.findById(toPay._id).lean();
  check('Paid through the status endpoint locks the payslip',
    stored?.isLocked === true && !!stored?.lockedAt && !!stored?.lockedBy,
    JSON.stringify({ isLocked: stored?.isLocked, lockedBy: stored?.lockedBy }));
  const reopen = await call('PATCH', `/payroll/${toPay._id}/status`, { token: PAY, body: { status: 'Pending' } });
  check('Paid -> Pending is refused 409', reopen.status === 409, `status=${reopen.status}`);
  const recalcPaid = await call('POST', `/payroll/${toPay._id}/recalculate`, { token: PAY });
  check('Recalculating a Paid payslip is refused 409', recalcPaid.status === 409, `status=${recalcPaid.status}`);

  const hold = await call('PATCH', `/payroll/${toHold._id}/status`, { token: PAY, body: { status: 'On Hold' } });
  check('Pending -> On Hold is allowed', hold.status === 200, `status=${hold.status} ${hold.body?.message}`);
  const holdToPaid = await call('PATCH', `/payroll/${toHold._id}/status`, { token: PAY, body: { status: 'Paid' } });
  check('On Hold -> Paid directly is refused 409', holdToPaid.status === 409, `status=${holdToPaid.status}`);

  // A forced regenerate must report the Paid payslip as skipped and leave it untouched.
  const before = await PayModel.findById(toPay._id).lean();
  const regen = await payrollSvc.generateCycle({ cycle: toPay.cycleKey, force: true, actorName: 'Verifier' });
  const after = await PayModel.findById(toPay._id).lean();
  check('A forced regenerate leaves a Paid payslip untouched',
    after.netSalary === before.netSalary && after.status === 'Paid' && after.auditTrail.length === before.auditTrail.length,
    `audit ${before.auditTrail.length} -> ${after.auditTrail.length}`);
  check('...and reports it as skipped', regen.skipped.length >= 1, JSON.stringify(regen.skipped.slice(0, 2)));

  const processed = await payrollSvc.processCycle({ cycle: toHold.cycleKey, status: 'Paid', actorName: 'Verifier' });
  const heldAfter = await PayModel.findById(toHold._id).lean();
  check('Processing a cycle does not sweep an On Hold payslip into Paid',
    heldAfter.status === 'On Hold' && heldAfter.isLocked !== true && processed.skippedByStatus?.['On Hold'] >= 1,
    `status=${heldAfter.status} skipped=${JSON.stringify(processed.skippedByStatus)}`);
}

section('Payroll refusals surface as 422 with the reason');
{
  const { STATUTORY_BLOCKS: blocks } = await import('../src/config/statutory.india.fy2026-27.js');
  const open = await PayModel.findOne({ status: 'On Hold', isLocked: { $ne: true } }).lean();
  blocks.PROVIDENT_FUND.confirmed = false;
  const refused = await call('POST', `/payroll/${open._id}/recalculate`, { token: PAY });
  blocks.PROVIDENT_FUND.confirmed = true;
  check('Recalculate refused by the engine returns 422, not 500', refused.status === 422, `status=${refused.status}`);
  check('...naming the refusal reason', /provident fund/i.test(refused.body?.message ?? ''), refused.body?.message);
}

section('Only one payroll operation runs per cycle');
{
  const { PayrollRun } = await import('../src/models/payrollRun.model.js');
  const running = await PayrollRun.create({ cycleKey: '2031-01', operation: 'generate', status: 'running' });
  let refusal = null;
  try { await payrollSvc.processCycle({ cycle: '2031-01', actorName: 'Verifier' }); } catch (e) { refusal = e; }
  check('A process is refused while a generate runs on the same cycle', refusal?.statusCode === 409, refusal?.message);
  await PayrollRun.deleteOne({ _id: running._id });
  const runIndex = PayrollRun.schema.indexes().find(([, o]) => o.unique && o.partialFilterExpression?.status === 'running');
  check('The running-claim index is keyed on the cycle alone',
    JSON.stringify(runIndex?.[0]) === JSON.stringify({ cycleKey: 1 }), JSON.stringify(runIndex?.[0]));
}

section('Payroll payees are chosen by employment window');
{
  const { Employee: E } = await import('../src/models/employee.model.js');
  const probe = [
    { joinDate: '2026-09-01', exitDate: null, status: 'Active' },
    { joinDate: '2020-01-01', exitDate: '2026-07-31', status: 'Separated', separationReason: 'Retired' },
    { joinDate: '2020-01-01', exitDate: '2026-08-14', status: 'Separated', separationReason: 'Terminated' },
    { joinDate: '2020-01-01', exitDate: '2026-08-20', resignationDate: '2026-07-21', status: 'Notice Period' },
    { joinDate: '2026-08-20', exitDate: null, status: 'Active', isProbation: true },
    { joinDate: '2020-01-01', exitDate: '2026-09-30', resignationDate: '2026-08-31', status: 'Notice Period' },
    { joinDate: '2020-01-01', exitDate: null, status: 'On Leave' },
  ];
  const base = await E.findOne({}).lean();
  const created = [];
  for (const [i, p] of probe.entries()) {
    const { _id, ...rest } = base;
    void _id;
    created.push(await E.create({ ...rest, employeeCode: `PRB-${i}`, email: `probe${i}@company.com`, ...p })
      .catch((e) => ({ error: e.message })));
  }
  const made = created.every((d) => d?._id);
  check('Probe employees could be created (non-vacuity guard)', made, JSON.stringify(created.find((d) => d?.error)));
  if (made) {
    const hits = await E.find({ ...payrollSvc.payeeFilter('2026-08'), _id: { $in: created.map((d) => d._id) } }).lean();
    const codes = hits.map((h) => h.employeeCode).sort();
    check('Paid: mid-cycle joiner, Notice Period leaving after the cycle, On Leave; every leaver in or before the cycle is not',
      JSON.stringify(codes) === JSON.stringify(['PRB-4', 'PRB-5', 'PRB-6']), JSON.stringify(codes));
    const rows = await E.find({ _id: { $in: created.map((d) => d._id) } }).lean();
    const reasons = Object.fromEntries(rows.map((r) => [r.employeeCode, payrollSvc.eligibilityExclusion(r, '2026-08')?.reasonCode ?? 'PAID']));
    check('Each excluded probe carries its reason code',
      reasons['PRB-0'] === 'NOT_YET_JOINED' && reasons['PRB-1'] === 'SEPARATED' && reasons['PRB-2'] === 'SEPARATED'
      && reasons['PRB-3'] === 'EXIT_IN_CYCLE' && reasons['PRB-4'] === 'PAID', JSON.stringify(reasons));
    check('The exclusion rule and the payee filter agree on every probe',
      rows.every((r) => (reasons[r.employeeCode] === 'PAID') === codes.includes(r.employeeCode)), JSON.stringify(reasons));
    await E.deleteMany({ _id: { $in: created.map((d) => d._id) } });
  }
  const engine = await import('../src/engines/payroll.engine.js');
  const outside = engine.calculateProration({ employee: { joinDate: '2026-09-01' }, cycleKey: '2026-08', standardWorkingDays: 22 });
  check('Proration is 0 outside the employment window', outside.prorationFactor === 0, JSON.stringify(outside));
}

section('Adjustments need a second person to approve');
{
  const employeeId = String(pendingSlips[2].employee);
  const cycle = '2032-03';
  const asApproved = await call('POST', '/payroll/adjustments', {
    token: PAY,
    body: { employeeId, type: 'Bonus', category: 'Spot Award', amount: 1000, payrollCycle: cycle, status: 'Approved' },
  });
  check('Creating an adjustment directly as Approved is refused 422', asApproved.status === 422, `status=${asApproved.status}`);

  const created = await call('POST', '/payroll/adjustments', {
    token: PAY,
    body: { employeeId, type: 'Bonus', category: 'Spot Award', amount: 1000, payrollCycle: cycle },
  });
  check('An adjustment is created Pending', created.status === 201 && created.body?.data?.status === 'Pending',
    `status=${created.status} ${created.body?.data?.status}`);
  const id = created.body?.data?.id;
  const self = await call('PATCH', `/payroll/adjustments/${id}/approve`, { token: PAY, body: {} });
  check('The creator cannot approve their own adjustment (403)', self.status === 403, `status=${self.status}`);
  const noPerm = await call('PATCH', `/payroll/adjustments/${id}/approve`, { token: EMP, body: {} });
  check('Approval needs payroll.manage (403)', noPerm.status === 403, `status=${noPerm.status}`);
  const approved = await call('PATCH', `/payroll/adjustments/${id}/approve`, { token: SA, body: {} });
  check('A different payroll manager can approve it', approved.status === 200 && approved.body?.data?.status === 'Approved',
    `status=${approved.status} ${approved.body?.message}`);
  const again = await call('PATCH', `/payroll/adjustments/${id}/reject`, { token: SA, body: {} });
  check('A decided adjustment cannot be decided again (409)', again.status === 409, `status=${again.status}`);
  await AdjModel.deleteOne({ _id: id });
}

section('Leave decisions are conditional on the state they were made against');
{
  const { LeaveRequest: LR } = await import('../src/models/leave.model.js');
  const leaveSvc = await import('../src/modules/leave/leave.service.js');
  const pending = await LR.findOne({ status: 'Pending' }).lean();
  check('There is a Pending leave request (non-vacuity guard)', !!pending);
  if (pending) {
    // A cancel lands between decide()'s read and its write.
    const realFindById = LR.findById;
    LR.findById = (id) => {
      const query = realFindById.call(LR, id);
      return {
        populate: (...args) => query.populate(...args).then(async (doc) => {
          await LR.updateOne({ _id: id }, { $set: { status: 'Cancelled' } });
          return doc;
        }),
      };
    };
    let raced = null;
    try {
      await leaveSvc.decide({
        id: pending._id, stage: 'Manager', action: 'Approve',
        approver: { id: '000000000000000000000001', name: 'Racer', employeeId: null }, canApproveOrgWide: true,
      });
    } catch (e) { raced = e; }
    LR.findById = realFindById;
    const final = await LR.findById(pending._id).lean();
    check('An approval racing a cancel is refused 409', raced?.statusCode === 409, raced?.message);
    check('...and the request stays Cancelled, not approved', final.status === 'Cancelled', final.status);
  }

  // Two overlapping applications submitted together: exactly one may survive.
  const { Employee: E } = await import('../src/models/employee.model.js');
  const applicant = await E.findOne({ status: 'Active', joinDate: { $lte: '2025-01-01' } }).lean();
  await LR.deleteMany({ employee: applicant._id, startDate: { $gte: '2027-03-01' }, endDate: { $lte: '2027-03-31' } });
  const apply = (startDate, endDate) => leaveSvc.create({
    employee: applicant,
    payload: { leaveType: 'CL', startDate, endDate, reason: 'Family function out of town' },
  }).then(() => 'ok', (e) => e.statusCode ?? e.message);
  const outcomes = await Promise.all([apply('2027-03-01', '2027-03-02'), apply('2027-03-02', '2027-03-03')]);
  const surviving = await LR.countDocuments({ employee: applicant._id, startDate: { $gte: '2027-03-01' }, endDate: { $lte: '2027-03-31' } });
  check('Concurrent overlapping leave applications leave exactly one request',
    surviving === 1 && outcomes.filter((o) => o === 'ok').length === 1 && outcomes.includes(409),
    `surviving=${surviving} outcomes=${JSON.stringify(outcomes)}`);
  await LR.deleteMany({ employee: applicant._id, startDate: { $gte: '2027-03-01' }, endDate: { $lte: '2027-03-31' } });

  const leaveEngine = await import('../src/engines/leave.engine.js');
  check('A half-day leave on a Saturday consumes nothing',
    leaveEngine.calculateWorkingDays({ startDate: '2026-08-08', endDate: '2026-08-08', halfDay: 'First Half' }) === 0);
  check('A half-day leave on a holiday consumes nothing',
    leaveEngine.calculateWorkingDays({ startDate: '2026-08-10', endDate: '2026-08-10', halfDay: 'First Half', holidays: [{ date: '2026-08-10' }] }) === 0);
  let sameApprover = null;
  try {
    leaveEngine.applyApprovalDecision({
      request: { status: 'Manager Approved', managerApproval: { status: 'Approved', approverId: 'u-1' } },
      stage: 'HR', action: 'Approve', approverId: 'u-1', leaveRules: { approvalLevelsRequired: 2 },
    });
  } catch (e) { sameApprover = e; }
  check('The manager-stage approver cannot also approve as HR', sameApprover?.statusCode === 403, sameApprover?.message);
}

section('Loss of pay can never exceed what was earned');
{
  const engine = await import('../src/engines/payroll.engine.js');
  const slip = engine.calculatePayslip({
    employee: { employeeCode: 'LOP-1', joinDate: '2020-01-01' },
    structure: { monthlyBaseSalary: 20000, hra: 5000 },
    cycleKey: '2026-08',
    payrollRules: { allowLossOfPayDeductions: true, standardWorkDaysPerMonth: 22, pfContributionBasis: 'CEILING' },
    attendanceRules: {},
    unpaidLeaveDays: 31,
    unexcusedAbsenceDays: 10,
    esiEnhancedWageLimit: false,
  });
  check('A month of unpaid leave plus absences does not produce a negative gross',
    slip.grossSalary >= 0 && slip.calculationBreakdown.lopDeductionAmount <= slip.baseSalary,
    `gross=${slip.grossSalary} lop=${slip.calculationBreakdown.lopDeductionAmount}`);
  check('LOP days are clamped to the payable days', slip.calculationBreakdown.totalLopDays === 22,
    `totalLopDays=${slip.calculationBreakdown.totalLopDays}`);
  check('Payslip metadata says the statutory engine was applied',
    slip.calculationBreakdown.statutoryPosture.indianStatutoryEngineApplied === true);
}

section('Attendance: overnight shifts, duplicate overtime, locked cycles');
{
  const att = await import('../src/modules/attendance/attendance.service.js');
  const { Shift: ShiftModel, OvertimeRequest: OT } = await import('../src/models/attendance.model.js');
  const { Employee: E } = await import('../src/models/employee.model.js');
  const { todayKey, shiftDateKey } = await import('../src/utils/dates.js');
  const attEngine = await import('../src/engines/attendance.engine.js');

  check('A check-in after midnight on a 22:00-06:00 shift is late, not early',
    attEngine.calculateLateMinutes('12:30 AM', '22:00', 15, '06:00') === 150,
    String(attEngine.calculateLateMinutes('12:30 AM', '22:00', 15, '06:00')));
  check('An on-time check-in before a night shift starts is not late',
    attEngine.calculateLateMinutes('09:55 PM', '22:00', 15, '06:00') === 0);

  const worker = await E.findOne({ status: 'Active' });
  const night = await ShiftModel.create({ name: 'Night', code: 'SHF-NIGHT-V', startTime: '22:00', endTime: '06:00', assignedEmployees: [] });
  await ShiftModel.updateMany({}, { $pull: { assignedEmployees: worker._id } });
  await ShiftModel.updateOne({ _id: night._id }, { $addToSet: { assignedEmployees: worker._id } });
  const yesterday = shiftDateKey(todayKey(), -1);
  await AttModel.deleteMany({ employee: worker._id, date: { $in: [yesterday, todayKey()] } });
  const open = await AttModel.create({ employee: worker._id, date: yesterday, checkIn: '10:00 PM', status: 'Present' });
  let out = null;
  try { out = await att.clockOut({ employee: worker }); } catch (e) { out = { error: e.message }; }
  const closed = await AttModel.findById(open._id).lean();
  check('A night shift can clock out after midnight against yesterday\'s record',
    !!closed?.checkOut && !out?.error, out?.error ?? '');
  await ShiftModel.deleteOne({ _id: night._id });
  await AttModel.deleteOne({ _id: open._id });

  const otIndex = OT.schema.indexes().find(([spec, o]) => o.unique && spec.employee && spec.date);
  check('Overtime claims carry a unique partial index on (employee, date)',
    !!otIndex && otIndex[1].partialFilterExpression?.isActiveClaim === true, JSON.stringify(otIndex));

  const lockedSlip = await PayModel.findOne({ isLocked: true }).lean();
  const claim = await OT.create({
    employee: lockedSlip.employee, date: `${lockedSlip.cycleKey}-10`, hours: 2, reason: 'Release support', payrollCycle: lockedSlip.cycleKey,
  });
  let lockedRefusal = null;
  try { await att.decideOvertime(claim._id, { status: 'Approved', approverName: 'V' }); } catch (e) { lockedRefusal = e; }
  check('Approving overtime for a locked payroll cycle is refused 409', lockedRefusal?.statusCode === 409, lockedRefusal?.message);
  await OT.deleteOne({ _id: claim._id });
}

section('Performance: completed reviews are final');
{
  const { PerformanceReview: PR } = await import('../src/models/performance.model.js');
  const perfSvc = await import('../src/modules/performance/performance.service.js');
  const completed = await PR.findOne({ status: 'Completed' }).lean();
  check('There is a Completed review (non-vacuity guard)', !!completed);
  if (completed) {
    let refused = null;
    try { await perfSvc.updateReview(completed._id, { status: 'Completed', managerComments: 'rewritten' }); } catch (e) { refused = e; }
    check('Editing a Completed review is refused even when the payload says Completed', refused?.statusCode === 409, refused?.message);
  }
}

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}    SKIPPED: ${skipped}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
if (unexercised.size) {
  console.log(`\n  Not exercised (aggregation pipelines need a real MongoDB):`);
  [...unexercised].sort().forEach((u) => console.log(`    - ${u}`));
}
console.log('='.repeat(62));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
