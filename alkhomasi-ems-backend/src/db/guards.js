/**
 * Safety rails shared by the database commands (db:setup, db:seed:demo,
 * db:reset, db:migrate, gst:sign-off).
 *
 * - Production needs an explicit `--confirm-production` flag. A flag rather
 *   than an environment variable: a variable outlives the intent that set it.
 * - Every command names its target (credentials redacted) before acting.
 */
import mongoose from 'mongoose';
import { logger } from '../config/logger.js';

export class ProductionRefused extends Error {
  constructor(command) {
    super(
      `Refusing to run ${command} with NODE_ENV=production. `
      + 'Re-run with --confirm-production once a backup exists and the dry run has been reviewed.'
    );
    this.name = 'ProductionRefused';
  }
}

/** True when the process is pointed at production (whitespace-tolerant). */
export function isProductionEnv(env = process.env) {
  return String(env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
}

/** Throws unless the run is outside production or explicitly confirmed. */
export function assertProductionConfirmed(command, { argv = process.argv, env = process.env } = {}) {
  if (isProductionEnv(env) && !argv.includes('--confirm-production')) {
    throw new ProductionRefused(command);
  }
}

/**
 * A MongoDB connection string with the credentials and any secret-looking
 * query parameter replaced, safe to print.
 */
export function redactMongoUri(uri) {
  const raw = String(uri ?? '').trim();
  if (!raw) return '(MONGODB_URI not set)';
  const redacted = raw.replace(/^(mongodb(?:\+srv)?:\/\/)[^@/]*@/i, '$1***:***@');
  const [base, query] = redacted.split('?');
  if (!query) return base;
  const kept = query.split('&').map((pair) => {
    const [key] = pair.split('=');
    return /pass|secret|token|key|credential|authMechanismProperties/i.test(key) ? `${key}=***` : pair;
  });
  return `${base}?${kept.join('&')}`;
}

/** The connected database, as printed before a command acts on it. */
export function describeTarget(uri) {
  const conn = mongoose.connection;
  return {
    database: conn?.name || '(database name unknown)',
    uri: redactMongoUri(uri),
  };
}

/** Prints the banner every command shows before it writes. */
export function announceTarget(action, uri, nodeEnv = process.env.NODE_ENV) {
  const target = describeTarget(uri);
  logger.warn('  ────────────────────────────────────────────────────────────');
  logger.warn(`   ${action}`);
  logger.warn(`     database: ${target.database}`);
  logger.warn(`     server:   ${target.uri}`);
  logger.warn(`     NODE_ENV: ${String(nodeEnv ?? '').trim() || '(unset)'}`);
  logger.warn('  ────────────────────────────────────────────────────────────');
  return target;
}

/**
 * Drops the connected database, translating an authorisation failure into the
 * cause: the restricted role in the audit-trail runbook cannot drop.
 */
export async function dropConnectedDatabase() {
  try {
    await mongoose.connection.dropDatabase();
  } catch (error) {
    const unauthorised = /not authorized|Unauthorized|requires authentication/i.test(error.message);
    if (!unauthorised) throw error;
    throw new Error(
      'The connected user cannot drop this database. `dropDatabase` is a separate privilege, '
      + 'and the append-only `auditLogAppendOnly` role documented in the runbook does not grant it. '
      + `Original error: ${error.message}`
    );
  }
}

export default { assertProductionConfirmed, isProductionEnv, redactMongoUri, describeTarget, announceTarget, dropConnectedDatabase, ProductionRefused };
