/**
 * npm run db:setup [-- --confirm-production] [-- --drop-obsolete]
 *
 * Brings an empty or existing database to a working production state:
 * indexes, system roles, settings, the first Super Admin (SETUP_ADMIN_EMAIL,
 * SETUP_ADMIN_PASSWORD, SETUP_ADMIN_NAME). Idempotent; see src/db/setup.js for
 * exactly what a re-run changes.
 */
import '../src/models/index.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { assertProductionConfirmed, announceTarget } from '../src/db/guards.js';
import { setupAndReport, SetupRefused } from '../src/db/setup.js';

export async function main({ argv = process.argv, vars = process.env } = {}) {
  assertProductionConfirmed('db:setup', { argv, env: vars });
  await connectDatabase({ autoIndex: false, autoCreate: false });
  announceTarget('DATABASE SETUP', env.mongoUri);
  try {
    await setupAndReport({ admin: 'required', dropObsolete: argv.includes('--drop-obsolete'), vars });
    logger.info('db:setup complete.');
  } finally {
    await disconnectDatabase();
  }
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('/scripts/db-setup.mjs');
if (invokedDirectly) {
  main()
    .then(() => process.exit(0))
    .catch(async (error) => {
      logger.error(error instanceof SetupRefused ? error.message : `db:setup failed: ${error.stack || error.message}`);
      await disconnectDatabase().catch(() => {});
      process.exit(error instanceof SetupRefused ? 2 : 1);
    });
}
