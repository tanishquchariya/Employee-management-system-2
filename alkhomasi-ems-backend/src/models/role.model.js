import mongoose from 'mongoose';
import { ALL_ROLES } from '../config/permissions.js';
import { toJSONPlugin } from './plugins.js';
import { invalidatePermissionCache, ROLE_WRITE_OPS } from '../config/permissionCache.js';

/**
 * The live role/permission matrix. Seeded from DEFAULT_ROLE_PERMISSIONS but
 * editable at runtime through the Roles & Permissions screens.
 */
const roleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, enum: ALL_ROLES },
    description: { type: String, default: '' },
    permissions: { type: [String], default: [] },
    isSystem: { type: Boolean, default: true },
  },
  { timestamps: true }
);

roleSchema.plugin(toJSONPlugin);

/*
 * ANY write to this collection clears the permission cache.
 *
 * Registered at the MODEL, not at the three route handlers that currently write
 * roles (`updatePermissions`, `saveMatrix`, `reset`) plus the seed. Hooking the
 * call sites would work today and fail the day a fourth is added — and the
 * failure mode of a missed invalidation on a permission cache is a REVOKED
 * PERMISSION THAT KEEPS WORKING for up to the TTL. That is the same argument
 * that put the audit trail's write-once enforcement on the schema.
 *
 * `updateOne` and `deleteOne` exist as both document and query middleware and
 * are registered for both. `post`, not `pre`: the cache must be cleared after
 * the write lands, or a concurrent read could repopulate it from the old
 * document.
 *
 * Known gap, inherited from mongoose and asserted by a guard rather than
 * assumed: `Role.bulkWrite()` runs no middleware and would not clear the cache.
 * No call site uses it, and `tests/verify-authz.mjs` fails if one appears.
 */
const DUAL_SCOPE = new Set(['updateOne', 'deleteOne']);
for (const op of ROLE_WRITE_OPS) {
  if (op === 'save' || op === 'insertMany') {
    roleSchema.post(op, function clearPermissionCache(_doc, next) {
      invalidatePermissionCache();
      return next();
    });
  } else if (DUAL_SCOPE.has(op)) {
    roleSchema.post(op, { document: true, query: true }, function clearPermissionCache(_res, next) {
      invalidatePermissionCache();
      return next();
    });
  } else {
    roleSchema.post(op, function clearPermissionCache(_res, next) {
      invalidatePermissionCache();
      return next();
    });
  }
}

export const Role = mongoose.model('Role', roleSchema);
export default Role;
