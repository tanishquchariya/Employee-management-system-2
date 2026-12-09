/**
 * Write-once enforcement for the audit trail, as functions rather than inline
 * closures.
 *
 * §8 of the requirement is that users cannot modify their own audit history.
 * "No POST/PATCH/DELETE route exists" is necessary but not sufficient for
 * that: it describes the HTTP surface and says nothing about service code, a
 * script, or a future module calling `AuditLog.updateOne(...)` directly. These
 * hooks are what make the claim true at the model.
 *
 * They live here, importing nothing, so `tests/verify-audit.mjs` can execute the real
 * handlers and assert the real op list without a mongoose install or a
 * database. A guard that can only run with a database attached is a guard that
 * does not run.
 */

export const IMMUTABLE_MESSAGE =
  'Audit log entries are append-only and cannot be modified or deleted.';

/**
 * Every mongoose query helper that writes or removes.
 *
 * Listed explicitly rather than matched with a regex, so a mongoose upgrade
 * that introduces a new mutating helper shows up as an uncovered name instead
 * of being silently assumed to match a pattern it does not.
 *
 * `updateOne` and `deleteOne` exist as BOTH document and query middleware
 * (`doc.updateOne()` and `Model.updateOne()`) and are registered for both.
 * `Document.remove()` and `Model.remove()` no longer exist in mongoose 8, so
 * there is nothing to hook for them.
 */
export const IMMUTABLE_QUERY_OPS = Object.freeze([
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
]);

/** Ops that need document middleware as well as query middleware. */
export const DUAL_SCOPE_OPS = Object.freeze(['updateOne', 'deleteOne']);

/** Refuses any update or delete query. */
export function refuseMutation(next) {
  next(new Error(IMMUTABLE_MESSAGE));
}

/**
 * Refuses a re-save of an existing document. `isNew` is true only for the
 * initial insert, which is the one write this model allows.
 */
export function refuseResave(next) {
  if (!this?.isNew) return next(new Error(IMMUTABLE_MESSAGE));
  return next();
}

/*
 * Two limits, named rather than left implied:
 *   - This is application-level. `Model.bulkWrite()` does not run query
 *     middleware in mongoose, and the raw driver (`Model.collection.*`) or any
 *     client with database credentials bypasses mongoose entirely. Storage-level
 *     immutability needs a Mongo role granting only `insert` and `find` on this
 *     collection. `tests/verify-audit.mjs` asserts no bulkWrite against this model
 *     exists in the codebase.
 *   - Authorised retention deletion does not exist yet. When it is built it must
 *     add an explicit, narrowly-scoped exception here and write its own audit
 *     entry recording the purge — not bypass these hooks.
 */
