import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { runAuditSelfCheck } from './modules/audit/selfCheck.js';
import { closeRedis, evictionPolicy, isRedisConfigured } from './services/redis.service.js';

/**
 * Boots the API.
 *
 * The database connection is established before the HTTP listener opens, so the
 * server never accepts a request it cannot serve. Shutdown drains in-flight
 * requests before closing Mongo, with a hard timeout as a backstop.
 */
async function bootstrap() {
  env.startupWarnings.forEach((warning) => logger.warn(warning));
  await connectDatabase();

  /*
   * The audit trail's one loud assertion, run once per process start.
   *
   * `audit.record` swallows its own failures by design, so every defect in the
   * write path presents as a silently empty trail. This writes a row through
   * the real path, reads it back and checks it round-tripped — see
   * modules/audit/selfCheck.js.
   *
   * It does NOT block the boot. The decision on record is that the health
   * check fails instead: an audit-write problem should be loudly visible
   * without taking payroll and attendance offline with it. `/health` returns
   * 503 and names the audit trail while this is failing.
   *
   * Called here and nowhere else — before the listener opens, never from a
   * route or a middleware. One row per boot; a misplaced call would make it one
   * row per request.
   */
  await runAuditSelfCheck();

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info(`Al Khomasi EMS API listening on port ${env.port} (${env.nodeEnv})`);
    // Logged, not fatal: the API degrades without losing data; the worker refuses.
    if (isRedisConfigured()) {
      evictionPolicy()
        .then((e) => { if (e?.problem) logger.error(e.problem); })
        .catch((err) => logger.error(`Redis check failed: ${err.message}`));
    }
    logger.info(`Base URL: http://localhost:${env.port}${env.apiPrefix}`);
  });

  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received. Shutting down gracefully.`);

    const force = setTimeout(() => {
      logger.error('Graceful shutdown timed out after 15s. Forcing exit.');
      process.exit(1);
    }, 15_000);
    force.unref();

    server.close(async () => {
      try {
        await disconnectDatabase();
        await closeRedis();
        logger.info('Shutdown complete.');
        process.exit(0);
      } catch (error) {
        logger.error(`Error during shutdown: ${error.message}`);
        process.exit(1);
      }
    });
  }

  ['SIGTERM', 'SIGINT'].forEach((signal) => process.on(signal, () => shutdown(signal)));

  // An unhandled rejection leaves the process in an unknown state; log it and
  // exit through the same path rather than limping along.
  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled promise rejection: ${reason instanceof Error ? reason.stack : reason}`);
    shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (error) => {
    logger.error(`Uncaught exception: ${error.stack || error.message}`);
    shutdown('uncaughtException');
  });
}

bootstrap().catch((error) => {
  logger.error(`Failed to start the server: ${error.stack || error.message}`);
  process.exit(1);
});
