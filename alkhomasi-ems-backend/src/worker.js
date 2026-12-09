/**
 * The worker: a separate process (`npm run worker`) that sends scheduled
 * reports and invoice payment reminders, and re-derives project allocation
 * daily. The API never runs scheduled jobs.
 *
 * Needs MongoDB, Redis (REDIS_URL, maxmemory-policy noeviction) and mail (MAIL_FROM, SMTP_HOST). Without
 * mail it still runs, and each due schedule fails with that reason, visible
 * on the schedule; each due payment reminder is recorded as Failed on its
 * invoice.
 */
import './models/index.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { closeRedis, isRedisConfigured, evictionPolicy } from './services/redis.service.js';
import { mailStatus } from './services/mail.service.js';
import { startSchedulerWorker } from './modules/reports/scheduler.queue.js';
import { startAllocationWorker } from './modules/projects/allocation.queue.js';
import { startReminderWorker } from './modules/invoices/reminder.queue.js';

async function main() {
  env.startupWarnings.forEach((w) => logger.warn(w));
  if (!isRedisConfigured()) {
    logger.error('The report worker cannot start: REDIS_URL is not set. Scheduled reports are queued in Redis.');
    process.exit(1);
  }
  const mail = mailStatus();
  if (!mail.configured) {
    logger.warn(`Mail is not configured; every scheduled report will fail until it is. ${mail.reasons.join(' ')}`);
  }

  // BullMQ keeps every job in Redis; an evicting server loses them without a trace.
  const eviction = await evictionPolicy().catch((err) => ({ policy: null, problem: `Redis is unreachable: ${err.message}` }));
  if (eviction?.problem) {
    if (env.isProduction) {
      logger.error(`The worker cannot start. ${eviction.problem}`);
      process.exit(1);
    }
    logger.warn(eviction.problem);
  }

  await connectDatabase();
  const worker = await startSchedulerWorker();
  // Daily re-derivation of project allocation (assignments starting or ending overnight).
  const allocation = await startAllocationWorker();
  const reminders = await startReminderWorker();
  logger.info(`Al Khomasi EMS report worker running (${env.nodeEnv}).`);

  let stopping = false;
  async function stop(signal) {
    if (stopping) return;
    stopping = true;
    logger.info(`${signal} received. Stopping the report worker.`);
    const force = setTimeout(() => process.exit(1), 30_000);
    force.unref();
    try {
      await worker.close();
      await allocation.close();
      await reminders.close();
      await closeRedis();
      await disconnectDatabase();
      process.exit(0);
    } catch (err) {
      logger.error(`Error while stopping the worker: ${err.message}`);
      process.exit(1);
    }
  }
  ['SIGTERM', 'SIGINT'].forEach((signal) => process.on(signal, () => stop(signal)));
}

main().catch((err) => {
  logger.error(`The report worker failed to start: ${err.stack || err.message}`);
  process.exit(1);
});
