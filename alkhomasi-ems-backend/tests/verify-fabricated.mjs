/**
 * Incomplete records are refused, not completed by invention.
 *
 * The service layer used to fill missing fields with literals — a salary of
 * 85000, a manager named "Sophia Chen", a payroll cycle of "August 2026". Each
 * produced a record that looked complete and described nobody, and none raised
 * anything.
 *
 * The rule: REJECT when the missing field changes what the record MEANS; store
 * empty when it merely describes it. A salary, manager, hire date, approver or
 * rating define the record. A location on a clock-in describes it.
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
const API = `http://127.0.0.1:${server.address().port}/api/v1`;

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
const { Employee } = await import('../src/models/employee.model.js');
const departments = (await call('GET', '/departments?limit=10', admin.accessToken)).body?.data ?? [];
const deptId = departments[0]?.id;

// --------------------------------------- The previously unreachable guard
section('The backend bulk-import guard is now REACHABLE');

/*
 * The server requires designation, employmentType and joinDate on every
 * imported row and rejects rows missing them. That guard was unreachable: the
 * client filled every gap with 'Associate', 'Full-Time' and today's date before
 * the request was sent, so the server never saw an incomplete row. With the
 * client no longer inventing, an incomplete row now arrives intact.
 */
const incompleteImport = await call('POST', '/employees/bulk-import', admin.accessToken, {
  employees: [{ firstName: 'Gap', lastName: 'Row', email: 'gap.row@company.com', departmentId: deptId }],
});
check('An import row missing designation/joinDate reaches the server and is refused',
  incompleteImport.status === 422,
  `got ${incompleteImport.status} — a 201 means the gap was filled before the request left the client`);
check('The refusal names the missing field',
  JSON.stringify(incompleteImport.body?.errors ?? '').includes('designation'),
  JSON.stringify(incompleteImport.body?.errors ?? incompleteImport.body?.message));

const completeImport = await call('POST', '/employees/bulk-import', admin.accessToken, {
  employees: [{
    firstName: 'Complete', lastName: 'Row', email: 'complete.row2@company.com',
    departmentId: deptId, designation: 'Software Engineer',
    employmentType: 'Full-Time', joinDate: '2026-02-01', baseSalary: 600000,
  }],
});
check('A complete row still imports', [200, 201].includes(completeImport.status),
  `got ${completeImport.status} — the guard must not reject valid rows`);

// ------------------------------------------------ Nothing partially written
section('A refused record is not written at all');

const before = await Employee.countDocuments({});
const refusedCreate = await call('POST', '/employees', admin.accessToken, {
  firstName: 'Missing', lastName: 'Salary', email: 'missing.salary@company.com',
  departmentId: deptId, designation: 'Software Engineer', joinDate: '2026-03-01',
  // baseSalary deliberately absent.
});
const after = await Employee.countDocuments({});

check('An incomplete create is refused', refusedCreate.status >= 400,
  `got ${refusedCreate.status}`);
check('No partial record was written',
  after === before,
  `employee count moved ${before} -> ${after}: a rejected create still persisted something`);
check('The refused employee does not exist',
  !(await Employee.findOne({ email: 'missing.salary@company.com' })),
  'the record was written despite the refusal');

// --------------------------- The client guard is not the enforcement
section('The server refuses an incomplete record even with the client bypassed');

/*
 * The Add Employee form now validates client-side and names the missing fields.
 * That is a USABILITY layer: it exists so a rejection is explained before
 * submit, not so the server can relax.
 *
 * These requests are made directly, exactly as a bypassed or out-of-date client
 * would — the server must still refuse.
 */
const bypassed = [
  { label: 'no designation', body: { firstName: 'By', lastName: 'Pass', email: 'bypass1@company.com', departmentId: deptId, joinDate: '2026-04-01', baseSalary: 70000 } },
  { label: 'no salary', body: { firstName: 'By', lastName: 'Pass', email: 'bypass2@company.com', departmentId: deptId, designation: 'Software Engineer', joinDate: '2026-04-01' } },
  { label: 'no department', body: { firstName: 'By', lastName: 'Pass', email: 'bypass3@company.com', designation: 'Software Engineer', joinDate: '2026-04-01', baseSalary: 70000 } },
  { label: 'no email', body: { firstName: 'By', lastName: 'Pass', departmentId: deptId, designation: 'Software Engineer', joinDate: '2026-04-01', baseSalary: 70000 } },
];

for (const attempt of bypassed) {
  const before = await Employee.countDocuments({});
  const res = await call('POST', '/employees', admin.accessToken, attempt.body);
  const after = await Employee.countDocuments({});
  check(`A record with ${attempt.label} is refused by the server`,
    res.status >= 400,
    `got ${res.status} — the client guard is a usability layer, not the enforcement`);
  check(`...and nothing was written for ${attempt.label}`,
    after === before, `employee count moved ${before} -> ${after}`);
}

// ------------------------------------- Descriptive fields store empty
section('Descriptive fields store empty rather than being invented or refused');

const david = await login('david.kim@company.com');
const clockedIn = await call('POST', '/attendance/clock-in', david.accessToken, {});
check('A clock-in with no location is ACCEPTED (descriptive, not defining)',
  [200, 201, 409].includes(clockedIn.status),
  `got ${clockedIn.status} — refusing this would stop someone starting work over metadata`);

if ([200, 201].includes(clockedIn.status)) {
  check('...and the location is stored empty, not as a false place',
    !clockedIn.body?.data?.location || clockedIn.body.data.location === '',
    `stored "${clockedIn.body?.data?.location}"`);
}

// ------------------------------------------------------- No literals emitted
section('No removed literal reaches the database');

/*
 * The list now lives in its own module, so the fresh-install invariants can
 * assert against the SAME literals rather than a copy that drifts.
 */
const { FORBIDDEN_LITERALS: FORBIDDEN } = await import('../src/seed/fabricatedLiterals.js');

/*
 * Scoped to records created DURING this run, not to the whole database.
 *
 * A first attempt scanned every collection and failed on seeded rows: the seed
 * names Sophia Chen as a genuine approver, "August 2026" is a real cycle label,
 * and 127.0.0.1 is the actual origin of these test requests. None of those is a
 * fabrication. The claim being tested is that a WRITE PATH given an incomplete
 * payload does not invent — so the records this test creates are what matters.
 */
const { LeaveRequest } = await import('../src/models/leave.model.js');

const createdEmployee = await call('POST', '/employees', admin.accessToken, {
  // A unique address per run: the bypass attempts above now reach creation in
  // some orderings, and a collision here would report a 409 as a validation
  // failure — a green-looking suite failing for an unrelated reason.
  firstName: 'Sparse', lastName: 'Record', email: `sparse.record.${Date.now()}@company.com`,
  departmentId: deptId, designation: 'Software Engineer',
  joinDate: '2026-04-01', baseSalary: 91000,
  // Statutory identifiers are required for a new hire, so "minimal but valid"
  // now includes them. Everything genuinely optional is still omitted.
  pan: 'ABCDE1234F', ifsc: 'SBIN0001234', aadhaar: '234567890123',
});
check('A minimal-but-valid employee is accepted',
  [200, 201].includes(createdEmployee.status), `got ${createdEmployee.status}`);

const stored = await Employee.findOne({ _id: createdEmployee.body?.data?.id }).lean();
const stringified = JSON.stringify(stored ?? {});
const leaked = FORBIDDEN.filter((literal) => stringified.includes(literal));

check('An employee created with only required fields contains no invented values',
  leaked.length === 0,
  `leaked: ${leaked.join(', ')}`);
check('Omitted descriptive fields are empty, not placeholders',
  (stored?.phone ?? '') === '' && (stored?.address ?? '') === '' && (stored?.avatar ?? '') === '',
  `phone="${stored?.phone}" address="${stored?.address}" avatar="${stored?.avatar}"`);
check('The manager is unset rather than a named person',
  !stored?.managerName || stored.managerName === '',
  `managerName="${stored?.managerName}"`);
check('The salary is the one supplied, not a default',
  stored?.baseSalary === 91000, `stored ${stored?.baseSalary}`);

// A leave request created through the API must not carry placeholder identity.
const emp = await Employee.findOne({ email: 'david.kim@company.com' }).lean();
const beforeLeave = await LeaveRequest.countDocuments({});
await call('POST', '/leave', david.accessToken, {
  leaveType: 'EL', startDate: '2026-12-14', endDate: '2026-12-16',
  reason: 'Checking that no placeholder identity is written.',
});
const newLeave = await LeaveRequest.findOne({ startDate: '2026-12-14' }).lean();
check('A leave request was created (non-vacuity guard)',
  (await LeaveRequest.countDocuments({})) > beforeLeave && !!newLeave);
check('It carries the real employee, not EMP-001 or a stock avatar',
  JSON.stringify(newLeave ?? {}).includes(String(emp?._id)) &&
  !JSON.stringify(newLeave ?? {}).includes('EMP-001') &&
  !JSON.stringify(newLeave ?? {}).includes('images.unsplash.com'),
  JSON.stringify(newLeave ?? {}).slice(0, 160));

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
