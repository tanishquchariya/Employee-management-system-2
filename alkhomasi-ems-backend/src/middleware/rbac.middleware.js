import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPermissionsForRole } from './auth.middleware.js';
import { ROLES } from '../config/permissions.js';
import { tagDenial } from './authorizationAudit.js';

/** Labels a gate so the route matrix (verify-route-matrix.mjs) can read what each route requires. */
function describeGate(handler, rule, permissions) {
  Object.defineProperty(handler, 'rbacGate', { value: Object.freeze({ rule, permissions: [...permissions] }) });
  return handler;
}

/**
 * Requires ALL of the listed permissions.
 *
 * This deliberately fails CLOSED: if the role cannot be resolved, or the
 * permission list is empty, access is denied rather than granted. Super Admin is
 * the only role with an implicit bypass.
 */
export function requirePermissions(...required) {
  // Same hole, same fix as `requireAnyPermission` below — see the note there.
  // `requirePermissions()` with nothing to require let everyone through.
  const flat = required.flat();
  const needed = flat.filter(Boolean);

  if (!needed.length) {
    throw new Error(
      'requirePermissions() was called with no usable permission keys. A gate with nothing '
        + `to check would admit every authenticated user. Received: ${JSON.stringify(flat)}.`
    );
  }

  if (needed.length !== flat.length) {
    throw new Error(
      'requirePermissions() was called with an undefined permission key — most likely a '
        + `\`PERMISSIONS.*\` constant that no longer exists. Received: ${JSON.stringify(flat)}.`
    );
  }

  return describeGate(asyncHandler(async (req, _res, next) => {
    if (!req.user) throw ApiError.unauthorized('Authentication required.');
    if (req.user.role === ROLES.SUPER_ADMIN) return next();

    const granted = await getPermissionsForRole(req.user.role);
    const missing = needed.filter((permission) => !granted.includes(permission));

    if (missing.length) {
      // Tagged, not recorded here. The error middleware is the single recorder
      // for every authorisation refusal in the system — see authorizationAudit.js.
      throw tagDenial(
        ApiError.forbidden(
          `Your role "${req.user.role}" is missing the required permission(s): ${missing.join(', ')}.`
        ),
        { failureReason: 'PERMISSION_DENIED', required: missing, rule: 'requires all of', subject: 'this resource' }
      );
    }
    return next();
  }), 'all', needed);
}

/** Requires AT LEAST ONE of the listed permissions. */
export function requireAnyPermission(...options) {
  /*
   * ───────────────────────────────────────────────────────────────────────
   * AN EMPTY CANDIDATE LIST USED TO OPEN THE ROUTE.
   *
   * This was `options.flat().filter(Boolean)` followed by
   * `if (!candidates.length) return next();` — so a gate built from nothing
   * let every authenticated user through, silently, and read in the route
   * table exactly like a gate that gated something.
   *
   * No route calls it with an empty list today; all fifteen call sites pass
   * `PERMISSIONS.*` constants. The hazard was never the literal `[]` — it
   * was `.filter(Boolean)` quietly dropping an `undefined`. A permission key
   * removed from the catalogue (six `dashboard.*` keys were, in migration
   * 008) leaves `PERMISSIONS.WHATEVER` evaluating to `undefined` at every
   * remaining call site; drop the last one and the route opens with no
   * error anywhere.
   *
   * It throws at module load now, which is import time, which is boot. A
   * misconfigured gate stops the process instead of admitting everyone —
   * the loud failure, not the plausible one.
   * ───────────────────────────────────────────────────────────────────────
   */
  const flat = options.flat();
  const candidates = flat.filter(Boolean);

  if (!candidates.length) {
    throw new Error(
      'requireAnyPermission() was called with no usable permission keys. A gate with nothing '
        + 'to check would admit every authenticated user. Received: '
        + `${JSON.stringify(flat)}.`
    );
  }

  if (candidates.length !== flat.length) {
    throw new Error(
      'requireAnyPermission() was called with an undefined permission key — most likely a '
        + '`PERMISSIONS.*` constant that no longer exists. Received: '
        + `${JSON.stringify(flat)}.`
    );
  }

  return describeGate(asyncHandler(async (req, _res, next) => {
    if (!req.user) throw ApiError.unauthorized('Authentication required.');
    if (req.user.role === ROLES.SUPER_ADMIN) return next();

    const granted = await getPermissionsForRole(req.user.role);
    if (candidates.some((permission) => granted.includes(permission))) return next();

    throw tagDenial(
      ApiError.forbidden(
        `Your role "${req.user.role}" requires one of: ${candidates.join(', ')} to access this resource.`
      ),
      { failureReason: 'PERMISSION_DENIED', required: candidates, rule: 'requires one of', subject: 'this resource' }
    );
  }), 'any', candidates);
}

/*
 * `requireRoles(...roleNames)` used to sit here and has been DELETED.
 *
 * It had no call sites anywhere in the codebase, and dead code carrying a
 * security control reads as coverage that does not exist: a reviewer counting
 * the guards in this file would have found three, of which only two were ever
 * reached. It also gated on ROLE NAMES, which is the coupling the scope module
 * and this file both exist to avoid — authorisation is derived from
 * permissions, so a role rename or a new role silently changes who is allowed.
 *
 * If a route ever genuinely needs "these named roles only", add a permission
 * that describes the capability and use `requirePermissions`.
 */

/** Convenience helper for service-layer checks outside the middleware chain. */
export async function userHasPermission(user, permission) {
  if (!user) return false;
  if (user.role === ROLES.SUPER_ADMIN) return true;
  const granted = await getPermissionsForRole(user.role);
  return granted.includes(permission);
}

/**
 * Whether the role holds a permission EXPLICITLY in the matrix, with no bypass.
 *
 * `userHasPermission` returns true for Super Admin on everything, which is
 * correct for "may you do this" but wrong for "does this permission describe
 * you". Scope narrowing asks the second question: `employees.view_dept` exists
 * to CONFINE a role, so matching it via bypass confined Super Admin to its own
 * department for employee edits and deletes — the bypass that should make a
 * role unrestricted was what restricted it.
 *
 * This is deliberately not a Super-Admin special case. Any bypass role would
 * inherit the same defect, and HR Admin would acquire it the day it is granted
 * a `_dept` permission. The rule is that a narrowing permission only narrows
 * someone it was actually granted to.
 */
export async function roleExplicitlyHasPermission(user, permission) {
  if (!user?.role) return false;
  const granted = await getPermissionsForRole(user.role);
  return granted.includes(permission);
}

export default requirePermissions;
