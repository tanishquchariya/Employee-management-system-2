/**
 * Redis connections, shared by the rate limiters, the caches and the report
 * scheduler.
 *
 * Optional outside production (config/env.js refuses to boot production
 * without REDIS_URL). When it is not configured every helper here returns
 * null/undefined and the callers fall back to in-memory behaviour.
 *
 * `ioredis` and `rate-limit-redis` are loaded with `require` only when Redis is
 * configured, so the suites that run with stubbed packages never touch them.
 */
import { createRequire } from 'module';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const require = createRequire(import.meta.url);

function defaultFactory(url, options) {
  const Redis = require('ioredis');
  return new Redis(url, options);
}

let factory = defaultFactory;
const clients = new Map();

/** Test seam: replaces how clients are constructed. `null` restores the default. */
export function setRedisFactory(fn) {
  factory = fn ?? defaultFactory;
  clients.clear();
}

export function isRedisConfigured() {
  return env.redis.isConfigured;
}

/** Prefixes a key with the application namespace. */
export function redisKey(...parts) {
  return `${env.redis.keyPrefix}${parts.join(':')}`;
}

const ROLE_OPTIONS = {
  // Commands fail fast instead of hanging a request when Redis is down.
  main: { maxRetriesPerRequest: 2, enableReadyCheck: true },
  // A subscriber connection cannot issue ordinary commands.
  subscriber: { maxRetriesPerRequest: null, enableReadyCheck: true },
  // BullMQ requires `maxRetriesPerRequest: null` for its blocking connections.
  queue: { maxRetriesPerRequest: null, enableReadyCheck: true },
};

/**
 * A long-lived client for one role ('main', 'subscriber', 'queue'), created on
 * first use. Null when Redis is not configured.
 */
export function getRedis(role = 'main') {
  if (!isRedisConfigured()) return null;
  if (clients.has(role)) return clients.get(role);

  const client = factory(env.redis.url, { ...(ROLE_OPTIONS[role] ?? ROLE_OPTIONS.main), lazyConnect: false });
  let lastLogged = 0;
  // Without an 'error' listener ioredis errors would crash the process.
  client.on?.('error', (err) => {
    if (Date.now() - lastLogged > 30_000) {
      lastLogged = Date.now();
      logger.error(`Redis (${role}) error: ${err.message}`);
    }
  });
  clients.set(role, client);
  return client;
}

/** A fresh, unshared connection (BullMQ workers own theirs). */
export function newRedisConnection(role = 'queue') {
  if (!isRedisConfigured()) return null;
  const client = factory(env.redis.url, { ...(ROLE_OPTIONS[role] ?? ROLE_OPTIONS.main) });
  client.on?.('error', (err) => logger.error(`Redis (${role}) error: ${err.message}`));
  return client;
}

/**
 * Connectivity, for /health. `not_configured` is not a failure; `unreachable`
 * with Redis configured is.
 */
export async function redisHealth({ timeoutMs = 1000 } = {}) {
  if (!isRedisConfigured()) return { configured: false, status: 'not_configured' };
  const client = getRedis('main');
  const started = Date.now();
  try {
    const reply = await Promise.race([
      client.ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`no reply within ${timeoutMs} ms`)), timeoutMs).unref?.()),
    ]);
    if (reply !== 'PONG') return { configured: true, status: 'unreachable', detail: `unexpected PING reply: ${reply}` };
    const latencyMs = Date.now() - started;
    // Reported, not a health failure: it is configuration, like the proxy depth.
    const eviction = await evictionPolicy(client).catch(() => null);
    return {
      configured: true, status: 'ok', latencyMs,
      ...(eviction ? { evictionPolicy: eviction.policy, ...(eviction.problem ? { warning: eviction.problem } : {}) } : {}),
    };
  } catch (err) {
    return { configured: true, status: 'unreachable', detail: err.message };
  }
}

/**
 * The server's `maxmemory-policy`, read from INFO (CONFIG is often disabled on
 * managed Redis). Queued jobs, sessions' rate-limit counters and cache
 * invalidations must never be evicted, so anything but `noeviction` is a
 * problem: `{ policy, problem }`, with `problem` null when it is fine.
 */
export async function evictionPolicy(client = getRedis('main')) {
  if (!client) return null;
  const info = await client.info('memory');
  const policy = /^maxmemory_policy:(\S+)/m.exec(String(info))?.[1] ?? null;
  if (!policy) return { policy: null, problem: 'Redis did not report its maxmemory-policy.' };
  return {
    policy,
    problem: policy === 'noeviction'
      ? null
      : `Redis maxmemory-policy is "${policy}": it may silently delete queued reminders, scheduled reports and rate-limit counters. Set it to noeviction (a dedicated instance is recommended; see docker/redis).`,
  };
}

/* ── express-rate-limit store ─────────────────────────────────────────── */

const rateLimitStores = new Map();

/**
 * A Redis-backed store for one limiter, or undefined (express-rate-limit's
 * in-memory default) when Redis is not configured. Each limiter needs its own
 * prefix, or their counters would merge.
 */
export function rateLimitStore(name) {
  if (!isRedisConfigured()) return undefined;
  const { RedisStore } = require('rate-limit-redis');
  const client = getRedis('main');
  const store = new RedisStore({
    prefix: redisKey('rl', name) + ':',
    sendCommand: (command, ...args) => client.call(command, ...args),
  });
  rateLimitStores.set(name, store);
  return store;
}

/** For the suites: which limiter stores were created, by name. */
export function rateLimitStoreRegistry() {
  return new Map(rateLimitStores);
}

/** Closes every shared connection (shutdown). */
export async function closeRedis() {
  const all = [...clients.values()];
  clients.clear();
  await Promise.all(all.map((c) => c.quit?.().catch(() => c.disconnect?.())));
}

export default {
  isRedisConfigured, getRedis, newRedisConnection, redisHealth, evictionPolicy, rateLimitStore,
  rateLimitStoreRegistry, redisKey, closeRedis, setRedisFactory,
};
