/**
 * BullMQ wiring for payment reminders, run by the worker process (src/worker.js):
 *
 *   tick (every 15 minutes) -> claim the steps due today (IST) once the
 *                              configured send time has passed -> one `send` each
 *   send -> deliver one reminder; transient mail errors retry with backoff,
 *           permanent ones (mail or PDF not configured) fail at once
 *
 * Ticking often rather than once at the send time means a changed send time,
 * or a worker that was down at 09:00, needs no rescheduling: every tick after
 * the time claims what is due, and the unique (invoice, step) claim makes the
 * later ticks no-ops.
 */
import { createRequire } from 'module';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getRedis, isRedisConfigured, newRedisConnection, redisHealth, redisKey } from '../../services/redis.service.js';
import { mailStatus } from '../../services/mail.service.js';

const require = createRequire(import.meta.url);

export const REMINDER_QUEUE = 'invoice-reminders';
export const REMINDER_TICK_MS = 15 * 60_000;
export const REMINDER_HEARTBEAT_TTL_MS = 2 * REMINDER_TICK_MS + 60_000;
export const REMINDER_SEND_OPTIONS = Object.freeze({
  attempts: 4,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: 500,
  removeOnFail: 1000,
});

const heartbeatKey = () => redisKey('reminders', 'heartbeat');

/** Whether reminders can go out: mail, Redis and a live worker. */
export async function reminderDeliveryStatus() {
  const reasons = [];
  const warnings = [];
  let workerOnline = false;
  let lastHeartbeatAt = null;
  const mail = mailStatus();
  if (!mail.configured) reasons.push(`Email is not configured: ${mail.reasons.join(' ')}`);
  if (!isRedisConfigured()) {
    reasons.push('Redis is not configured (REDIS_URL), so the reminder worker has no queue.');
  } else {
    const redis = await redisHealth();
    if (redis.status !== 'ok') reasons.push(`Redis is not reachable (${redis.detail ?? redis.status}).`);
    else {
      lastHeartbeatAt = await getRedis('main').get(heartbeatKey()).catch(() => null);
      workerOnline = Boolean(lastHeartbeatAt);
      if (!workerOnline) warnings.push('No worker has checked in during the last 30 minutes, so no reminder is sent until one runs (npm run worker).');
    }
  }
  return { available: reasons.length === 0, reasons, warnings, workerOnline, lastHeartbeatAt, mail };
}

/** Starts the tick, the processor and the heartbeat. Returns `{ close }`. */
export async function startReminderWorker({ concurrency = 2, tickEveryMs = REMINDER_TICK_MS } = {}) {
  if (!isRedisConfigured()) throw new Error('The reminder worker needs Redis: set REDIS_URL.');
  const { Queue, Worker, UnrecoverableError } = require('bullmq');
  const service = await import('./reminder.service.js');
  const prefix = `${env.redis.keyPrefix}bull`;

  const producer = new Queue(REMINDER_QUEUE, { connection: newRedisConnection('queue'), prefix });
  await producer.upsertJobScheduler('invoice-reminders-tick', { every: tickEveryMs }, {
    name: 'tick', data: {}, opts: { removeOnComplete: 50, removeOnFail: 50 },
  });
  const beat = () => getRedis('main').set(heartbeatKey(), new Date().toISOString(), 'PX', REMINDER_HEARTBEAT_TTL_MS)
    .catch((err) => logger.warn(`Reminder worker heartbeat failed: ${err.message}`));
  await beat();

  const worker = new Worker(REMINDER_QUEUE, async (job) => {
    if (job.name === 'tick') {
      await beat();
      const claimed = await service.claimDueReminders(new Date());
      for (const c of claimed) {
        // jobId de-duplicates a claim across retries of the tick.
        await producer.add('send', c, { ...REMINDER_SEND_OPTIONS, jobId: `reminder-${c.reminderId}-${c.token}` });
      }
      return { claimed: claimed.length };
    }
    if (job.name === 'send') {
      try {
        const result = await service.deliverReminder(job.data.reminderId, { token: job.data.token });
        service.logDelivery(result, job.data.reminderId);
        return result;
      } catch (err) {
        const final = Boolean(err.permanent) || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        await service.recordReminderFailure(job.data.reminderId, job.data.token, err, { final });
        logger.error(`Payment reminder ${job.data.reminderId} failed${final ? '' : ' (will retry)'}: ${err.message}`);
        if (err.permanent) throw new UnrecoverableError(err.message);
        throw err;
      }
    }
    throw new UnrecoverableError(`Unknown job "${job.name}".`);
  }, { connection: newRedisConnection('queue'), prefix, concurrency });
  worker.on('error', (err) => logger.error(`Reminder worker error: ${err.message}`));

  return {
    producer,
    async close() {
      await worker.close();
      await producer.close();
    },
  };
}

export default { startReminderWorker, reminderDeliveryStatus, REMINDER_QUEUE };
