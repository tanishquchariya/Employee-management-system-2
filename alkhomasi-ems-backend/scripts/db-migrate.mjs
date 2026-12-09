/**
 * npm run db:migrate                 dry run of every pending migration
 * npm run db:migrate -- --apply      apply them in order, recording each
 * npm run db:migrate:status          what is applied, satisfied or pending
 *
 * Production also needs --confirm-production (status included: it names the
 * database it reads). See scripts/migrations/README.md.
 */
import '../src/models/index.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { assertProductionConfirmed, announceTarget } from '../src/db/guards.js';
import { migrationStatus, runMigrations, MIGRATIONS_DIR, MigrationFailed } from '../src/db/migrator.js';

const fmt = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) : '');

export async function main({ argv = process.argv, vars = process.env, dir = MIGRATIONS_DIR, log = (line) => logger.info(line) } = {}) {
  const status = argv.includes('--status');
  const apply = argv.includes('--apply');
  assertProductionConfirmed(status ? 'db:migrate:status' : 'db:migrate', { argv, env: vars });
  await connectDatabase({ autoIndex: false, autoCreate: false });
  try {
    if (status) {
      announceTarget('MIGRATION STATUS', env.mongoUri);
      const { rows, unknown, setUp } = await migrationStatus({ dir });
      if (!setUp) log('  This database has not been set up (npm run db:setup).');
      if (!rows.length && !unknown.length) log('  No migrations.');
      for (const r of [...rows, ...unknown]) log(`  ${r.id.padEnd(40)} ${r.state.padEnd(20)} ${fmt(r.appliedAt)}`);
      log(`  ${rows.filter((r) => r.state === 'pending').length} pending.`);
      return { rows, unknown, setUp };
    }
    announceTarget(apply ? 'APPLYING MIGRATIONS' : 'MIGRATIONS — DRY RUN (nothing is written; --apply to apply)', env.mongoUri);
    const results = await runMigrations({ dir, apply, log });
    if (!results.length) log('  Nothing pending.');
    for (const r of results) log(`  ${r.outcome.padEnd(8)} ${r.id}: ${r.changed} row(s)${r.summary ? ` — ${r.summary}` : ''}`);
    if (results.length && !apply) log('  Dry run only. Review the output, then re-run with --apply.');
    return { results };
  } finally {
    await disconnectDatabase();
  }
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('/scripts/db-migrate.mjs');
if (invokedDirectly) {
  main()
    .then(() => process.exit(0))
    .catch(async (error) => {
      if (error instanceof MigrationFailed) {
        for (const r of error.results.filter((x) => x.outcome !== 'failed')) logger.info(`  ${r.outcome.padEnd(8)} ${r.id}: ${r.changed} row(s)`);
      }
      logger.error(error.message);
      await disconnectDatabase().catch(() => {});
      process.exit(1);
    });
}
