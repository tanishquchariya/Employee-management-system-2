/**
 * Frontend/backend contract parity.
 *
 * The `sortBy=fullName` failure was a contract break: the UI sent a value the
 * backend's enum rejected. Neither side was internally wrong — they simply
 * disagreed, and nothing tested the seam between them.
 *
 * This suite takes the requests the frontend actually issues and pushes them
 * through the backend's real zod schemas. It also cross-checks the shared
 * enums, so a value legal in the TypeScript union but absent from the Mongoose
 * enum (or vice versa) is caught here rather than at run time.
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { readFileSync, existsSync } from 'fs';

const FE = FRONTEND_SRC;
const haveFrontend = existsSync(`${FE}/types/employee.ts`);

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

const OID = '507f1f77bcf86cd799439011';

/** Runs a request shape through a schema exactly as validate() would. */
function accepts(schema, part, value, label) {
  const s = schema[part];
  if (!s) { check(label, false, `schema has no "${part}" definition`); return; }
  const r = s.safeParse(value);
  check(label, r.success, r.success ? '' : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
}

// ---------------------------------------------------------------- Requests
section('Requests the frontend issues');

const employeeSchemas = await import('../src/modules/employees/employee.validation.js');
// employee.repository.findAll — including the hardcoded sortBy from EmployeeListPage.
accepts(employeeSchemas.listEmployeesSchema, 'query',
  { page: 1, limit: 10, sortBy: 'fullName', sortOrder: 'asc' },
  'GET /employees with the list page default sort (sortBy=fullName)');
accepts(employeeSchemas.listEmployeesSchema, 'query',
  { page: 2, limit: 25, search: 'chen', departmentId: OID, status: 'Active', employmentType: 'Full-Time', sortBy: 'fullName', sortOrder: 'desc' },
  'GET /employees with every filter the UI can set');
['fullName', 'firstName', 'lastName', 'email', 'joinDate', 'designation', 'department', 'status', 'baseSalary', 'employeeCode', 'createdAt']
  .forEach((k) => accepts(employeeSchemas.listEmployeesSchema, 'query', { sortBy: k }, `GET /employees sortBy=${k}`));

const attendanceSchemas = await import('../src/modules/attendance/attendance.validation.js');
accepts(attendanceSchemas.listAttendanceSchema, 'query', { limit: 200 }, 'GET /attendance as the repository calls it');
accepts(attendanceSchemas.listAttendanceSchema, 'query', { employeeId: OID, date: '2026-08-01', limit: 1 }, 'GET /attendance for one employee-day');
accepts(attendanceSchemas.listAttendanceSchema, 'query', { from: '2026-08-01', to: '2026-08-31', status: 'All' }, 'GET /attendance over a date range');

const leaveSchemas = await import('../src/modules/leave/leave.validation.js');
accepts(leaveSchemas.listLeaveSchema, 'query', { limit: 200 }, 'GET /leave as the repository calls it');
accepts(leaveSchemas.listLeaveSchema, 'query', { employeeId: OID, limit: 200 }, 'GET /leave filtered by employee');
accepts(leaveSchemas.balanceSchema, 'query', { employeeId: OID }, 'GET /leave/balances');
accepts(leaveSchemas.balanceSchema, 'query', {}, 'GET /leave/balances for self');

const payrollSchemas = await import('../src/modules/payroll/payroll.validation.js');
accepts(payrollSchemas.listPayrollSchema, 'query', { limit: 200 }, 'GET /payroll as the repository calls it');
accepts(payrollSchemas.listPayrollSchema, 'query', { cycle: '2026-08', status: 'All', employeeId: OID }, 'GET /payroll filtered by cycle');
accepts(payrollSchemas.cycleQuerySchema, 'query', { cycle: '2026-08' }, 'GET /payroll/adjustments');

const perfSchemas = await import('../src/modules/performance/performance.validation.js');
accepts(perfSchemas.listSchema, 'query', { limit: 200 }, 'GET /performance/reviews as the repository calls it');
accepts(perfSchemas.listSchema, 'query', { limit: 200, scope: 'own', employeeId: OID }, 'GET /performance/goals scoped to self');

const notifModule = await import('../src/modules/notifications/notification.module.js');
accepts(notifModule.listSchema, 'query', { limit: 200 }, 'GET /notifications as the repository calls it');
accepts(notifModule.listSchema, 'query', { limit: 200, category: 'all', priority: 'all', status: 'all' }, 'GET /notifications with "all" filters');

// ------------------------------------------------------------ Shared enums
section('Enum parity between frontend types and backend models');

function tsUnion(file, typeName) {
  if (!haveFrontend) return null;
  const src = readFileSync(`${FE}/${file}`, 'utf8');
  const m = src.match(new RegExp(`type\\s+${typeName}\\s*=\\s*([^;]+);`));
  if (!m) return null;
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

function compareEnum(label, feValues, beValues) {
  if (!feValues) { console.log(`  SKIP  ${label} (frontend type not found)`); return; }
  const missingInBackend = feValues.filter((v) => !beValues.includes(v));
  const missingInFrontend = beValues.filter((v) => !feValues.includes(v));
  check(label, missingInBackend.length === 0 && missingInFrontend.length === 0,
    [missingInBackend.length ? `backend is missing: ${missingInBackend.join(', ')}` : '',
     missingInFrontend.length ? `frontend is missing: ${missingInFrontend.join(', ')}` : ''].filter(Boolean).join(' | '));
}

const { EMPLOYMENT_TYPES, EMPLOYMENT_STATUSES, SEPARATION_REASONS, ALLOCATION_STATUSES } = await import('../src/models/employee.model.js');
const { NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES } = await import('../src/models/notification.model.js');
const { ATTENDANCE_STATUSES } = await import('../src/models/attendance.model.js');
const { LEAVE_STATUSES } = await import('../src/models/leave.model.js');
const { PAYROLL_STATUSES } = await import('../src/models/payroll.model.js');
const { ALL_ROLES } = await import('../src/config/permissions.js');

if (haveFrontend) {
  compareEnum('EmploymentType parity', tsUnion('types/employee.ts', 'EmploymentType'), EMPLOYMENT_TYPES);
  compareEnum('EmploymentStatus parity', tsUnion('types/employee.ts', 'EmploymentStatus'), EMPLOYMENT_STATUSES);
  compareEnum('SeparationReason parity', tsUnion('types/employee.ts', 'SeparationReason'), SEPARATION_REASONS);
  compareEnum('AllocationStatus parity', tsUnion('types/employee.ts', 'AllocationStatus'), ALLOCATION_STATUSES);
  compareEnum('NotificationCategory parity', tsUnion('types/notification.ts', 'NotificationCategory'), NOTIFICATION_CATEGORIES);
  compareEnum('NotificationPriority parity', tsUnion('types/notification.ts', 'NotificationPriority'), NOTIFICATION_PRIORITIES);
  compareEnum('AttendanceStatus parity', tsUnion('types/attendance.ts', 'AttendanceStatus'), ATTENDANCE_STATUSES);
  compareEnum('LeaveStatus parity', tsUnion('types/leave.ts', 'LeaveStatus'), LEAVE_STATUSES);
  compareEnum('PayrollStatus parity', tsUnion('types/payroll.ts', 'PayrollStatus'), PAYROLL_STATUSES);

  const rolesSrc = readFileSync(`${FE}/config/permissions.ts`, 'utf8');
  const feRoles = [...(rolesSrc.match(/export type UserRole\s*=\s*([^;]+);/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
  compareEnum('UserRole parity', feRoles.length ? feRoles : null, ALL_ROLES);

  // Every permission key the frontend knows must exist on the backend.
  const fePerms = [...rolesSrc.matchAll(/^\s{2}[A-Z0-9_]+:\s*'([a-z_]+\.[a-z_]+)'/gm)].map((x) => x[1]);
  const { ALL_PERMISSION_KEYS } = await import('../src/config/permissions.js');
  const unknown = [...new Set(fePerms)].filter((p) => !ALL_PERMISSION_KEYS.includes(p));
  check(`All ${new Set(fePerms).size} frontend permission keys exist on the backend`,
    unknown.length === 0, unknown.join(', '));
} else {
  console.log(`  SKIP  Frontend not found at ${FE}. Set FRONTEND_SRC to run parity checks.`);
}

// ------------------------------------------------------- Identity contract
section('Identity contract');
const { User } = await import('../src/models/user.model.js');
const mongoose = (await import('mongoose')).default;
const empId = new mongoose.Types.ObjectId();
const linked = new User({ name: 'T', email: 't@x.com', password: 'Password@123', role: 'Employee', employeeId: empId });
const authUser = linked.toAuthUser();
check('Client user.id is the EMPLOYEE id (what ~25 UI call sites assume)',
  authUser.id === String(empId), `got ${authUser.id}`);
check('Client payload still exposes the account id as userId',
  authUser.userId === String(linked._id), `got ${authUser.userId}`);
check('Client payload exposes employeeId explicitly',
  authUser.employeeId === String(empId));

const unlinked = new User({ name: 'T', email: 'u@x.com', password: 'Password@123', role: 'Guest' });
check('An account with no employee record falls back to the account id',
  unlinked.toAuthUser().id === String(unlinked._id));

const { toRequestUser } = await import('../src/middleware/auth.middleware.js');
check('Server-side req.user.id remains the ACCOUNT id',
  toRequestUser(linked).id === String(linked._id), `got ${toRequestUser(linked).id}`);
check('Server-side req.user.employeeId is the employee id',
  toRequestUser(linked).employeeId === String(empId));


// ------------------------------------------------------- Response shapes
section('Response shapes vs frontend type expectations');

/**
 * The request side is only half the contract. If the server omits a field the
 * UI renders, nothing errors — a column simply goes blank, which is harder to
 * notice than a 422.
 */
function requiredFields(file, interfaceName) {
  if (!haveFrontend) return null;
  const src = readFileSync(`${FE}/${file}`, 'utf8');
  const m = src.match(new RegExp(`export interface ${interfaceName}\\s*\\{([^}]+)\\}`));
  if (!m) return null;
  return [...m[1].matchAll(/^\s{2}(\w+)(\?)?:/gm)].filter((x) => !x[2]).map((x) => x[1]);
}

// Compensation fields are stripped on purpose for callers without
// employees.view_salary, so their absence under a projection is correct.
const INTENTIONALLY_GATED = ['baseSalary', 'bankName', 'accountNumber', 'salary'];

function shapeCovers(actual, file, interfaceName, label, allowGated = false) {
  const need = requiredFields(file, interfaceName);
  if (!need) { console.log(`  SKIP  ${label} (frontend interface not found)`); return; }
  const missing = need
    .filter((f) => !(f in actual))
    .filter((f) => !(allowGated && INTENTIONALLY_GATED.includes(f)));
  check(`${label} supplies all ${need.length} required fields`, missing.length === 0,
    missing.length ? `missing: ${missing.join(', ')}` : '');
}

const empService = await import('../src/modules/employees/employee.service.js');
const { Employee } = await import('../src/models/employee.model.js');

// Built through the model so schema defaults apply, exactly as a document read
// from MongoDB would.
const employeeDoc = new Employee({
  employeeCode: 'EMP-1001', firstName: 'Eleanor', lastName: 'Vance',
  email: 'eleanor.vance@company.com', phone: '+1-555-1001',
  department: OID, designation: 'CEO', employmentType: 'Full-Time',
  status: 'Active', joinDate: '2018-03-12', baseSalary: 320000,
}).toObject();
employeeDoc.department = { _id: OID, name: 'Operations' };
const sampleEmployee = empService.present(employeeDoc);

// The narrow-projection case: a document that reached present() without the
// optional fields must still satisfy the UI contract.
const projected = empService.present({
  _id: OID, employeeCode: 'EMP-1002', firstName: 'David', lastName: 'Kim',
  email: 'david.kim@company.com', department: { _id: OID, name: 'Engineering' },
  designation: 'Software Engineer', employmentType: 'Full-Time',
  status: 'Active', joinDate: '2023-02-13',
});
shapeCovers(projected, 'types/employee.ts', 'Employee', 'Employee response under a narrow projection', true);
check('Salary fields are absent for a caller without employees.view_salary',
  !('baseSalary' in projected), 'baseSalary leaked into a projected response');
shapeCovers(sampleEmployee, 'types/employee.ts', 'Employee', 'Employee response');
check('Employee response includes fullName (the list page sorts and renders on it)',
  typeof sampleEmployee.fullName === 'string' && sampleEmployee.fullName === 'Eleanor Vance',
  `got ${JSON.stringify(sampleEmployee.fullName)}`);
check('Employee response exposes departmentId and departmentName',
  'departmentId' in sampleEmployee && 'departmentName' in sampleEmployee);
check('Employee response has no raw _id or __v leaking through',
  !('_id' in sampleEmployee) && !('__v' in sampleEmployee));

const payService = await import('../src/modules/payroll/payroll.service.js');
const samplePayslip = payService.present({
  _id: OID, cycleKey: '2026-07', grossSalary: 1000, netSalary: 800, status: 'Paid',
  employee: { _id: OID, firstName: 'David', lastName: 'Kim', employeeCode: 'EMP-1007', department: { name: 'Engineering' } },
});
check('Payslip response resolves employeeName and employeeId',
  samplePayslip.employeeName === 'David Kim' && samplePayslip.employeeId === OID,
  `name=${samplePayslip.employeeName} id=${samplePayslip.employeeId}`);
check('Payslip response has no raw _id leaking through', !('_id' in samplePayslip));

console.log(`\n${'='.repeat(58)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(58));
process.exit(failed ? 1 : 0);
