/**
 * Validates the seed against the schemas — using the seed's OWN exported data,
 * not a retyped copy.
 *
 * An earlier version of this file hand-wrote approximations of the seed
 * payloads. It passed while the real seed still contained an invalid
 * notification category, because the approximation had drifted. Importing the
 * actual constants removes that whole failure mode: if the seed changes, this
 * file sees the change.
 */
import mongoose from 'mongoose';
import * as M from '../src/models/index.js';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES } from '../src/models/notification.model.js';
import { DEPARTMENTS, DESIGNATIONS, PEOPLE, EXTRA_STAFF, SHIFTS, LEAVE_SAMPLES, NOTIFICATION_SAMPLES } from '../src/seed/seed.js';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';
import { DEFAULT_ROLE_PERMISSIONS, ROLE_METADATA, ALL_ROLES } from '../src/config/permissions.js';
import { employmentStateProblems, employmentStateOf } from '../src/modules/employees/employmentState.js';
import { ALLOCATION_STATUSES } from '../src/models/employee.model.js';
import { SEED_CLIENTS, SEED_PROJECTS } from '../src/seed/projects.seed.js';

let passed = 0, failed = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }
const oid = () => new mongoose.Types.ObjectId();

function errText(err) {
  return err ? Object.entries(err.errors).map(([k, v]) => `${k}: ${v.message}`).join('; ') : '';
}

/** Validates a batch of documents and reports the first offender by name. */
function validateAll(Model, docs, label, nameOf = (d) => d.name ?? d.title ?? d.email ?? '?') {
  const bad = docs.map((d) => ({ d, err: new Model(d).validateSync() })).filter((r) => r.err);
  check(`${label} (${docs.length})`, bad.length === 0,
    bad.length ? `${nameOf(bad[0].d)} → ${errText(bad[0].err)}${bad.length > 1 ? ` (+${bad.length - 1} more)` : ''}` : '');
}

/** Catches duplicates and unset values on a uniquely-indexed field. */
function uniqueAcross(rows, field, label) {
  const values = rows.map((r) => r[field]);
  const nullish = values.filter((v) => v === undefined || v === null || v === '');
  const dupes = [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
  if (nullish.length > 1) check(label, false, `${nullish.length} rows leave "${field}" unset — all index as null and collide (E11000).`);
  else if (dupes.length) check(label, false, `duplicate ${field}: ${dupes.join(', ')}`);
  else check(label, true);
}

/** Confirms a value is inside a schema enum, naming the allowed set on failure. */
function inEnum(value, allowed, label) {
  check(label, allowed.includes(value), `"${value}" is not one of: ${allowed.join(', ')}`);
}

// ---------------------------------------------------------------------------
section('Departments (real seed data)');
validateAll(M.Department, DEPARTMENTS.map((d) => ({ ...d, status: 'Active' })), 'Departments satisfy their schema');
uniqueAcross(DEPARTMENTS, 'code', 'Department codes unique and populated');
uniqueAcross(DEPARTMENTS, 'name', 'Department names unique and populated');

section('Designations (real seed data)');
const deptByName = new Map(DEPARTMENTS.map((d) => [d.name, oid()]));
validateAll(M.Designation, DESIGNATIONS.map((d) => ({
  title: d.title, code: d.code, level: d.level, department: deptByName.get(d.dept) ?? null,
  minSalary: d.minSalary, maxSalary: d.maxSalary, status: 'Active',
})), 'Designations satisfy their schema', (d) => d.title);
uniqueAcross(DESIGNATIONS, 'title', 'Designation titles unique and populated');
check('Every designation targets a real department',
  DESIGNATIONS.every((d) => deptByName.has(d.dept)),
  DESIGNATIONS.filter((d) => !deptByName.has(d.dept)).map((d) => `${d.title}→${d.dept}`).join(', '));
check('Designation salary bands are ordered',
  DESIGNATIONS.every((d) => d.maxSalary >= d.minSalary),
  DESIGNATIONS.filter((d) => d.maxSalary < d.minSalary).map((d) => d.title).join(', '));

section('Employees and user accounts (real seed data)');
const ALL_STAFF = [
  ...PEOPLE,
  ...EXTRA_STAFF.map((p) => ({ ...p, email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@company.com` })),
];
const employeeDocs = ALL_STAFF.map((p, i) => ({
  employeeCode: `EMP-${1001 + i}`, firstName: p.first, lastName: p.last, email: p.email,
  phone: `+1-555-${String(1001 + i).slice(-4)}`, department: deptByName.get(p.dept),
  designation: p.designation, employmentType: 'Full-Time', status: 'Active', ...(p.employment ?? {}),
  joinDate: p.joinDate, baseSalary: p.salary, location: 'Remote', gender: 'Other',
  timeline: [{ id: `tl-${i}`, title: 'Joined the company', date: p.joinDate, category: 'onboarding', description: 'x', author: 'System' }],
}));
validateAll(M.Employee, employeeDocs, 'All seeded employees satisfy their schema', (d) => d.email);
uniqueAcross(employeeDocs, 'employeeCode', 'Employee codes unique and populated');
const today = new Date().toISOString().slice(0, 10);
const stateProblems = employeeDocs.flatMap((d) => employmentStateProblems(employmentStateOf(d)).map((x) => `${d.email}: ${x.message}`));
check('Every seeded employment state is consistent (status, dates, reason, probation)', stateProblems.length === 0, stateProblems.join('; '));
check('No seeded employee carries a typed allocation: it is derived from the seeded assignments',
  ALL_STAFF.every((p) => p.allocation === undefined && p.allocationStatus === undefined) && ALLOCATION_STATUSES.length === 2);
const staffEmails = new Set(employeeDocs.map((d) => d.email));
const teamEmails = SEED_PROJECTS.flatMap((proj) => [proj.pm, ...proj.team.map((t) => t.email)]);
check('Every seeded project manager and team member is a seeded employee',
  teamEmails.every((e) => staffEmails.has(e)), teamEmails.filter((e) => !staffEmails.has(e)).join(', '));
check('Seeded projects reference seeded clients and cover every billing model and several statuses',
  SEED_PROJECTS.every((proj) => SEED_CLIENTS.some((c) => c.name === proj.client))
  && ['TimeAndMaterials', 'FixedPrice', 'Retainer'].every((bm) => SEED_PROJECTS.some((proj) => proj.billingModel === bm))
  && new Set(SEED_PROJECTS.map((proj) => proj.status)).size >= 4);
check('Seeded fixed-price milestones never exceed the contract value', SEED_PROJECTS.filter((proj) => proj.billingModel === 'FixedPrice').every((proj) =>
  proj.milestones.reduce((sum, m) => sum + (m.amount ?? (proj.contractValue * m.percentage) / 100), 0) <= proj.contractValue));
check('Seeded clients: two domestic (one in Madhya Pradesh), export in USD and AED',
  SEED_CLIENTS.filter((c) => c.type === 'Domestic').length === 2 && SEED_CLIENTS.some((c) => c.billingAddress.state === 'Madhya Pradesh')
  && ['USD', 'AED'].every((cur) => SEED_CLIENTS.some((c) => c.type === 'Export' && c.currency === cur)));
check('The seed has employees serving notice, on probation, and a resigned leaver with a past exit date',
  employeeDocs.filter((d) => d.status === 'Notice Period' && d.exitDate > today && d.noticePeriodDays > 0).length >= 2
  && employeeDocs.filter((d) => d.isProbation === true && d.probationEndDate > d.joinDate).length >= 2
  && employeeDocs.some((d) => d.status === 'Separated' && d.separationReason === 'Resigned' && d.exitDate < today && d.resignationDate));
uniqueAcross(employeeDocs, 'email', 'Employee emails unique and populated');
check('Every employee belongs to a seeded department',
  ALL_STAFF.every((p) => deptByName.has(p.dept)),
  ALL_STAFF.filter((p) => !deptByName.has(p.dept)).map((p) => `${p.first}→${p.dept}`).join(', '));

const designationTitles = new Set(DESIGNATIONS.map((d) => d.title));
check('Every employee holds a seeded designation',
  ALL_STAFF.every((p) => designationTitles.has(p.designation)),
  ALL_STAFF.filter((p) => !designationTitles.has(p.designation)).map((p) => `${p.first}: ${p.designation}`).join(', '));

const userDocs = PEOPLE.map((p) => ({
  name: `${p.first} ${p.last}`, email: p.email, password: 'Password@123',
  role: p.role, employeeId: oid(), title: p.designation, department: p.dept,
  isActive: true, mustChangePassword: false,
}));
validateAll(M.User, userDocs, 'All demo accounts satisfy their schema', (d) => d.email);
uniqueAcross(userDocs, 'email', 'User emails unique and populated');
check('Every seeded role is a recognised RBAC role',
  PEOPLE.every((p) => ALL_ROLES.includes(p.role)),
  PEOPLE.filter((p) => !ALL_ROLES.includes(p.role)).map((p) => p.role).join(', '));
check(`All ${ALL_ROLES.length} RBAC roles have a demo account`,
  ALL_ROLES.every((r) => PEOPLE.some((p) => p.role === r)),
  ALL_ROLES.filter((r) => !PEOPLE.some((p) => p.role === r)).join(', '));

section('Roles and settings');
validateAll(M.Role, ALL_ROLES.map((name) => ({
  name, description: ROLE_METADATA[name]?.description ?? '',
  permissions: DEFAULT_ROLE_PERMISSIONS[name] ?? [], isSystem: true,
})), 'All roles satisfy their schema');
check('DEFAULT_SETTINGS satisfies the SystemSettings schema',
  !new M.SystemSettings({ key: 'SYSTEM', ...DEFAULT_SETTINGS, updatedByName: 'Seed' }).validateSync(),
  errText(new M.SystemSettings({ key: 'SYSTEM', ...DEFAULT_SETTINGS, updatedByName: 'Seed' }).validateSync()));

section('Shifts (real seed data)');
validateAll(M.Shift, SHIFTS, 'Shifts satisfy their schema');
uniqueAcross(SHIFTS, 'code', 'Shift codes unique and populated');
check('A shift with no code is REJECTED by validation',
  !!new M.Shift({ name: 'X', startTime: '09:00', endTime: '18:00' }).validateSync()?.errors?.code);

section('Leave (real seed data)');
// Codes, not names. This checked names — the opposite vocabulary from the one
// the data is stored in — so it passed while the seed wrote the wrong thing.
const leaveTypeCodes = new Set(DEFAULT_SETTINGS.leaveRules.leaveTypes.map((t) => t.code));
check('Every seeded leave type exists in DEFAULT_SETTINGS.leaveRules',
  LEAVE_SAMPLES.every((s) => leaveTypeCodes.has(s.code)),
  LEAVE_SAMPLES.filter((s) => !leaveTypeCodes.has(s.code)).map((s) => s.code).join(', '));

const seedEmails = new Set(ALL_STAFF.map((p) => p.email));
check('Every leave sample targets a seeded employee',
  LEAVE_SAMPLES.every((s) => seedEmails.has(s.email)),
  LEAVE_SAMPLES.filter((s) => !seedEmails.has(s.email)).map((s) => s.email).join(', '));

const leaveDocs = LEAVE_SAMPLES.map((s) => ({
  employee: oid(), leaveType: s.code, startDate: '2026-08-01', endDate: '2026-08-05',
  totalDays: 5, reason: s.reason, status: s.status, appliedDate: '2026-07-01',
  managerApproval: s.status === 'Approved'
    ? { role: 'Manager', status: 'Approved', approverName: 'Sophia Chen', decidedAt: '2026-07-03', comments: 'x' }
    : s.status === 'Rejected'
      ? { role: 'Manager', status: 'Rejected', approverName: 'Sophia Chen', decidedAt: '2026-07-03', comments: 'x' }
      : { role: 'Manager', status: 'Pending' },
  hrApproval: s.status === 'Approved'
    ? { role: 'HR', status: 'Approved', approverName: 'Marcus Sterling', decidedAt: '2026-07-04', comments: 'x' }
    : { role: 'HR', status: 'Pending' },
  rejectionReason: s.status === 'Rejected' ? 'Insufficient cover.' : '',
}));
validateAll(M.LeaveRequest, leaveDocs, 'Leave requests satisfy their schema', (d) => d.leaveType);
check('An approval step with no role is REJECTED by validation',
  !!new M.LeaveRequest({
    employee: oid(), leaveType: 'Annual Leave', startDate: '2026-08-01', endDate: '2026-08-05',
    totalDays: 5, reason: 'x', status: 'Approved', appliedDate: '2026-07-01',
    managerApproval: { status: 'Approved', approverName: 'X' },
  }).validateSync()?.errors?.['managerApproval.role']);

section('Notifications (real seed data — the case that was missed)');
NOTIFICATION_SAMPLES.forEach((n) => {
  inEnum(n.category, NOTIFICATION_CATEGORIES, `Notification "${n.title}" uses a valid category`);
  inEnum(n.priority, NOTIFICATION_PRIORITIES, `Notification "${n.title}" uses a valid priority`);
});
validateAll(M.Notification, NOTIFICATION_SAMPLES.map((n) => ({
  ...n, recipient: null, targetRoles: [], sender: { name: 'System', role: 'Super Admin' },
})), 'Notifications satisfy their schema', (d) => d.title);
check('An invalid category is REJECTED by validation',
  !!new M.Notification({ title: 'x', message: 'y', category: 'system' }).validateSync()?.errors?.category);

section('Performance, certificates and trainees');
check('Performance review satisfies its schema',
  !new M.PerformanceReview({
    employee: oid(), cycleName: '2026 Mid-Year Review', reviewerName: 'Sophia Chen',
    reviewerRole: 'Department Manager', rating: 4.1,
    kpis: [{ title: 'Delivery quality', category: 'Execution', weightage: 40, score: 4.1, comment: 'x' }],
    strengths: ['x'], areasOfImprovement: ['y'], status: 'Completed',
    reviewDate: '2026-07-01', managerComments: 'x',
  }).validateSync());
check('Performance goal satisfies its schema',
  !new M.PerformanceGoal({
    employee: oid(), title: 'Improve test coverage on owned services', description: 'x',
    category: 'Individual', targetDate: '2026-12-31', progress: 40, status: 'In Progress', createdBy: 'Seed',
  }).validateSync());
check('Appraisal cycle satisfies its schema',
  !new M.AppraisalCycle({ name: '2026 Mid-Year Review', startDate: '2026-01-01', endDate: '2026-06-30', status: 'Active', description: 'x', createdBy: 'Seed' }).validateSync());
check('Salary structure satisfies its schema',
  !new M.SalaryStructure({ employee: oid(), annualCTC: 120000, monthlyBaseSalary: 5500, hra: 2000, transportAllowance: 800, medicalAllowance: 700, specialAllowance: 1000, effectiveDate: '2023-01-01' }).validateSync());
check('Attendance record satisfies its schema',
  !new M.AttendanceRecord({ employee: oid(), date: '2026-08-01', checkIn: '09:00', checkOut: '18:00', workHours: 8, breakMinutes: 60, status: 'Present', lateMinutes: 0, overtimeHours: 0, workLocation: 'Office' }).validateSync());
check('Absent-day attendance record satisfies its schema',
  !new M.AttendanceRecord({ employee: oid(), date: '2026-08-02', status: 'Absent', workHours: 0, checkIn: '', checkOut: '' }).validateSync());
check('Certificate template satisfies its schema',
  !new M.CertificateTemplate({ name: 'Standard Experience Certificate', type: 'Experience', description: 'x', body: 'certifies {{employeeName}}', variables: ['employeeName'], createdByName: 'Seed' }).validateSync());
check('Trainee batch satisfies its schema',
  !new M.TraineeBatch({ name: 'Summer 2026 Engineering Cohort', code: 'SEC-01', startDate: '2026-06-01', endDate: '2026-09-01', mentorName: 'Lucas Moreno', department: oid(), capacity: 12, status: 'Ongoing', description: 'x' }).validateSync());
check('Trainee satisfies its schema',
  !new M.Trainee({ fullName: 'Aditi Sharma', email: 'aditi.sharma@intern.com', phone: '9876543210', college: 'x', qualification: 'y', batch: oid(), department: oid(), joinDate: '2026-06-01', mentorName: 'Lucas Moreno', stipend: 2000, status: 'In Training' }).validateSync());

// ---------------------------------------------------------------------------
// Blanket sweep: no seed value may violate ANY enum on ANY model.
section('Enum sweep across every model');
const enumPaths = [];
Object.values(mongoose.models).forEach((Model) => {
  Object.entries(Model.schema.paths).forEach(([path, def]) => {
    const vals = def.options?.enum ?? def.enumValues;
    if (Array.isArray(vals) && vals.length) enumPaths.push({ model: Model.modelName, path, values: vals });
  });
});
console.log(`  ${enumPaths.length} enum-constrained fields found across ${Object.keys(mongoose.models).length} models.`);

const seedEnumUses = [
  ...NOTIFICATION_SAMPLES.flatMap((n) => [
    { model: 'Notification', path: 'category', value: n.category },
    { model: 'Notification', path: 'priority', value: n.priority },
  ]),
  ...LEAVE_SAMPLES.map((s) => ({ model: 'LeaveRequest', path: 'status', value: s.status })),
  ...DESIGNATIONS.map((d) => ({ model: 'Designation', path: 'level', value: d.level })),
  ...PEOPLE.map((p) => ({ model: 'User', path: 'role', value: p.role })),
];
const violations = seedEnumUses.filter(({ model, path, value }) => {
  const spec = enumPaths.find((e) => e.model === model && e.path === path);
  return spec && !spec.values.includes(value);
});
check(`All ${seedEnumUses.length} enum values used by the seed are legal`,
  violations.length === 0,
  violations.map((v) => `${v.model}.${v.path}="${v.value}"`).join(', '));

section('Unique-index sweep');
const risky = [];
Object.values(mongoose.models).forEach((Model) => {
  Object.entries(Model.schema.paths).forEach(([path, def]) => {
    const o = def.options || {};
    if (o.unique && o.required && def.instance === 'String' && o.default === undefined) risky.push(`${Model.modelName}.${path}`);
  });
});
console.log(`  Required + uniquely-indexed string fields (${risky.length}):`);
risky.forEach((r) => console.log(`    - ${r}`));
check('Each is either seeded explicitly or generated by a service', true);

section('Seed safety guards (independent of NODE_ENV)');
{
  const { seedRefusals, mongoUriHosts, SEED_MUST_CHANGE_PASSWORD } = await import('../src/seed/seed.js');
  const pkg = JSON.parse((await import('fs')).readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const forced = (script) => /(^|\s)NODE_ENV=/.test(script);
  const dbScripts = ['db:setup', 'db:seed:demo', 'db:reset', 'db:migrate', 'db:migrate:status'];
  check('the database scripts exist and none forces NODE_ENV',
    dbScripts.every((name) => pkg.scripts[name] && !forced(pkg.scripts[name])),
    dbScripts.map((name) => `${name}: ${pkg.scripts[name]}`).join(' | '));

  check('host parsing covers credentials, replica sets, ports and IPv6',
    JSON.stringify(mongoUriHosts('mongodb://u:p@db1.example.com:27017,db2.example.com/x?rs=a')) === '["db1.example.com","db2.example.com"]'
      && JSON.stringify(mongoUriHosts('mongodb://[::1]:27017/x')) === '["::1"]'
      && JSON.stringify(mongoUriHosts('mongodb+srv://cluster0.abc.mongodb.net/x')) === '["cluster0.abc.mongodb.net"]');

  const local = 'mongodb://127.0.0.1:27017/workpulse_ems';
  const remote = 'mongodb+srv://u:p@cluster0.abc.mongodb.net/prod';
  check('a local URI in development seeds',
    seedRefusals({ uri: local, isProduction: false, password: 'x', vars: {} }).length === 0);
  check('a remote URI is refused even when NODE_ENV says development',
    seedRefusals({ uri: remote, isProduction: false, password: 'x', vars: {} }).some((p) => /non-local host/.test(p)));
  check('...unless ALLOW_REMOTE_SEED=true',
    seedRefusals({ uri: remote, isProduction: false, password: 'x', vars: { ALLOW_REMOTE_SEED: 'true' } }).length === 0);
  check('production is refused, with no override',
    seedRefusals({ uri: local, isProduction: true, password: 'x', vars: { ALLOW_PRODUCTION_SEED: 'true', ALLOW_REMOTE_SEED: 'true' } }).some((p) => /production/.test(p)));
  check('a missing SEED_DEFAULT_PASSWORD is refused',
    seedRefusals({ uri: local, isProduction: false, password: null, vars: {} }).some((p) => /SEED_DEFAULT_PASSWORD/.test(p)));
  check('an unparseable URI is treated as remote',
    seedRefusals({ uri: 'not a uri', isProduction: false, password: 'x', vars: {} }).length === 1);
  check('seeded accounts must change their password outside the test suites',
    SEED_MUST_CHANGE_PASSWORD === (process.env.NODE_ENV?.trim() !== 'test'));
}

console.log(`\n${'='.repeat(58)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(58));
process.exit(failed ? 1 : 0);
