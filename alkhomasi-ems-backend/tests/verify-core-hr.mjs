/**
 * Core HR regressions found in the QA pass: employee create/import defaults,
 * hard delete, department-scoped edits, sorting by department name, and the
 * user-account lifecycle guard for separated employees.
 *
 *   NODE_ENV=test node tests/verify-core-hr.mjs
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { Employee, User, Department, Role } = await import('../src/models/index.js');
const { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } = await import('../src/config/permissions.js');
const { invalidatePermissionCache } = await import('../src/config/permissionCache.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;
await User.updateMany({}, { $set: { mustChangePassword: false } });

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
  return r.body?.data?.accessToken;
}

const SA = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const engineering = await Department.findOne({ name: 'Engineering' }).lean();
const finance = await Department.findOne({ name: 'Finance' }).lean();

const NEW_HIRE = {
  firstName: 'Kavya', lastName: 'Iyer', email: 'kavya.iyer@company.com', phone: '9876501234',
  departmentId: String(engineering._id), designation: 'QA Engineer', joinDate: '2026-10-01',
  baseSalary: 600000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '234567891234',
};

// ------------------------------------------------------------------ defaults
section('Nothing is assumed on create or import');
let r = await call('POST', '/employees', HR, NEW_HIRE);
record('Create without a gender → 201', r.status === 201, `${r.status} ${r.body?.message}`);
const created = await Employee.findById(r.body?.data?.id).lean();
record('…and no gender is stored (was "Other")', created && (created.gender ?? null) === null, JSON.stringify(created?.gender));

const row = {
  firstName: 'Import', lastName: 'NoSalary', email: 'import.nosalary@company.com', departmentName: 'Engineering',
  designation: 'Analyst', employmentType: 'Full-Time', joinDate: '2026-10-01',
};
r = await call('POST', '/employees/bulk-import', HR, { employees: [row] });
record('An import row without a salary is refused (was stored as ₹0)', r.status === 422
  && JSON.stringify(r.body?.errors ?? '').includes('Base salary is required'), `${r.status} ${JSON.stringify(r.body?.errors)}`);
record('…and nothing was written', (await Employee.countDocuments({ email: row.email })) === 0);
r = await call('POST', '/employees/bulk-import', HR, { employees: [{ ...row, baseSalary: 550000 }] });
record('The same row with a salary imports, salary as given', r.status === 201
  && (await Employee.findOne({ email: row.email }).lean())?.baseSalary === 550000, `${r.status} ${r.body?.message}`);

// ------------------------------------------------------------------ hard delete
section('A permanent delete never orphans history');
const david = await Employee.findOne({ email: 'david.kim@company.com' }).lean();
r = await call('DELETE', `/employees/${david._id}?mode=hard`, SA);
record('Hard delete of an employee with history → 409 naming it', r.status === 409 && /attendance record|timesheet|salary structure/.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
record('…the record is still there', Boolean(await Employee.findById(david._id).lean()));
r = await call('DELETE', `/employees/${created._id}?mode=hard`, SA);
record('Hard delete of a record with no history → 200', r.status === 200, `${r.status} ${r.body?.message}`);

// ------------------------------------------------------------------ dept scope
section('A department-scoped editor stays in their department');
// Team Lead is department-scoped; grant edit + create for this check.
const tlPerms = [...DEFAULT_ROLE_PERMISSIONS['Team Lead'], PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE];
await Role.findOneAndUpdate({ name: 'Team Lead' }, { $set: { permissions: tlPerms } }, { upsert: true });
invalidatePermissionCache?.();
const TL = await login('lucas.moreno@company.com');
const tl = await Employee.findOne({ email: 'lucas.moreno@company.com' }).lean();
const colleague = await Employee.findOne({ department: tl.department, _id: { $ne: tl._id }, status: 'Active' }).lean();
r = await call('PATCH', `/employees/${colleague._id}`, TL, { departmentId: String(finance._id) });
record('Moving a colleague to another department → 403', r.status === 403, `${r.status} ${r.body?.message}`);
record('…department unchanged', String((await Employee.findById(colleague._id).lean()).department) === String(tl.department));
r = await call('POST', '/employees', TL, { ...NEW_HIRE, email: 'scoped.hire@company.com', departmentId: String(finance._id) });
record('Creating an employee in another department → 403', r.status === 403, `${r.status} ${r.body?.message}`);
r = await call('PATCH', `/employees/${colleague._id}`, TL, { designation: 'Senior QA Engineer' });
record('An in-department edit still works', r.status === 200, `${r.status} ${r.body?.message}`);
await Role.findOneAndUpdate({ name: 'Team Lead' }, { $set: { permissions: DEFAULT_ROLE_PERMISSIONS['Team Lead'] } });
invalidatePermissionCache?.();

// ------------------------------------------------------------------ sort
section('Department column sorts by name');
const names = async (order, page = 1) => {
  const res = await call('GET', `/employees?sortBy=department&sortOrder=${order}&limit=200&page=${page}`, HR);
  return { status: res.status, list: (res.body?.data ?? []).map((e) => e.departmentName), total: res.body?.meta?.totalItems };
};
const asc = await names('asc');
const sortedAsc = [...asc.list].sort((a, b) => a.localeCompare(b));
record('sortBy=department asc → department names ascending', asc.status === 200 && asc.list.length > 0
  && JSON.stringify(asc.list) === JSON.stringify(sortedAsc), asc.list.join(','));
const desc = await names('desc');
record('…and descending', JSON.stringify(desc.list) === JSON.stringify([...sortedAsc].reverse()), desc.list.join(','));
const paged = await call('GET', '/employees?sortBy=department&sortOrder=asc&limit=10&page=2', HR);
record('Pages slice the ordered list', JSON.stringify((paged.body?.data ?? []).map((e) => e.departmentName)) === JSON.stringify(asc.list.slice(10, 20)));
r = await call('GET', '/employees?sortBy=departmentName', HR);
record('Unknown sort keys are still refused (422)', r.status === 422);

// ------------------------------------------------------------------ users
section('User lifecycle guards');
const leaver = await Employee.create({
  employeeCode: 'EMP-9901', firstName: 'Gone', lastName: 'Away', email: 'gone.away@company.com', department: engineering._id,
  designation: 'Analyst', joinDate: '2024-01-01', baseSalary: 500000, status: 'Separated', separationReason: 'Resigned',
  resignationDate: '2026-08-01', exitDate: '2026-09-30',
});
r = await call('POST', '/users', SA, { name: 'Gone Away', email: leaver.email, password: 'Str0ng!Passw0rd', role: 'Employee', employeeId: String(leaver._id) });
record('A login cannot be created for a Separated employee → 409', r.status === 409, `${r.status} ${r.body?.message}`);
const stale = await User.create({ name: 'Gone Away', email: leaver.email, password: 'Str0ng!Passw0rd', role: 'Employee', employeeId: leaver._id, isActive: false });
r = await call('PATCH', `/users/${stale._id}`, SA, { isActive: true });
record('…nor reactivated → 409', r.status === 409 && (await User.findById(stale._id).lean()).isActive === false, `${r.status} ${r.body?.message}`);
// The in-memory store validates deselected fields on save, so only the refusal itself is asserted here.
r = await call('PATCH', `/users/${stale._id}`, SA, { title: 'Former analyst' });
record('An unrelated edit of that account is not refused by the guard', r.status !== 409, `${r.status} ${r.body?.message}`);

// ------------------------------------------------------------------ trainees/certificates
section('Batch and template edits are validated');
const { TraineeBatch } = await import('../src/models/trainee.model.js');
const { CertificateTemplate } = await import('../src/models/certificate.model.js');
const batch = await TraineeBatch.findOne().lean();
r = await call('PATCH', `/trainees/batches/${batch._id}`, HR, { capacity: -5 });
record('A negative batch capacity is refused (body was unvalidated) → 422', r.status === 422, `${r.status} ${r.body?.message}`);
r = await call('PATCH', `/trainees/batches/${batch._id}`, HR, { endDate: '2000-01-01' });
record('An end date before the stored start date → 422', r.status === 422, `${r.status} ${r.body?.message}`);
r = await call('PATCH', `/trainees/batches/${batch._id}`, HR, { mentorName: 'Lucas Moreno', createdAt: '2001-01-01' });
const afterBatch = await TraineeBatch.findById(batch._id).lean();
record('A valid edit saves, and unknown keys are not written', r.status === 200 && afterBatch.mentorName === 'Lucas Moreno'
  && String(afterBatch.createdAt) === String(batch.createdAt), `${r.status} ${r.body?.message}`);
const template = await CertificateTemplate.findOne().lean();
r = await call('PATCH', `/certificates/templates/${template._id}`, HR, { body: 'too short' });
record('A template body under 20 characters is refused on edit → 422', r.status === 422, `${r.status} ${r.body?.message}`);
r = await call('PATCH', `/certificates/templates/${template._id}`, HR, { type: 'Not A Type' });
record('An unknown certificate type is refused on edit → 422', r.status === 422, `${r.status} ${r.body?.message}`);

section('Trainee conversion assumes nothing');
const { Trainee } = await import('../src/models/trainee.model.js');
const tr = await Trainee.findOne({ convertedEmployee: null }).lean();
const CONVERT = { designation: 'Software Engineer', departmentId: String(engineering._id), employmentType: 'Full-Time', baseSalary: 420000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234' };
const { baseSalary: _s, ...noSalary } = CONVERT;
r = await call('POST', `/trainees/${tr._id}/convert`, HR, noSalary);
record('Conversion without a salary → 422 (was stored as 0)', r.status === 422, `${r.status} ${JSON.stringify(r.body?.errors)}`);
const { pan: _p, ...noPan } = CONVERT;
r = await call('POST', `/trainees/${tr._id}/convert`, HR, noPan);
record('…without a PAN → 422, as for any new hire', r.status === 422, `${r.status}`);
await Trainee.updateOne({ _id: tr._id }, { $set: { fullName: 'Madhavi' } });
r = await call('POST', `/trainees/${tr._id}/convert`, HR, CONVERT);
record('A single-word name asks for a surname instead of copying the first name → 422', r.status === 422 && /surname/i.test(r.body?.message ?? ''), `${r.status} ${r.body?.message}`);
r = await call('POST', `/trainees/${tr._id}/convert`, HR, { ...CONVERT, lastName: 'Rao' });
const convertedEmp = await Employee.findOne({ email: tr.email, status: { $ne: 'Separated' } }).lean();
record('With every field it converts, keeping what was entered', r.status === 201 && convertedEmp?.lastName === 'Rao'
  && convertedEmp?.baseSalary === 420000 && convertedEmp?.pan === 'ABCDE1234F', `${r.status} ${r.body?.message}`);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
