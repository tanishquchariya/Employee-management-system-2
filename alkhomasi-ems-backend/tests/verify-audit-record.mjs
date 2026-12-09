/**
 * End-to-end proof for the audit writer.
 *
 * `tests/verify-audit.mjs` asserts that `record()` CALLS `redactChanges`. This
 * asserts what actually lands in the row: it runs the real `record()` against
 * the real AuditLog schema and inspects the document handed to `create()`.
 * That is the claim on record — "no accountNumber, ifsc, baseSalary or aadhaar
 * value can reach an audit row" — rather than one step short of it.
 *
 * Runs in its own process under `npm test`: it substitutes stubs for
 * mongoose, winston and dotenv via a module loader, and a stub standing in for
 * the database driver has no business inside the suite that runs against a
 * real one (verify-e2e.mjs and memory-db.mjs cover that). Run it on its own:
 *
 *     npm test -- verify-audit-record
 *
 * Requires Node 18.19+ for module.register().
 */
import fsSync from 'node:fs';
import { register } from 'node:module';
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

const { captured, resetCaptured } = await import('./stubs/audit/stub-mongoose.mjs');
const audit = await import('../src/modules/audit/audit.service.js');
const sensitiveRead = await import('../src/modules/audit/sensitiveRead.js');
const authzAudit = await import('../src/middleware/authorizationAudit.js');
const { ApiError } = await import('../src/utils/ApiError.js');
const { errorHandler } = await import('../src/middleware/error.middleware.js');
const { AuditLog } = await import('../src/models/auditLog.model.js');
const selfCheck = await import('../src/modules/audit/selfCheck.js');

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok === true) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

/* A request shaped like Express 4's: `ip` is a GETTER ON THE PROTOTYPE. */
const reqProto = {};
Object.defineProperty(reqProto, 'ip', { get() { return '49.36.180.22'; }, enumerable: false, configurable: true });
function makeReq(extra = {}) {
  const req = Object.create(reqProto);
  Object.assign(req, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' },
    id: 'req-abc-123',
    originalUrl: '/api/v1/employees/EMP001',
    ...extra,
  });
  return req;
}

const SECRETS = ['50123456789012', 'HDFC0001234', '1450000', '4321', 'ABCDE1234F', '100200300400'];
const UNFILTERED = {
  designation: { from: 'Analyst', to: 'Senior Analyst' },
  accountNumber: { from: '50111111111111', to: '50123456789012' },
  ifsc: { from: 'ICIC0000123', to: 'HDFC0001234' },
  baseSalary: { from: 1200000, to: 1450000 },
  aadhaarLast4: { from: '9999', to: '4321' },
  pan: { from: 'ZZZZZ9999Z', to: 'ABCDE1234F' },
  uan: { from: '900800700600', to: '100200300400' },
};

/* ---- 1. An authenticated edit carrying an unfiltered diff ---- */
resetCaptured();
await audit.record(makeReq({ user: { id: '66a1b2c3d4e5f60718293a4b', name: 'Priya Sharma', role: 'HR Admin', employeeId: 'EMP014' } }), {
  action: 'employee.update',
  module: 'Employees',
  page: '/employees',
  entityType: 'Employee',
  entityId: 'EMP001',
  description: 'Updated employee Rohit Verma (EMP001).',
  changes: UNFILTERED,
});

const row = captured[0];
check('a row was written', !!row);
check('nothing the service writes is dropped by strict:true', row.dropped.length === 0, row.dropped.join(', '));

const serialised = JSON.stringify(row.persisted);
const leaked = SECRETS.filter((s) => serialised.includes(s));
check('NO sensitive value reaches the persisted row', leaked.length === 0, leaked.join(', '));

check('the fact of the salary change survives', row.persisted.changes?.baseSalary?.changed === true);
check('the fact of the bank change survives', row.persisted.changes?.accountNumber?.changed === true);
check('the aadhaarLast4 change is recorded without the digits', row.persisted.changes?.aadhaarLast4?.withheld === 'sensitive');
check('a non-sensitive value is kept', row.persisted.changes?.designation?.to === 'Senior Analyst');

check('req.ip survives (no spread)', row.persisted.ipAddress === '49.36.180.22', row.persisted.ipAddress);
check('the user agent is parsed', row.persisted.browser === 'Chrome' && row.persisted.operatingSystem === 'macOS', `${row.persisted.browser} / ${row.persisted.operatingSystem}`);
check('deviceType is derived', row.persisted.deviceType === 'Desktop', row.persisted.deviceType);
check('the request id is carried', row.persisted.requestId === 'req-abc-123');
check('the page is recorded', row.persisted.page === '/employees');
check('actorEmployeeId is recorded', row.persisted.actorEmployeeId === 'EMP014');

/* ---- 2. An anonymous failed sign-in ---- */
resetCaptured();
await audit.record(makeReq(), {
  action: 'auth.login_failed',
  module: 'Authentication',
  page: '/login',
  entityType: 'User',
  entityId: '',
  description: 'Failed sign-in attempt for nobody@example.com.',
  severity: 'warning',
  status: 'Failure',
  failureReason: 'UNKNOWN_EMAIL',
  actor: { name: 'Unauthenticated', role: '', employeeId: '' },
});

const failRow = captured[0].persisted;
check('a failed sign-in records status Failure', failRow.status === 'Failure', failRow.status);
check('the failure reason is recorded', failRow.failureReason === 'UNKNOWN_EMAIL', failRow.failureReason);
check('severity is warning', failRow.severity === 'warning', failRow.severity);
check('an anonymous attempt is not attributed to the System', failRow.actorName === 'Unauthenticated', failRow.actorName);
check('an anonymous attempt has no actor id', failRow.actor === null, String(failRow.actor));
check('the IP of a failed attempt is recorded', failRow.ipAddress === '49.36.180.22', failRow.ipAddress);

/* ---- 3. A password-change body must never leak ---- */
resetCaptured();
await audit.record(makeReq({ user: { id: 'u1', name: 'X', role: 'Employee' } }), {
  action: 'auth.change_password',
  module: 'Authentication',
  changes: {
    currentPassword: { from: 'OldP@ss123', to: 'NewP@ss456' },
    newPassword: { from: null, to: 'NewP@ss456' },
    refreshToken: { from: 'eyJhbGciOi', to: 'eyJhbGciOj' },
  },
});
const pwRow = JSON.stringify(captured[0].persisted);
check('no password value reaches the row', !pwRow.includes('NewP@ss456') && !pwRow.includes('OldP@ss123'));
check('no token value reaches the row', !pwRow.includes('eyJhbGciO'));

/* ---- 3b. diff(): the field list narrows and can never extend ----
 *
 * These run against the REAL `diff`, and the first case is the exact one that
 * exposed the Phase 1 defect: `employeeService.present()` deletes `department`
 * and `manager` and returns `departmentId` and `managerId`, while the Employee
 * SCHEMA has only the former. A field list derived from the schema therefore
 * dropped both, and a department transfer produced a row with the transfer
 * missing from its own diff.
 */

// Shaped exactly as employeeService.present() returns.
const empBefore = {
  id: 'e1', employeeCode: 'EMP001', firstName: 'Rohit', designation: 'Analyst',
  departmentId: '64a000000000000000000001', managerId: '64b000000000000000000001',
  baseSalary: 1200000, accountNumber: '50111111111111',
};
const empAfter = {
  ...empBefore, designation: 'Senior Analyst',
  departmentId: '64a000000000000000000002', managerId: '64b000000000000000000002',
};
const empRequestKeys = ['designation', 'departmentId', 'managerId'];

{
  const changes = audit.diff(empBefore, empAfter, empRequestKeys);
  check('a department transfer appears in the diff', !!changes?.departmentId,
    `got ${JSON.stringify(Object.keys(changes ?? {}))}`);
  check('a manager reassignment appears in the diff', !!changes?.managerId);
  check('the designation change appears alongside them', !!changes?.designation);
  check('REGRESSION: all three DTO-shaped changes are present, not one',
    Object.keys(changes ?? {}).length === 3, `${Object.keys(changes ?? {}).length} of 3`);
}

{
  // Non-vacuity: the same objects must produce NOTHING for a list naming only
  // schema paths, which is what the retired mechanism supplied.
  const schemaShaped = audit.diff(empBefore, empAfter, ['department', 'manager']);
  check('REVERSE TEST: a schema-shaped list finds nothing in these objects',
    schemaShaped === null,
    'the namespaces match after all, so the regression test above proves nothing');
}

{
  const injected = audit.diff(empBefore, empAfter, ['designation', 'notAField', '__proto__', 'constructor', 'toString']);
  const keys = Object.keys(injected ?? {});
  check('keys naming nothing on either object cannot enter the diff',
    keys.length === 1 && keys[0] === 'designation', keys.join(', '));
}

{
  // Non-vacuity for the intersection: without it, an injected key that differs
  // between the two objects WOULD produce an entry. Prove the input is capable
  // of producing one.
  const polluted = { ...empBefore, notAField: 'old' };
  const pollutedAfter = { ...empAfter, notAField: 'new' };
  const found = audit.diff(polluted, pollutedAfter, ['notAField']);
  check('REVERSE TEST: the same key does diff once it exists on the objects',
    !!found?.notAField,
    'the intersection check above cannot distinguish a rejected key from an unchanged one');
}

{
  const appeared = audit.diff({ id: 'x' }, { id: 'x', exitDate: '2026-09-30' }, ['exitDate']);
  check('a field that only exists AFTER the write still diffs', !!appeared?.exitDate);
}

{
  /*
   * The trainee shape, which has the same defect in a worse place.
   *
   * `mapAadhaarToStoredField` renames `aadhaar` -> `aadhaarLast4` on the way
   * in, and `present()` emits `aadhaarLast4`. A field list built from the RAW
   * request would carry `aadhaar`, which exists on neither presented object,
   * so the intersection drops it — and a change to an Aadhaar fragment goes
   * unrecorded. Same class as the department/manager loss, on a sensitive
   * field, where a missing row is worse than a noisy one.
   */
  const traineeBefore = { id: 't1', fullName: 'Ananya Rao', aadhaarLast4: '9999', batchId: 'b1' };
  const traineeAfter = { ...traineeBefore, aadhaarLast4: '4321' };

  const fromRawRequest = audit.diff(traineeBefore, traineeAfter, ['aadhaar']);
  check('REVERSE TEST: the raw request key finds nothing (the defect)',
    fromRawRequest === null,
    'the namespaces already match, so the mapped-key test below proves nothing');

  const fromMappedRequest = audit.diff(traineeBefore, traineeAfter, ['aadhaarLast4']);
  check('the mapped request key records the Aadhaar change',
    !!fromMappedRequest?.aadhaarLast4);
}

check('diff fails closed with no field list', audit.diff(empBefore, empAfter) === null);
check('diff fails closed with an empty field list', audit.diff(empBefore, empAfter, []) === null);
check('diff tolerates null objects', audit.diff(null, null, ['a']) === null);

{
  const sensitive = audit.diff(
    { baseSalary: 1200000, accountNumber: '50111111111111' },
    { baseSalary: 1450000, accountNumber: '50123456789012' },
    ['baseSalary', 'accountNumber']
  );
  check('sensitive fields still reach the diff, so the FACT survives',
    !!sensitive?.baseSalary && !!sensitive?.accountNumber);
}

/* ---- 3c. Payroll figures do not reach a row ----
 *
 * The end-to-end version of the Phase 2b defect. `record()` is run with the
 * change set the payroll handlers actually build, and the persisted document is
 * searched for every figure.
 */
{
  const payrollChanges = {
    annualCTC: { from: 1200000, to: 1450000 },
    monthlyGross: { from: 100000, to: 120833 },
    grossSalary: { from: 100000, to: 120833 },
    netSalary: { from: 88000, to: 105000 },
    totalDeductions: { from: 12000, to: 15000 },
    providentFund: { from: 1800, to: 1800 },
    professionalTax: { from: 208, to: 208 },
    specialAllowance: { from: 18750, to: 22000 },
    amount: { from: null, to: 75000 },
    taxBracketPercentage: { from: 20, to: 30 },
    // Non-sensitive neighbours that must survive.
    status: { from: 'Draft', to: 'Processed' },
    cycleKey: { from: '2026-08', to: '2026-09' },
  };

  resetCaptured();
  await audit.record(makeReq({ user: { id: 'u2', name: 'Payroll Manager', role: 'Payroll Manager' } }), {
    action: 'payroll.recalculate',
    module: 'Payroll',
    entityType: 'PayrollRecord',
    entityId: 'pay1',
    description: 'Recalculated the payslip for Rohit Verma.',
    changes: payrollChanges,
  });

  /*
   * The figures are DERIVED from the fixture, not hand-listed beside it.
   *
   * A hand-written list disagreed with the fixture on the first run — it named
   * a value ('2500') that no field carried, so the non-vacuity check failed
   * for the wrong reason. Deriving makes the two incapable of drifting, and
   * the vacuity risk moves to "is the derived list empty or incomplete",
   * which the two assertions below close.
   */
  const PAYROLL_SECRETS = [...new Set(
    Object.entries(payrollChanges)
      .filter(([key]) => audit.isSensitiveKey(key))
      .flatMap(([, value]) => [value.from, value.to])
      .filter((v) => v !== null && v !== undefined)
      .map(String)
  )];

  check('the derived figure list is non-empty', PAYROLL_SECRETS.length >= 8,
    `only ${PAYROLL_SECRETS.length} figures derived; the check below would be weak`);

  const sensitiveKeyCount = Object.keys(payrollChanges).filter((k) => audit.isSensitiveKey(k)).length;
  check('the fixture covers the payroll vocabulary', sensitiveKeyCount >= 10,
    `only ${sensitiveKeyCount} sensitive keys in the fixture`);

  const out0 = captured[0].persisted.changes;

  /*
   * STRUCTURAL, and that matters. A substring scan of the serialised row is
   * the right tool for a distinctive value ('1450000', 'HDFC0001234') and the
   * wrong one for a short number: searching for the tax bracket '20' matched
   * inside the cycle key '2026-09' and reported a leak that was not there.
   *
   * So the primary assertion is that each sensitive entry carries NO `from`
   * and NO `to` — the value cannot be in the row if the row has no field for
   * it — and the substring scan is kept for values long enough to be
   * unambiguous, where it catches a value smuggled into some other field.
   */
  const structuralLeaks = Object.keys(payrollChanges)
    .filter((key) => audit.isSensitiveKey(key))
    .filter((key) => {
      const entry = out0?.[key];
      return !entry || 'from' in entry || 'to' in entry;
    });
  check('NO sensitive payroll entry keeps a from/to value',
    structuralLeaks.length === 0, structuralLeaks.join(', '));

  const persisted = JSON.stringify(captured[0].persisted);
  const distinctive = PAYROLL_SECRETS.filter((value) => value.length >= 4);
  const leaked = distinctive.filter((value) => persisted.includes(value));
  check('no distinctive payroll figure appears anywhere in the row',
    leaked.length === 0, leaked.join(', '));

  check('the distinctive subset is large enough to be worth scanning',
    distinctive.length >= 6, `only ${distinctive.length} values of 4+ characters`);

  check('REVERSE TEST: the unredacted fixture does contain them all',
    PAYROLL_SECRETS.every((v) => JSON.stringify(payrollChanges).includes(v)),
    'the assertion above cannot detect a regression');

  const out = captured[0].persisted.changes;
  check('the fact of the CTC change survives', out?.annualCTC?.changed === true);
  check('the fact of the net pay change survives', out?.netSalary?.withheld === 'sensitive');
  check('the tax bracket is withheld too', out?.taxBracketPercentage?.changed === true);
  check('the status transition is kept in full', out?.status?.to === 'Processed');
  check('the cycle key is kept in full', out?.cycleKey?.to === '2026-09');
}

/* ---- 3d. Sensitive-read logging: names in, values never ---- */
{
  const { sensitiveFieldNames, recordSensitiveRead, resetCoalesceState } = sensitiveRead;

  check('recognised sensitive names are kept',
    sensitiveFieldNames(['baseSalary', 'accountNumber', 'annualCTC']).length === 3);

  check('names that are not sensitive are dropped',
    sensitiveFieldNames(['firstName', 'designation', 'status']).length === 0);

  /*
   * The smuggling cases, and which filter actually stops each one.
   *
   * Measured rather than assumed, and the first version of this test asserted
   * the wrong thing: `isSensitiveKey('baseSalary = 1450000')` is FALSE — the
   * exact lists miss it and no fragment matches the flattened string — so the
   * identifier rule is not what rejects it. The cases the fragment rule DOES
   * accept, and which therefore need the identifier rule, are the ones where a
   * whole fragment survives flattening: `accountNumber: 50123…`,
   * `ifsc HDFC0001234`, `aadhaar 4321`.
   */
  for (const smuggled of ['accountNumber: 50123456789012', 'ifsc HDFC0001234', 'aadhaar 4321']) {
    check(`REVERSE TEST: isSensitiveKey accepts "${smuggled}" on its own`,
      audit.isSensitiveKey(smuggled) === true,
      'the identifier rule would be redundant for this case');
    check(`the identifier rule rejects "${smuggled}"`,
      sensitiveFieldNames([smuggled]).length === 0);
  }

  // These two the exact/fragment rules already reject; kept so a future change
  // to either rule cannot let them through unnoticed.
  check('an equals-sign smuggle is rejected', sensitiveFieldNames(['baseSalary = 1450000']).length === 0);
  check('a JSON fragment is rejected', sensitiveFieldNames(['{"baseSalary":1450000}']).length === 0);

  check('a dotted path that is not sensitive is dropped',
    sensitiveFieldNames(['emergencyContact.phone']).length === 0);
  check('a dotted path that IS sensitive is kept',
    sensitiveFieldNames(['organization.gstin']).length === 1);

  {
    const names = sensitiveFieldNames(['accountNumber', 'baseSalary', 'baseSalary']);
    check('duplicates collapse and order is stable',
      names.length === 2 && names[0] === 'accountNumber');
  }

  /* ---- coalescing ---- */
  resetCoalesceState();
  resetCaptured();

  const readReq = makeReq({ user: { id: 'u9', name: 'Auditor', role: 'HR Admin' } });
  for (let i = 0; i < 5; i += 1) {
    await recordSensitiveRead(readReq, {
      action: 'audit.trail_read', module: 'Audit', entityType: 'AuditLog',
      description: `Read the activity log (page ${i + 1}).`,
      coalesceKey: 'audit-read:u9',
    });
  }
  check('five reads inside the window write ONE row', captured.length === 1, `${captured.length} rows`);

  resetCaptured();
  for (let i = 0; i < 5; i += 1) {
    await recordSensitiveRead(readReq, {
      action: 'audit.trail_read', module: 'Audit', entityType: 'AuditLog',
      description: `Read the activity log (page ${i + 1}).`,
    });
  }
  check('REVERSE TEST: uncoalesced, all five are written', captured.length === 5, `${captured.length} rows`);

  resetCoalesceState();
  resetCaptured();
  await recordSensitiveRead(readReq, {
    action: 'audit.trail_read', module: 'Audit', description: 'first', coalesceKey: 'k', coalesceWindowMs: 1,
  });
  await new Promise((r) => setTimeout(r, 5));
  await recordSensitiveRead(readReq, {
    action: 'audit.trail_read', module: 'Audit', description: 'second', coalesceKey: 'k', coalesceWindowMs: 1,
  });
  check('a read after the window writes again', captured.length === 2, `${captured.length} rows`);

  resetCoalesceState();
  resetCaptured();
  await recordSensitiveRead(readReq, { action: 'x', module: 'Audit', description: 'a', coalesceKey: 'one' });
  await recordSensitiveRead(readReq, { action: 'x', module: 'Audit', description: 'b', coalesceKey: 'two' });
  check('different subjects coalesce independently', captured.length === 2, `${captured.length} rows`);

  /* ---- the row itself ---- */
  resetCoalesceState();
  resetCaptured();
  await recordSensitiveRead(makeReq({ user: { id: 'u1', name: 'HR', role: 'HR Admin', employeeId: 'EMP014' } }), {
    action: 'employee.salary_read', module: 'Employees', entityType: 'Employee', entityId: 'EMP001',
    subjectName: 'Rohit Verma (EMP001)',
    fields: ['baseSalary', 'accountNumber', 'ifsc', 'firstName', 'baseSalary = 1450000'],
    ownRecord: false,
  });
  const readRow = captured[0].persisted;
  check('a read of someone else is a warning', readRow.severity === 'warning', readRow.severity);
  check('the subject is named in the row', readRow.description.includes('Rohit Verma (EMP001)'));
  check('the field NAMES are recorded', readRow.description.includes('baseSalary'));
  check('a non-sensitive name is not', !readRow.description.includes('firstName'));
  check('no value reaches the row', !JSON.stringify(readRow).includes('1450000'));

  resetCaptured();
  await recordSensitiveRead(makeReq({ user: { id: 'u1', name: 'Emp', role: 'Employee', employeeId: 'EMP001' } }), {
    action: 'employee.salary_read', module: 'Employees', entityType: 'Employee', entityId: 'EMP001',
    fields: ['baseSalary'], ownRecord: true,
  });
  check('a read of your own record is info', captured[0].persisted.severity === 'info');
  check('an own-record row says so', captured[0].persisted.description.startsWith('Viewed own'));

  resetCaptured();
  await recordSensitiveRead(makeReq(), { action: 'x', module: 'Employees', fields: ['firstName'] });
  check('nothing is written when no sensitive field was read', captured.length === 0, `${captured.length} rows`);
}

/* ---- 3e. Authorisation refusals: tagged at the throw, recorded once ---- */
{
  const { tagDenial, recordDeniedError } = authzAudit;
  const denyReq = makeReq({ user: { id: 'u3', name: 'Dept Manager', role: 'Department Manager', employeeId: 'EMP050' } });

  resetCaptured();
  const tagged = tagDenial(
    ApiError.forbidden('You may only view records for your own department.'),
    { failureReason: 'CROSS_DEPARTMENT_REQUEST', subject: 'records for another department', scopeKind: 'department' }
  );
  check('tagDenial attaches the tag to a 403', !!tagged.auditDenial);
  check('the message is untouched',
    tagged.message === 'You may only view records for your own department.');

  await recordDeniedError(denyReq, tagged);
  check('a tagged refusal writes exactly one row', captured.length === 1, `${captured.length} rows`);

  const denyRow = captured[0].persisted;
  check('the row is a Failure', denyRow.status === 'Failure', denyRow.status);
  check('the reason is machine-readable', denyRow.failureReason === 'CROSS_DEPARTMENT_REQUEST');
  check('severity is warning', denyRow.severity === 'warning');
  check('the action is the shared denial action', denyRow.action === 'auth.permission_denied');
  check('the subject is named', denyRow.description.includes('records for another department'));
  check('the scope kind is named', denyRow.description.includes('department'));
  check('the route is recorded without its query string',
    denyRow.page === '/api/v1/employees/EMP001', denyRow.page);

  /*
   * The control, and the reason it is a control rather than a coincidence: an
   * UNTAGGED 403 must write nothing. There are 28 business-rule
   * ApiError.forbidden throws in src/ ("you cannot change your own role") and
   * none of them is an authorisation event.
   */
  resetCaptured();
  await recordDeniedError(denyReq, ApiError.forbidden('You cannot change your own role.'));
  check('an untagged 403 writes NOTHING', captured.length === 0, `${captured.length} rows`);

  resetCaptured();
  await recordDeniedError(denyReq, tagDenial(
    ApiError.forbidden('You cannot change your own role.'),
    { failureReason: 'PERMISSION_DENIED', subject: 'this resource' }
  ));
  check('REVERSE TEST: tagging that same error does produce a row',
    captured.length === 1, `${captured.length} rows — the untagged check above proves nothing`);

  // Only a 403. A tag on a 409 or a 500 would record a refusal for an
  // operation that may have partially succeeded.
  resetCaptured();
  const conflict = tagDenial(ApiError.conflict('Already exists.'), { failureReason: 'PERMISSION_DENIED' });
  check('a 409 cannot be tagged', conflict.auditDenial === undefined);
  await recordDeniedError(denyReq, conflict);
  check('and writes no row', captured.length === 0, `${captured.length} rows`);

  resetCaptured();
  const serverError = tagDenial(ApiError.internal('boom'), { failureReason: 'PERMISSION_DENIED' });
  check('a 500 cannot be tagged', serverError.auditDenial === undefined);

  // Nothing at all, and a non-error.
  resetCaptured();
  await recordDeniedError(denyReq, null);
  await recordDeniedError(denyReq, new Error('plain'));
  check('a null or plain error writes nothing', captured.length === 0, `${captured.length} rows`);
}

/* ---- 3f. The error handler: a failing audit write must not change the 403 ----
 *
 * The new risk in routing denial logging through the error middleware is that
 * the audit write now happens DURING error handling, after the response path
 * has started. `record()` never throws — but "never throws" is the thing to
 * test, not the thing to assume, because a failure here would corrupt the reply
 * to a refusal rather than merely lose a row.
 *
 * The real `errorHandler` is run against a fake `res` that records what it was
 * told to send.
 */
{
  function fakeRes() {
    const sent = { status: null, body: null, headers: {} };
    return {
      sent,
      status(code) { sent.status = code; return this; },
      json(body) { sent.body = body; return this; },
      setHeader(k, v) { sent.headers[k] = v; },
    };
  }

  const { tagDenial } = authzAudit;
  const denyReq2 = makeReq({ user: { id: 'u4', name: 'Team Lead', role: 'Team Lead', employeeId: 'EMP077' } });
  const tagged403 = () => tagDenial(
    ApiError.forbidden('You may only view records for your own department.'),
    {
      failureReason: 'CROSS_DEPARTMENT_REQUEST',
      subject: 'records for another department',
      scope: { kind: 'department', departmentId: '64a000000000000000000001' },
      requested: { departmentId: '64a000000000000000000002' },
    }
  );

  // Baseline: the handler works and the row is written.
  resetCaptured();
  let res = fakeRes();
  await errorHandler(tagged403(), denyReq2, res, () => {});
  check('a tagged refusal still returns 403', res.sent.status === 403, String(res.sent.status));
  check('the response body carries the message',
    res.sent.body?.message === 'You may only view records for your own department.');
  check('the response code is FORBIDDEN', res.sent.body?.code === 'FORBIDDEN');
  check('success is false', res.sent.body?.success === false);
  check('and one row was written', captured.length === 1, `${captured.length} rows`);

  const scopedRow = captured[0].persisted;
  check('the row names the scope it was refused against',
    scopedRow.description.includes('scoped to department 64a000000000000000000001'), scopedRow.description);
  check('and what was requested',
    scopedRow.description.includes('requested department 64a000000000000000000002'), scopedRow.description);

  // THE TEST: make the write throw, and assert the 403 is unaffected.
  const realCreate = AuditLog.create;
  AuditLog.create = async () => { throw new Error('database unreachable'); };
  resetCaptured();
  res = fakeRes();
  let handlerThrew = false;
  try {
    await errorHandler(tagged403(), denyReq2, res, () => {});
  } catch {
    handlerThrew = true;
  }
  AuditLog.create = realCreate;

  check('the error handler does not throw when the audit write fails', handlerThrew === false);
  check('the 403 status still reaches the caller', res.sent.status === 403, String(res.sent.status));
  check('the 403 body is still correct',
    res.sent.body?.message === 'You may only view records for your own department.'
    && res.sent.body?.code === 'FORBIDDEN');
  check('no row was written', captured.length === 0, `${captured.length} rows`);

  /*
   * A SYNCHRONOUS throw from the write, which is a different mode from the
   * rejected promise above: `audit.record`'s try/catch covers an awaited
   * rejection, and a synchronous throw inside the same block is caught too,
   * but only one of the two is exercised by the test above.
   *
   * A first version of this test used a request whose `originalUrl` getter
   * threw. It failed — but on `errorHandler`'s own log payload, which reads
   * `req.originalUrl` directly and predates this change. Express cannot
   * produce such a request (originalUrl is a plain string property), so the
   * test was asserting robustness against an impossible input and reporting a
   * line I had not touched. Checked and dismissed rather than dropped in
   * silence.
   */
  AuditLog.create = () => { throw new Error('synchronous failure'); };
  resetCaptured();
  res = fakeRes();
  handlerThrew = false;
  try {
    await errorHandler(tagged403(), denyReq2, res, () => {});
  } catch {
    handlerThrew = true;
  }
  AuditLog.create = realCreate;

  check('a synchronous write failure does not throw either', handlerThrew === false);
  check('and the 403 still goes out', res.sent.status === 403, String(res.sent.status));
  check('and still writes no row', captured.length === 0, `${captured.length} rows`);

  // An untagged 403 must still get a correct response and no row.
  resetCaptured();
  res = fakeRes();
  await errorHandler(ApiError.forbidden('You cannot change your own role.'), denyReq2, res, () => {});
  check('an untagged 403 returns 403', res.sent.status === 403);
  check('an untagged 403 writes no row', captured.length === 0, `${captured.length} rows`);

  // A 500 path still works, and writes nothing.
  resetCaptured();
  res = fakeRes();
  await errorHandler(new Error('boom'), denyReq2, res, () => {});
  check('an unexpected error still returns 500', res.sent.status === 500, String(res.sent.status));
  check('and writes no denial row', captured.length === 0, `${captured.length} rows`);
}

/* ---- 3g. The boot self-check: the one loud assertion ---- */
{
  const { runAuditSelfCheck, getAuditSelfCheckState, resetAuditSelfCheckState } = selfCheck;

  resetAuditSelfCheckState();
  check('before running, the state is unknown', getAuditSelfCheckState().status === 'unknown');

  // ---- happy path
  resetCaptured();
  let result = await runAuditSelfCheck();
  check('a healthy trail passes', result.status === 'ok', `${result.status}: ${result.detail}`);
  check('exactly ONE row per run', captured.length === 1, `${captured.length} rows`);
  check('the row is identifiable by action',
    captured[0].persisted.action === 'audit.self_check');
  check('the row carries the boot id', captured[0].persisted.entityId === result.bootId);
  check('the row is attributed to System, not a user',
    captured[0].persisted.actorName === 'System', captured[0].persisted.actorName);
  check('the row has no IP, because nobody performed it',
    captured[0].persisted.ipAddress === '', JSON.stringify(captured[0].persisted.ipAddress));
  check('the state is readable by the health endpoint', getAuditSelfCheckState().status === 'ok');
  check('the boot id differs between runs', (await runAuditSelfCheck()).bootId !== result.bootId);

  // ---- the write silently fails (the case record() swallows)
  const realCreate = AuditLog.create;
  AuditLog.create = async () => { throw new Error('write refused'); };
  resetAuditSelfCheckState();
  result = await runAuditSelfCheck();
  AuditLog.create = realCreate;

  check('a swallowed write failure is DETECTED', result.status === 'failed', result.status);
  check('and the detail says the row could not be read back',
    /could not be read back/.test(result.detail), result.detail);
  check('the health state is failed', getAuditSelfCheckState().status === 'failed');

  {
    // Non-vacuity for the line above: prove `record()` itself reports success.
    AuditLog.create = async () => { throw new Error('write refused'); };
    let recordThrew = false;
    try { await audit.record(null, { action: 'x', module: 'Audit' }); } catch { recordThrew = true; }
    AuditLog.create = realCreate;
    check('REVERSE TEST: record() does not surface the failure itself',
      recordThrew === false,
      'record() throws, so the self-check is not what detects a swallowed failure');
  }

  // ---- the row persists but a field was dropped (the strict-mode class)
  const realFindOne = AuditLog.findOne;
  AuditLog.findOne = () => ({
    lean: async () => ({
      action: 'audit.self_check', module: 'Audit', entityType: 'AuditLog',
      entityId: 'whatever', description: 'd', severity: 'info', status: 'Success',
      // `page` dropped by strict mode — the exact shape of all four historical
      // bugs in this codebase.
      actorName: 'System',
    }),
  });
  resetAuditSelfCheckState();
  result = await runAuditSelfCheck();

  check('a field dropped by strict mode is DETECTED', result.status === 'failed', result.status);
  check('and the detail names the field', /page/.test(result.detail), result.detail);
  check('and points at the schema',
    /strict mode|auditLog\.model/.test(result.detail), result.detail);

  // ---- a field that round-trips to the WRONG value
  AuditLog.findOne = () => ({
    lean: async () => ({
      action: 'audit.self_check', module: 'Audit', entityType: 'AuditLog',
      entityId: 'whatever', description: 'd',
      severity: 'critical',            // wrote 'info'
      status: 'Success', page: '/audit-logs', actorName: 'System',
    }),
  });
  resetAuditSelfCheckState();
  result = await runAuditSelfCheck();
  check('a value that changed in transit is DETECTED', result.status === 'failed', result.status);
  check('and the detail shows wrote-versus-read',
    /wrote "info", read "critical"/.test(result.detail), result.detail);

  AuditLog.findOne = realFindOne;

  // ---- an unexpected error anywhere in the check
  AuditLog.findOne = () => { throw new Error('index missing'); };
  resetAuditSelfCheckState();
  result = await runAuditSelfCheck();
  AuditLog.findOne = realFindOne;
  check('an error inside the check is caught, not thrown', result.status === 'failed');
  check('and the message is carried', /index missing/.test(result.detail), result.detail);

  // ---- back to healthy, so the suite leaves clean state
  resetAuditSelfCheckState();
  result = await runAuditSelfCheck();
  check('the check recovers once the trail works again', result.status === 'ok', result.detail);
}

/* ---- 4. record() never throws, even on a failing write ---- */
const realCreate = AuditLog.create;
AuditLog.create = async () => { throw new Error('database unreachable'); };
let threw = false;
try {
  await audit.record(makeReq(), { action: 'x', module: 'y' });
} catch { threw = true; }
AuditLog.create = realCreate;
check('a failed audit write does not break the business operation', threw === false);

/* ---- 5. The write-once hooks, as the model registered them ---- */
const hooks = AuditLog.schema.hooks;
const names = hooks.map((h) => h.name);
for (const op of ['save', 'updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany']) {
  check(`a pre('${op}') hook is registered on the real schema`, names.includes(op));
}
for (const op of ['updateOne', 'deleteOne']) {
  const h = hooks.find((x) => x.name === op);
  check(`pre('${op}') covers document and query middleware`, !!h?.scope && h.scope.document === true && h.scope.query === true, JSON.stringify(h?.scope));
}
for (const op of ['updateOne', 'deleteMany', 'findOneAndUpdate']) {
  const h = hooks.find((x) => x.name === op);
  let err;
  h.fn((e) => { err = e; });
  check(`the ${op} hook refuses`, err instanceof Error, err?.message);
}
{
  const save = hooks.find((x) => x.name === 'save');
  let insertErr = 'not called';
  save.fn.call({ isNew: true }, (e) => { insertErr = e; });
  check('the save hook allows the insert', insertErr === undefined);
  let resaveErr;
  save.fn.call({ isNew: false }, (e) => { resaveErr = e; });
  check('the save hook refuses a re-save', resaveErr instanceof Error);
}


/* ================================================================== *
 * The CSV renderer, executed
 *
 * `tests/verify-audit.mjs` asserts the export CALLS toCsv. This runs it. A CSV
 * writer whose quoting has only ever been read is one whose quoting is
 * untested — and this one carries attacker-supplied text by design, because a
 * failed sign-in records the email address that was typed.
 * ================================================================== */
console.log('\nCSV renderer');

const { toCsv, csvCell, renderChanges, describeFilter } = await import('../src/modules/audit/auditCsv.js');
const vocab = await import('../src/config/auditVocabulary.js');
const { WITHHELD } = await import('../src/utils/auditRedaction.js');

/** Split one CSV line into fields, honouring RFC 4180 quoting. */
function splitCsvLine(line) {
  const out = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { out.push(field); field = ''; }
    else field += ch;
  }
  out.push(field);
  return out;
}

const SAMPLE_ROW = {
  _id: 'aa11bb22cc33dd44ee55ff66',
  createdAt: new Date('2026-09-12T09:14:22.000Z'),
  actorName: 'Priya "PK" Kulkarni',
  actorRole: 'HR Admin',
  actorEmployeeId: 'EMP0042',
  action: 'employee.update',
  module: 'Employees',
  page: 'Employee Directory',
  status: 'Success',
  severity: 'warning',
  failureReason: '',
  entityType: 'Employee',
  entityId: 'EMP0101',
  ipAddress: '49.36.180.22',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  description: 'Updated designation, department\nand salary band',
  changes: {
    designation: { from: 'Analyst', to: 'Senior Analyst' },
    baseSalary: WITHHELD.sensitive,
    profilePhoto: WITHHELD.binary,
  },
};

const CSV = toCsv([SAMPLE_ROW]);
const CSV_LINES = CSV.replace(/^\uFEFF/, '').split('\r\n');
const CSV_HEADERS = splitCsvLine(CSV_LINES[0]);
const CSV_FIELDS = splitCsvLine(CSV_LINES.slice(1).join('\r\n'));

/*
 * Never index the field array directly. A mutation that drops a column leaves
 * CSV_FIELDS short, and a bare index then throws — which aborts the run and
 * hides every check after it, reporting a crash where the suite should report
 * a clean failure.
 */
function field(name, fields = CSV_FIELDS) {
  const at = CSV_HEADERS.indexOf(name);
  if (at === -1) return `(no "${name}" column)`;
  return fields[at] ?? '(no value under that column)';
}

check('the file starts with a UTF-8 BOM', CSV.startsWith('﻿'),
  `starts with ${JSON.stringify(CSV.slice(0, 3))}`);

check('rows are CRLF-separated', CSV_LINES.length === 2 && CSV.includes('\r\n'),
  `${CSV_LINES.length} line(s) after splitting on CRLF`);

check('every header has exactly one field beneath it',
  CSV_HEADERS.length > 0 && CSV_HEADERS.length === CSV_FIELDS.length,
  `${CSV_HEADERS.length} headers vs ${CSV_FIELDS.length} fields`);

check('an embedded newline stays inside one field',
  CSV_FIELDS.includes('Updated designation, department\nand salary band'),
  JSON.stringify(field('Description')));

check('an embedded quote survives a round trip',
  CSV_FIELDS.includes('Priya "PK" Kulkarni'),
  JSON.stringify(field('Actor')));

{
  /*
   * The formula-injection trigger set is READ FROM THE SOURCE, not typed here.
   * A character added to the guard and not to this list would otherwise leave
   * the test passing on the old set.
   */
  const src = fsSync.readFileSync('src/modules/audit/auditCsv.js', 'utf8');
  const m = /\/\^\[([^\]]+)\]\/\.test\(text\)/.exec(src);
  const triggers = m
    ? m[1].replace(/\\t/g, '\t').replace(/\\r/g, '\r').replace(/\\-/g, '-').split('')
    : [];
  check('the injection trigger set was read from the guard', triggers.length >= 5,
    `parsed ${triggers.length} trigger character(s) from the source`);

  const unguarded = triggers.filter((ch) => !csvCell(`${ch}cmd|' /C calc'!A0`).startsWith('"\''));
  check('every trigger character is neutralised', unguarded.length === 0,
    `unguarded: ${unguarded.map((c) => JSON.stringify(c)).join(', ')}`);

  // Non-vacuity: the guard must not be prefixing everything.
  check('an ordinary value is not prefixed', csvCell('Senior Analyst') === '"Senior Analyst"',
    csvCell('Senior Analyst'));
}

{
  /*
   * Defence in depth at the LAST layer before the file leaves the system.
   *
   * Redaction happens in `redactChanges`, and is tested above. This asserts
   * the renderer would not print a value even if a malformed entry carried
   * one — a row written by an older build, or by a path that set `changed`
   * without dropping the numbers. The withheld branch is checked first, so
   * `from`/`to` on the same object are never read.
   */
  const leaky = toCsv([{
    ...SAMPLE_ROW,
    changes: { baseSalary: { changed: true, withheld: 'sensitive', from: 500000, to: 900000 } },
  }]);
  check('a withheld entry carrying stray values still prints none of them',
    !leaky.includes('500000') && !leaky.includes('900000')
      && leaky.includes(vocab.WITHHELD_LABELS.sensitive),
    field('Changes', splitCsvLine(leaky.replace(/^\ufeff/, '').split('\r\n')[1])));
}

{
  const changesCell = field('Changes') || '';
  // Non-vacuity first: a recorded change DOES appear, so the absence of the
  // withheld value below is redaction rather than a broken renderer.
  check('a recorded change appears in full',
    changesCell.includes('designation: Analyst → Senior Analyst'), changesCell);
  check('the two withheld reasons read differently in the CSV',
    changesCell.includes(vocab.WITHHELD_LABELS.sensitive)
      && changesCell.includes(vocab.WITHHELD_LABELS.binary)
      && vocab.WITHHELD_LABELS.sensitive !== vocab.WITHHELD_LABELS.binary,
    changesCell);
  check('no cell renders as [object Object]', !CSV.includes('[object Object]'));
}

check('the CSV reads the stored status, not the severity',
  field('Outcome') === 'Success'
    && field('Severity') === 'Warning',
  `outcome=${field('Outcome')} severity=${field('Severity')}`);

{
  const odd = toCsv([{ ...SAMPLE_ROW, status: 'Pending', severity: 'catastrophic' }]);
  const f = splitCsvLine(odd.replace(/^\uFEFF/, '').split('\r\n')[1]);
  // An outcome the renderer cannot interpret must not read as a success.
  check('an unrecognised status exports as Failure, not blank',
    field('Outcome', f) === 'Failure', field('Outcome', f));
  check('an unrecognised severity exports as Info',
    field('Severity', f) === 'Info', field('Severity', f));
}

check('the user agent is parsed when the row has no derived fields',
  field('Browser').toLowerCase().includes('chrome'),
  field('Browser'));

check('an empty export still writes its header row',
  toCsv([]).replace(/^\uFEFF/, '').split('\r\n').length === 1,
  JSON.stringify(toCsv([])));

/* ------------------------------------------------------------------ *
 * changeLine — the one renderer both sides mirror
 * ------------------------------------------------------------------ */
console.log('\nChange rendering');

check('a withheld sensitive value renders as its reason',
  vocab.changeLine('baseSalary', WITHHELD.sensitive) === `baseSalary: ${vocab.WITHHELD_LABELS.sensitive}`,
  vocab.changeLine('baseSalary', WITHHELD.sensitive));

check('a withheld image renders as a different reason',
  vocab.changeLine('photo', WITHHELD.binary) !== vocab.changeLine('photo', WITHHELD.sensitive),
  vocab.changeLine('photo', WITHHELD.binary));

check('an unknown withheld reason falls back without naming a value',
  vocab.changeLine('x', { changed: true, withheld: 'quantum' }) === `x: ${vocab.WITHHELD_FALLBACK}`,
  vocab.changeLine('x', { changed: true, withheld: 'quantum' }));

check('a third shape is reported, not coerced',
  vocab.changeLine('x', { surprise: 1 }) === 'x: (unrecognised change shape)'
    && !vocab.changeLine('x', { surprise: 1 }).includes('[object Object]'),
  vocab.changeLine('x', { surprise: 1 }));

check('a change to empty renders as (empty), not blank',
  vocab.changeLine('nickname', { from: 'Pri', to: '' }) === 'nickname: Pri → (empty)',
  vocab.changeLine('nickname', { from: 'Pri', to: '' }));

check('a change from absent renders as (empty)',
  vocab.changeLine('manager', { to: 'EMP0002' }) === 'manager: (empty) → EMP0002',
  vocab.changeLine('manager', { to: 'EMP0002' }));

check('an array change is readable',
  vocab.changeLine('skills', { from: [], to: ['Payroll', 'GST'] }) === 'skills: (none) → Payroll, GST',
  vocab.changeLine('skills', { from: [], to: ['Payroll', 'GST'] }));

check('renderChanges tolerates a missing changes field',
  renderChanges(undefined) === '' && renderChanges(null) === '' && renderChanges('nope') === '');

check('describeFilter says so when there is no filter',
  describeFilter({}) === ' with no filter', describeFilter({}));

check('describeFilter names each applied filter',
  describeFilter({ module: 'Payroll', status: 'Failure' }).includes('Payroll')
    && describeFilter({ module: 'Payroll', status: 'Failure' }).includes('Failure'),
  describeFilter({ module: 'Payroll', status: 'Failure' }));

check('describeFilter does not echo the search text into the audit row',
  !describeFilter({ search: 'priya@example.com' }).includes('priya@example.com'),
  describeFilter({ search: 'priya@example.com' }));

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
