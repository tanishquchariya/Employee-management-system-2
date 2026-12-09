/**
 * The database commands on the in-memory store: db:setup (roles, settings, the
 * first Super Admin, idempotency and exactly what a re-run may change), the
 * guards every command shares, the migration runner, and the demo seed's
 * refusals. Indexes cannot be introspected here; `verify-db-setup-realdb`
 * (`npm run test:db`) proves them, and the CLIs, on a real replica set.
 *
 * The role and settings assertions below are the end state migrations 001–025
 * converged on before they were retired; db:setup must produce it directly.
 *
 *   NODE_ENV=test node tests/verify-db-commands.mjs
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../src/models/index.js';
import { installMemoryDatabase, reset } from './helpers/memory-db.mjs';

installMemoryDatabase();

const mongoose = (await import('mongoose')).default;
const { Role, User, SystemSettings, MigrationState, AuditLog, GstSignOff, Employee } = await import('../src/models/index.js');
const { ROLES, PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ALL_ROLES } = await import('../src/config/permissions.js');
const setup = await import('../src/db/setup.js');
const guards = await import('../src/db/guards.js');
const migrator = await import('../src/db/migrator.js');
const seed = await import('../src/seed/seed.js');

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    const result = await fn();
    if (result === true) { passed += 1; console.log(`  ok   ${name}`); } else { failures.push(`${name} — ${result}`); console.log(`  FAIL ${name} — ${result}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}
const section = (t) => console.log(`\n${t}`);
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (f) => strip(fs.readFileSync(path.resolve(f), 'utf8'));

const ADMIN = { SETUP_ADMIN_EMAIL: 'Owner@AlKhomasi.example', SETUP_ADMIN_NAME: 'Asha Owner', SETUP_ADMIN_PASSWORD: 'Str0ng!Passphrase' };
const rolesNow = async () => Object.fromEntries((await Role.find({}).lean()).map((r) => [r.name, [...r.permissions].sort()]));

/* ================================================================== */
section('Guards');

await check('credentials and secret query parameters are redacted', () => {
  const out = guards.redactMongoUri('mongodb+srv://app:hunter2@cluster0.example.net/ems?retryWrites=true&authMechanismProperties=TOKEN:abc&apiKey=xyz');
  if (/hunter2|app:|abc|xyz/.test(out)) return out;
  return /cluster0\.example\.net\/ems/.test(out) && /retryWrites=true/.test(out) || out;
});
await check('production without --confirm-production is refused; with it, allowed', () => {
  let refused = false;
  try { guards.assertProductionConfirmed('db:setup', { argv: [], env: { NODE_ENV: ' production ' } }); } catch (e) { refused = e instanceof guards.ProductionRefused && /--confirm-production/.test(e.message); }
  let allowed = true;
  try { guards.assertProductionConfirmed('db:setup', { argv: ['--confirm-production'], env: { NODE_ENV: 'production' } }); } catch { allowed = false; }
  return (refused && allowed) || `refused=${refused} allowed=${allowed}`;
});
await check('every database command checks the production guard before connecting', () => {
  const problems = [];
  for (const f of ['scripts/db-setup.mjs', 'scripts/db-migrate.mjs', 'scripts/gst-sign-off.mjs']) {
    const src = read(f);
    const guard = src.indexOf('assertProductionConfirmed(');
    const connect = src.indexOf('connectDatabase(', src.indexOf('async function'));
    if (guard === -1 || connect === -1 || guard > connect) problems.push(f);
  }
  return problems.length === 0 || `guard missing or after connect in ${problems.join(', ')}`;
});
await check('every command names its target before acting', () => {
  const missing = ['scripts/db-setup.mjs', 'scripts/db-migrate.mjs', 'src/seed/seed.js'].filter((f) => !/announceTarget\(/.test(read(f)));
  return missing.length === 0 || missing.join(', ');
});
await check('the demo seed refuses production with no override', () => {
  const r = seed.seedRefusals({ uri: 'mongodb://127.0.0.1/x', isProduction: true, password: 'x', vars: { ALLOW_PRODUCTION_SEED: 'true' } });
  return r.some((p) => /production/i.test(p)) || JSON.stringify(r);
});

/* ================================================================== */
section('db:setup refuses before writing anything');

await check('no Super Admin and no SETUP_ADMIN_* refuses, naming each variable, and writes nothing', async () => {
  try { await setup.setupDatabase({ vars: {} }); return 'it ran'; } catch (e) {
    if (!(e instanceof setup.SetupRefused)) return `threw ${e.name}: ${e.message}`;
    const named = ['SETUP_ADMIN_EMAIL', 'SETUP_ADMIN_NAME', 'SETUP_ADMIN_PASSWORD'].every((v) => e.message.includes(v));
    const written = (await Role.countDocuments({})) + (await SystemSettings.countDocuments({})) + (await MigrationState.countDocuments({}));
    return (named && written === 0) || `named=${named} written=${written}`;
  }
});
await check('a password that fails the policy is refused, and the password is never echoed', async () => {
  const weak = 'weakpassword1';
  try { await setup.setupDatabase({ vars: { ...ADMIN, SETUP_ADMIN_PASSWORD: weak } }); return 'it ran'; } catch (e) {
    return (e instanceof setup.SetupRefused && /policy/.test(e.message) && !e.message.includes(weak) && (await Role.countDocuments({})) === 0) || e.message;
  }
});
await check('an invalid email is refused', async () => {
  try { await setup.setupDatabase({ vars: { ...ADMIN, SETUP_ADMIN_EMAIL: 'not-an-email' } }); return 'it ran'; } catch (e) {
    return (e instanceof setup.SetupRefused && /valid email/.test(e.message)) || e.message;
  }
});

/* ================================================================== */
section('db:setup on an empty database');

const first = await setup.setupDatabase({ vars: ADMIN });

await check('every system role is created with exactly its default permissions', async () => {
  const roles = await rolesNow();
  const wrong = ALL_ROLES.filter((r) => JSON.stringify(roles[r]) !== JSON.stringify([...DEFAULT_ROLE_PERMISSIONS[r]].sort()));
  return (wrong.length === 0 && Object.keys(roles).length === ALL_ROLES.length) || `differs: ${wrong.join(', ')}`;
});

/* The end state of the retired role migrations (001, 008, 009, 014, 016–019, 021). */
const holds = async (role, perm) => ((await Role.findOne({ name: role }).lean())?.permissions ?? []).includes(perm);
const R = ROLES;
const P = PERMISSIONS;
const MUST = [
  [[R.DEPARTMENT_MANAGER, R.TEAM_LEAD], P.EMPLOYEES_SCOPE_DEPT],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.HR_EXECUTIVE, R.PAYROLL_MANAGER], P.EMPLOYEES_VIEW_FULL],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.HR_EXECUTIVE, R.DEPARTMENT_MANAGER, R.PAYROLL_MANAGER, R.TEAM_LEAD], P.REPORTS_VIEW],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.PAYROLL_MANAGER], P.FNF_VIEW],
  [[R.SUPER_ADMIN, R.HR_ADMIN], P.FNF_PREPARE],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER], P.FNF_APPROVE],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.PAYROLL_MANAGER], P.CLIENTS_MANAGE],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.HR_EXECUTIVE, R.DEPARTMENT_MANAGER, R.TEAM_LEAD, R.EMPLOYEE], P.PROJECTS_VIEW_OWN],
  [[R.SUPER_ADMIN, R.HR_ADMIN, R.HR_EXECUTIVE, R.DEPARTMENT_MANAGER, R.PAYROLL_MANAGER, R.TEAM_LEAD, R.EMPLOYEE], P.TIMESHEETS_SUBMIT],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER, R.HR_ADMIN], P.INVOICES_VIEW],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER, R.PROJECT_MANAGER], P.INVOICES_DRAFT],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER], P.INVOICES_APPROVE],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER], P.CREDIT_NOTES_ISSUE],
  [[R.SUPER_ADMIN, R.PAYROLL_MANAGER], P.INVOICES_MANAGE_REMINDERS],
  [[R.DEPARTMENT_MANAGER], P.PERFORMANCE_MANAGE_DEPT],
];
const MUST_NOT = [
  [[R.HR_EXECUTIVE], P.FNF_VIEW], [[R.HR_EXECUTIVE], P.FNF_PREPARE], [[R.HR_EXECUTIVE], P.FNF_APPROVE],
  [[R.DEPARTMENT_MANAGER], P.PERFORMANCE_VIEW],
  [[R.EMPLOYEE, R.GUEST], P.INVOICES_VIEW_OWN], [[R.EMPLOYEE, R.GUEST], P.INVOICES_DRAFT],
  [[R.HR_ADMIN], P.INVOICES_DRAFT], [[R.PAYROLL_MANAGER], P.PROJECTS_MANAGE],
];
await check('the stored roles grant what the retired migrations granted', async () => {
  const missing = [];
  for (const [roles, perm] of MUST) for (const role of roles) if (!(await holds(role, perm))) missing.push(`${role} lacks ${perm}`);
  return missing.length === 0 || missing.join('; ');
});
await check('…and withhold what they revoked (HR Executive has no F&F; Department Manager has no performance.view)', async () => {
  const extra = [];
  for (const [roles, perm] of MUST_NOT) for (const role of roles) if (await holds(role, perm)) extra.push(`${role} holds ${perm}`);
  const dashboard = (await Role.find({}).lean()).flatMap((r) => r.permissions.filter((p) => p.startsWith('dashboard.')).map((p) => `${r.name}:${p}`));
  return (extra.length === 0 && dashboard.length === 0) || [...extra, ...dashboard].join('; ');
});
await check('the Project Manager role exists, as a system role', async () => {
  const pm = await Role.findOne({ name: R.PROJECT_MANAGER }).lean();
  return (pm?.isSystem === true && pm.permissions.includes(P.TIMESHEETS_APPROVE)) || JSON.stringify(pm);
});

await check('the settings document carries the final defaults', async () => {
  const s = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const problems = [];
  if (s.leaveRules.fiscalYearStart !== 'January') problems.push(`leave year starts ${s.leaveRules.fiscalYearStart}`);
  if (s.leaveRules.carryForwardFromYear !== null) problems.push(`carryForwardFromYear ${s.leaveRules.carryForwardFromYear}`);
  if (s.payrollRules.payFrequency !== 'Monthly') problems.push(`payFrequency ${s.payrollRules.payFrequency}`);
  if (s.payrollRules.pfContributionBasis !== '') problems.push(`pfContributionBasis "${s.payrollRules.pfContributionBasis}"`);
  if ('overtimeRateMultiplier' in (s.attendanceRules ?? {})) problems.push('a second (attendance) overtime multiplier is stored');
  if (s.invoicing.invoicePrefix !== 'AK' || s.invoicing.creditNotePrefix !== 'AK/CN') problems.push(`prefixes ${s.invoicing.invoicePrefix} ${s.invoicing.creditNotePrefix}`);
  if (s.invoicing.financeEmail !== '' || s.invoicing.lutArn !== '' || s.invoicing.bankAccountNumber !== '') problems.push('a finance value is pre-filled');
  if (s.updatedByName !== 'db:setup') problems.push(`updatedByName ${s.updatedByName}`);
  return problems.length === 0 || problems.join('; ');
});
await check('GST is not signed off', async () => (await GstSignOff.countDocuments({})) === 0 || 'a sign-off row exists');

await check('the first Super Admin is created from the environment, hashed, and must change the password', async () => {
  const u = await User.findOne({ email: 'owner@alkhomasi.example' }).select('+password').lean();
  if (!u) return 'not created';
  return (u.role === R.SUPER_ADMIN && u.name === 'Asha Owner' && u.mustChangePassword === true && u.password !== ADMIN.SETUP_ADMIN_PASSWORD
    && /^\$2[aby]\$/.test(u.password) && u.employeeId === null) || JSON.stringify({ ...u, password: '(hash)' });
});
await check('setup is recorded with the permission keys the code knows', async () => {
  const rec = await MigrationState.findOne({ migrationId: setup.SETUP_RECORD_ID }).lean();
  return (rec?.mode === 'setup' && rec.details?.runs === 1 && rec.details.knownPermissions.includes(P.INVOICES_MANAGE_REMINDERS)) || JSON.stringify(rec);
});
await check('the run is audited once, naming what it created', async () => {
  const rows = await AuditLog.find({ action: 'system.setup' }).lean();
  return (rows.length === 1 && /Super Admin owner@alkhomasi\.example created/.test(rows[0].description) && /settings created/.test(rows[0].description)
    && rows[0].actorName === 'db:setup' && !rows[0].description.includes(ADMIN.SETUP_ADMIN_PASSWORD)) || JSON.stringify(rows.map((r) => r.description));
});
await check('the summary says what was created', () => (first.settings.action === 'created' && first.admin.action === 'created'
  && first.roles.every((r) => r.action === 'created') && first.fresh === true) || JSON.stringify({ s: first.settings, a: first.admin, fresh: first.fresh }));

section('Invariants');
await check('the index invariants report UNVERIFIED in memory, not PASS', () => {
  const idx = first.invariants.filter((r) => /index/i.test(r.name));
  return (idx.length === 2 && idx.every((r) => r.status === setup.INVARIANT_STATUS.UNVERIFIED)) || JSON.stringify(idx);
});
await check('every other invariant passes, PF by calling the engine', () => {
  const others = first.invariants.filter((r) => !/index/i.test(r.name));
  const pf = others.find((r) => /pfContributionBasis/.test(r.name));
  return (others.length >= 6 && others.every((r) => r.status === 'pass') && /engine refuses/.test(pf?.detail ?? '')) || JSON.stringify(others);
});
await check('unverified invariants warn in memory but fail against a real database', () => {
  setup.reportInvariants(first.invariants, { realDatabase: false });
  try { setup.reportInvariants(first.invariants, { realDatabase: true }); return 'a real-database run with unverified invariants passed'; } catch (e) { return /did not verify/.test(e.message) || e.message; }
});
await check('a failed invariant fails the command', () => {
  try { setup.reportInvariants([{ name: 'x', status: 'fail', detail: 'd', provenance: 'database' }], { realDatabase: false }); return 'passed'; } catch { return true; }
});

/* ================================================================== */
section('Re-running db:setup');

const rolesBefore = JSON.stringify(await rolesNow());
const settingsBefore = JSON.stringify(await SystemSettings.findOne({ key: 'SYSTEM' }).lean());
const second = await setup.setupDatabase({ vars: {} });
await check('a second run changes nothing and needs no SETUP_ADMIN_* once a Super Admin exists', async () => (second.changes.length === 0
  && second.admin.action === 'found' && second.settings.action === 'found' && second.roles.every((r) => r.action === 'found')
  && JSON.stringify(await rolesNow()) === rolesBefore && JSON.stringify(await SystemSettings.findOne({ key: 'SYSTEM' }).lean()) === settingsBefore
  && (await User.countDocuments({ role: R.SUPER_ADMIN })) === 1 && (await AuditLog.countDocuments({ action: 'system.setup' })) === 1)
  || JSON.stringify(second.changes));
await check('…and never duplicates the admin, even when SETUP_ADMIN_* names another address', async () => {
  const third = await setup.setupDatabase({ vars: { ...ADMIN, SETUP_ADMIN_EMAIL: 'second@alkhomasi.example' } });
  return (third.admin.action === 'found' && (await User.countDocuments({})) === 1) || JSON.stringify(third.admin);
});

await Role.updateOne({ name: R.HR_ADMIN }, { $pull: { permissions: P.REPORTS_VIEW } });
{
  const s = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { payrollRules: { ...s.payrollRules, payDayOfMonth: 25, pfContributionBasis: 'CEILING' } } });
}
await setup.setupDatabase({ vars: {} });
await check('a permission an administrator revoked is not re-granted', async () => !(await holds(R.HR_ADMIN, P.REPORTS_VIEW)) || 'reports.view came back');
await check('settings someone changed are left alone', async () => {
  const s = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  return (s.payrollRules.payDayOfMonth === 25 && s.payrollRules.pfContributionBasis === 'CEILING') || JSON.stringify(s.payrollRules);
});

// A key new to the code since the last run: forget it in the record, and take it off every role.
const NEW_KEY = P.INVOICES_MANAGE_REMINDERS;
{
  const rec = await MigrationState.findOne({ migrationId: setup.SETUP_RECORD_ID }).lean();
  await MigrationState.updateOne({ migrationId: setup.SETUP_RECORD_ID }, { $set: { details: { ...rec.details, knownPermissions: rec.details.knownPermissions.filter((k) => k !== NEW_KEY) } } });
}
for (const name of ALL_ROLES) await Role.updateOne({ name }, { $pull: { permissions: NEW_KEY } });
const fourth = await setup.setupDatabase({ vars: {} });
await check('a permission key new to the code is granted to exactly the roles whose defaults hold it', async () => {
  const holders = [];
  for (const name of ALL_ROLES) if (await holds(name, NEW_KEY)) holders.push(name);
  const expected = ALL_ROLES.filter((n) => DEFAULT_ROLE_PERMISSIONS[n].includes(NEW_KEY));
  return (JSON.stringify(holders) === JSON.stringify(expected) && fourth.roles.filter((r) => r.action === 'updated').length === expected.length) || `${holders} vs ${expected}`;
});
await check('…which is audited', async () => (await AuditLog.countDocuments({ action: 'system.setup' })) >= 2 || 'no audit row');
await check('…and the revoked permission stays revoked through it', async () => !(await holds(R.HR_ADMIN, P.REPORTS_VIEW)) || 'reports.view came back');
await Role.deleteOne({ name: R.GUEST });
await setup.setupDatabase({ vars: {} });
await check('a missing system role is recreated with its defaults', async () => JSON.stringify((await rolesNow())[R.GUEST]) === JSON.stringify([...DEFAULT_ROLE_PERMISSIONS[R.GUEST]].sort()) || 'not recreated');
await check('setup is recorded once, counting its runs', async () => {
  const recs = await MigrationState.find({ migrationId: setup.SETUP_RECORD_ID }).lean();
  return (recs.length === 1 && recs[0].details.runs === 6) || JSON.stringify(recs.map((r) => r.details?.runs));
});

/* ================================================================== */
section('Migration runner');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ems-migrations-'));
const write = (name, body) => fs.writeFileSync(path.join(tmp, name), body);
globalThis.__migrationCalls = [];
const migration = (id, { fail = false } = {}) => `export const description = 'Test ${id}.';
export async function up({ dryRun, log }) {
  globalThis.__migrationCalls.push({ id: '${id}', dryRun });
  log('planning ${id}');
  ${fail ? `throw new Error('boom in ${id}');` : ''}
  return { changed: 2, summary: '${id} changed two rows' };
}
`;
write('001-first.mjs', migration('001'));
write('002-second.mjs', migration('002'));
write('_template.mjs', migration('template'));
write('README.md', '# notes');

await check('migrations are listed in filename order; the template and other files are skipped', () =>
  JSON.stringify(migrator.listMigrationIds(tmp)) === JSON.stringify(['001-first', '002-second']) || JSON.stringify(migrator.listMigrationIds(tmp)));
await check('the shipped directory has no migrations, only the documented template', () => {
  const files = fs.readdirSync(migrator.MIGRATIONS_DIR).sort();
  return (migrator.listMigrationIds().length === 0 && files.includes('_template.mjs') && files.includes('README.md')) || files.join(', ');
});
await check('the template is a valid migration the runner would accept', async () => {
  const mod = await import(path.join(migrator.MIGRATIONS_DIR, '_template.mjs'));
  return (typeof mod.up === 'function' && typeof mod.description === 'string') || 'bad template';
});

const dry = await migrator.runMigrations({ dir: tmp });
await check('without --apply every pending migration is a dry run and nothing is recorded', async () => (dry.length === 2 && dry.every((r) => r.outcome === 'dry-run')
  && globalThis.__migrationCalls.every((c) => c.dryRun === true) && (await MigrationState.countDocuments({ mode: 'applied' })) === 0) || JSON.stringify(dry));
globalThis.__migrationCalls = [];
const applied = await migrator.runMigrations({ dir: tmp, apply: true });
await check('--apply runs them in order and records each, with rows and summary', async () => {
  const recs = await MigrationState.find({ mode: 'applied' }).lean();
  return (JSON.stringify(globalThis.__migrationCalls.map((c) => c.id)) === '["001","002"]' && globalThis.__migrationCalls.every((c) => !c.dryRun)
    && applied.every((r) => r.outcome === 'applied') && recs.length === 2 && recs.every((r) => r.rowsAffected === 2 && /changed two rows/.test(r.reason))) || JSON.stringify(recs);
});
await check('each applied migration is audited', async () => (await AuditLog.countDocuments({ action: 'system.migration_applied' })) === 2 || 'audit rows missing');
globalThis.__migrationCalls = [];
await check('applied migrations are skipped on the next run', async () => (await migrator.runMigrations({ dir: tmp, apply: true })).length === 0 && globalThis.__migrationCalls.length === 0 || 'ran again');

write('003-broken.mjs', migration('003', { fail: true }));
write('004-after.mjs', migration('004'));
globalThis.__migrationCalls = [];
await check('the run stops at the first failure: the failed one is not recorded, later ones are not attempted', async () => {
  try { await migrator.runMigrations({ dir: tmp, apply: true }); return 'no failure'; } catch (e) {
    const recorded = (await MigrationState.find({ mode: 'applied' }).lean()).map((r) => r.migrationId).sort();
    return (e instanceof migrator.MigrationFailed && e.migrationId === '003-broken' && /boom in 003/.test(e.message)
      && JSON.stringify(globalThis.__migrationCalls.map((c) => c.id)) === '["003"]' && JSON.stringify(recorded) === '["001-first","002-second"]') || `${e.message} ${recorded}`;
  }
});
write('005-nodescription.mjs', 'export async function up() { return { changed: 0 }; }\n');
fs.rmSync(path.join(tmp, '003-broken.mjs'));
await check('a migration without a description is refused rather than run', async () => {
  try { await migrator.runMigrations({ dir: tmp, apply: true }); return 'ran'; } catch (e) { return (/005-nodescription.*description/.test(e.message)) || e.message; }
});
fs.rmSync(path.join(tmp, '005-nodescription.mjs'));
await check('status lists applied and pending migrations', async () => {
  const { rows, setUp } = await migrator.migrationStatus({ dir: tmp });
  const states = Object.fromEntries(rows.map((r) => [r.id, r.state]));
  return (setUp && states['001-first'] === 'applied' && states['004-after'] === 'applied') || JSON.stringify(states);
});
await MigrationState.deleteOne({ migrationId: setup.SETUP_RECORD_ID });
await check('the runner refuses a database db:setup has not set up', async () => {
  try { await migrator.runMigrations({ dir: tmp }); return 'ran'; } catch (e) { return e instanceof migrator.SetupMissing || e.message; }
});
await check('the db:migrate CLI refuses production without --confirm-production, before connecting', async () => {
  const cli = await import('../scripts/db-migrate.mjs');
  try { await cli.main({ argv: ['--apply'], vars: { NODE_ENV: 'production' }, dir: tmp }); return 'ran'; } catch (e) { return e instanceof guards.ProductionRefused || e.message; }
});
await check('the db:setup CLI refuses production without --confirm-production, before connecting', async () => {
  const cli = await import('../scripts/db-setup.mjs');
  try { await cli.main({ argv: [], vars: { NODE_ENV: 'production', ...ADMIN } }); return 'ran'; } catch (e) { return e instanceof guards.ProductionRefused || e.message; }
});
fs.rmSync(tmp, { recursive: true, force: true });

/* ================================================================== */
section('A fresh database records the migrations already on disk as satisfied');
reset();
{
  const dir = migrator.MIGRATIONS_DIR;
  const probe = path.join(dir, '900-probe-satisfied.mjs');
  fs.writeFileSync(probe, migration('900'));
  try {
    const s = await setup.setupDatabase({ vars: ADMIN });
    const rec = await MigrationState.findOne({ migrationId: '900-probe-satisfied' }).lean();
    await check('it is recorded satisfied-at-setup, not applied, and never executed', () => (s.fresh && rec?.mode === 'satisfied-at-setup'
      && /NOT been executed/.test(rec.reason) && !globalThis.__migrationCalls.some((c) => c.id === '900')) || JSON.stringify(rec));
    await check('so db:migrate has nothing pending', async () => (await migrator.migrationStatus()).rows.every((r) => r.state !== 'pending') || 'pending');
  } finally {
    fs.rmSync(probe, { force: true });
  }
}

/* ================================================================== */
section('Demo seed');

await check('the demo loads onto a set-up, empty database', async () => (await seed.demoRefusals()).length === 0 || JSON.stringify(await seed.demoRefusals()));
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
await seed.loadDemoData();
await check('…and then refuses: the database holds data', async () => (await seed.demoRefusals()).some((p) => /already holds data/.test(p)) || 'not refused');
await check('the demo writes no payslip while statutory blocks are unsigned (the shipped config)', async () => {
  const unsigned = Object.values(STATUTORY_BLOCKS).some((b) => !b.confirmed);
  const { PayrollRecord } = await import('../src/models/index.js');
  return !unsigned || (await PayrollRecord.countDocuments({})) === 0 || `${await PayrollRecord.countDocuments({})} payslips`;
});
await check('the demo audit trail claims nothing a person did: System rows stating real counts', async () => {
  const demoRows = await AuditLog.find({ action: { $nin: ['system.setup', 'system.migration_applied'] } }).lean();
  const bad = demoRows.filter((r) => r.action !== 'system.demo_data_loaded' || r.actorName !== 'System (demo data)' || r.actor);
  if (!demoRows.length) return 'no demo audit rows (non-vacuity)';
  if (bad.length) return `rows attributed to people or other actions: ${bad.map((r) => `${r.actorName}/${r.action}`).join(', ')}`;
  const employees = demoRows.find((r) => r.module === 'Employees');
  return (employees && employees.description.includes(`loaded ${await Employee.countDocuments({})} employee`)) || `employee row: ${employees?.description}`;
});
await check('the demo leaves the setup admin alone and adds its own accounts', async () => (await User.countDocuments({ email: 'owner@alkhomasi.example' })) === 1
  && (await User.countDocuments({})) > 1 && (await Employee.countDocuments({})) > 0 || 'unexpected users');
await check('the demo invariants pass on what it wrote', async () => {
  const { verifyDemo } = await import('../src/seed/demoChecks.js');
  const results = await verifyDemo();
  return results.every((r) => r.status === 'pass') || JSON.stringify(results.filter((r) => r.status !== 'pass'));
});
reset();
await check('a database that was never set up is refused', async () => (await seed.demoRefusals()).some((p) => /not been set up/.test(p)) || 'not refused');

await check('db:reset is drop → setup → demo, in that order', () => {
  const src = read('src/seed/seed.js');
  const body = src.slice(src.indexOf('export async function run('));
  const order = ['announceTarget(', 'dropConnectedDatabase(', 'setupAndReport(', 'loadDemoData(', 'verifyDemo('].map((t) => body.indexOf(t));
  return (order.every((at) => at !== -1) && order.every((at, i) => i === 0 || at > order[i - 1])) || JSON.stringify(order);
});
await check('db:setup builds indexes before writing roles, settings or the admin', () => {
  const src = read('src/db/setup.js');
  const body = src.slice(src.indexOf('export async function setupDatabase'));
  const order = ['planAdmin(', 'syncIndexes(', 'ensureRoles(', 'ensureSettings(', 'User.create('].map((t) => body.indexOf(t));
  return (order.every((at) => at !== -1) && order.every((at, i) => i === 0 || at > order[i - 1])) || JSON.stringify(order);
});
await check('index models are enumerated from the registry, never a list', () => /Object\.entries\(models\)/.test(read('src/db/indexes.js')) && /models = mongoose\.models/.test(read('src/db/indexes.js')) || 'not from mongoose.models');
void mongoose;

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
