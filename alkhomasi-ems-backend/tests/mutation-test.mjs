/**
 * Mutation testing — does each suite actually fail when its subject breaks?
 *
 * Roughly eleven of ~570 assertions had been proven to fail when they should.
 * The rest were unverified, and two of the unverified ones turned out hollow:
 * the calendar-colour test observed a broken lookup and reported it as working
 * redaction, and the bulk-import reachability assertion was true while testing
 * a layer the defect could not live in. Both passed review, so review is not
 * the check — breaking the thing is.
 *
 * Each mutation below reintroduces a specific defect this engagement fixed,
 * names the suite that should catch it, and records whether it did. A mutation
 * that survives means the assertions covering it are hollow.
 *
 * Usage:
 *   NODE_ENV=test node tests/mutation-test.mjs            all mutations
 *   NODE_ENV=test node tests/mutation-test.mjs --only=scope
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { execSync } from 'child_process';
import { FRONTEND_DIR } from './helpers/frontend-path.mjs';

const ONLY = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];

/**
 * Each mutation: the file, the exact text to replace, its replacement, the
 * suite that should catch it, and the defect it reintroduces.
 *
 * `find` must match exactly once. A mutation that fails to apply is reported as
 * an error rather than silently counted as caught — a no-op mutation would
 * otherwise look like a passing test.
 */
const MUTATIONS = [
  // ---------------------------------------------------------- API contract
  {
    group: 'api-contract',
    defect: 'The web app calls an endpoint the API does not serve (the Invoices summary path misspelt)',
    file: '../alkhomasi-ems-frontend/src/repositories/invoices.repository.ts',
    find: "apiClient.get<InvoicingSummary>('/invoices/summary')",
    replace: "apiClient.get<InvoicingSummary>('/invoices/summry')",
    layer: 'frontend',
    suite: 'tests/verify-api-contract.mjs',
  },
  {
    group: 'api-contract',
    defect: 'A route parameter swallows any literal, so a missing endpoint reads as served',
    file: 'src/utils/apiContract.js',
    find: '    if (!Object.keys(literal).length || !r.paramsSchema) return true;',
    replace: '    return true;',
    layer: 'utility',
    suite: 'tests/verify-api-contract.mjs',
  },
  // ---------------------------------------------------------- zod 4 schemas
  {
    group: 'zod4',
    defect: 'Employee update uses .partial(): updating a phone resets status to Active and blanks the address',
    file: 'src/modules/employees/employee.validation.js',
    find: '  body: patchOf(baseEmployeeFields).refine(',
    replace: '  body: z.object(baseEmployeeFields).partial().refine(',
    layer: 'validation',
    suite: 'tests/verify-zod-schemas.mjs',
  },
  {
    group: 'zod4',
    defect: 'Role matrix keyed by an exhaustive record: saving one role is refused',
    file: 'src/modules/roles/role.module.js',
    find: '    matrix: z.partialRecord(',
    replace: '    matrix: z.record(',
    layer: 'validation',
    suite: 'tests/verify-zod-schemas.mjs',
  },
  {
    group: 'zod4',
    defect: 'patchOf keeps defaults (behaves like .partial())',
    file: 'src/utils/zodPatch.js',
    find: "    if (type === 'default' || type === 'prefault' || type === 'optional') current = current.unwrap();",
    replace: "    if (type === 'optional') current = current.unwrap();",
    layer: 'validation',
    suite: 'tests/verify-zod-schemas.mjs',
  },
  // ---------------------------------------------------------- Authorization
  {
    group: 'scope',
    defect: 'getById no longer checks scope — any employee can read any leave request',
    file: 'src/modules/leave/leave.controller.js',
    find: "  await assertInScope(scope, request.employeeId, 'leave request');",
    replace: '  // mutation: scope check removed',
    layer: 'controller',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope',
    defect: 'Department scope resolves to org-wide',
    file: 'src/middleware/scope.js',
    find: '  for (const permission of tiers.narrowedBy ?? []) {\n    if (await roleExplicitlyHasPermission(user, permission)) return SCOPE_DEPARTMENT;\n  }',
    replace: '  // mutation: department narrowing removed',
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope',
    defect: 'Client-supplied departmentId is honoured instead of intersected',
    file: 'src/middleware/scope.js',
    // The refusal is now wrapped in tagDenial; disabling the condition removes it.
    find: '    if (requestedDepartmentId && String(requestedDepartmentId) !== String(scope.departmentId)) {',
    replace: '    if (false) { // mutation: departmentId intersection removed',
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope',
    defect: 'Salary is writable without employees.view_salary',
    file: 'src/modules/employees/employee.service.js',
    // The strip became a refusal (assertNoSensitiveChanges) after the Aadhaar rename.
    find: '  const payload = canEditSalary ? normalised : assertNoSensitiveChanges(normalised, existing);',
    replace: '  const payload = normalised; // mutation: salary write guard removed',
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },

  // ------------------------------------------------------------- Redaction
  {
    group: 'redaction',
    defect: "Colleague calendar events keep their leave type",
    file: 'src/modules/leave/leave.service.js',
    find: '      color: REDACTED_COLOUR,\n      isOwn: false,\n      isRedacted: true,',
    replace: '      color: typeRule?.color ?? REDACTED_COLOUR,\n      leaveType: request.leaveType,\n      isOwn: false,\n      isRedacted: true,',
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'redaction',
    defect: 'Pending colleague leave appears on the calendar',
    file: 'src/modules/leave/leave.service.js',
    find: '    if (!LEAVE_GRANTED_STATUSES.includes(request.status)) return acc;',
    replace: '    // mutation: approved-only filter removed',
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },

  // ----------------------------------------------------------- Configuration
  {
    group: 'config',
    defect: 'Maintenance mode fails OPEN when settings cannot be read',
    file: 'src/middleware/maintenance.middleware.js',
    find: "    logger.error(`Maintenance check could not read settings; denying non-admin traffic: ${error.message}`);\n    return res.status(503).json({",
    replace: '    return next(); /* mutation: fails open */ // eslint-disable-next-line\n    // eslint-disable-next-line no-unreachable\n    return res.status(503).json({',
    layer: 'middleware',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'config',
    defect: 'Session idle timeout is not enforced',
    file: 'src/middleware/auth.middleware.js',
    find: '  await assertSessionIsActive(payload);\n\n  // Enforced here',
    replace: '  // Enforced here',
    layer: 'middleware',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'config',
    defect: '/config stops exposing attendance rules to non-privileged users',
    file: 'src/modules/settings/settings.module.js',
    find: '        attendanceRules: {\n          standardWorkHoursPerDay: attendanceRules.standardWorkHoursPerDay,',
    replace: '        _removed: {\n          standardWorkHoursPerDay: attendanceRules.standardWorkHoursPerDay,',
    layer: 'presenter',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'config',
    defect: '/config leaks organisation-level tax slabs',
    file: 'src/modules/settings/settings.module.js',
    find: '        payrollRules: {\n          currencySymbol: payrollRules.currencySymbol,',
    replace: '        payrollRules: {\n          taxSlabs: payrollRules.taxSlabs,\n          currencySymbol: payrollRules.currencySymbol,',
    layer: 'presenter',
    suite: 'tests/verify-config.mjs',
  },

  // -------------------------------------------------------------- MONEY-3
  {
    group: 'money3',
    defect: 'Analytics returns the oldest twelve cycles again',
    file: 'src/modules/payroll/payroll.service.js',
    find: '    { $sort: { _id: -1 } },\n    { $limit: 12 },',
    replace: '    { $sort: { _id: 1 } },\n    { $limit: 12 },',
    // The pipeline itself. verify-money3 executes the stages directly rather
    // than calling the API, because the in-memory store returns [] for
    // aggregate() and an API-level assertion could not observe this at all.
    layer: 'pipeline',
    suite: 'tests/verify-money3.mjs',
  },
  {
    group: 'money3',
    defect: 'Adjustments are marked Applied for employees who were not processed',
    file: 'src/modules/payroll/payroll.service.js',
    find: "    { payrollCycle: cycle, status: 'Approved', employee: { $in: processedEmployees } },",
    replace: "    { payrollCycle: cycle, status: 'Approved' },",
    layer: 'service',
    suite: 'tests/verify-money3.mjs',
  },
  {
    group: 'money3',
    defect: 'Capped payslip components no longer reconcile',
    file: 'src/engines/payroll.engine.js',
    find: '    uncollectedRelief: round2(-uncollectedDeductions),',
    replace: '    uncollectedRelief: 0,',
    layer: 'engine',
    suite: 'tests/verify-money3.mjs',
  },
  {
    group: 'money3',
    defect: 'Net pay can go negative again',
    file: 'src/engines/payroll.engine.js',
    find: '  const totalDeductions = Math.min(rawTotalDeductions, grossSalary);',
    replace: '  const totalDeductions = rawTotalDeductions;',
    layer: 'engine',
    suite: 'tests/verify-payroll-seed.mjs',
  },

  // -------------------------------------------------------------- DATA-1
  {
    group: 'data1',
    defect: 'The seed writes display names instead of codes',
    file: 'src/seed/seed.js',
    find: '      leaveType: rule.code,\n      leaveTypeName: rule.name,\n      startDate,\n      endDate,\n      totalDays: Math.max(1, Math.abs(sample.from - sample.to) + 1),',
    replace: '      leaveType: rule.name,\n      startDate,\n      endDate,\n      totalDays: Math.max(1, Math.abs(sample.from - sample.to) + 1),',
    layer: 'seed',
    suite: 'tests/verify-leavetype.mjs',
  },
  {
    group: 'data1',
    defect: 'The dashboard leave chart matches on name again',
    file: 'src/modules/dashboard/dashboard.module.js',
    // Totals are now grouped in the database and matched in leaveStatsFromTotals.
    find: '    value: daysByCode.get(type.code) ?? 0,',
    replace: '    value: daysByCode.get(type.name) ?? 0,',
    layer: 'service',
    suite: 'tests/verify-leavetype.mjs',
  },
  {
    group: 'data1',
    defect: 'Leave type matching becomes fuzzy again (substring picks the first of several)',
    file: 'src/engines/leave.engine.js',
    find: '  return candidates.length === 1 ? candidates[0] : undefined;',
    replace: '  return candidates[0];',
    // The API layer, not the migration: the migration uses the strict
    // normaliseLeaveType and cannot observe this matcher at all.
    layer: 'engine',
    suite: 'tests/verify-leavetype.mjs',
  },

  // -------------------------------------------------------------- DATA-2
  {
    group: 'data2',
    defect: 'The employee-code counter never advances (duplicate codes)',
    // The generator increments inline in employee.service.js; the exported
    // nextSequence() in counter.model.js is not on this path, so mutating it
    // was mutating dead code and proved nothing.
    file: 'src/modules/employees/employee.service.js',
    // Codes are now reserved in blocks by reserveEmployeeCodes().
    find: '{ $inc: { seq: count } }',
    replace: '{ $inc: { seq: 0 } } /* mutation: counter never advances */',
    layer: 'service',
    suite: 'tests/verify-db-setup-realdb.mjs',
  },

  // ------------------------------------------------------ Seed / contract
  {
    group: 'seed',
    defect: 'A shift is seeded without its required unique code',
    file: 'src/seed/seed.js',
    find: "  { name: 'Late Shift', code: 'LATE',",
    replace: "  { name: 'Late Shift',",
    layer: 'seed',
    suite: 'tests/verify-seed.mjs',
  },
  {
    group: 'contract',
    defect: 'The employee list stops accepting the sort key the UI sends',
    file: 'src/modules/employees/employee.validation.js',
    find: "      'fullName', 'firstName', 'lastName', 'email', 'joinDate', 'designation',",
    replace: "      'firstName', 'lastName', 'email', 'joinDate', 'designation',",
    layer: 'validation',
    suite: 'tests/verify-contract.mjs',
  },

  // ============================================================================
  // EXTENDED SET
  //
  // 23 defect classes against ~570 assertions meant most assertions had never
  // been shown to fail. These target the gaps: each scope tier, each redaction
  // field, each migration guard, each fabricated-default class, and the
  // settings allow-list boundary.
  //
  // The layer each defect lives in is stated, because a test exercising a layer
  // BELOW the defect passes regardless of it. That rule is what exposed the
  // findLeaveTypeRule mismatch, where a migration-level suite could not observe
  // an API-level matcher.
  // ============================================================================

  // ---- Scope: each tier, and the self floor. [layer: scope middleware]
  {
    group: 'scope-tier',
    defect: 'Self scope falls through to org-wide (an employee sees everyone)',
    file: 'src/middleware/scope.js',
    find: '  return SCOPE_SELF;\n}',
    replace: '  return SCOPE_ALL;\n}',
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope-tier',
    defect: 'Department id is taken from the request instead of the caller record',
    file: 'src/middleware/scope.js',
    find: '    return { kind, departmentId: String(self.department), employeeId: String(req.user.employeeId) };',
    replace: '    return { kind, departmentId: req.query?.departmentId ?? String(self.department), employeeId: String(req.user.employeeId) };',
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope-tier',
    defect: 'assertInScope returns 404 instead of 403, leaking record existence',
    file: 'src/middleware/scope.js',
    find: '        ApiError.forbidden(`You may only view your own ${subject}.`),',
    replace: '        ApiError.notFound(`No such ${subject}.`),',
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope-tier',
    defect: 'An account with no employee record is allowed through instead of refused',
    file: 'src/middleware/scope.js',
    find: "    throw tagDenial(\n      ApiError.forbidden('Your account is not linked to an employee record, so no records are visible to you.'),",
    replace: "    return { kind: SCOPE_ALL, departmentId: null, employeeId: null }; // mutation\n    throw tagDenial( // eslint-disable-line no-unreachable\n      ApiError.forbidden('Your account is not linked to an employee record, so no records are visible to you.'),",
    layer: 'middleware',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'scope-tier',
    defect: 'Payroll summary drops its payroll.view requirement',
    file: 'src/modules/payroll/payroll.controller.js',
    find: "  if (!(await userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW))) {\n    throw ApiError.forbidden('You are not permitted to view organisation-wide payroll totals.');\n  }",
    replace: '  // mutation: payroll.view requirement removed',
    layer: 'controller',
    suite: 'tests/verify-authz.mjs',
  },

  {
    group: 'scope-tier',
    defect: 'The explicit-grant check starts bypassing, so narrowing confines unrestricted roles',
    /*
     * Targeted at the HELPER, not at the scope resolver.
     *
     * `resolveDataScope` exempts Super Admin before reaching the narrowing loop
     * as defence in depth, so swapping the loop's matcher back to the
     * bypass-aware one has no observable effect — mutation testing confirmed
     * that directly. The mechanism is observable at the helper, where the two
     * semantics differ, so that is where it is tested.
     */
    file: 'src/middleware/rbac.middleware.js',
    find: "export async function roleExplicitlyHasPermission(user, permission) {\n  if (!user?.role) return false;",
    replace: "export async function roleExplicitlyHasPermission(user, permission) {\n  if (!user?.role) return false;\n  if (user.role === 'Super Admin') return true;",
    layer: 'middleware',
    suite: 'tests/verify.mjs',
  },

  /*
   * Not mutated: removing the Super Admin exemption in scope.js.
   *
   * It is redundant while the explicit-grant check works — which is what
   * defence in depth means — so removing it changes no observable behaviour and
   * the mutation survives by construction rather than through a hollow test.
   * Retained because a future narrowing rule added without that discipline
   * would otherwise confine an unrestricted role again.
   */

  // ---- Redaction: each withheld field individually. [layer: leave service presenter]
  {
    group: 'redaction-field',
    defect: 'Colleague events leak the reason for the leave',
    file: 'src/modules/leave/leave.service.js',
    find: "      color: REDACTED_COLOUR,\n      isOwn: false,",
    replace: "      color: REDACTED_COLOUR,\n      reason: request.reason,\n      isOwn: false,",
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'redaction-field',
    defect: 'Colleague events leak approval status',
    file: 'src/modules/leave/leave.service.js',
    find: "      isOwn: false,\n      isRedacted: true,",
    replace: "      status: request.status,\n      isOwn: false,\n      isRedacted: true,",
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },
  {
    group: 'redaction-field',
    defect: 'The event title carries the leave type again',
    file: 'src/modules/leave/leave.service.js',
    find: "      title: employeeName,\n      employeeId,",
    replace: "      title: `${employeeName} — ${typeRule?.name ?? request.leaveType}`,\n      employeeId,",
    layer: 'service',
    suite: 'tests/verify-authz.mjs',
  },

  // ---- Settings allow-list boundary. [layer: /config presenter]
  {
    group: 'config-boundary',
    defect: '/config leaks the session timeout, a security control',
    file: 'src/modules/settings/settings.module.js',
    find: '          dateFormat: general.dateFormat,',
    replace: '          sessionTimeoutMinutes: general.sessionTimeoutMinutes,\n          dateFormat: general.dateFormat,',
    layer: 'presenter',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'config-boundary',
    defect: '/config leaks holiday NAMES, not just dates',
    file: 'src/modules/settings/settings.module.js',
    find: '          holidays: (attendanceRules.holidays ?? []).map((holiday) => ({ date: holiday.date })),',
    replace: '          holidays: attendanceRules.holidays ?? [],',
    layer: 'presenter',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'config-boundary',
    defect: 'Maintenance mode stops exempting Super Admin (irreversible lockout)',
    file: 'src/middleware/maintenance.middleware.js',
    find: '  const isSuperAdmin = req.user?.role === ROLES.SUPER_ADMIN;\n  if (isSuperAdmin) return next();',
    replace: '  // mutation: Super Admin exemption removed',
    layer: 'middleware',
    suite: 'tests/verify-config.mjs',
  },

  // ---- Database commands. [layer: setup / migration runner]
  {
    group: 'db-setup',
    defect: 'A re-run of db:setup re-grants a permission an administrator revoked',
    file: 'src/db/setup.js',
    find: '    const added = defaults.filter((p) => !held.has(p) && !knownPermissions.has(p));',
    replace: '    const added = defaults.filter((p) => !held.has(p));',
    layer: 'setup',
    suite: 'tests/verify-db-commands.mjs',
  },
  {
    group: 'db-setup',
    defect: 'The setup admin keeps the environment password (no change at first sign-in)',
    file: 'src/db/setup.js',
    find: '      role: ROLES.SUPER_ADMIN, isActive: true, mustChangePassword: true,',
    replace: '      role: ROLES.SUPER_ADMIN, isActive: true, mustChangePassword: false,',
    layer: 'setup',
    suite: 'tests/verify-db-commands.mjs',
  },
  {
    group: 'db-setup',
    defect: 'db:setup overwrites a settings document someone changed',
    file: 'src/db/setup.js',
    find: "  if (existing) return { action: 'found' };",
    replace: "  if (existing) { await SystemSettings.deleteOne({ key: 'SYSTEM' }); }",
    layer: 'setup',
    suite: 'tests/verify-db-commands.mjs',
  },
  {
    group: 'db-setup',
    defect: 'A unique index blocked by duplicate keys is skipped silently',
    file: 'src/db/setup.js',
    find: '    if (blocked.length) {',
    replace: '    if (false) {',
    layer: 'setup',
    suite: 'tests/verify-db-setup-realdb.mjs',
  },
  {
    group: 'db-migrate',
    defect: 'A dry run of db:migrate applies the migrations',
    file: 'src/db/migrator.js',
    find: "      const outcome = (await mod.up({ dryRun: !apply, log: (line) => log(`  ${line}`) })) ?? {};",
    replace: "      const outcome = (await mod.up({ dryRun: false, log: (line) => log(`  ${line}`) })) ?? {};",
    layer: 'migration',
    suite: 'tests/verify-db-commands.mjs',
  },
  {
    group: 'db-migrate',
    defect: 'db:migrate carries on past a failed migration',
    file: 'src/db/migrator.js',
    find: '      throw new MigrationFailed(id, error, results);',
    replace: '      continue;',
    layer: 'migration',
    suite: 'tests/verify-db-commands.mjs',
  },

  // ---- Fabricated defaults, by class. [layer: frontend service — static guard]
  {
    group: 'fabricated',
    defect: 'A salary fallback returns to the employee create path',
    /*
     * The FRONTEND service layer, caught by the static guard — not a backend
     * suite. The fabricated defaults were client-side, so a backend API test
     * cannot observe them: it never runs that code. Pointing this at the
     * backend produced a stale mutation that matched nothing.
     */
    cwd: FRONTEND_DIR,
    file: 'src/services/employee.service.ts',
    find: '      baseSalary: data.baseSalary,',
    replace: '      baseSalary: data.baseSalary || 85000,',
    layer: 'frontend-service',
    suite: 'check-fabricated-defaults',
    command: 'node scripts/check-fabricated-defaults.mjs',
  },
  {
    group: 'fabricated',
    defect: 'A named person returns as the default manager',
    cwd: FRONTEND_DIR,
    file: 'src/services/employee.service.ts',
    find: "      managerName: data.managerName ?? '',",
    replace: "      managerName: data.managerName || 'Sophia Chen',",
    layer: 'frontend-service',
    suite: 'check-fabricated-defaults',
    command: 'node scripts/check-fabricated-defaults.mjs',
  },

  // ---- DATA-1 write paths. [layer: leave service / seed]
  {
    group: 'data1-write',
    defect: 'create() stops writing the display name alongside the code',
    file: 'src/modules/leave/leave.service.js',
    find: '    leaveTypeName: rule.name,',
    replace: '    leaveTypeName: undefined,',
    layer: 'service',
    suite: 'tests/verify-leavetype.mjs',
  },

  // ---- Session and auth. [layer: auth middleware]
  {
    group: 'auth',
    defect: 'An idled-out session is refused but not revoked, so it can be reused',
    file: 'src/middleware/auth.middleware.js',
    find: "    await Session.updateOne({ sessionId: payload.sid }, { $set: { revokedAt: new Date() } });",
    replace: '    // mutation: revocation removed',
    layer: 'middleware',
    suite: 'tests/verify-config.mjs',
  },
  {
    group: 'auth',
    defect: 'Refresh stops issuing a sid, so the timeout exemption never ends',
    file: 'src/utils/jwt.js',
    find: '      sid: sessionId ? String(sessionId) : undefined,',
    replace: '      sid: undefined,',
    layer: 'middleware',
    suite: 'tests/verify-config.mjs',
  },

  {
    group: 'contract',
    defect: 'user.id reverts to the account id, breaking ~25 UI call sites',
    file: 'src/models/user.model.js',
    find: '    id: employeeId ?? String(this._id),',
    replace: '    id: String(this._id),',
    layer: 'model',
    suite: 'tests/verify-contract.mjs',
  },

  // ---- Employment status model.
  {
    group: 'employment-status',
    defect: 'Separating an employee by status edit leaves their login working',
    file: 'src/modules/employees/employee.service.js',
    find: '  if (separating) await applySeparationSideEffects([id]);',
    replace: '  // mutation: separation side effects skipped',
    layer: 'service',
    suite: 'tests/verify-employment-status.mjs',
  },
  {
    group: 'employment-status',
    defect: 'Payroll generates while statutory blocks are unsigned',
    file: 'src/modules/payroll/payroll.service.js',
    find: "export async function generateCycle({ cycle, employeeIds, force = false, actorName = 'System', idempotencyKey = '' }) {\n  assertPayrollStatutoryConfirmed();",
    replace: "export async function generateCycle({ cycle, employeeIds, force = false, actorName = 'System', idempotencyKey = '' }) {",
    layer: 'service',
    suite: 'tests/verify-employment-status.mjs',
  },
  {
    group: 'employment-status',
    defect: 'An employee leaving inside the cycle is paid in the monthly run',
    file: 'src/modules/payroll/payroll.service.js',
    find: '  if (exitDate && exitDate >= cycleStart && exitDate <= cycleEnd) {',
    replace: '  if (exitDate && exitDate >= cycleStart && exitDate < cycleStart) {',
    layer: 'service',
    suite: 'tests/verify-employment-status.mjs',
  },

  // ------------------------------------------------------ F&F: DA and revocation
  {
    group: 'fnf',
    defect: 'A Basic + DA basis silently uses basic when DA is not recorded',
    file: 'src/engines/fnf.engine.js',
    find: "  if (structure?.dearnessAllowance == null) return { problem: { field: 'dearnessAllowance', message: DA_NOT_RECORDED } };",
    replace: '',
    layer: 'engine',
    suite: 'tests/verify-fnf.mjs',
  },
  {
    group: 'fnf',
    defect: 'An unrecorded DA is treated as an earning of 0 on the payslip',
    file: 'src/engines/payroll.engine.js',
    find: '  const dearness = structure?.dearnessAllowance == null ? null : ',
    replace: '  const dearness = structure?.dearnessAllowance == null ? 0 : ',
    layer: 'engine',
    suite: 'tests/verify-fnf.mjs',
  },
  {
    group: 'fnf',
    defect: 'Revoking a waiver or forfeiture leaves the decision in force',
    file: 'src/modules/fnf/fnf.service.js',
    find: '  doc[field] = null;\n',
    replace: '',
    layer: 'service',
    suite: 'tests/verify-fnf.mjs',
  },

  // ------------------------------------------------------ Leave carry-forward
  {
    group: 'carry',
    defect: 'Carry-forward is not capped at the type\'s limit',
    file: 'src/engines/leave.engine.js',
    find: '    carry = { days: round1(Math.min(limit, Math.max(0, remaining))), status: CARRY_STATUS.CARRIED };',
    replace: '    carry = { days: round1(Math.max(0, remaining)), status: CARRY_STATUS.CARRIED };',
    layer: 'engine',
    suite: 'tests/verify-carry-forward.mjs',
  },
  {
    group: 'carry',
    defect: 'A start year with no opening balance is presented as 0 carried in, not "not recorded"',
    file: 'src/engines/leave.engine.js',
    find: '      : { days: null, status: CARRY_STATUS.NOT_RECORDED };\n  }',
    replace: '      : { days: 0, status: CARRY_STATUS.RECORDED };\n  }',
    layer: 'engine',
    suite: 'tests/verify-carry-forward.mjs',
  },
  {
    group: 'carry',
    defect: 'F&F encashes a balance whose carried-in days are not recorded',
    file: 'src/engines/fnf.engine.js',
    find: '      if (balance.carryStatus === CARRY_STATUS.NOT_RECORDED) {',
    replace: '      if (false) { // mutation: not-recorded refusal removed',
    layer: 'engine',
    suite: 'tests/verify-carry-forward.mjs',
  },
];

/*
 * `layer` is REQUIRED on every mutation, and validated before anything runs.
 *
 * Layer mismatch has caused three of the hollow assertions found in this
 * engagement — more than vacuity and loose status codes combined. A suite
 * exercising a layer BELOW the one the defect lives in passes regardless of the
 * defect: a migration-level suite could not observe an API-level matcher, a
 * backend suite could not observe a frontend fallback, and an API-level suite
 * could not observe whether the client fills a gap before sending.
 *
 * Making it a required field means the question has to be answered rather than
 * skipped, and a mutation whose declared layer does not match the suite it
 * names is rejected at startup rather than reported as a pass.
 */
const SUITE_LAYERS = {
  'tests/verify-authz.mjs': ['middleware', 'controller', 'service'],
  'tests/verify-config.mjs': ['middleware', 'config', 'presenter'],
  'tests/verify-money3.mjs': ['engine', 'service', 'pipeline'],
  'tests/verify-payroll-seed.mjs': ['engine'],
  'tests/verify-leavetype.mjs': ['engine', 'service', 'api', 'seed'],
  'tests/verify-contract.mjs': ['validation', 'model', 'presenter'],
  'tests/verify-seed.mjs': ['seed'],
  'tests/verify-fabricated.mjs': ['service', 'api'],
  // The 10000-boundary and concurrency checks call employeeService.create()
  // directly, so the code-generation path in the service is exercised.
  'tests/verify-db-setup-realdb.mjs': ['service', 'setup'],
  'tests/verify-db-commands.mjs': ['setup', 'migration'],
  'tests/verify.mjs': ['middleware', 'engine', 'validation'],
  'tests/verify-employment-status.mjs': ['service', 'controller'],
  // Drives the F&F API and calls the F&F and payroll engines directly.
  'tests/verify-fnf.mjs': ['engine', 'service', 'controller'],
  // Calls the leave and F&F engines directly and drives the opening-balance API.
  'tests/verify-carry-forward.mjs': ['engine', 'service', 'controller'],
  'check-fabricated-defaults': ['frontend-service', 'frontend-component'],
};

const layerErrors = MUTATIONS.filter((m) => {
  if (!m.layer) return true;
  const allowed = SUITE_LAYERS[m.suite];
  return allowed && !allowed.includes(m.layer);
});

if (layerErrors.length) {
  console.error('\nMutations rejected — a declared layer is missing or cannot be observed by the named suite:\n');
  layerErrors.forEach((m) => {
    console.error(`  [${m.group}] ${m.defect}`);
    console.error(`    layer: ${m.layer ?? '(not declared)'}   suite: ${m.suite}`);
    console.error(`    ${m.layer ? `${m.suite} observes: ${(SUITE_LAYERS[m.suite] ?? []).join(', ')}` : 'declare the layer the defect lives in'}\n`);
  });
  process.exit(1);
}

// Suites that skip without a real MongoDB: their mutations can only be judged with MONGODB_URI set.
const DB_SUITES = new Set(['tests/verify-db-setup-realdb.mjs']);
const HAS_DB = Boolean(process.env.MONGODB_URI);
const DB_ONLY = process.argv.includes('--db-only');

const selected = (ONLY ? MUTATIONS.filter((m) => m.group === ONLY) : MUTATIONS)
  .filter((m) => !DB_ONLY || DB_SUITES.has(m.suite));

/*
 * Guard against a mutation left applied by an interrupted run.
 *
 * Each mutation restores its file in a `finally`, but a run killed by a timeout
 * or signal skips that — leaving a defect in the tree that looks like committed
 * code. Verifying every `find` pattern is present BEFORE starting catches it:
 * an absent pattern means either the file is already mutated or the mutation is
 * stale, and both need a human.
 */
const preexisting = MUTATIONS.filter((m) => {
  const path = m.cwd ? `${m.cwd}/${m.file}` : m.file;
  try { return !readFileSync(path, 'utf8').includes(m.find); } catch { return true; }
});
if (preexisting.length) {
  console.error('\nRefusing to start — these targets do not contain their expected text:\n');
  preexisting.forEach((m) => console.error(`  [${m.group}] ${m.file}\n    expected: ${m.find.slice(0, 80)}`));
  console.error('\nEither a previous run was interrupted and left a mutation applied, or the');
  console.error('mutation is stale. Check the file before running again.\n');
  process.exit(1);
}

/*
 * One run per checkout, and a killed run puts the file back.
 *
 * A run mutates real source files. Two runs in one checkout would restore each
 * other's "originals", and a run stopped by SIGTERM/SIGINT/SIGHUP used to
 * leave its mutation in place, where it looked like committed code (and was
 * once committed). With handlers installed a signal no longer kills the run
 * mid-mutation: the suites run synchronously, so it takes effect once the
 * current one returns, with the file restored. SIGKILL cannot be caught; the
 * start-up guard above covers it.
 */
const LOCK = '.mutation-test.lock';
if (existsSync(LOCK)) {
  const holder = readFileSync(LOCK, 'utf8').trim();
  let alive = false;
  try { process.kill(Number(holder), 0); alive = true; } catch { alive = false; }
  if (alive) {
    console.error(`\nRefusing to start: another mutation run (pid ${holder}) is using this checkout.\n`);
    process.exit(1);
  }
}
writeFileSync(LOCK, String(process.pid));
let active = null; // { path, original } while a file is mutated
function restoreActive() {
  if (active) { writeFileSync(active.path, active.original); active = null; }
}
function releaseLock() {
  try { if (readFileSync(LOCK, 'utf8').trim() === String(process.pid)) unlinkSync(LOCK); } catch { /* already gone */ }
}
process.on('exit', () => { restoreActive(); releaseLock(); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    restoreActive();
    releaseLock();
    console.error(`\n${signal}: stopped; the mutated file was restored.`);
    process.exit(130);
  });
}

console.log(`\nMutation testing — ${selected.length} mutation(s)\n`);
console.log('  Each reintroduces a fixed defect. The named suite MUST fail.\n');

const results = [];

for (const mutation of selected) {
  if (DB_SUITES.has(mutation.suite) && !HAS_DB) {
    results.push({ ...mutation, outcome: 'NEEDS DB', detail: 'its suite skips without MONGODB_URI' });
    console.log(`  NEEDS DB ${mutation.group}/${mutation.suite} — not run (set MONGODB_URI)\n`);
    continue;
  }
  const targetPath = mutation.cwd ? `${mutation.cwd}/${mutation.file}` : mutation.file;
  const original = readFileSync(targetPath, 'utf8');

  const occurrences = original.split(mutation.find).length - 1;
  if (occurrences !== 1) {
    results.push({ ...mutation, outcome: 'NOT APPLIED', detail: `pattern matched ${occurrences} times, expected exactly 1` });
    console.log(`  ERROR   ${mutation.group}/${mutation.suite}`);
    console.log(`          ${mutation.defect}`);
    console.log(`          pattern matched ${occurrences} times — mutation not applied, so nothing was proved\n`);
    continue;
  }

  active = { path: targetPath, original };
  writeFileSync(targetPath, original.replace(mutation.find, mutation.replace));

  let suiteFailed = false;
  let detail = '';
  try {
    execSync(mutation.command ?? `NODE_ENV=test node ${mutation.suite}`,
      { stdio: 'pipe', timeout: 240_000, cwd: mutation.cwd ?? process.cwd() });
    detail = 'suite still passed';
  } catch (error) {
    // A non-zero exit is the suite catching the mutation. An import error is
    // not detection, so those are separated out below.
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    if (/ERR_MODULE_NOT_FOUND|SyntaxError/.test(output)) {
      suiteFailed = false;
      detail = 'suite could not run (import or syntax error) — not detection';
    } else {
      suiteFailed = true;
      const failLine = output.split('\n').find((l) => l.includes('FAIL') || l.includes('BLOCKED'));
      detail = (failLine ?? 'suite exited non-zero').trim().slice(0, 96);
    }
  } finally {
    writeFileSync(targetPath, original);
    active = null;
  }

  /*
   * Reachability.
   *
   * A mutation that applies cleanly to code NOTHING CALLS is worthless: the
   * suite passes and nothing has been proved. That happened once — the
   * employee-code counter mutation targeted `nextSequence()` in
   * counter.model.js while the generator increments inline in
   * employee.service.js, so dead code was mutated.
   *
   * A CAUGHT mutation is necessarily reachable: the suite observed a behaviour
   * change, which cannot happen if the code never ran. The ambiguity is only in
   * SURVIVED, where "the test is hollow" and "the mutation never executed" look
   * identical from outside. So survivors are probed: the target is replaced
   * with a throw, and if the suite still passes the code was never on the path.
   */
  let reachability = suiteFailed ? 'reachable (the suite observed the change)' : null;

  if (!suiteFailed) {
    const probe = original.replace(
      mutation.find,
      `{ throw new Error('__MUTATION_REACHABILITY_PROBE__'); }\n${mutation.find}`
    );
    active = { path: targetPath, original };
    writeFileSync(targetPath, probe);
    let probeThrew = false;
    try {
      execSync(mutation.command ?? `NODE_ENV=test node ${mutation.suite}`,
        { stdio: 'pipe', timeout: 240_000, cwd: mutation.cwd ?? process.cwd() });
    } catch (error) {
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      probeThrew = output.includes('__MUTATION_REACHABILITY_PROBE__') || !/SyntaxError/.test(output);
    } finally {
      writeFileSync(targetPath, original);
      active = null;
    }
    reachability = probeThrew
      ? 'reachable — the test is HOLLOW'
      : 'UNREACHABLE — the mutation targets code this suite never executes, so it proves nothing';
  }

  results.push({ ...mutation, outcome: suiteFailed ? 'CAUGHT' : 'SURVIVED', detail, reachability });
  console.log(`  ${suiteFailed ? 'CAUGHT  ' : 'SURVIVED'} ${mutation.group}/${mutation.suite}`);
  console.log(`          ${mutation.defect}`);
  console.log(`          ${detail}`);
  if (reachability) console.log(`          ${reachability}`);
  console.log('');
}

const caught = results.filter((r) => r.outcome === 'CAUGHT');
const survived = results.filter((r) => r.outcome === 'SURVIVED');
const errored = results.filter((r) => r.outcome === 'NOT APPLIED');
const needsDb = results.filter((r) => r.outcome === 'NEEDS DB');

console.log('='.repeat(70));
console.log(`  CAUGHT: ${caught.length}    SURVIVED: ${survived.length}    NOT APPLIED: ${errored.length}    NEEDS DB: ${needsDb.length}`);

if (survived.length) {
  console.log('\n  SURVIVED — the assertions covering these are hollow:');
  survived.forEach((r) => {
    console.log(`    - [${r.group}] ${r.defect}`);
    console.log(`      expected ${r.suite} to fail`);
    console.log(`      ${r.reachability}`);
  });
}
if (errored.length) {
  console.log('\n  NOT APPLIED — the mutation itself is stale and proves nothing:');
  errored.forEach((r) => console.log(`    - [${r.group}] ${r.defect}: ${r.detail}`));
}
if (needsDb.length) {
  console.log(`\n  NEEDS DB — ${needsDb.length} mutation(s) not judged here; run with MONGODB_URI`);
  console.log('  (npm run test:mutation:db; CI runs it in the backend-db job).');
}
console.log('='.repeat(70));

process.exit(survived.length || errored.length ? 1 : 0);
