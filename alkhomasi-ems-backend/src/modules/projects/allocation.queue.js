/**
 * The daily allocation job, run by the worker process (src/worker.js): a
 * BullMQ job scheduler fires shortly after midnight IST and re-derives every
 * employee's allocation, so an assignment that starts or ends overnight is
 * reflected without anyone touching it.
 */
import { createRequire } from 'module';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { newRedisConnection, isRedisConfigured } from '../../services/redis.service.js';
import { APP_TIME_ZONE } from '../../utils/dates.js';
import { recomputeAllocation } from './allocation.js';

const require = createRequire(import.meta.url);

export const ALLOCATION_QUEUE = 'allocation-derivation';
/* 00:05 every day in the app zone. */
export const ALLOCATION_SCHEDULE = Object.freeze({ pattern: '5 0 * * *', tz: APP_TIME_ZONE });

export async function startAllocationWorker() {
  if (!isRedisConfigured()) throw new Error('The allocation job needs Redis: set REDIS_URL.');
  const { Queue, Worker } = require('bullmq');
  const prefix = `${env.redis.keyPrefix}bull`;
  const producer = new Queue(ALLOCATION_QUEUE, { connection: newRedisConnection('queue'), prefix });
  await producer.upsertJobScheduler('allocation-daily', ALLOCATION_SCHEDULE, {
    name: 'recompute', data: {}, opts: { removeOnComplete: 30, removeOnFail: 30, attempts: 3, backoff: { type: 'exponential', delay: 60_000 } },
  });

  const worker = new Worker(ALLOCATION_QUEUE, async () => {
    const result = await recomputeAllocation();
    logger.info(`Allocation recomputed: ${result.scanned} employee(s), ${result.changed.length} changed.`);
    return { scanned: result.scanned, changed: result.changed.length };
  }, { connection: newRedisConnection('queue'), prefix, concurrency: 1 });
  worker.on('error', (err) => logger.error(`Allocation worker error: ${err.message}`));

  return {
    async close() {
      await worker.close();
      await producer.close();
    },
  };
}

export default { startAllocationWorker, ALLOCATION_QUEUE, ALLOCATION_SCHEDULE };
