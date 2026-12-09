/**
 * The migration runner behind `npm run db:migrate` and `db:migrate:status`.
 *
 * A migration is a file `scripts/migrations/NNN-short-name.mjs` exporting
 *
 *     export const description = 'One sentence: what changes and why.';
 *     export async function up({ dryRun, log }) {
 *       // read, plan, and write ONLY when !dryRun
 *       return { changed: <rows changed or that would change>, summary: '...' };
 *     }
 *
 * Pending migrations run in filename order. Without `apply` every one is a dry
 * run; with it each is applied and recorded in MigrationState before the next
 * starts, and the run stops at the first failure (later ones are not
 * attempted). Files starting with `_` (the template) are never run.
 * See scripts/migrations/README.md.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { MigrationState } from '../models/migrationState.model.js';
import * as audit from '../modules/audit/audit.service.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(HERE, '../../scripts/migrations');
export const MIGRATION_FILE = /^\d{3,}-[A-Za-z0-9][A-Za-z0-9-]*\.mjs$/;
export const SETUP_RECORD_ID = 'db-setup';

export class MigrationFailed extends Error {
  constructor(id, cause, results) {
    super(`Migration ${id} failed: ${cause?.message ?? cause}. Later migrations were not attempted.`);
    this.name = 'MigrationFailed';
    this.migrationId = id;
    this.results = results;
  }
}

export class SetupMissing extends Error {
  constructor() {
    super('This database has not been set up. Run `npm run db:setup` first.');
    this.name = 'SetupMissing';
  }
}

/** Migration ids on disk, in the order they run. */
export function listMigrationIds(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => MIGRATION_FILE.test(f)).sort().map((f) => f.replace(/\.mjs$/, ''));
}

/** Every migration on disk with its recorded state, plus records with no file. */
export async function migrationStatus({ dir = MIGRATIONS_DIR } = {}) {
  const ids = listMigrationIds(dir);
  const records = await MigrationState.find({ migrationId: { $ne: SETUP_RECORD_ID } }).lean();
  const byId = new Map(records.map((r) => [r.migrationId, r]));
  const rows = ids.map((id) => {
    const rec = byId.get(id);
    return { id, state: rec ? rec.mode : 'pending', appliedAt: rec?.appliedAt ?? null, rowsAffected: rec?.rowsAffected ?? null };
  });
  const unknown = records.filter((r) => !ids.includes(r.migrationId))
    .map((r) => ({ id: r.migrationId, state: `${r.mode} (no file on disk)`, appliedAt: r.appliedAt ?? null, rowsAffected: r.rowsAffected ?? null }));
  const setup = await MigrationState.findOne({ migrationId: SETUP_RECORD_ID }).lean();
  return { rows, unknown, setUp: Boolean(setup) };
}

async function loadMigration(dir, id) {
  const mod = await import(pathToFileURL(path.join(dir, `${id}.mjs`)).href);
  if (typeof mod.up !== 'function') throw new Error(`${id}.mjs does not export an up({ dryRun, log }) function`);
  if (typeof mod.description !== 'string' || !mod.description.trim()) throw new Error(`${id}.mjs does not export a description`);
  return mod;
}

/**
 * Runs the pending migrations. Returns one row per migration attempted:
 * { id, description, changed, summary, outcome: 'dry-run' | 'applied' }.
 * Throws MigrationFailed (with the rows so far) at the first failure.
 */
export async function runMigrations({ dir = MIGRATIONS_DIR, apply = false, log = () => {} } = {}) {
  const { rows, setUp } = await migrationStatus({ dir });
  if (!setUp) throw new SetupMissing();

  const results = [];
  for (const { id } of rows.filter((r) => r.state === 'pending')) {
    let mod;
    try {
      mod = await loadMigration(dir, id);
      log(`${id} — ${mod.description}${apply ? '' : ' (dry run)'}`);
      const outcome = (await mod.up({ dryRun: !apply, log: (line) => log(`  ${line}`) })) ?? {};
      const changed = Number.isFinite(Number(outcome.changed)) ? Number(outcome.changed) : 0;
      const summary = String(outcome.summary ?? '');
      if (apply) {
        await MigrationState.findOneAndUpdate(
          { migrationId: id },
          { $set: { mode: 'applied', reason: summary || mod.description, rowsAffected: changed, appliedAt: new Date(), details: null } },
          { upsert: true, setDefaultsOnInsert: true, runValidators: true }
        );
        await audit.record(null, {
          action: 'system.migration_applied',
          module: 'Settings',
          entityType: 'Migration',
          entityId: id,
          description: `Database migration ${id} applied: ${summary || mod.description} (${changed} row(s) changed).`,
          severity: 'warning',
          actor: { id: null, name: 'db:migrate', role: 'System (migration command)' },
        });
      }
      results.push({ id, description: mod.description, changed, summary, outcome: apply ? 'applied' : 'dry-run' });
    } catch (error) {
      results.push({ id, description: mod?.description ?? '', outcome: 'failed', error: error.message });
      throw new MigrationFailed(id, error, results);
    }
  }
  return results;
}

export default { listMigrationIds, migrationStatus, runMigrations, MIGRATIONS_DIR, MigrationFailed, SetupMissing };
