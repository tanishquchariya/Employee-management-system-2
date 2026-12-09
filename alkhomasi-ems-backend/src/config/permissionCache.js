import { createCache } from '../services/cache.service.js';

/**
 * Cache for resolved role permissions — per process, and shared across
 * instances through Redis when REDIS_URL is set (services/cache.service.js).
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * `getPermissionsForRole` does `Role.findOne({ name })` on every call, and the
 * dashboard alone calls it twelve times per request through `userHasPermission`,
 * plus more through `resolveDataScope`. Measured, on one dashboard request for a
 * non-Super-Admin role: **twelve identical queries for the same role document**.
 * Phase 1 added several of them, because permission-derived behaviour replaced
 * role-name checks — the right trade, with a cost nobody had counted.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY IT LIVES HERE
 *
 * `auth.middleware.js` READS the cache and `models/role.model.js` INVALIDATES
 * it, and the middleware imports the model. Putting the store in either one
 * makes a cycle. Its only import is the cache service.
 *
 * Invalidation clears this process synchronously and every other instance via
 * pub/sub. A user's role change needs no invalidation: entries are keyed by
 * role name and the user's role is re-read from the database on every request.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE TWO PROPERTIES THAT MATTER
 *
 * 1. **Invalidation is not the TTL.** The TTL is a backstop. Every write to the
 *    Role collection clears this cache through post-hooks registered on the
 *    schema, so a revoked permission takes effect on the next request rather
 *    than up to `TTL_MS` later. Enforcing it at the model is deliberate: there
 *    are three role-write handlers today, and a fourth added later would
 *    forget, which on a security control means a revoked permission keeps
 *    working. Same reasoning as the audit trail's write-once hooks.
 *
 * 2. **Cached lists are frozen.** Without that, every caller shares one array
 *    and a single `push` poisons the permission set for the whole process until
 *    the TTL expires. Nothing mutates it today; `Object.freeze` means nothing
 *    can start to. (`DEFAULT_ROLE_PERMISSIONS` had the same exposure already,
 *    since Super Admin's list is returned by reference with no copy.)
 *
 * A cache miss stores the answer even when it is the DEFAULTS for a role with no
 * stored document — that is the common case on a fresh deployment, and leaving
 * it uncached would mean the cache did nothing precisely there.
 */

/** Short on purpose. Explicit invalidation is the mechanism; this is the floor. */
export const TTL_MS = 30_000;

const freeze = (permissions) => Object.freeze([...(permissions ?? [])]);

const cache = createCache({
  namespace: 'permissions',
  ttlMs: TTL_MS,
  // Lists read back from Redis are frozen too, like locally stored ones.
  revive: freeze,
});

/** The cached list for a role, or undefined on a miss or an expired entry. */
export async function getCachedPermissions(roleName) {
  return cache.get(roleName);
}

/** Stores a resolved list, frozen. Returns the frozen list for the caller. */
export async function setCachedPermissions(roleName, permissions) {
  return cache.set(roleName, freeze(permissions));
}

/**
 * Clears the whole cache.
 *
 * Deliberately not per-role. A query-middleware hook sees a FILTER, not a role
 * name, and `{ name: { $in: [...] } }` or a filter on `_id` would make name
 * extraction a guess. The cache holds one entry per role — six — so clearing it
 * costs six queries spread across the next few requests, and being wrong about
 * which entry to drop costs a stale security decision. The cheap option is also
 * the safe one.
 */
export function invalidatePermissionCache() {
  // Local copies are gone before this returns; the promise covers Redis.
  return cache.invalidate();
}

/** For the guards and for a diagnostic endpoint. Never for a control decision. */
export function permissionCacheStats() {
  const { hits, misses, invalidations, entriesCleared, size, ttlMs, shared } = cache.stats();
  return { hits, misses, invalidations, entriesCleared, size, ttlMs, shared };
}

/** Test seam: resets counters and contents. Not called by application code. */
export function resetPermissionCache() {
  cache.reset();
}

/**
 * Every mongoose write helper on the Role model that must clear the cache.
 *
 * Listed explicitly rather than matched with a regex, so a mongoose upgrade
 * introducing a new mutating helper shows up as an uncovered name instead of
 * being silently assumed to match a pattern it does not — the same discipline
 * as `IMMUTABLE_QUERY_OPS`.
 *
 * `bulkWrite` does NOT run query middleware in mongoose and cannot be covered
 * here; a guard asserts no `Role.bulkWrite` exists in the codebase.
 */
export const ROLE_WRITE_OPS = Object.freeze([
  'save',
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
  'insertMany',
]);

export default {
  TTL_MS, ROLE_WRITE_OPS,
  getCachedPermissions, setCachedPermissions, invalidatePermissionCache,
  permissionCacheStats, resetPermissionCache,
};
