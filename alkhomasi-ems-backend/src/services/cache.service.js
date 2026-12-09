/**
 * Namespaced TTL caches that work across API instances.
 *
 * Two layers per namespace:
 *   - L1, a per-process Map (always present; the only layer without Redis);
 *   - L2, a Redis hash shared by every instance (when REDIS_URL is set).
 *
 * `invalidate()` clears L1 synchronously, deletes the namespace's L2 hash and
 * publishes on a pub/sub channel so every other instance drops its L1
 * immediately. The TTL stays a backstop, never the mechanism.
 *
 * Values cross Redis as JSON; Date instances are preserved, other class
 * instances (ObjectId) arrive as their JSON form.
 */
import crypto from 'crypto';
import { getRedis, isRedisConfigured, redisKey } from './redis.service.js';
import { logger } from '../config/logger.js';

const INSTANCE_ID = crypto.randomBytes(8).toString('hex');
const registry = new Map();
let subscribed = false;

const channel = () => redisKey('cache', 'invalidate');

/* JSON with Dates preserved. */
function encode(value) {
  return JSON.stringify(value, function replacer(key, v) {
    const raw = this[key];
    if (raw instanceof Date) return { $date: raw.toISOString() };
    return v;
  });
}

function decode(text) {
  return JSON.parse(text, (_key, v) => (
    v && typeof v === 'object' && typeof v.$date === 'string' && Object.keys(v).length === 1 ? new Date(v.$date) : v
  ));
}

function ensureSubscribed() {
  if (subscribed || !isRedisConfigured()) return;
  subscribed = true;
  const sub = getRedis('subscriber');
  sub.subscribe(channel()).catch((err) => {
    subscribed = false;
    logger.error(`Cache invalidation subscribe failed: ${err.message}`);
  });
  sub.on('message', (ch, message) => {
    if (ch !== channel()) return;
    try {
      const { ns, origin } = JSON.parse(message);
      if (origin === INSTANCE_ID) return;
      registry.get(ns)?.clearLocal();
    } catch { /* malformed message: ignore */ }
  });
}

/**
 * Creates (or returns) the cache for one namespace.
 *
 * `ttlMs` may be a number or a function (read on each write). `revive`
 * transforms a value read back from Redis (e.g. freezing it) so it matches
 * what was stored locally.
 */
export function createCache({ namespace, ttlMs, revive = (v) => v }) {
  if (registry.has(namespace)) return registry.get(namespace);

  const local = new Map();
  const stats = { hits: 0, misses: 0, invalidations: 0, entriesCleared: 0, remoteHits: 0, errors: 0 };
  const hashKey = () => redisKey('cache', namespace);
  const ttl = () => (typeof ttlMs === 'function' ? ttlMs() : ttlMs);

  function readLocal(key) {
    const entry = local.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) { local.delete(key); return undefined; }
    return entry.value;
  }

  const cache = {
    namespace,

    /** The cached value, or undefined on a miss. */
    async get(key) {
      const hit = readLocal(key);
      if (hit !== undefined) { stats.hits += 1; return hit; }
      if (isRedisConfigured()) {
        ensureSubscribed();
        try {
          const raw = await getRedis('main').hget(hashKey(), key);
          if (raw) {
            const { v, exp } = decode(raw);
            if (exp > Date.now()) {
              const value = revive(v);
              local.set(key, { value, expiresAt: exp });
              stats.remoteHits += 1;
              return value;
            }
          }
        } catch (err) {
          stats.errors += 1;
          logger.warn(`Cache ${namespace}: Redis read failed (${err.message}); using the database.`);
        }
      }
      stats.misses += 1;
      return undefined;
    },

    /** Stores a value for the namespace TTL (or `ttlOverrideMs`); returns it. */
    async set(key, value, ttlOverrideMs) {
      const life = ttlOverrideMs ?? ttl();
      if (life <= 0) return value;
      const expiresAt = Date.now() + life;
      local.set(key, { value, expiresAt });
      if (isRedisConfigured()) {
        ensureSubscribed();
        try {
          await getRedis('main').multi()
            .hset(hashKey(), key, encode({ v: value, exp: expiresAt }))
            .pexpire(hashKey(), life)
            .exec();
        } catch (err) {
          stats.errors += 1;
          logger.warn(`Cache ${namespace}: Redis write failed (${err.message}).`);
        }
      }
      return value;
    },

    /** Cached value or the loader's result, which is then cached. */
    async getOrLoad(key, loader) {
      if (ttl() <= 0) return loader();
      const hit = await cache.get(key);
      if (hit !== undefined) return hit;
      return cache.set(key, await loader());
    },

    /**
     * Clears this namespace everywhere. The local layer is cleared before the
     * first await, so a caller on this instance never reads the old value.
     */
    invalidate() {
      cache.clearLocal();
      stats.invalidations += 1;
      if (!isRedisConfigured()) return Promise.resolve();
      ensureSubscribed();
      const client = getRedis('main');
      // Same connection, so the DEL precedes any later read from this process.
      return Promise.all([
        client.del(hashKey()),
        client.publish(channel(), JSON.stringify({ ns: namespace, origin: INSTANCE_ID })),
      ]).then(() => undefined, (err) => {
        stats.errors += 1;
        logger.error(`Cache ${namespace}: cross-instance invalidation failed (${err.message}).`);
      });
    },

    /** Drops this process's copies only. */
    clearLocal() {
      stats.entriesCleared += local.size;
      local.clear();
    },

    stats() {
      return { ...stats, size: local.size, ttlMs: ttl(), shared: isRedisConfigured() };
    },

    /** Test seam: contents and counters. */
    reset() {
      local.clear();
      Object.keys(stats).forEach((k) => { stats[k] = 0; });
    },
  };

  registry.set(namespace, cache);
  return cache;
}

/** For tests and diagnostics. */
export function cacheInstanceId() {
  return INSTANCE_ID;
}

export default { createCache, cacheInstanceId };
