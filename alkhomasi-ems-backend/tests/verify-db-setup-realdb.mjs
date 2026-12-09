/**
 * The database commands, through their CLIs, on a real replica set
 * (`npm run test:db`): db:setup on an empty database (every index exactly as
 * declared, the unique constraints refusing, the production guard, the admin
 * from the environment), a re-run that changes nothing, duplicate keys that
 * block an index and are named, obsolete indexes only dropped on request,
 * db:seed:demo and its refusals, db:reset, db:migrate, and the employee-code
 * counter on the set-up database (the 10000 boundary, concurrent creates).
 *
 * Uses its own `<REALDB_DB_PREFIX|ems_it>_setup` database and drops it.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { realDbUri } from './helpers/realdb.mjs';

const URI = realDbUri('setup');
if (!URI) {
  console.log('SKIP  verify-db-setup-realdb: MONGODB_URI is not set (needs a MongoDB replica set).');
  process.exit(0);
}
process.env.MONGODB_URI_TEST = URI;
if (!process.env.REDIS_KEY_PREFIX) process.env.REDIS_KEY_PREFIX = 'ems_it:';

const mongoose = (await import('mongoose')).default;
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
await import('../src/models/index.js');
const { verifyDeclaredIndexes } = await import('../src/db/indexes.js');
const { DEFAULT_ROLE_PERMISSIONS, ALL_ROLES, ROLES, PERMISSIONS } = await import('../src/config/permissions.js');

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok === true) { passed += 1; console.log(`  PASS  ${name}`); return; }
  failed += 1; failures.push(`${name} — ${typeof ok === 'string' ? ok : detail}`);
  console.log(`  FAIL  ${name}\n        ${typeof ok === 'string' ? ok : detail}`);
}
const section = (t) => console.log(`\n=== ${t} ===`);
// eslint-disable-next-line no-control-regex
const plain = (text) => String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
const tail = (out, n = 12) => out.split('\n').slice(-n).join('\n');

const ADMIN = { SETUP_ADMIN_EMAIL: 'owner@alkhomasi.example', SETUP_ADMIN_NAME: 'Asha Owner', SETUP_ADMIN_PASSWORD: 'Setup#Passw0rd-2026' };
const TEST_ENV = { ...process.env, NODE_ENV: 'test', MONGODB_URI_TEST: URI };
for (const k of Object.keys(ADMIN)) delete TEST_ENV[k];
const secret = () => crypto.randomBytes(36).toString('base64');
const PROD_ENV = {
  ...process.env,
  NODE_ENV: 'production',
  MONGODB_URI: URI,
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379/1',
  REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX,
  JWT_ACCESS_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
  JWT_RESET_SECRET: secret(),
};
delete PROD_ENV.MONGODB_URI_TEST;

function cli(args, env = TEST_ENV) {
  const r = spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 300_000 });
  return { status: r.status, out: plain(`${r.stdout}${r.stderr}`) };
}
const setupCli = (extra = [], env = TEST_ENV) => cli(['scripts/db-setup.mjs', ...extra], env);
const dbName = new URL(URI.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1);

await mongoose.connect(URI, { autoIndex: false, autoCreate: false });
const db = mongoose.connection.db;
const col = (name) => db.collection(name);
await db.dropDatabase();

const fingerprint = async () => {
  const parts = [];
  for (const name of ['roles', 'systemsettings', 'users', 'migrationstates']) {
    const rows = await col(name).find({}, { projection: { updatedAt: 0, appliedAt: 0, 'details.firstRunAt': 0 } }).sort({ _id: 1 }).toArray();
    parts.push(JSON.stringify(rows.map((r) => { const { details, ...rest } = r; return { ...rest, details: details ? { ...details, runs: undefined } : details }; })));
  }
  for (const c of await db.listCollections().toArray()) parts.push(JSON.stringify((await col(c.name).indexes()).map((ix) => ix.name).sort()));
  return parts.join('|');
};

try {
  /* ------------------------------------------------------------------ */
  section('Refusals that write nothing');
  let r = setupCli();
  check('without SETUP_ADMIN_* db:setup refuses (exit 2), naming the variables', r.status === 2 && /SETUP_ADMIN_EMAIL/.test(r.out) && /SETUP_ADMIN_PASSWORD/.test(r.out), tail(r.out));
  check('…and writes nothing', (await db.listCollections().toArray()).length === 0, (await db.listCollections().toArray()).map((c) => c.name).join(','));
  r = setupCli([], { ...TEST_ENV, ...ADMIN, SETUP_ADMIN_PASSWORD: 'alllowercase1' });
  check('a password that fails the policy is refused without echoing it', r.status === 2 && /password policy/.test(r.out) && !r.out.includes('alllowercase1'), tail(r.out));
  r = setupCli([], { ...PROD_ENV, ...ADMIN });
  check('NODE_ENV=production without --confirm-production is refused', r.status !== 0 && /--confirm-production/.test(r.out), tail(r.out));
  check('…and writes nothing', (await db.listCollections().toArray()).length === 0);

  /* ------------------------------------------------------------------ */
  section('db:setup on an empty database (production, confirmed)');
  r = setupCli(['--confirm-production'], { ...PROD_ENV, ...ADMIN });
  check('db:setup completes', r.status === 0, tail(r.out, 30));
  check('it names the target database before acting, with credentials redacted', r.out.includes(`database: ${dbName}`) && /server:\s+mongodb:\/\//.test(r.out), tail(r.out, 40));
  check('it never prints the admin password', !r.out.includes(ADMIN.SETUP_ADMIN_PASSWORD));
  check('every invariant ran and passed against the real database', /\d+ passed, 0 failed, 0 not verified/.test(r.out), tail(r.out, 30));
  const { declared, problems } = await verifyDeclaredIndexes();
  check('every declared index exists exactly as declared', problems.length === 0 && declared > 40, problems.join('; '));
  const roles = Object.fromEntries((await col('roles').find({}).toArray()).map((x) => [x.name, [...x.permissions].sort()]));
  check('every system role holds exactly its default permissions', ALL_ROLES.every((n) => JSON.stringify(roles[n]) === JSON.stringify([...DEFAULT_ROLE_PERMISSIONS[n]].sort())));
  check('HR Executive has no F&F permission; Department Manager has no performance.view',
    !roles[ROLES.HR_EXECUTIVE].some((p) => p.startsWith('fnf.')) && !roles[ROLES.DEPARTMENT_MANAGER].includes(PERMISSIONS.PERFORMANCE_VIEW));
  const settings = await col('systemsettings').findOne({ key: 'SYSTEM' });
  check('settings: calendar leave year, carry-forward unset, monthly pay, one OT multiplier, AK prefixes, PF unset',
    settings.leaveRules.fiscalYearStart === 'January' && settings.leaveRules.carryForwardFromYear === null
    && settings.payrollRules.payFrequency === 'Monthly' && !('overtimeRateMultiplier' in settings.attendanceRules)
    && settings.invoicing.invoicePrefix === 'AK' && settings.invoicing.creditNotePrefix === 'AK/CN' && settings.payrollRules.pfContributionBasis === '');
  check('GST is unsigned', (await col('gstsignoffs').countDocuments({})) === 0);
  const admin = await col('users').findOne({ email: ADMIN.SETUP_ADMIN_EMAIL });
  check('the Super Admin exists, hashed, and must change the password', admin?.role === ROLES.SUPER_ADMIN && admin.mustChangePassword === true && /^\$2[aby]\$/.test(admin.password));

  // The constraints the services rely on actually refuse.
  const emp = new mongoose.Types.ObjectId();
  await col('attendancerecords').insertOne({ employee: emp, date: '2026-10-01', status: 'Present' });
  let refused = false;
  try { await col('attendancerecords').insertOne({ employee: emp, date: '2026-10-01', status: 'Present' }); } catch (e) { refused = e.code === 11000; }
  check('the (employee, date) attendance index refuses a duplicate', refused);
  await col('payrollruns').insertOne({ cycleKey: '2026-10', operation: 'generate', status: 'running' });
  refused = false;
  try { await col('payrollruns').insertOne({ cycleKey: '2026-10', operation: 'generate', status: 'running' }); } catch (e) { refused = e.code === 11000; }
  let second = true;
  await col('payrollruns').updateMany({}, { $set: { status: 'completed' } });
  try { await col('payrollruns').insertOne({ cycleKey: '2026-10', operation: 'generate', status: 'running' }); } catch { second = false; }
  check('PayrollRun refuses a second running claim but allows a later run', refused && second);
  await col('payrollruns').deleteMany({});
  await col('attendancerecords').deleteMany({});

  /* ------------------------------------------------------------------ */
  section('Idempotent re-run');
  const before = await fingerprint();
  r = setupCli(['--confirm-production'], PROD_ENV);
  check('a re-run (no SETUP_ADMIN_* needed) succeeds and reports nothing to change', r.status === 0 && /Nothing to change/.test(r.out) && /found owner@alkhomasi\.example/.test(r.out), tail(r.out, 20));
  check('…and changes nothing', (await fingerprint()) === before);
  await col('roles').updateOne({ name: ROLES.HR_ADMIN }, { $pull: { permissions: PERMISSIONS.REPORTS_VIEW } });
  r = setupCli(['--confirm-production'], PROD_ENV);
  check('a permission an administrator revoked stays revoked', r.status === 0 && !(await col('roles').findOne({ name: ROLES.HR_ADMIN })).permissions.includes(PERMISSIONS.REPORTS_VIEW));
  await col('roles').updateOne({ name: ROLES.HR_ADMIN }, { $addToSet: { permissions: PERMISSIONS.REPORTS_VIEW } });

  /* ------------------------------------------------------------------ */
  section('Duplicate keys and obsolete indexes');
  await col('attendancerecords').dropIndex('employee_1_date_1');
  const dupA = await col('attendancerecords').insertOne({ employee: emp, date: '2026-10-02', status: 'Present' });
  const dupB = await col('attendancerecords').insertOne({ employee: emp, date: '2026-10-02', status: 'Absent' });
  r = setupCli(['--confirm-production'], PROD_ENV);
  check('a unique index blocked by duplicates fails the command and names the rows',
    r.status === 1 && /AttendanceRecord \{employee:1\|date:1\}/.test(r.out) && r.out.includes(String(dupA.insertedId)) && r.out.includes(String(dupB.insertedId)), tail(r.out, 20));
  check('…without building it', !(await col('attendancerecords').indexes()).some((ix) => ix.name === 'employee_1_date_1'));
  await col('attendancerecords').deleteOne({ _id: dupB.insertedId });
  await col('employees').createIndex({ firstName: 1 }, { name: 'legacy_first_name' });
  r = setupCli(['--confirm-production'], PROD_ENV);
  check('once resolved, a re-run builds the index', r.status === 0 && (await col('attendancerecords').indexes()).some((ix) => ix.name === 'employee_1_date_1' && ix.unique), tail(r.out, 20));
  check('an undeclared index is reported and kept', /legacy_first_name/.test(r.out) && (await col('employees').indexes()).some((ix) => ix.name === 'legacy_first_name'), tail(r.out, 20));
  r = setupCli(['--confirm-production', '--drop-obsolete'], PROD_ENV);
  check('--drop-obsolete drops it', r.status === 0 && !(await col('employees').indexes()).some((ix) => ix.name === 'legacy_first_name'), tail(r.out, 20));
  await col('attendancerecords').deleteMany({});

  /* ------------------------------------------------------------------ */
  section('db:migrate');
  r = cli(['scripts/db-migrate.mjs', '--status'], PROD_ENV);
  check('db:migrate:status refuses production without --confirm-production', r.status !== 0 && /--confirm-production/.test(r.out));
  r = cli(['scripts/db-migrate.mjs', '--status', '--confirm-production'], PROD_ENV);
  check('db:migrate:status runs and shows nothing pending', r.status === 0 && /0 pending/.test(r.out), tail(r.out));
  r = cli(['scripts/db-migrate.mjs', '--apply', '--confirm-production'], PROD_ENV);
  check('db:migrate --apply with nothing pending exits 0', r.status === 0 && /Nothing pending/.test(r.out), tail(r.out));
  {
    const { runMigrations } = await import('../src/db/migrator.js');
    // Inside the package, so the migration resolves mongoose like a real one.
    const tmp = fs.mkdtempSync(path.resolve('tests/.tmp-migrations-'));
    fs.writeFileSync(path.join(tmp, '001-rename-probe-status.mjs'), `import mongoose from 'mongoose';
export const description = 'Rename probe status Dormant to Inactive.';
export async function up({ dryRun }) {
  const c = mongoose.connection.db.collection('runnerprobes');
  const n = await c.countDocuments({ status: 'Dormant' });
  if (!dryRun) await c.updateMany({ status: 'Dormant' }, { $set: { status: 'Inactive' } });
  return { changed: n, summary: n + ' row(s) renamed' };
}
`);
    await col('runnerprobes').insertMany([{ name: 'A', status: 'Dormant' }, { name: 'B', status: 'Active' }]);
    const dry = await runMigrations({ dir: tmp });
    const afterDry = await col('runnerprobes').countDocuments({ status: 'Dormant' });
    const applied = await runMigrations({ dir: tmp, apply: true });
    const rec = await col('migrationstates').findOne({ migrationId: '001-rename-probe-status' });
    const again = await runMigrations({ dir: tmp, apply: true });
    check('on a real database the runner dry-runs, applies, records and then skips',
      dry[0]?.changed === 1 && afterDry === 1 && applied[0]?.outcome === 'applied' && (await col('runnerprobes').countDocuments({ status: 'Inactive' })) === 1
      && rec?.mode === 'applied' && rec.rowsAffected === 1 && again.length === 0, JSON.stringify({ dry, applied, rec }));
    await col('runnerprobes').deleteMany({});
    await col('migrationstates').deleteOne({ migrationId: '001-rename-probe-status' });
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  /* ------------------------------------------------------------------ */
  section('db:seed:demo and db:reset');
  r = cli(['src/seed/seed.js'], { ...PROD_ENV, SEED_DEFAULT_PASSWORD: 'Password@123', ALLOW_PRODUCTION_SEED: 'true' });
  check('the demo seed refuses production, even with ALLOW_PRODUCTION_SEED', r.status === 1 && /production/i.test(r.out) && (await col('employees').countDocuments({})) === 0, tail(r.out));
  // The admin has signed in once: that session records a real (local) address.
  await col('sessions').insertOne({ user: admin._id, ipAddress: '127.0.0.1', userAgent: 'probe', createdAt: new Date() });
  r = cli(['src/seed/seed.js']);
  check('db:seed:demo loads onto the set-up database (after the admin has signed in)', r.status === 0 && (await col('employees').countDocuments({})) > 40, tail(r.out, 20));
  check('…naming the target first', r.out.includes(`database: ${dbName}`));
  check('…keeping the setup admin', (await col('users').countDocuments({ email: ADMIN.SETUP_ADMIN_EMAIL })) === 1);
  const employees = await col('employees').countDocuments({});
  r = cli(['src/seed/seed.js']);
  check('a second db:seed:demo refuses a database that holds data, writing nothing', r.status === 1 && /already holds data/.test(r.out) && (await col('employees').countDocuments({})) === employees, tail(r.out));
  r = cli(['src/seed/seed.js', '--reset'], { ...TEST_ENV, ...ADMIN });
  check('db:reset drops, sets up and reloads', r.status === 0 && /ABOUT TO DROP/.test(r.out) && r.out.includes(`database: ${dbName}`)
    && (await col('employees').countDocuments({})) === employees && (await col('users').countDocuments({ email: ADMIN.SETUP_ADMIN_EMAIL })) === 1, tail(r.out, 20));
  check('…with every setup invariant verified against the real database', /\d+ passed, 0 failed, 0 not verified/.test(r.out));
  check('…and the demo invariants passing', /db:seed:demo|Demo data loaded/.test(r.out) && !/FAIL/.test(r.out), tail(r.out, 30));

  /* ------------------------------------------------------------------ */
  section('Employee codes on the set-up database');
  const { connectDatabase } = await import('../src/config/database.js');
  await mongoose.disconnect();
  await connectDatabase({ autoIndex: false, autoCreate: false });
  const { Counter } = await import('../src/models/counter.model.js');
  const { Department } = await import('../src/models/department.model.js');
  const employeeService = await import('../src/modules/employees/employee.service.js');
  const dept = await Department.findOne({});
  const hire = (first, last) => employeeService.create({
    firstName: first, lastName: last, email: `${first}.${last}@company.com`.toLowerCase(),
    departmentId: String(dept._id), designation: 'Software Engineer', employmentType: 'Full-Time', joinDate: '2026-01-01',
  }, 'Test');
  check('String sorting really does rank EMP-9999 above EMP-10000', ['EMP-9999', 'EMP-10000'].sort().reverse()[0] === 'EMP-9999');
  await Counter.findOneAndUpdate({ prefix: 'EMP' }, { $set: { seq: 9999 } }, { upsert: true });
  const created = [];
  for (let i = 0; i < 3; i += 1) created.push((await hire('Boundary', `Case${i}`)).employeeCode);
  check('codes cross the 10000 boundary cleanly', JSON.stringify(created) === JSON.stringify(['EMP-10000', 'EMP-10001', 'EMP-10002']), JSON.stringify(created));
  await Counter.findOneAndUpdate({ prefix: 'EMP' }, { $set: { seq: 20000 } });
  const concurrent = (await Promise.all(Array.from({ length: 25 }, (_, i) => hire('Concurrent', `Hire${i}`)))).map((e) => e.employeeCode);
  check('25 concurrent creates produce 25 distinct codes', new Set(concurrent).size === 25, `${new Set(concurrent).size} distinct`);
  const { normaliseLeaveType } = await import('../src/engines/leave.engine.js');
  const leaveRules = (await mongoose.connection.db.collection('systemsettings').findOne({ key: 'SYSTEM' })).leaveRules;
  check('leave types resolve by exact code or name only, never a substring',
    normaliseLeaveType('EL', leaveRules)?.code === 'EL' && normaliseLeaveType('el', leaveRules)?.code === 'EL'
    && normaliseLeaveType('Earned / Privilege Leave', leaveRules)?.code === 'EL' && normaliseLeaveType('Medical', leaveRules) === null);
} finally {
  if (mongoose.connection.readyState === 1) await mongoose.connection.db.dropDatabase().catch(() => {});
  await mongoose.disconnect().catch(() => {});
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
process.exit(failed ? 1 : 0);
