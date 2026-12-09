/**
 * BullMQ wiring for scheduled reports.
 *
 * The API only ENQUEUES (a "send now" request) and reports status; jobs run
 * in the separate worker process (`npm run worker`, src/worker.js):
 *
 *   tick (repeatable, every minute) -> claim due schedules -> one `send` job each
 *   send -> generate with the owner's scope, email, record the outcome
 *
 * `send` jobs retry with exponential backoff; permanent failures do not.
 */
import { createRequire } from 'module';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getRedis, isRedisConfigured, newRedisConnection, redisHealth, redisKey } from '../../services/redis.service.js';
import { mailStatus } from '../../services/mail.service.js';

const require = createRequire(import.meta.url);

export const QUEUE_NAME = 'scheduled-reports';
export const TICK_EVERY_MS = 60_000;
export const HEARTBEAT_TTL_MS = 3 * TICK_EVERY_MS;
export const SEND_JOB_OPTIONS = Object.freeze({
  attempts: 4,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: 500,
  removeOnFail: 1000,
});

const heartbeatKey = () => redisKey('scheduler', 'heartbeat');

let backendOverride = null;
let queue = null;

/** Test seam: `{ status(), enqueue(data) }` replaces Redis/BullMQ. null restores. */
export function setSchedulerBackend(backend) {
  backendOverride = backend;
}

function getQueue() {
  if (queue) return queue;
  const { Queue } = require('bullmq');
  queue = new Queue(QUEUE_NAME, { connection: getRedis('queue'), prefix: `${env.redis.keyPrefix}bull` });
  return queue;
}

/**
 * Whether scheduled sending can work here. `available` covers configuration
 * (Redis reachable, mail configured); `workerOnline` says whether a worker
 * has checked in recently.
 */
export async function schedulerStatus() {
  if (backendOverride) return backendOverride.status();

  const reasons = [];
  const warnings = [];
  let workerOnline = false;
  let lastHeartbeatAt = null;

  if (!isRedisConfigured()) {
    reasons.push('Redis is not configured (REDIS_URL), so there is no queue to run schedules from.');
  } else {
    const redis = await redisHealth();
    if (redis.status !== 'ok') {
      reasons.push(`Redis is not reachable (${redis.detail ?? redis.status}).`);
    } else {
      lastHeartbeatAt = await getRedis('main').get(heartbeatKey()).catch(() => null);
      workerOnline = Boolean(lastHeartbeatAt);
      if (!workerOnline) {
        warnings.push('No report worker has checked in during the last 3 minutes, so schedules will not be sent until one runs (npm run worker).');
      }
    }
  }
  const mail = mailStatus();
  if (!mail.configured) reasons.push(`Email is not configured: ${mail.reasons.join(' ')}`);

  return { available: reasons.length === 0, reasons, workerOnline, lastHeartbeatAt, warnings };
}

/** Enqueues an immediate send of one schedule (the "send now" action). */
export async function enqueueManualRun({ scheduleId, requestedByName }) {
  const data = { scheduleId: String(scheduleId), manual: true, requestedByName: requestedByName ?? '' };
  if (backendOverride) return backendOverride.enqueue(data);
  const job = await getQueue().add('send', data, SEND_JOB_OPTIONS);
  return { jobId: job.id };
}

/**
 * Starts the worker side: the repeatable tick, the processor and the
 * heartbeat. Returns `{ close }`.
 */
export async function startSchedulerWorker({ concurrency = 2 } = {}) {
  if (!isRedisConfigured()) throw new Error('The report worker needs Redis: set REDIS_URL.');
  const { Queue, Worker, UnrecoverableError } = require('bullmq');
  const service = await import('./scheduler.service.js');
  const prefix = `${env.redis.keyPrefix}bull`;

  const producer = new Queue(QUEUE_NAME, { connection: newRedisConnection('queue'), prefix });
  await producer.upsertJobScheduler('scheduled-reports-tick', { every: TICK_EVERY_MS }, {
    name: 'tick', data: {}, opts: { removeOnComplete: 50, removeOnFail: 50 },
  });

  const beat = () => getRedis('main').set(heartbeatKey(), new Date().toISOString(), 'PX', HEARTBEAT_TTL_MS)
    .catch((err) => logger.warn(`Worker heartbeat failed: ${err.message}`));
  await beat();

  const worker = new Worker(QUEUE_NAME, async (job) => {
    if (job.name === 'tick') {
      await beat();
      const claimed = await service.claimDueSchedules(new Date());
      for (const run of claimed) {
        // jobId de-duplicates the same due slot across retries of the tick.
        await producer.add('send', run, { ...SEND_JOB_OPTIONS, jobId: `send-${run.scheduleId}-${Date.parse(run.dueAt)}` });
      }
      return { claimed: claimed.length };
    }

    if (job.name === 'send') {
      try {
        return await service.executeSchedule(job.data.scheduleId, job.data);
      } catch (err) {
        const attempts = job.opts.attempts ?? 1;
        const final = Boolean(err.permanent) || job.attemptsMade + 1 >= attempts;
        await service.recordRunFailure(job.data.scheduleId, err, { final });
        logger.error(`Scheduled report ${job.data.scheduleId} failed${final ? '' : ' (will retry)'}: ${err.message}`);
        if (err.permanent) throw new UnrecoverableError(err.message);
        throw err;
      }
    }
    throw new UnrecoverableError(`Unknown job "${job.name}".`);
  }, { connection: newRedisConnection('queue'), prefix, concurrency });

  worker.on('error', (err) => logger.error(`Report worker error: ${err.message}`));

  return {
    async close() {
      await worker.close();
      await producer.close();
    },
  };
}

export default { schedulerStatus, enqueueManualRun, startSchedulerWorker, setSchedulerBackend, QUEUE_NAME };
