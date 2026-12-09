/**
 * Directory access, data exposure and data-layer fixes (review §3.1, §3.6,
 * §3.11, §5).
 *
 * Every refusal is asserted with its exact status, beside a positive control
 * for a caller who IS entitled, so an endpoint broken for everyone cannot pass.
 *
 *   NODE_ENV=test node tests/verify-directory-access.mjs
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { Employee, User, Counter, Department, Trainee, Notification, AttendanceRecord, Designation } = await import('../src/models/index.js');
const employeeService = await import('../src/modules/employees/employee.service.js');
const { computeNextRun } = await import('../src/modules/reports/report.module.js');
const { setSchedulerBackend } = await import('../src/modules/reports/scheduler.queue.js');
const dashboard = await import('../src/modules/dashboard/dashboard.module.js');
const { assertProductionConfirmed, ProductionRefused } = await import('../src/db/guards.js');
const { assertPartialFiltersSupported } = await import('../src/db/partialFilters.js');
const mongoose = (await import('mongoose')).default;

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
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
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
async function expectStatus(label, expected, method, path, token, body) {
  const r = await call(method, path, token, body);
  record(`${label} → ${expected}`, r.status === expected, `got ${r.status}: ${r.body?.message ?? ''}`);
  return r;
}
async function login(email, password = 'Password@123') {
  const r = await call('POST', '/auth/login', null, { email, password });
  return { token: r.body?.data?.accessToken, user: r.body?.data?.user };
}

const eleanor = await login('eleanor.vance@company.com'); // Super Admin
const marcus = await login('marcus.sterling@company.com'); // HR Admin
const ethan = await login('ethan.wright@company.com');     // HR Executive
const sophia = await login('sophia.chen@company.com');     // Department Manager, heads Engineering
const rachel = await login('rachel.green@company.com');    // Payroll Manager
const lucas = await login('lucas.moreno@company.com');     // Team Lead (no reports)
const david = await login('david.kim@company.com');        // Employee
const alex = await login('alex.rivera@guest.com');         // Guest
const SA = eleanor.token;

const all = (await call('GET', '/employees?limit=200', SA)).body?.data ?? [];
const byEmail = (email) => all.find((e) => e.email === email);
const davidRec = byEmail('david.kim@company.com');
const marcusRec = byEmail('marcus.sterling@company.com');
const departments = (await call('GET', '/departments', SA)).body?.data ?? [];
const engineering = departments.find((d) => d.name === 'Engineering');
const otherDept = departments.find((d) => d.name !== 'Engineering');

const DIRECTORY_KEYS = new Set([...employeeService.DIRECTORY_FIELDS, 'accessLevel']);
const PRIVATE_KEYS = ['dateOfBirth', 'address', 'emergencyContact', 'notes', 'managerFeedback',
  'performanceScore', 'documents', 'timeline', 'joinDate', 'baseSalary', 'pan', 'skills'];

// ------------------------------------------------------------------ directory
section('Employees see colleagues as a basic directory only');

const davidList = await expectStatus('David lists the directory', 200, 'GET', '/employees?limit=200', david.token);
const colleagues = (davidList.body?.data ?? []).filter((e) => e.id !== davidRec.id);
record('There are colleague rows (non-vacuity)', colleagues.length > 5, `${colleagues.length}`);
record('Every colleague row is a directory entry',
  colleagues.every((e) => e.accessLevel === 'directory'),
  JSON.stringify(colleagues.find((e) => e.accessLevel !== 'directory'))?.slice(0, 200));
record('Colleague rows carry ONLY allow-listed keys',
  colleagues.every((e) => Object.keys(e).every((k) => DIRECTORY_KEYS.has(k))),
  Object.keys(colleagues[0] ?? {}).filter((k) => !DIRECTORY_KEYS.has(k)).join(', '));
record('Colleague rows carry no private field',
  colleagues.every((e) => PRIVATE_KEYS.every((k) => !(k in e))),
  PRIVATE_KEYS.filter((k) => colleagues.some((e) => k in e)).join(', '));
record('Directory rows still carry what the list renders',
  colleagues.every((e) => e.fullName && e.employeeCode && e.email !== undefined && e.departmentName !== undefined));
const ownRow = (davidList.body?.data ?? []).find((e) => e.id === davidRec.id);
record('David\'s own row is the full record', ownRow && !ownRow.accessLevel && 'dateOfBirth' in ownRow);

const davidReadsMarcus = await expectStatus('David reads a colleague', 200, 'GET', `/employees/${marcusRec.id}`, david.token);
record('…and receives the directory entry only',
  davidReadsMarcus.body?.data?.accessLevel === 'directory' && !('emergencyContact' in davidReadsMarcus.body.data),
  JSON.stringify(Object.keys(davidReadsMarcus.body?.data ?? {})));
const davidSelf = await expectStatus('David reads himself', 200, 'GET', `/employees/${davidRec.id}`, david.token);
record('…full record including his own salary',
  !davidSelf.body?.data?.accessLevel && typeof davidSelf.body?.data?.baseSalary === 'number');

const sophiaDavid = await expectStatus('Sophia (manager, dept head) reads David', 200, 'GET', `/employees/${davidRec.id}`, sophia.token);
record('…full record (manager chain / department head)',
  !sophiaDavid.body?.data?.accessLevel && 'dateOfBirth' in (sophiaDavid.body?.data ?? {}));
record('…but no salary (no compensation permission)', !('baseSalary' in (sophiaDavid.body?.data ?? {})));
const sophiaMarcus = await call('GET', `/employees/${marcusRec.id}`, sophia.token);
record('Sophia reads HR\'s Marcus as a directory entry', sophiaMarcus.body?.data?.accessLevel === 'directory');
const lucasDavid = await call('GET', `/employees/${davidRec.id}`, lucas.token);
record('Lucas (Team Lead, not David\'s manager) gets the directory entry', lucasDavid.body?.data?.accessLevel === 'directory');
const marcusDavid = await call('GET', `/employees/${davidRec.id}`, marcus.token);
record('HR Admin reads the full record', !marcusDavid.body?.data?.accessLevel && 'emergencyContact' in (marcusDavid.body?.data ?? {}));
const rachelDavid = await call('GET', `/employees/${davidRec.id}`, rachel.token);
record('Payroll Manager reads the full record with salary',
  !rachelDavid.body?.data?.accessLevel && typeof rachelDavid.body?.data?.baseSalary === 'number');

const reports = await call('GET', `/employees/${sophiaDavid.body?.data?.managerId ?? davidRec.managerId}/direct-reports`, david.token);
record('Direct reports seen by an Employee are directory entries',
  reports.status === 200 && (reports.body?.data ?? []).filter((r) => r.id !== davidRec.id).every((r) => r.accessLevel === 'directory'),
  `status ${reports.status}`);

section('Sorting by salary needs the compensation permission');
await expectStatus('David sorts by baseSalary', 403, 'GET', '/employees?sortBy=baseSalary&sortOrder=desc', david.token);
await expectStatus('Sophia sorts by baseSalary', 403, 'GET', '/employees?sortBy=baseSalary', sophia.token);
await expectStatus('HR Admin sorts by baseSalary', 200, 'GET', '/employees?sortBy=baseSalary', marcus.token);
const joinSorted = await expectStatus('David sorts by joinDate (ignored, not refused)', 200, 'GET', '/employees?sortBy=joinDate&limit=200', david.token);
const defaultSorted = await call('GET', '/employees?limit=200', david.token);
record('…a hidden field does not change the order',
  JSON.stringify(joinSorted.body?.data?.map((e) => e.id)) === JSON.stringify(defaultSorted.body?.data?.map((e) => e.id)));
await expectStatus('Guest lists employees', 403, 'GET', '/employees', alex.token);

// -------------------------------------------------------------------- options
section('GET /employees/options');
const opts = await expectStatus('David reads picker options', 200, 'GET', '/employees/options', david.token);
const rows = opts.body?.data ?? [];
record('Options have exactly { id, name, employeeCode, department, designation, hasPhoto }',
  rows.length > 5 && rows.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(['department', 'designation', 'employeeCode', 'hasPhoto', 'id', 'name'])),
  JSON.stringify(rows[0]));
record('hasPhoto is a boolean flag, never the storage key', rows.every((r) => typeof r.hasPhoto === 'boolean' && !('avatarKey' in r)));
record('department is { id, name }', rows.every((r) => r.department === null || (r.department.id && 'name' in r.department)));
const names = rows.map((r) => r.name);
record('Options are sorted by name', names.every((n, i) => i === 0 || names[i - 1].split(' ')[0] <= n.split(' ')[0]), names.slice(0, 5).join(' | '));
const two = await call('GET', '/employees/options?limit=2', david.token);
record('limit is honoured', two.body?.data?.length === 2, `${two.body?.data?.length}`);
await expectStatus('limit above 5000 is refused', 422, 'GET', '/employees/options?limit=5001', david.token);
const engOnly = await call('GET', `/employees/options?department=${engineering.id}`, SA);
record('department filter applies', engOnly.body?.data?.length > 0 && engOnly.body.data.every((r) => r.department?.id === engineering.id));
const sophiaOpts = await call('GET', '/employees/options', sophia.token);
record('A department-scoped caller only gets their department',
  sophiaOpts.body?.data?.length > 0 && sophiaOpts.body.data.every((r) => r.department?.id === engineering.id));
const crossDept = await call('GET', `/employees/options?department=${otherDept.id}`, sophia.token);
record('A department-scoped caller asking for another department still gets only their own (as the list does)',
  crossDept.status === 200 && (crossDept.body?.data ?? []).every((r) => r.department?.id === engineering.id));
await expectStatus('Guest reads picker options', 403, 'GET', '/employees/options', alex.token);

// ----------------------------------------------------------------- departments
section('Departments: roster, salary aggregates, head email');
await expectStatus('Guest reads a department roster', 403, 'GET', `/departments/${engineering.id}/employees`, alex.token);
const davidRoster = await expectStatus('David reads a department roster', 200, 'GET', `/departments/${otherDept.id}/employees`, david.token);
record('…without location or join date', (davidRoster.body?.data ?? []).every((r) => !('joinDate' in r) && !('location' in r)));
const sophiaRoster = await call('GET', `/departments/${engineering.id}/employees`, sophia.token);
record('The department head gets the full roster', (sophiaRoster.body?.data ?? []).some((r) => 'joinDate' in r));
const davidAnalytics = await expectStatus('David reads department analytics', 200, 'GET', `/departments/${engineering.id}/analytics`, david.token);
record('…with no salary aggregates', !('totalSalary' in (davidAnalytics.body?.data ?? {})) && !('avgSalary' in (davidAnalytics.body?.data ?? {})));
const hrAnalytics = await call('GET', `/departments/${engineering.id}/analytics`, marcus.token);
record('HR Admin still gets salary aggregates', typeof hrAnalytics.body?.data?.totalSalary === 'number');
const guestDepts = await expectStatus('Guest lists departments', 200, 'GET', '/departments', alex.token);
record('…with no head email', (guestDepts.body?.data ?? []).every((d) => !d.headEmail));
record('Employees still see head emails', departments.some((d) => d.headEmail));

await expectStatus('A department name with regex metacharacters', 201, 'POST', '/departments', SA, { name: 'C++ Team', code: 'CPP' });
await expectStatus('…the same name again is a duplicate', 409, 'POST', '/departments', SA, { name: 'c++ team', code: 'CPP2' });
await expectStatus('A designation titled ".*" is not a wildcard duplicate', 201, 'POST', '/designations', SA, { title: '.*' });
await expectStatus('A designation titled "C++ Dev (Senior)"', 201, 'POST', '/designations', SA, { title: 'C++ Dev (Senior)' });

// ---------------------------------------------------------------- certificates
section('Certificates: own only, unless HR');
const allCerts = (await call('GET', '/certificates?limit=100', SA)).body?.data ?? [];
const othersCert = allCerts.find((c) => c.employeeId && c.employeeId !== davidRec.id);
record('Seeded certificates exist (non-vacuity)', allCerts.length >= 3 && Boolean(othersCert));
const davidCerts = await expectStatus('David lists certificates', 200, 'GET', '/certificates?limit=100', david.token);
record('…sees none of anyone else\'s', (davidCerts.body?.data ?? []).every((c) => c.employeeId === davidRec.id));
await expectStatus('David reads a colleague\'s certificate', 403, 'GET', `/certificates/${othersCert.id}`, david.token);
await expectStatus('David asks for a colleague\'s signed copy', 403, 'GET', `/certificates/${othersCert.id}/document-url`, david.token);
const hrCert = await expectStatus('HR Admin reads the certificate', 200, 'GET', `/certificates/${othersCert.id}`, marcus.token);
record('…including its verification token', Boolean(hrCert.body?.data?.verificationToken));
const sophiaCerts = await call('GET', '/certificates?limit=100', sophia.token);
record('A Department Manager also sees only their own', (sophiaCerts.body?.data ?? []).every((c) => c.employeeId === sophia.user.employeeId));

// --------------------------------------------------------------- notifications
section('Notifications: markRead respects visibility');
const marcusUser = await User.findOne({ email: 'marcus.sterling@company.com' }).lean();
const directed = await Notification.create({
  title: 'For Marcus only', message: 'Addressed to one person.', recipient: marcusUser._id, targetRoles: [],
});
await expectStatus('David marks another person\'s notification read', 404, 'PATCH', `/notifications/${directed._id}/read`, david.token);
const fresh = await Notification.findById(directed._id).lean();
record('…and it was not modified', (fresh.readBy ?? []).length === 0);
await expectStatus('Marcus marks his own notification read', 200, 'PATCH', `/notifications/${directed._id}/read`, marcus.token);
const hrOnly = await Notification.create({ title: 'HR only', message: 'Role-targeted.', recipient: null, targetRoles: ['HR Admin'] });
await expectStatus('David marks an HR-targeted notification read', 404, 'PATCH', `/notifications/${hrOnly._id}/read`, david.token);

// --------------------------------------------------------------------- reports
section('Reports: own permission, server-side scope, schedule ownership');
await expectStatus('David reads report data', 403, 'GET', '/reports/data', david.token);
await expectStatus('Guest reads report data', 403, 'GET', '/reports/data', alex.token);
await expectStatus('Sophia reads her report data', 200, 'GET', '/reports/data', sophia.token);
await expectStatus('Sophia asks for another department\'s report', 403, 'GET', `/reports/data?departmentId=${otherDept.id}`, sophia.token);
await expectStatus('HR Admin reads any department\'s report', 200, 'GET', `/reports/data?departmentId=${otherDept.id}`, marcus.token);

const schedule = {
  name: 'Lucas weekly', frequency: 'Weekly', dayOfWeek: 'Monday', recipients: ['lucas.moreno@company.com'],
};
// No Redis or mail here, so schedules are refused until a backend is present.
await expectStatus('A schedule is refused while sending is unavailable', 503, 'POST', '/reports/scheduled', lucas.token, schedule);
const enqueued = [];
setSchedulerBackend({
  status: async () => ({ available: true, reasons: [], workerOnline: true, warnings: [] }),
  enqueue: async (data) => { enqueued.push(data); return { jobId: `fake-${enqueued.length}` }; },
});
const lucasSchedule = await expectStatus('Lucas creates a schedule', 201, 'POST', '/reports/scheduled', lucas.token, schedule);
const scheduleId = lucasSchedule.body?.data?.id;
record('…nextRunAt is computed on the server, in the future',
  Boolean(lucasSchedule.body?.data?.nextRunAt) && new Date(lucasSchedule.body.data.nextRunAt) > new Date());
await expectStatus('Unknown filter keys are refused', 422, 'POST', '/reports/scheduled', lucas.token, { ...schedule, filters: { $where: '1' } });
await expectStatus('A malformed month filter is refused', 422, 'POST', '/reports/scheduled', lucas.token, { ...schedule, filters: { month: '2026-13' } });
await expectStatus('A non-ObjectId department filter is refused', 422, 'POST', '/reports/scheduled', lucas.token, { ...schedule, filters: { departmentId: 'abc' } });
const sophiaSchedules = await call('GET', '/reports/scheduled', sophia.token);
record('Sophia does not see Lucas\'s schedule', !(sophiaSchedules.body?.data ?? []).some((s) => s.id === scheduleId));
await expectStatus('Sophia toggles Lucas\'s schedule', 404, 'PATCH', `/reports/scheduled/${scheduleId}/toggle`, sophia.token);
await expectStatus('Sophia runs Lucas\'s schedule', 404, 'POST', `/reports/scheduled/${scheduleId}/run`, sophia.token);
await expectStatus('Sophia deletes Lucas\'s schedule', 404, 'DELETE', `/reports/scheduled/${scheduleId}`, sophia.token);
await expectStatus('Lucas queues his own schedule', 202, 'POST', `/reports/scheduled/${scheduleId}/run`, lucas.token);
record('…and exactly that schedule was enqueued', enqueued.length === 1 && enqueued[0].scheduleId === scheduleId, JSON.stringify(enqueued));
await expectStatus('HR Admin pauses it', 200, 'PATCH', `/reports/scheduled/${scheduleId}/toggle`, marcus.token);
const lucasSchedules = await call('GET', '/reports/scheduled', lucas.token);
record('Lucas lists only his own schedules', (lucasSchedules.body?.data ?? []).every((s) => s.id === scheduleId));

// ------------------------------------------------------------------ trainees
section('Trainee records need HR-level access, not the directory permission');
for (const [who, token] of [['David (Employee)', david.token], ['Sophia (Department Manager)', sophia.token], ['Lucas (Team Lead)', lucas.token], ['Guest', alex.token]]) {
  await expectStatus(`${who} lists trainees`, 403, 'GET', '/trainees', token);
  await expectStatus(`${who} lists trainee batches`, 403, 'GET', '/trainees/batches', token);
}
for (const [who, token] of [['HR Admin', marcus.token], ['HR Executive', ethan.token], ['Payroll Manager (full records)', rachel.token]]) {
  const r = await expectStatus(`${who} lists trainees`, 200, 'GET', '/trainees', token);
  record(`…and sees seeded trainees (non-vacuity) [${who}]`, (r.body?.data ?? []).length > 0, `${(r.body?.data ?? []).length}`);
  await expectStatus(`${who} lists trainee batches`, 200, 'GET', '/trainees/batches', token);
}

// ------------------------------------------------------------- designations
section('Designation salary bands need the compensation permission');
const BAND_KEYS = ['minSalary', 'maxSalary'];
const hrDesignations = (await expectStatus('HR Admin lists designations', 200, 'GET', '/designations', marcus.token)).body?.data ?? [];
record('HR Admin sees salary bands (positive control)',
  hrDesignations.length > 0 && hrDesignations.some((d) => d.maxSalary > 0), JSON.stringify(hrDesignations[0] ?? {}).slice(0, 160));
for (const [who, token] of [['David (Employee)', david.token], ['Sophia (Department Manager)', sophia.token], ['HR Executive', ethan.token]]) {
  const rows = (await expectStatus(`${who} lists designations`, 200, 'GET', '/designations', token)).body?.data ?? [];
  record(`…without any salary band field [${who}]`,
    rows.length > 0 && rows.every((d) => BAND_KEYS.every((k) => !(k in d))),
    BAND_KEYS.filter((k) => rows.some((d) => k in d)).join(', '));
}
const banded = await Designation.findOne({ maxSalary: { $gt: 0 } }).lean();
const ethanEdit = await expectStatus('HR Executive edits a designation, echoing a blank band', 200, 'PATCH',
  `/designations/${banded._id}`, ethan.token, { description: 'Edited by HR Executive.', minSalary: 0, maxSalary: 0 });
record('…the response carries no band', BAND_KEYS.every((k) => !(k in (ethanEdit.body?.data ?? {}))));
const bandAfter = await Designation.findById(banded._id).lean();
record('…and the stored band is untouched',
  bandAfter.minSalary === banded.minSalary && bandAfter.maxSalary === banded.maxSalary && bandAfter.description === 'Edited by HR Executive.',
  `${banded.minSalary}-${banded.maxSalary} -> ${bandAfter.minSalary}-${bandAfter.maxSalary}`);

// ---------------------------------------------------------------- dashboard
section('Dashboard attendance blocks follow the caller\'s attendance scope');
const sophiaSelf = await Employee.findById(sophia.user?.employeeId ?? sophia.user?.id).lean();
const sophiaDeptId = String(sophiaSelf?.department ?? '');
const deptHeadcount = await Employee.countDocuments({ department: sophiaDeptId, status: { $ne: 'Separated' } });
const orgHeadcount = await Employee.countDocuments({ status: { $ne: 'Separated' } });
record('Sophia has a department smaller than the organisation (non-vacuity)',
  Boolean(sophiaDeptId) && deptHeadcount > 0 && deptHeadcount < orgHeadcount, `${deptHeadcount}/${orgHeadcount}`);

const trendTotal = (rows = []) => rows.reduce((n, d) => n + d.present + d.remote + d.leave + d.absent, 0);
const deptMembers = (await Employee.find({ department: sophiaDeptId }).select('_id').lean()).map((e) => String(e._id));
const checkDashboards = async (label) => {
  const org = (await expectStatus(`HR Admin dashboard ${label}`, 200, 'GET', '/dashboard', marcus.token)).body?.data ?? {};
  const dept = (await expectStatus(`Sophia dashboard ${label}`, 200, 'GET', '/dashboard', sophia.token)).body?.data ?? {};
  record(`HR Admin's attendanceToday is organisation-wide ${label}`, org.attendanceToday?.totalEmployees === orgHeadcount,
    `${org.attendanceToday?.totalEmployees} vs ${orgHeadcount}`);
  record(`Sophia's attendanceToday counts only her department ${label}`, dept.attendanceToday?.totalEmployees === deptHeadcount,
    `${dept.attendanceToday?.totalEmployees} vs ${deptHeadcount}`);
  const days = (org.attendanceTrend ?? []).map((d) => d.date);
  const deptRecords = await AttendanceRecord.find({ date: { $in: days } }).select('employee').lean();
  const expectedDept = deptRecords.filter((r) => deptMembers.includes(String(r.employee))).length;
  record(`The org trend has rows outside Sophia's department (non-vacuity) ${label}`, trendTotal(org.attendanceTrend) > expectedDept,
    `${trendTotal(org.attendanceTrend)} vs ${expectedDept}`);
  record(`Sophia's attendanceTrend counts only her department ${label}`, trendTotal(dept.attendanceTrend) === expectedDept,
    `${trendTotal(dept.attendanceTrend)} vs ${expectedDept}`);
};
await checkDashboards('(uncached)');
// With the cache on, an org-wide block computed first must not be served to a department viewer.
const priorTtl = process.env.DASHBOARD_CACHE_TTL_MS;
process.env.DASHBOARD_CACHE_TTL_MS = '60000';
dashboard.clearDashboardCache();
await checkDashboards('(cached)');
if (priorTtl === undefined) delete process.env.DASHBOARD_CACHE_TTL_MS; else process.env.DASHBOARD_CACHE_TTL_MS = priorTtl;
dashboard.clearDashboardCache();
record('Scope cache keys differ per scope',
  dashboard.scopeCacheKey({ kind: 'all' }) === 'org'
  && dashboard.scopeCacheKey({ kind: 'department', departmentId: 'a' }) !== dashboard.scopeCacheKey({ kind: 'department', departmentId: 'b' }));

// --------------------------------------------------------------- attendance
section('Absent cannot be recorded on a weekend or holiday');
const SATURDAY = '2026-09-05';
const HOLIDAY = '2026-10-02'; // Gandhi Jayanti in the default calendar
const WORKDAY = '2026-09-08';
await expectStatus('Absent on a Saturday', 422, 'POST', '/attendance', marcus.token,
  { employeeId: davidRec.id, date: SATURDAY, status: 'Absent' });
await expectStatus('No check-in on a Saturday (derives Absent)', 422, 'POST', '/attendance', marcus.token,
  { employeeId: davidRec.id, date: SATURDAY });
await expectStatus('Absent on a configured holiday', 422, 'POST', '/attendance', marcus.token,
  { employeeId: davidRec.id, date: HOLIDAY, status: 'Absent' });
record('…nothing was written for the refused days',
  (await AttendanceRecord.countDocuments({ employee: davidRec.id, date: { $in: [SATURDAY, HOLIDAY] }, status: 'Absent' })) === 0);
await expectStatus('Present on a Saturday is still allowed', 201, 'POST', '/attendance', marcus.token,
  { employeeId: davidRec.id, date: SATURDAY, checkIn: '10:00', checkOut: '14:00', status: 'Present' });
const weekendRow = await AttendanceRecord.findOne({ employee: davidRec.id, date: SATURDAY }).lean();
if (weekendRow) {
  await expectStatus('Correcting a weekend row to Absent', 422, 'PATCH', `/attendance/${weekendRow._id}`, marcus.token, { status: 'Absent' });
}
await expectStatus('Absent on a working day (positive control)', 201, 'POST', '/attendance', marcus.token,
  { employeeId: davidRec.id, date: WORKDAY, status: 'Absent' });
const seededBad = await AttendanceRecord.find({ status: 'Absent' }).select('date').lean();
const attendanceEngine = await import('../src/engines/attendance.engine.js');
const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
const nonWorking = seededBad.filter((r) => attendanceEngine.isWeekend(r.date, DEFAULT_SETTINGS.attendanceRules.weekendDays)
  || attendanceEngine.isHoliday(r.date, DEFAULT_SETTINGS.attendanceRules.holidays));
record('The seed wrote no Absent row on a weekend or holiday', nonWorking.length === 0,
  nonWorking.map((r) => r.date).slice(0, 5).join(', '));

// ------------------------------------------------------------ data-layer fixes
section('Trainee conversion creates a complete employee');
const trainee = await Trainee.findOne({ convertedEmployee: null }).lean();
const engBefore = (await Department.findById(engineering.id).lean()).employeeCount;
const converted = await expectStatus('HR converts a trainee', 201, 'POST', `/trainees/${trainee._id}/convert`, SA,
  { designation: 'Software Engineer', departmentId: engineering.id, employmentType: 'Full-Time', baseSalary: 450000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234' });
const newEmployee = converted.body?.data?.employee;
record('…with a counter-issued employee code', /^EMP-\d+$/.test(newEmployee?.employeeCode ?? ''), newEmployee?.employeeCode);
const engAfter = (await Department.findById(engineering.id).lean()).employeeCount;
record('…and the department headcount updated', engAfter === engBefore + 1, `${engBefore} -> ${engAfter}`);
await expectStatus('Conversion into a missing department', 400, 'POST', `/trainees/${(await Trainee.findOne({ convertedEmployee: null }).lean())?._id}/convert`, SA,
  { designation: 'Analyst', departmentId: new mongoose.Types.ObjectId().toString(), employmentType: 'Full-Time', baseSalary: 450000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234' });

section('Separation shuts the account and clears reporting links');
const leaver = await Employee.create({
  employeeCode: 'EMP-99001', firstName: 'Lee', lastName: 'Ver', email: 'lee.ver@company.com',
  department: engineering.id, designation: 'Analyst', joinDate: '2024-01-01',
});
const report = await Employee.create({
  employeeCode: 'EMP-99002', firstName: 'Rae', lastName: 'Port', email: 'rae.port@company.com',
  department: engineering.id, designation: 'Analyst', joinDate: '2024-01-01', manager: leaver._id,
});
await User.create({ name: 'Lee Ver', email: 'lee.ver@company.com', password: 'Password@123', role: 'Employee', employeeId: leaver._id });
const leaverLogin = await login('lee.ver@company.com');
await expectStatus('The leaver can use the API before termination', 200, 'GET', '/profile', leaverLogin.token);
await expectStatus('Separating without a reason or exit date is refused', 422, 'PATCH', `/employees/${leaver._id}`, marcus.token, { status: 'Separated' });
record('…and the refused separation left the login working', (await User.findOne({ email: 'lee.ver@company.com' }).lean()).isActive !== false);
await expectStatus('HR separates via a status edit', 200, 'PATCH', `/employees/${leaver._id}`, marcus.token,
  { status: 'Separated', separationReason: 'Terminated', exitDate: '2026-09-30' });
const leaverUser = await User.findOne({ email: 'lee.ver@company.com' }).lean();
record('…the user account is deactivated', leaverUser.isActive === false);
record('…its token version was bumped', (leaverUser.tokenVersion ?? 0) >= 1);
const afterToken = await call('GET', '/profile', leaverLogin.token);
record('…and the issued access token no longer works', afterToken.status === 401 || afterToken.status === 403, `got ${afterToken.status}`);
record('…direct reports no longer point at the leaver', (await Employee.findById(report._id).lean()).manager === null);

const bulkLeaver = await Employee.create({
  employeeCode: 'EMP-99003', firstName: 'Bulk', lastName: 'Leaver', email: 'bulk.leaver@company.com',
  department: engineering.id, designation: 'Analyst', joinDate: '2024-01-01',
});
await User.create({ name: 'Bulk Leaver', email: 'bulk.leaver@company.com', password: 'Password@123', role: 'Employee', employeeId: bulkLeaver._id });
await expectStatus('Bulk separation without reason/date is refused', 422, 'PATCH', '/employees/bulk/status', marcus.token, { ids: [String(bulkLeaver._id)], status: 'Separated' });
await expectStatus('HR bulk-separates', 200, 'PATCH', '/employees/bulk/status', marcus.token,
  { ids: [String(bulkLeaver._id)], status: 'Separated', separationReason: 'Absconded', exitDate: '2026-09-15' });
record('…bulk separation deactivates the account too', (await User.findOne({ email: 'bulk.leaver@company.com' }).lean()).isActive === false);

section('A separated employee can be rehired under the same email');
await expectStatus('Re-creating lee.ver@company.com', 201, 'POST', '/employees', marcus.token, {
  firstName: 'Lee', lastName: 'Ver', email: 'lee.ver@company.com', departmentId: engineering.id,
  designation: 'Analyst', joinDate: '2026-09-01', baseSalary: 500000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '1234',
});
await expectStatus('…but a current employee\'s email is still a conflict', 409, 'POST', '/employees', marcus.token, {
  firstName: 'Dup', lastName: 'Licate', email: 'david.kim@company.com', departmentId: engineering.id,
  designation: 'Analyst', joinDate: '2026-09-01', baseSalary: 500000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '1234',
});
const emailIndex = Employee.schema.indexes().find(([spec]) => spec.email === 1);
record('The email index is unique and partial on non-separated rows',
  emailIndex?.[1]?.unique === true && emailIndex?.[1]?.partialFilterExpression?.status?.$lt === 'Separated');
record('Every non-terminal status falls inside the partial filter',
  ['Active', 'On Leave', 'Notice Period'].every((s) => s < 'Separated') && !('Separated' < 'Separated'));
let filtersOk = true;
try { assertPartialFiltersSupported(mongoose.models); } catch { filtersOk = false; }
record('…using only operators every MongoDB accepts in a partial filter', filtersOk);
record('The unused Employee text index is gone', !Employee.schema.indexes().some(([spec]) => Object.values(spec).includes('text')));

section('Bulk department move records the transfer');
const mover = await Employee.create({
  employeeCode: 'EMP-99004', firstName: 'Mo', lastName: 'Ver', email: 'mo.ver@company.com',
  department: engineering.id, designation: 'Analyst', joinDate: '2024-01-01',
});
await expectStatus('HR moves one employee in bulk', 200, 'PATCH', '/employees/bulk/department', marcus.token,
  { ids: [String(mover._id)], departmentId: otherDept.id });
const moved = await Employee.findById(mover._id).lean();
record('…the department changed', String(moved.department) === otherDept.id);
record('…a transfer is on the timeline', moved.timeline?.[0]?.title === 'Department Transferred', JSON.stringify(moved.timeline?.[0]));

section('Bulk import reserves codes with one increment, after validation');
const before = (await Counter.findOne({ prefix: 'EMP' }).lean())?.seq ?? 0;
const badImport = await call('POST', '/employees/bulk-import', SA, { employees: [
  { firstName: 'A', lastName: 'B', email: 'imp.a@company.com', departmentName: 'No Such Dept', designation: 'X', employmentType: 'Full-Time', joinDate: '2026-01-01', baseSalary: 500000 },
] });
record('A rejected file is refused', badImport.status === 422, `got ${badImport.status}`);
record('…and burns no codes', ((await Counter.findOne({ prefix: 'EMP' }).lean())?.seq ?? 0) === before);
const goodImport = await call('POST', '/employees/bulk-import', SA, { employees: [
  { firstName: 'Imp', lastName: 'One', email: 'imp.one@company.com', departmentName: 'Engineering', designation: 'Analyst', employmentType: 'Full-Time', joinDate: '2026-01-01', baseSalary: 500000 },
  { firstName: 'Imp', lastName: 'Two', email: 'imp.two@company.com', departmentName: 'Engineering', designation: 'Analyst', employmentType: 'Full-Time', joinDate: '2026-01-01', baseSalary: 500000 },
] });
const afterSeq = (await Counter.findOne({ prefix: 'EMP' }).lean())?.seq ?? 0;
record('A clean file imports', goodImport.status === 201, `got ${goodImport.status}: ${goodImport.body?.message}`);
record('…and advances the counter by exactly its row count', afterSeq === before + 2, `${before} -> ${afterSeq}`);
const codes = (goodImport.body?.data?.employees ?? []).map((e) => e.employeeCode);
record('…with consecutive codes', codes.length === 2 && Number(codes[1].split('-')[1]) === Number(codes[0].split('-')[1]) + 1, codes.join(', '));

section('Profile documents are files, not links');
// The JSON create of a name-only reference is gone. With storage unconfigured
// here, the upload route says so and nothing is recorded.
const docsBefore = (await call('GET', '/profile/documents', david.token)).body?.data?.length ?? -1;
const linkAttempt = await expectStatus('A JSON link record is not accepted', 503, 'POST', '/profile/documents', david.token, { name: 'Offer', url: 'https://files.example.com/offer.pdf' });
record('…and the refusal names the missing storage configuration', /S3_BUCKET and S3_REGION/.test(linkAttempt.body?.message ?? ''), linkAttempt.body?.message);
const docsAfter = (await call('GET', '/profile/documents', david.token)).body?.data?.length ?? -2;
record('…and no reference record was written', docsBefore === docsAfter, `${docsBefore} -> ${docsAfter}`);

// ------------------------------------------------------------------ pure units
section('Pure rules');
const at = new Date('2026-10-05T03:00:00Z'); // Monday 08:30 IST
record('Daily: later today when the time is still ahead', computeNextRun({ frequency: 'Daily', timeOfDay: '09:00' }, at) === '2026-10-05T03:30:00.000Z');
record('Daily: tomorrow once it has passed', computeNextRun({ frequency: 'Daily', timeOfDay: '08:00' }, at) === '2026-10-06T02:30:00.000Z');
record('Weekly: the named weekday', computeNextRun({ frequency: 'Weekly', dayOfWeek: 'Wednesday', timeOfDay: '09:00' }, at) === '2026-10-07T03:30:00.000Z');
record('Weekly: same weekday next week once passed', computeNextRun({ frequency: 'Weekly', dayOfWeek: 'Monday', timeOfDay: '08:00' }, at) === '2026-10-12T02:30:00.000Z');
record('Monthly: clamped to the month length', computeNextRun({ frequency: 'Monthly', dayOfMonth: 31, timeOfDay: '09:00' }, new Date('2026-11-05T00:00:00Z')) === '2026-11-30T03:30:00.000Z');
record('Monthly: next month once passed', computeNextRun({ frequency: 'Monthly', dayOfMonth: 1, timeOfDay: '09:00' }, at) === '2026-11-01T03:30:00.000Z');

const mapped = dashboard.leaveStatsFromTotals(
  [{ code: 'EL', name: 'Earned' }, { code: 'SL', name: 'Sick' }, { code: 'LOP', name: 'Unpaid' }],
  [{ _id: 'EL', days: 3 }, { _id: 'Sick', days: 4 }, { _id: 'LOP', days: 0 }]
);
record('leaveStats match on code and drop empty types', mapped.length === 1 && mapped[0].name === 'Earned' && mapped[0].value === 3, JSON.stringify(mapped));
const cel = dashboard.celebrationsFor(
  [{ type: 'Birthday', date: '1990-10-10', occursOn: '2026-10-10' }, { type: 'Work Anniversary', date: '2020-10-11' }],
  { fullRecords: false }
);
record('Directory viewers get a birthday\'s occurrence, not the birth year', cel[0].date === '2026-10-10' && !('occursOn' in cel[0]));
let builds = 0;
const build = async () => { builds += 1; return builds; };
await dashboard.cachedBlock('probe', build, 60_000);
await dashboard.cachedBlock('probe', build, 60_000);
record('The dashboard cache serves a hit inside its TTL', builds === 1, `${builds} builds`);
dashboard.clearDashboardCache();

const { compareIndexes } = await import('../src/db/indexes.js');
const runIdx = compareIndexes(
  [[{ cycleKey: 1 }, { unique: true, partialFilterExpression: { status: 'running' } }]],
  [{ name: '_id_', key: { _id: 1 } },
    { name: 'cycleKey_1_operation_1', key: { cycleKey: 1, operation: 1 }, unique: true, partialFilterExpression: { status: 'running' } }]
);
record('Index sync sees an undeclared PayrollRun index as obsolete and the declared one as missing',
  runIdx.some((r) => r.status === 'missing' && r.signature === 'cycleKey:1')
  && runIdx.some((r) => r.status === 'obsolete' && r.existingName === 'cycleKey_1_operation_1'), JSON.stringify(runIdx.map((r) => r.status)));
const emailIdx = compareIndexes(
  Employee.schema.indexes().filter(([spec]) => spec.email === 1),
  [{ name: 'email_1', key: { email: 1 }, unique: true }]
);
record('Index sync sees a plain email index as a conflict with the declared partial one', emailIdx[0]?.status === 'conflict', JSON.stringify(emailIdx));
// A plain and a partial unique index on the same key are two indexes, not a conflict.
const sameKeyIdx = compareIndexes(
  [[{ employee: 1 }, {}], [{ employee: 1 }, { unique: true, name: 'one_active', partialFilterExpression: { isActive: true } }]],
  [{ name: 'employee_1', key: { employee: 1 } },
    { name: 'one_active', key: { employee: 1 }, unique: true, partialFilterExpression: { isActive: true } }]
);
record('Index sync matches same-key indexes by their options (never "replaces" the unique one)',
  sameKeyIdx.length === 2 && sameKeyIdx.every((r) => r.status === 'ok'), JSON.stringify(sameKeyIdx));

let refused = false;
try { assertProductionConfirmed('db:migrate', { argv: [], env: { NODE_ENV: 'production ' } }); } catch (e) { refused = e instanceof ProductionRefused; }
record('A database command refuses production without --confirm-production', refused);
let allowed = true;
try { assertProductionConfirmed('db:migrate', { argv: ['--confirm-production'], env: { NODE_ENV: 'production' } }); } catch { allowed = false; }
record('…and runs with it', allowed);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
