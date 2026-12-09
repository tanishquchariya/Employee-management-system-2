/**
 * Runtime verification harness.
 *
 * Uses a small in-process HTTP client (test-request.mjs) rather than supertest,
 * so the suite runs with no dependencies beyond what the server itself needs.
 *
 * MongoDB binaries cannot be downloaded in this sandbox, so the database read in
 * getPermissionsForRole is stubbed to return null — which forces the code down
 * its documented fallback path onto the compiled permission matrix. Everything
 * else here is the real express stack, the real middleware chain, the real zod
 * schemas and the real rules engines.
 */
import request from './helpers/test-request.mjs';
import express from 'express';
import { Role } from '../src/models/role.model.js';
import { errorHandler, notFoundHandler } from '../src/middleware/error.middleware.js';
import { requirePermissions, requireAnyPermission, userHasPermission } from '../src/middleware/rbac.middleware.js';
import { validate } from '../src/middleware/validate.middleware.js';
import { authenticate } from '../src/middleware/auth.middleware.js';
import { PERMISSIONS, ROLES } from '../src/config/permissions.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { createApp } from '../src/app.js';

// Stub the single DB read the RBAC path makes.
Role.findOne = () => ({ lean: async () => null });

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} ${detail}`); console.log(`  FAIL  ${name}  ${detail}`); }
}

function section(title) { console.log(`\n=== ${title} ===`); }

function harness(build) {
  const app = express();
  app.use(express.json());
  build(app);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

function as(role, extra = {}) {
  return (req, _res, next) => { req.user = { id: 'u1', name: 'Test', role, ...extra }; next(); };
}

// ------------------------------------------------------- RBAC fails closed

section('RBAC decisions');
{
  const app = harness((a) => {
    a.get('/payroll', as(ROLES.EMPLOYEE), requirePermissions(PERMISSIONS.PAYROLL_MANAGE), (_q, r) => r.json({ ok: true }));
    a.get('/payroll-mgr', as(ROLES.PAYROLL_MANAGER), requirePermissions(PERMISSIONS.PAYROLL_MANAGE), (_q, r) => r.json({ ok: true }));
    a.get('/super', as(ROLES.SUPER_ADMIN), requirePermissions(PERMISSIONS.PAYROLL_MANAGE), (_q, r) => r.json({ ok: true }));
    a.get('/guest-employees', as(ROLES.GUEST), requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), (_q, r) => r.json({ ok: true }));
    a.get('/guest-salary', as(ROLES.GUEST), requirePermissions(PERMISSIONS.EMPLOYEES_VIEW_SALARY), (_q, r) => r.json({ ok: true }));
    a.get('/guest-settings', as(ROLES.GUEST), requirePermissions(PERMISSIONS.SETTINGS_MANAGE), (_q, r) => r.json({ ok: true }));
    a.get('/unknown-role', as('Fabricated Role'), requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), (_q, r) => r.json({ ok: true }));
    a.get('/anon', requirePermissions(PERMISSIONS.EMPLOYEES_VIEW), (_q, r) => r.json({ ok: true }));
    a.get('/any-ok', as(ROLES.TEAM_LEAD), requireAnyPermission(PERMISSIONS.PAYROLL_MANAGE, PERMISSIONS.ATTENDANCE_VIEW_DEPT), (_q, r) => r.json({ ok: true }));
    a.get('/any-deny', as(ROLES.GUEST), requireAnyPermission(PERMISSIONS.PAYROLL_MANAGE, PERMISSIONS.ROLES_MANAGE), (_q, r) => r.json({ ok: true }));
  });

  const r1 = await request(app).get('/payroll');
  check('Employee denied payroll.manage', r1.status === 403, `got ${r1.status}`);
  const r2 = await request(app).get('/payroll-mgr');
  check('Payroll Manager allowed payroll.manage', r2.status === 200, `got ${r2.status}`);
  const r3 = await request(app).get('/super');
  check('Super Admin bypasses permission check', r3.status === 200, `got ${r3.status}`);
  /*
   * Guest is REFUSED the employee directory.
   *
   * This asserted 200, mirroring a matrix in which Guest held `employees.view`.
   * That grant was removed: the directory carries names, dates of birth and
   * phone numbers, and Guest is an external read-only auditor role. Department
   * structure, which carries no personal data, is still permitted.
   */
  const r4 = await request(app).get('/guest-employees');
  check('Guest denied employees.view (external role, directory carries PII)', r4.status === 403, `got ${r4.status}`);
  const r4b = await request(app).get('/guest-salary');
  check('Guest denied employees.view_salary', r4b.status === 403, `got ${r4b.status}`);
  const r4c = await request(app).get('/guest-settings');
  check('Guest denied settings.manage', r4c.status === 403, `got ${r4c.status}`);
  const r5 = await request(app).get('/unknown-role');
  check('Unrecognised role fails CLOSED (403, not 200)', r5.status === 403, `got ${r5.status}`);
  const r6 = await request(app).get('/anon');
  check('Missing req.user rejected as 401', r6.status === 401, `got ${r6.status}`);
  const r7 = await request(app).get('/any-ok');
  check('requireAnyPermission grants on one match', r7.status === 200, `got ${r7.status}`);
  const r8 = await request(app).get('/any-deny');
  check('requireAnyPermission denies on zero matches', r8.status === 403, `got ${r8.status}`);

  check('userHasPermission false for Guest/payroll', (await userHasPermission({ role: ROLES.GUEST }, PERMISSIONS.PAYROLL_VIEW)) === false);
  check('userHasPermission false for null user', (await userHasPermission(null, PERMISSIONS.PAYROLL_VIEW)) === false);
  check('userHasPermission true for Super Admin on anything', (await userHasPermission({ role: ROLES.SUPER_ADMIN }, 'made.up.permission')) === true);
}

// ------------------------------------------------- Auth token rejection

section('Authentication rejection paths');
{
  const app = harness((a) => {
    a.get('/protected', authenticate, (_q, r) => r.json({ ok: true }));
  });

  const noToken = await request(app).get('/protected');
  check('No token rejected 401', noToken.status === 401, `got ${noToken.status}`);

  const garbage = await request(app).get('/protected').set('Authorization', 'Bearer not-a-real-jwt');
  check('Malformed token rejected 401 (does NOT fail open)', garbage.status === 401, `got ${garbage.status}`);

  const wrongSecret = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ4Iiwicm9sZSI6IlN1cGVyIEFkbWluIn0.zzzz';
  const forged = await request(app).get('/protected').set('Authorization', `Bearer ${wrongSecret}`);
  check('Token signed with wrong secret rejected 401', forged.status === 401, `got ${forged.status}`);
  check('Forged Super Admin token does not leak role', !JSON.stringify(forged.body).includes('Super Admin'));

  const wrongScheme = await request(app).get('/protected').set('Authorization', signAccessToken({ id: 'x' }));
  check('Bearer scheme required', wrongScheme.status === 401, `got ${wrongScheme.status}`);
}

// --------------------------------------------------------- Validation

section('Request validation');
{
  const { createLeaveSchema } = await import('../src/modules/leave/leave.validation.js');
  const { createEmployeeSchema } = await import('../src/modules/employees/employee.validation.js');
  const { loginSchema } = await import('../src/modules/auth/auth.validation.js');

  const app = harness((a) => {
    a.post('/leave', validate(createLeaveSchema), (q, r) => r.json({ body: q.body }));
    a.post('/employees', validate(createEmployeeSchema), (q, r) => r.json({ body: q.body }));
    a.post('/login', validate(loginSchema), (q, r) => r.json({ body: q.body }));
  });

  const badDates = await request(app).post('/leave').send({
    leaveType: 'Annual Leave', startDate: '2026-05-20', endDate: '2026-05-10', reason: 'Some valid reason text',
  });
  check('End date before start date rejected 422', badDates.status === 422, `got ${badDates.status}`);

  const goodDates = await request(app).post('/leave').send({
    leaveType: 'Annual Leave', startDate: '2026-05-10', endDate: '2026-05-20', reason: 'Some valid reason text',
  });
  check('Valid leave range still accepted', goodDates.status === 200, `got ${goodDates.status}`);

  const halfDayRange = await request(app).post('/leave').send({
    leaveType: 'Annual Leave', startDate: '2026-05-10', endDate: '2026-05-14', halfDay: 'First Half', reason: 'Some valid reason text',
  });
  check('Half-day spanning multiple dates rejected 422', halfDayRange.status === 422, `got ${halfDayRange.status}`);

  const badEmail = await request(app).post('/employees').send({
    firstName: 'A', lastName: 'B', email: 'not-an-email', department: '507f1f77bcf86cd799439011',
    designation: 'Engineer', joinDate: '2024-01-01',
  });
  check('Invalid email rejected 422', badEmail.status === 422, `got ${badEmail.status}`);
  check('Validation error names the offending field', JSON.stringify(badEmail.body).includes('email'));

  const badId = await request(app).post('/employees').send({
    firstName: 'Ada', lastName: 'Lovelace', email: 'ada@company.com', department: 'not-an-objectid',
    designation: 'Engineer', joinDate: '2024-01-01',
  });
  check('Non-ObjectId reference rejected 422', badId.status === 422, `got ${badId.status}`);

  // Mass-assignment guard: unknown keys must be stripped, not forwarded.
  const massAssign = await request(app).post('/login').send({
    email: 'x@company.com', password: 'Password@123', role: 'Super Admin', isActive: true, tokenVersion: 99,
  });
  check('Login accepts valid credentials shape', massAssign.status === 200, `got ${massAssign.status}`);
  check('Unknown key "role" stripped from body (mass assignment blocked)', massAssign.body.body?.role === undefined,
    `body was ${JSON.stringify(massAssign.body.body)}`);
  check('Unknown key "tokenVersion" stripped', massAssign.body.body?.tokenVersion === undefined);
}

// ------------------------------------------- Settings invariant refinements

section('Settings business invariants');
{
  const mod = await import('../src/modules/settings/settings.module.js');
  const app = harness((a) => {
    a.use('/', as(ROLES.SUPER_ADMIN), (q, _r, n) => { q.user.name = 'T'; n(); }, mod.default);
  });

  // Tax slabs with a gap: income between 50000 and 60000 would escape entirely.
  const gappedSlabs = await request(app).put('/payrollRules').send({
    payFrequency: 'Monthly', payDayOfMonth: 28, currencySymbol: '₹', standardWorkDaysPerMonth: 22,
    taxWithholdingPercentage: 20, socialSecurityTaxRate: 6.2, medicareTaxRate: 1.45,
    providentFundRate: 12, healthInsuranceDeduction: 200, overtimeRateMultiplier: 1.5,
    overtimeThresholdHoursPerDay: 8, lopCalculationBasis: 'WorkingDays', allowLossOfPayDeductions: true,
    bonusPayoutMonth: 'December', directDepositCutoffDays: 3, autoGeneratePayslipPdf: true,
    taxSlabs: [
      { id: '1', tierName: 'Low', minIncome: 0, maxIncome: 50000, taxRatePercent: 10 },
      { id: '2', tierName: 'High', minIncome: 60000, maxIncome: null, taxRatePercent: 30 },
    ],
  });
  check('Tax slabs with a gap rejected 422', gappedSlabs.status === 422, `got ${gappedSlabs.status}`);

  const badHalfDay = await request(app).put('/attendanceRules').send({
    standardWorkHoursPerDay: 8, shiftStartTime: '09:00', shiftEndTime: '18:00', gracePeriodMinutes: 15,
    halfDayHoursThreshold: 9, overtimeThresholdHours: 8, overtimeRateMultiplier: 1.5,
    weekendDays: ['Saturday', 'Sunday'], autoClockOutEnabled: false, autoClockOutTime: '22:00',
    requireGeofencing: false,
  });
  check('Half-day threshold longer than a full day rejected 422', badHalfDay.status === 422, `got ${badHalfDay.status}`);

  const badTime = await request(app).put('/attendanceRules').send({
    standardWorkHoursPerDay: 8, shiftStartTime: '25:00', shiftEndTime: '18:00', gracePeriodMinutes: 15,
    halfDayHoursThreshold: 4, overtimeThresholdHours: 8, overtimeRateMultiplier: 1.5,
    weekendDays: ['Saturday'], autoClockOutEnabled: false, autoClockOutTime: '22:00', requireGeofencing: false,
  });
  check('Impossible clock time (25:00) rejected 422', badTime.status === 422, `got ${badTime.status}`);

  const dupLeaveCodes = await request(app).put('/leaveRules').send({
    fiscalYearStart: 'January', minServiceDaysForEligibility: 90, allowNegativeBalance: false,
    approvalLevelsRequired: 2,
    leaveTypes: [
      { id: '1', name: 'Annual', code: 'AL', annualQuotaDays: 20, carryForwardLimitDays: 5, advanceNoticeDays: 7, isPaid: true, allowEncashment: true, requireMedicalCertificate: false, color: 'blue' },
      { id: '2', name: 'Yearly', code: 'AL', annualQuotaDays: 15, carryForwardLimitDays: 5, advanceNoticeDays: 7, isPaid: true, allowEncashment: false, requireMedicalCertificate: false, color: 'green' },
    ],
  });
  check('Duplicate leave-type codes rejected 422', dupLeaveCodes.status === 422, `got ${dupLeaveCodes.status}`);

  const carryOverQuota = await request(app).put('/leaveRules').send({
    fiscalYearStart: 'January', minServiceDaysForEligibility: 90, allowNegativeBalance: false,
    approvalLevelsRequired: 1,
    leaveTypes: [
      { id: '1', name: 'Annual', code: 'AL', annualQuotaDays: 10, carryForwardLimitDays: 40, advanceNoticeDays: 7, isPaid: true, allowEncashment: true, requireMedicalCertificate: false, color: 'blue' },
    ],
  });
  /*
   * A carry-forward CEILING caps an accumulated balance, so it may exceed one
   * year's quota (18 EL accumulating to 30 is the shipped default). The schema
   * deliberately has no `cap <= quota` rule; this asserted the removed rule and
   * then saw the DB write time out (500) because validation correctly passed.
   */
  check('Carry-forward ceiling above the annual quota passes validation', carryOverQuota.status !== 422, `got ${carryOverQuota.status}`);

  const badSection = await request(app).put('/notARealSection').send({});
  check('Unknown settings section rejected 422', badSection.status === 422, `got ${badSection.status}`);
}

// ------------------------------------------------------ Error normalisation

section('Error handling');
{
  const { ApiError } = await import('../src/utils/ApiError.js');
  const app = harness((a) => {
    a.get('/conflict', () => { throw ApiError.conflict('Already exists.'); });
    a.get('/boom', () => { throw new Error('internal detail that must not leak'); });
    a.post('/json', express.json(), (_q, r) => r.json({ ok: true }));
  });

  const conflict = await request(app).get('/conflict');
  check('Operational error keeps its status', conflict.status === 409, `got ${conflict.status}`);
  check('Operational error keeps its message', conflict.body.message === 'Already exists.');
  check('Envelope has success:false', conflict.body.success === false);

  const boom = await request(app).get('/boom');
  check('Unexpected error becomes 500', boom.status === 500, `got ${boom.status}`);

  const badJson = await request(app).post('/json').set('Content-Type', 'application/json').send('{"broken":');
  check('Malformed JSON body becomes 4xx, not 500', badJson.status >= 400 && badJson.status < 500, `got ${badJson.status}`);

  const app2 = createApp();
  // Unknown paths BELOW the authenticate gate answer 401 before 404 by design:
  // route existence is itself information, and an anonymous caller gets none.
  const missingPrivate = await request(app2).get('/api/v1/definitely-not-a-route');
  check('Unknown private route answers 401, not 404 (no route enumeration)', missingPrivate.status === 401, `got ${missingPrivate.status}`);
  const missingPublic = await request(app2).get('/definitely-not-a-route');
  check('Unknown public route returns 404 envelope', missingPublic.status === 404, `got ${missingPublic.status}`);
  check('404 body is the standard envelope', missingPublic.body.success === false && typeof missingPublic.body.message === 'string');
}

// ----------------------------------------------------- Public/private split

section('Route protection');
{
  const app = createApp();
  const protectedPaths = [
    '/api/v1/employees', '/api/v1/payroll', '/api/v1/leave', '/api/v1/settings',
    '/api/v1/users', '/api/v1/roles', '/api/v1/audit-logs', '/api/v1/dashboard',
    '/api/v1/attendance', '/api/v1/performance/reviews', '/api/v1/certificates', '/api/v1/trainees',
  ];
  const results = await Promise.all(protectedPaths.map((p) => request(app).get(p)));
  const allBlocked = results.every((r) => r.status === 401);
  check(`All ${protectedPaths.length} module roots reject anonymous access`, allBlocked,
    results.map((r, i) => `${protectedPaths[i]}=${r.status}`).filter((_, i) => results[i].status !== 401).join(' '));

  const health = await request(app).get('/health');
  check('Health endpoint reachable without a token', health.status === 200 || health.status === 503, `got ${health.status}`);
  check('Health reports database state', typeof health.body.data?.database === 'string');
}

// -------------------------------------------------------------- Engines

section('Rules engines');
{
  const attendance = await import('../src/engines/attendance.engine.js');
  const payroll = await import('../src/engines/payroll.engine.js');
  const leave = await import('../src/engines/leave.engine.js');

  const hours = attendance.calculateWorkHours('09:00 AM', '06:00 PM', 60);
  check('9h shift minus 60m break = 8h', hours === 8, `got ${hours}`);

  const overnight = attendance.calculateWorkHours('10:00 PM', '06:00 AM', 0);
  check('Overnight shift 22:00->06:00 = 8h', overnight === 8, `got ${overnight}`);

  const late = attendance.calculateLateMinutes('09:20 AM', '09:00', 15);
  check('20m late against 15m grace = 20 late minutes', late === 20, `got ${late}`);

  const onTime = attendance.calculateLateMinutes('09:10 AM', '09:00', 15);
  check('Arrival inside grace period is not late', onTime === 0, `got ${onTime}`);

  const ot = attendance.calculateOvertimeHours(9.5, 8);
  check('9.5h against an 8h threshold = 1.5h overtime', ot === 1.5, `got ${ot}`);

  const week = leave.calculateWorkingDays({ startDate: '2026-06-01', endDate: '2026-06-05' });
  check('Mon-Fri = 5 working days', week === 5, `got ${week}`);

  const overWeekend = leave.calculateWorkingDays({ startDate: '2026-06-05', endDate: '2026-06-08' });
  check('Fri-Mon spanning a weekend = 2 working days', overWeekend === 2, `got ${overWeekend}`);

  const withHoliday = leave.calculateWorkingDays({ startDate: '2026-06-01', endDate: '2026-06-05', holidays: [{ date: '2026-06-03', name: 'Test Holiday' }] });
  check('A public holiday inside the range is not deducted from leave', withHoliday === 4, `got ${withHoliday}`);

  const slabs = [
    { minIncome: 0, maxIncome: 50000, taxRatePercent: 10 },
    { minIncome: 50000, maxIncome: 100000, taxRatePercent: 20 },
    { minIncome: 100000, maxIncome: null, taxRatePercent: 30 },
  ];
  const tax = payroll.calculateSlabTax(120000, slabs);
  check('Progressive tax on 120k = 21,000', tax.totalTax === 21000, `got ${tax.totalTax}`);
  check('Tax breakdown itemises all three tiers', tax.appliedTaxSlabs.length === 3, `got ${tax.appliedTaxSlabs.length}`);

  const zeroTax = payroll.calculateSlabTax(0, slabs);
  check('Zero income yields zero tax', zeroTax.totalTax === 0, `got ${zeroTax.totalTax}`);

  const proration = payroll.calculateProration({ employee: { joinDate: '2026-06-16', exitDate: null }, cycleKey: '2026-06', standardWorkingDays: 22 });
  check('Mid-month joiner is prorated below 1.0', proration.isProrated && proration.prorationFactor > 0 && proration.prorationFactor < 1, `got ${proration.prorationFactor}`);
  check('Proration states its reason', typeof proration.prorationReason === 'string' && proration.prorationReason.includes('2026-06-16'));

  const fullMonth = payroll.calculateProration({ employee: { joinDate: '2020-01-01', exitDate: null }, cycleKey: '2026-06', standardWorkingDays: 22 });
  check('Full-month employee is not prorated', fullMonth.prorationFactor === 1 && fullMonth.isProrated === false, `got ${fullMonth.prorationFactor}`);
}

// ------------------------------------------------------- Response envelope

section('Response envelope consistency');
{
  const { sendSuccess, sendCreated, sendPaginated } = await import('../src/utils/ApiResponse.js');
  const app = harness((a) => {
    a.get('/ok', (_q, r) => sendSuccess(r, { message: 'Fine.', data: { x: 1 } }));
    a.get('/created', (_q, r) => sendCreated(r, { x: 1 }, 'Made.'));
    a.get('/page', (_q, r) => sendPaginated(r, { data: [], meta: { page: 1, limit: 10, totalItems: 0, totalPages: 0 }, message: 'Listed.' }));
  });

  const ok = await request(app).get('/ok');
  check('Success envelope: 200 + success/message/data/timestamp',
    ok.status === 200 && ok.body.success === true && !!ok.body.message && !!ok.body.data && !!ok.body.timestamp);

  const created = await request(app).get('/created');
  check('Created returns 201', created.status === 201, `got ${created.status}`);

  const page = await request(app).get('/page');
  check('Paginated response carries meta', !!page.body.meta && page.body.meta.page === 1);
}


// ---------------------------------------- Explicit-grant vs bypass semantics
section('A narrowing permission only narrows a role it was actually granted');

/*
 * Tested at the helper, because the integration path cannot observe it.
 *
 * `resolveDataScope` exempts Super Admin before reaching the narrowing loop as
 * defence in depth, which means the loop's matcher can be swapped back to the
 * bypass-aware one with no visible effect — mutation testing confirmed exactly
 * that. The two helpers answer different questions, so the difference is
 * asserted directly:
 *
 *   userHasPermission          — "may this user do X?"  bypass applies
 *   roleExplicitlyHasPermission — "does X describe this role?"  no bypass
 *
 * Using the first where the second is meant confined Super Admin to its own
 * department for employee writes.
 */
{
  const { userHasPermission, roleExplicitlyHasPermission } = await import('../src/middleware/rbac.middleware.js');
  const { PERMISSIONS: P, ROLES: R } = await import('../src/config/permissions.js');

  const superAdmin = { role: R.SUPER_ADMIN };
  const deptManager = { role: R.DEPARTMENT_MANAGER };

  check('userHasPermission grants Super Admin a permission it was never given',
    (await userHasPermission(superAdmin, P.EMPLOYEES_SCOPE_DEPT)) === true,
    'the bypass no longer applies, so the distinction below is meaningless');

  check('roleExplicitlyHasPermission does NOT — Super Admin holds no narrowing grant',
    (await roleExplicitlyHasPermission(superAdmin, P.EMPLOYEES_SCOPE_DEPT)) === false,
    'the explicit check is bypassing, so every unrestricted role would be confined again');

  check('roleExplicitlyHasPermission still reports a genuine grant',
    (await roleExplicitlyHasPermission(deptManager, P.EMPLOYEES_SCOPE_DEPT)) === true,
    'the explicit check rejects a real grant, which would remove scoping entirely');

  check('roleExplicitlyHasPermission rejects a permission the role lacks',
    (await roleExplicitlyHasPermission(deptManager, P.SETTINGS_MANAGE)) === false);
}

console.log(`\n${'='.repeat(52)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }


console.log('='.repeat(52));
process.exit(failed ? 1 : 0);
