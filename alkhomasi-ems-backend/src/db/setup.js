/**
 * `npm run db:setup` — brings an empty (or existing) database to a working
 * production state. The demo seed and `db:reset` run exactly this first, so a
 * "fresh install" has one definition.
 *
 *   1. indexes   every declared index built exactly as declared (autoIndex is
 *                off in production); a unique index blocked by duplicate keys
 *                fails the command and names the rows
 *   2. roles     every system role, with the permission set in
 *                config/permissions.js
 *   3. settings  the settings document, from settings.defaults.js
 *   4. admin     the first Super Admin, from SETUP_ADMIN_EMAIL /
 *                SETUP_ADMIN_PASSWORD / SETUP_ADMIN_NAME
 *   5. record    MigrationState `db-setup`; on a fresh database every migration
 *                on disk is recorded as satisfied (nothing to change)
 *   6. verify    the invariants below; against a real database one that could
 *                not be checked is a failure
 *
 * RE-RUNNING IS SAFE, AND THIS IS EXACTLY WHAT IT CHANGES:
 *   - a missing system role is created with its default permissions;
 *   - an existing role is never rewritten: it only GAINS a default permission
 *     whose key is NEW to the code since the previous db:setup (the keys known
 *     then are stored on the db-setup record). A key an administrator revoked
 *     was known, so it is never re-granted; nothing is ever revoked;
 *   - the settings document is created if missing, otherwise not touched;
 *   - the admin is created only while no active Super Admin exists;
 *   - missing indexes are created; obsolete ones are only reported unless
 *     `--drop-obsolete` (which also replaces an index whose options changed).
 */
import mongoose from 'mongoose';
import { logger } from '../config/logger.js';
import { Role } from '../models/role.model.js';
import { User } from '../models/user.model.js';
import { SystemSettings } from '../models/settings.model.js';
import { PayrollRun } from '../models/payrollRun.model.js';
import { MigrationState } from '../models/migrationState.model.js';
import { ALL_ROLES, ROLES, DEFAULT_ROLE_PERMISSIONS, ROLE_METADATA, ALL_PERMISSION_KEYS } from '../config/permissions.js';
import { DEFAULT_SETTINGS } from '../modules/settings/settings.defaults.js';
import { passwordSchema } from '../modules/auth/auth.validation.js';
import * as audit from '../modules/audit/audit.service.js';
import { syncIndexes, verifyDeclaredIndexes, findBuiltIndex, keySignature, sameFilter, isRealDatabase } from './indexes.js';
import { listMigrationIds, SETUP_RECORD_ID } from './migrator.js';

export { SETUP_RECORD_ID };
export const SETUP_ACTOR = Object.freeze({ id: null, name: 'db:setup', role: 'System (setup command)' });

export class SetupRefused extends Error {
  constructor(problems) {
    super(`db:setup refused; nothing was written:\n  - ${problems.join('\n  - ')}`);
    this.name = 'SetupRefused';
    this.problems = problems;
  }
}

/* ------------------------------------------------------------------ *
 * The first Super Admin
 * ------------------------------------------------------------------ */

/** Reads and validates SETUP_ADMIN_*. Never returns the password in `problems`. */
export function adminFromEnv(vars = process.env) {
  const email = String(vars.SETUP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const name = String(vars.SETUP_ADMIN_NAME ?? '').trim();
  const password = String(vars.SETUP_ADMIN_PASSWORD ?? '');
  const problems = [];
  if (!email) problems.push('SETUP_ADMIN_EMAIL is not set.');
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push('SETUP_ADMIN_EMAIL is not a valid email address.');
  if (!name) problems.push('SETUP_ADMIN_NAME is not set.');
  else if (name.length < 2 || name.length > 120) problems.push('SETUP_ADMIN_NAME must be 2–120 characters.');
  if (!password) problems.push('SETUP_ADMIN_PASSWORD is not set.');
  else {
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) {
      problems.push(`SETUP_ADMIN_PASSWORD does not meet the password policy: ${parsed.error.issues.map((i) => i.message).join(' ')}`);
    }
  }
  return { email, name, password, problems };
}

/**
 * What the admin step will do. `admin`:
 *   'required' — no active Super Admin and no valid SETUP_ADMIN_* refuses
 *   'optional' — (db:reset / demo, dev and test only) creates one when the
 *                variables are set, otherwise skips
 */
async function planAdmin({ admin, vars }) {
  const existing = await User.findOne({ role: ROLES.SUPER_ADMIN, isActive: true }).select('email').lean();
  if (existing) return { action: 'found', email: existing.email };
  const fromEnv = adminFromEnv(vars);
  const anySet = ['SETUP_ADMIN_EMAIL', 'SETUP_ADMIN_NAME', 'SETUP_ADMIN_PASSWORD'].some((k) => String(vars[k] ?? '').trim());
  if (admin === 'optional' && !anySet) return { action: 'skipped' };
  if (fromEnv.problems.length) {
    return {
      action: 'refused',
      problems: [
        'No active Super Admin exists, so db:setup must create the first one from the environment:',
        ...fromEnv.problems,
      ],
    };
  }
  const clash = await User.findOne({ email: fromEnv.email }).select('role isActive').lean();
  if (clash) {
    return { action: 'refused', problems: [`SETUP_ADMIN_EMAIL ${fromEnv.email} already belongs to a ${clash.isActive ? '' : 'deactivated '}${clash.role} account; db:setup will not change an existing account.`] };
  }
  return { action: 'create', ...fromEnv };
}

/* ------------------------------------------------------------------ *
 * Roles and settings
 * ------------------------------------------------------------------ */

async function ensureRoles(knownPermissions) {
  const catalogue = new Set(ALL_PERMISSION_KEYS);
  const rows = [];
  for (const name of ALL_ROLES) {
    const defaults = DEFAULT_ROLE_PERMISSIONS[name] ?? [];
    const stored = await Role.findOne({ name }).lean();
    if (!stored) {
      await Role.create({ name, description: ROLE_METADATA[name]?.description ?? '', permissions: defaults, isSystem: true });
      rows.push({ name, action: 'created', added: defaults, unknown: [] });
      continue;
    }
    const held = new Set(stored.permissions ?? []);
    const added = defaults.filter((p) => !held.has(p) && !knownPermissions.has(p));
    for (const permission of added) await Role.updateOne({ name }, { $addToSet: { permissions: permission } });
    rows.push({
      name,
      action: added.length ? 'updated' : 'found',
      added,
      unknown: [...held].filter((p) => !catalogue.has(p)),
    });
  }
  return rows;
}

async function ensureSettings() {
  const existing = await SystemSettings.findOne({ key: 'SYSTEM' }).select('_id').lean();
  if (existing) return { action: 'found' };
  await SystemSettings.create({ key: 'SYSTEM', ...DEFAULT_SETTINGS, updatedByName: SETUP_ACTOR.name });
  return { action: 'created' };
}

/* ------------------------------------------------------------------ *
 * Invariants
 * ------------------------------------------------------------------ */

export const INVARIANT_STATUS = Object.freeze({ PASS: 'pass', FAIL: 'fail', UNVERIFIED: 'unverified' });
const { PASS, FAIL, UNVERIFIED } = INVARIANT_STATUS;

/**
 * Each result carries where it was checked. The in-memory layer the
 * dependency-free suites use cannot introspect indexes, so those report
 * UNVERIFIED there — neither a pass nor a failure.
 */
export async function verifySetup({ indexesVerifiable = isRealDatabase(), settingsCreated = false, adminRequired = true } = {}) {
  const results = [];
  const add = (name, status, detail, provenance) => results.push({ name, status, detail, provenance });

  if (!indexesVerifiable) {
    add('every declared index exists exactly as declared', UNVERIFIED, 'this layer cannot introspect indexes', 'in-memory');
    add('PayrollRun partial unique indexes exist and are partial', UNVERIFIED,
      'this layer has no partialFilterExpression support, so the concurrency guard is inert here', 'in-memory');
  } else {
    const { declared, problems } = await verifyDeclaredIndexes();
    add('every declared index exists exactly as declared', problems.length ? FAIL : PASS,
      problems.join('; ') || `${declared} declared, all present`, 'database');

    /*
     * Asserted by FILTER, not by existence: a non-partial unique index on the
     * run claim would block the second run of a cycle permanently.
     */
    const runIndexes = await PayrollRun.collection.indexes();
    const declaredRun = PayrollRun.schema.indexes().filter(([, o = {}]) => o.unique === true);
    const runProblems = [];
    if (declaredRun.length < 2) runProblems.push(`only ${declaredRun.length} unique index(es) declared on PayrollRun`);
    for (const [spec, options = {}] of declaredRun) {
      const found = findBuiltIndex(runIndexes, spec, options);
      if (!found) { runProblems.push(`{${keySignature(spec)}} missing`); continue; }
      if (found.unique !== true) runProblems.push(`{${keySignature(spec)}} not unique`);
      if (!found.partialFilterExpression) runProblems.push(`{${keySignature(spec)}} is NOT partial — it would block the second run of a cycle permanently`);
      else if (!sameFilter(options.partialFilterExpression, found.partialFilterExpression)) runProblems.push(`{${keySignature(spec)}} filter differs from the declaration`);
    }
    add('PayrollRun partial unique indexes exist and are partial', runProblems.length ? FAIL : PASS,
      runProblems.join('; ') || 'both present, unique and partial', 'database');
  }

  const roles = await Role.find({}).select('name').lean();
  const missingRoles = ALL_ROLES.filter((r) => !roles.some((x) => x.name === r));
  add('every system role exists', missingRoles.length ? FAIL : PASS,
    missingRoles.length ? `missing: ${missingRoles.join(', ')}` : `${ALL_ROLES.length} roles`, 'database');

  if (adminRequired) {
    const admins = await User.countDocuments({ role: ROLES.SUPER_ADMIN, isActive: true });
    add('an active Super Admin exists', admins > 0 ? PASS : FAIL, `${admins} active Super Admin account(s)`, 'database');
  }

  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  if (!settings) {
    add('the settings document exists', FAIL, 'no SystemSettings document', 'database');
    return results;
  }
  add('the settings document exists', PASS, 'one SYSTEM document', 'database');

  if (settingsCreated) {
    /*
     * Only for settings written by THIS run: these are the shipped defaults.
     * On a re-run finance may have set them, which is the point.
     * PF is asserted by CALLING the engine — the claim is that payroll refuses.
     */
    const basis = settings.payrollRules?.pfContributionBasis ?? '';
    let pfStatus = basis === '' ? PASS : FAIL;
    let pfDetail = `stored basis is "${basis}"`;
    if (pfStatus === PASS) {
      const engine = await import('../engines/payroll.engine.js');
      try {
        engine.calculatePayslip({
          employee: { employeeCode: 'INVARIANT-PROBE', status: 'Active' },
          structure: { monthlyBaseSalary: 30000, hra: 0, transportAllowance: 0, medicalAllowance: 0, specialAllowance: 0 },
          cycleKey: '2026-08',
          payrollRules: settings.payrollRules,
          attendanceRules: settings.attendanceRules,
          unpaidLeaveDays: 0, unexcusedAbsenceDays: 0, approvedOvertimeHours: 0, adjustments: [],
          esiCoveredAtPeriodStart: null, professionalTaxPaidToDate: 0,
        });
        pfStatus = FAIL;
        pfDetail = 'the engine computed a payslip with no PF basis set';
      } catch (error) {
        // The refusal must be about PF (unsigned PF block or unset basis), not an incidental one.
        if (error instanceof engine.PayrollRefusal && /PROVIDENT_FUND|pfContributionBasis/.test(error.field ?? '')) pfDetail = `engine refuses: ${error.field}`;
        else if (error instanceof engine.PayrollRefusal) { pfStatus = FAIL; pfDetail = `the engine refused for an unrelated reason (${error.field}), so PF was never reached`; }
        else { pfStatus = FAIL; pfDetail = `the engine threw ${error.name} rather than a PayrollRefusal: ${error.message}`; }
      }
    }
    add('pfContributionBasis is unset and payroll refuses to compute PF', pfStatus, pfDetail, 'database');

    const retention = await import('../modules/audit/retention.js');
    const refusal = retention.purgeRefusalReasons(settings.auditRetention ?? {});
    add('the audit purge gate refuses', refusal.refused ? PASS : FAIL,
      refusal.refused ? `${refusal.reasons.length} refusal reason(s)` : 'the purge gate does NOT refuse on a fresh install', 'database');
  }

  const record = await MigrationState.findOne({ migrationId: SETUP_RECORD_ID }).lean();
  add('db:setup is recorded', record ? PASS : FAIL, record ? `run ${record.details?.runs ?? '?'}` : 'no db-setup record', 'database');
  return results;
}

/**
 * Prints the invariant table and throws if any failed — or, against a real
 * database (where every one is evaluable), if any did not run.
 */
export function reportInvariants(results, { realDatabase = isRealDatabase(), label = 'db:setup' } = {}) {
  logger.info('  Invariants');
  for (const r of results) {
    const mark = r.status === PASS ? 'ok  ' : r.status === FAIL ? 'FAIL' : '----';
    logger.info(`    ${mark}  [${r.status === UNVERIFIED ? 'NOT RUN' : r.provenance}] ${r.name}`);
    if (r.detail) logger.info(`            ${r.detail}`);
  }
  const failed = results.filter((r) => r.status === FAIL);
  const unverified = results.filter((r) => r.status === UNVERIFIED);
  logger.info(`  ${results.length - failed.length - unverified.length} passed, ${failed.length} failed, ${unverified.length} not verified`);
  if (unverified.length) {
    logger.warn('  THE FOLLOWING WERE NOT CHECKED. Do not read this run as a full verification:');
    for (const r of unverified) logger.warn(`    - ${r.name} (${r.detail})`);
  }
  if (failed.length) {
    throw new Error(`${label} failed ${failed.length} invariant(s):\n  - ${failed.map((r) => `${r.name}: ${r.detail}`).join('\n  - ')}`);
  }
  if (unverified.length && realDatabase) {
    throw new Error(`${label} did not verify ${unverified.length} invariant(s) against a real database, where every one is evaluable:\n  - `
      + `${unverified.map((r) => `${r.name}: ${r.detail}`).join('\n  - ')}`);
  }
}

/* ------------------------------------------------------------------ *
 * The command
 * ------------------------------------------------------------------ */

/** True when nothing but what db:setup itself writes could be in the database. */
async function isFreshDatabase() {
  for (const [name, Model] of Object.entries(mongoose.models)) {
    if (['Role', 'SystemSettings', 'MigrationState', 'AuditLog'].includes(name)) continue;
    if (await Model.exists({})) return false;
  }
  return true;
}

/**
 * Runs the setup. Throws SetupRefused (nothing written) when the admin cannot
 * be created, and an Error when indexes are blocked or an invariant fails.
 * Returns a summary of what was created and what was found.
 */
export async function setupDatabase({ admin = 'required', dropObsolete = false, vars = process.env } = {}) {
  const adminPlan = await planAdmin({ admin, vars });
  if (adminPlan.action === 'refused') throw new SetupRefused(adminPlan.problems);

  const real = isRealDatabase();
  const previous = await MigrationState.findOne({ migrationId: SETUP_RECORD_ID }).lean();
  const fresh = !previous && (await isFreshDatabase());

  // 1. Indexes, before any write that depends on them.
  let indexRows = [];
  if (real) {
    indexRows = await syncIndexes({ apply: true, dropObsolete });
    const blocked = indexRows.filter((r) => r.action === 'blocked by duplicates');
    if (blocked.length) {
      const lines = blocked.map((r) => `${r.model} {${r.signature}}: ${r.duplicates.map((d) => `${JSON.stringify(d._id)} ×${d.count} (ids ${d.ids.slice(0, 5).join(', ')}${d.ids.length > 5 ? ', …' : ''})`).join('; ')}`);
      throw new Error(`Unique index(es) blocked by duplicate keys; resolve these records and re-run db:setup:\n  - ${lines.join('\n  - ')}`);
    }
  }

  // 2. Roles. Keys known at the previous run are never re-granted.
  const knownPermissions = new Set(previous?.details?.knownPermissions
    ?? (await Role.find({}).select('permissions').lean()).flatMap((r) => r.permissions ?? []));
  const roles = await ensureRoles(knownPermissions);

  // 3. Settings.
  const settings = await ensureSettings();

  // 4. Admin.
  let adminResult = { action: adminPlan.action, email: adminPlan.email ?? null };
  if (adminPlan.action === 'create') {
    const user = await User.create({
      name: adminPlan.name, email: adminPlan.email, password: adminPlan.password,
      role: ROLES.SUPER_ADMIN, isActive: true, mustChangePassword: true,
    });
    adminResult = { action: 'created', email: user.email, id: String(user._id) };
  }

  // 5. Record. On a fresh database every migration on disk has nothing to change.
  const satisfied = [];
  if (fresh) {
    for (const migrationId of listMigrationIds()) {
      await MigrationState.findOneAndUpdate(
        { migrationId },
        { $setOnInsert: { migrationId, mode: 'satisfied-at-setup', rowsAffected: 0, appliedAt: new Date(),
          reason: 'Fresh install: db:setup found an empty database, so there was nothing for this migration to change. It has NOT been executed.' } },
        { upsert: true, setDefaultsOnInsert: true }
      );
      satisfied.push(migrationId);
    }
  }
  const now = new Date();
  await MigrationState.findOneAndUpdate(
    { migrationId: SETUP_RECORD_ID },
    { $set: {
      mode: 'setup', appliedAt: now, rowsAffected: 0,
      reason: 'Indexes, system roles, settings and the first Super Admin (npm run db:setup).',
      details: {
        knownPermissions: [...ALL_PERMISSION_KEYS],
        runs: (previous?.details?.runs ?? 0) + 1,
        firstRunAt: previous?.details?.firstRunAt ?? now,
      },
    } },
    { upsert: true, setDefaultsOnInsert: true, runValidators: true }
  );

  const createdIndexes = indexRows.filter((r) => ['created', 'replaced'].includes(r.action));
  const changes = [
    ...createdIndexes.map((r) => `index ${r.model} {${r.signature}} ${r.action}`),
    ...indexRows.filter((r) => r.action === 'dropped').map((r) => `index ${r.model} ${r.existingName} dropped`),
    ...roles.filter((r) => r.action === 'created').map((r) => `role ${r.name} created`),
    ...roles.filter((r) => r.action === 'updated').map((r) => `role ${r.name} granted ${r.added.join(', ')}`),
    ...(settings.action === 'created' ? ['settings created from the defaults'] : []),
    ...(adminResult.action === 'created' ? [`Super Admin ${adminResult.email} created`] : []),
  ];
  if (changes.length) {
    await audit.record(null, {
      action: 'system.setup',
      module: 'Settings',
      entityType: 'Database',
      entityId: SETUP_RECORD_ID,
      description: `db:setup changed the database: ${changes.join('; ')}.`,
      severity: 'critical',
      actor: SETUP_ACTOR,
    });
  }

  const invariants = await verifySetup({ indexesVerifiable: real, settingsCreated: settings.action === 'created', adminRequired: admin === 'required' });
  return {
    fresh,
    indexes: {
      verifiable: real,
      created: createdIndexes.length,
      inSync: indexRows.filter((r) => r.status === 'ok').length,
      notes: indexRows.filter((r) => r.action.startsWith('kept') || r.action.startsWith('conflicts')),
    },
    roles, settings, admin: adminResult, satisfied, changes, invariants,
  };
}

/** The closing report: what was created versus found. */
export function printSetupSummary(summary) {
  const { indexes, roles, settings, admin, satisfied, changes } = summary;
  logger.info('');
  logger.info('  Summary');
  logger.info(indexes.verifiable
    ? `    indexes   ${indexes.created} created, ${indexes.inSync} already in place`
    : '    indexes   NOT BUILT (this layer has no index support)');
  for (const note of indexes.notes) logger.warn(`              ${note.model} ${note.existingName ?? `{${note.signature}}`}: ${note.status}, ${note.action}`);
  const created = roles.filter((r) => r.action === 'created').map((r) => r.name);
  const updated = roles.filter((r) => r.action === 'updated');
  const found = roles.filter((r) => r.action === 'found').map((r) => r.name);
  logger.info(`    roles     ${created.length} created${created.length ? ` (${created.join(', ')})` : ''}, ${updated.length} given new permissions, ${found.length} found unchanged`);
  for (const r of updated) logger.info(`              ${r.name}: + ${r.added.join(', ')}`);
  for (const r of roles.filter((x) => x.unknown.length)) logger.warn(`              ${r.name} holds permission(s) this code does not define: ${r.unknown.join(', ')}`);
  logger.info(`    settings  ${settings.action}`);
  logger.info(`    admin     ${admin.action === 'created' ? `created ${admin.email} (must change the password at first sign-in)`
    : admin.action === 'found' ? `found ${admin.email} (no account created)` : 'skipped (SETUP_ADMIN_* not set)'}`);
  if (satisfied.length) logger.info(`    migrations ${satisfied.length} recorded as satisfied (fresh database)`);
  logger.info(changes.length ? `  ${changes.length} change(s) made and audited.` : '  Nothing to change: the database was already set up.');
}

/** setupDatabase, then the summary and the invariants (which throw on failure). */
export async function setupAndReport(options = {}) {
  const summary = await setupDatabase(options);
  printSetupSummary(summary);
  logger.info('');
  reportInvariants(summary.invariants);
  return summary;
}

export default { setupDatabase, setupAndReport, printSetupSummary, verifySetup, reportInvariants, adminFromEnv, SetupRefused };
