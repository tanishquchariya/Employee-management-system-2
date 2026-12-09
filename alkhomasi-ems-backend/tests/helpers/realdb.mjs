/**
 * Real-infrastructure plumbing for the suites `npm run test:db` runs.
 *
 * MONGODB_URI names a replica set; each suite gets its own throwaway database
 * `ems_it_<suffix>` on it (dropped when the suite ends). REDIS_URL, when set,
 * is used as given with the `ems_it:` key prefix unless one is set.
 *
 * Must be imported before anything that loads `src/config/env.js`, which
 * reads the environment once.
 */
const URI_PARTS = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/[^?]*)?(\?.*)?$/i;

/** MONGODB_URI with its database replaced by `ems_it_<suffix>` (or `<REALDB_DB_PREFIX>_<suffix>`); null when unset. */
export function realDbUri(suffix, base = process.env.MONGODB_URI) {
  const raw = String(base ?? '').trim();
  if (!raw) return null;
  const match = URI_PARTS.exec(raw);
  if (!match) throw new Error(`MONGODB_URI is not a mongodb:// URI: ${raw}`);
  // REALDB_DB_PREFIX lets parallel runs on one server use separate databases.
  const prefix = String(process.env.REALDB_DB_PREFIX ?? '').trim() || 'ems_it';
  return `${match[1]}/${prefix}_${suffix}${match[2] ?? ''}`;
}

/**
 * Points this process (NODE_ENV=test reads MONGODB_URI_TEST) at the suite's
 * database. Returns the URI, or null when no real database is configured.
 */
export function useRealDatabase(suffix) {
  const uri = realDbUri(suffix);
  if (!uri) return null;
  process.env.MONGODB_URI_TEST = uri;
  if (!process.env.REDIS_KEY_PREFIX) process.env.REDIS_KEY_PREFIX = 'ems_it:';
  return uri;
}

/** Drops every key under the test prefix (never FLUSHDB: the server is shared). */
export async function clearRedisPrefix(client, prefix = process.env.REDIS_KEY_PREFIX || 'ems_it:') {
  let cursor = '0';
  do {
    const [next, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
    cursor = next;
    if (keys.length) await client.del(...keys);
  } while (cursor !== '0');
}
