import { User } from '../models/user.model.js';
import { Session } from '../models/session.model.js';
import { getSettings } from '../modules/settings/settings.service.js';
import { Role } from '../models/role.model.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getCachedPermissions, setCachedPermissions } from '../config/permissionCache.js';
import { ROLES, DEFAULT_ROLE_PERMISSIONS } from '../config/permissions.js';
import { env } from '../config/env.js';

/** Machine-readable code for a request refused until the password is changed. */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/** What an account flagged `mustChangePassword` may still reach. */
const PASSWORD_CHANGE_ALLOWED = new Set(
  ['/auth/me', '/auth/logout', '/auth/logout-all', '/auth/change-password', '/auth/refresh']
    .map((p) => `${env.apiPrefix}${p}`)
);

/**
 * The Authorization header is the only accepted carrier. A cookie fallback
 * made every authenticated route cookie-authenticated, and so CSRF-reachable.
 */
function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/**
 * The configured idle timeout in minutes, or null when it cannot be read or is
 * disabled. A settings read failure must not lock everyone out.
 */
export async function sessionIdleTimeoutMinutes() {
  try {
    const settings = await getSettings();
    const minutes = Number(settings.general?.sessionTimeoutMinutes);
    return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
  } catch {
    return null;
  }
}

/** True when the session has been untouched for longer than the timeout. */
export function sessionIsIdle(session, timeoutMinutes) {
  if (!timeoutMinutes) return false;
  const idleMs = Date.now() - new Date(session.lastActivityAt ?? session.createdAt).getTime();
  return idleMs > timeoutMinutes * 60_000;
}

/**
 * Verifies the access token and loads the live user record.
 *
 * Re-reading the user on every request is deliberate: it means a deactivated
 * account, a demoted role, or a revoked token version takes effect immediately
 * rather than lingering until the token expires. The role used for authorisation
 * always comes from the database, never from the token body.
 */
/**
 * The server-side request identity.
 *
 * `id` here is always the ACCOUNT id — sessions, audit actors, notification
 * recipients and feedback authorship all key off it. This is deliberately not
 * `user.toAuthUser()`, whose `id` is the employee id for the client's benefit;
 * mixing the two would attribute records to the wrong identity.
 */
/**
 * Enforces the configured idle timeout against the session's last activity.
 *
 * `sessionTimeoutMinutes` has been configurable, and displayed in the settings
 * UI, without anything reading it. An administrator setting it to 15 minutes
 * had no effect whatsoever.
 *
 * Absolute expiry is already handled by the token's own lifetime and the
 * session TTL index; this is the separate idle case — a session inside its
 * lifetime but untouched for longer than policy allows.
 *
 * Tokens issued before session tracking existed carry no `sid`. Those cannot be
 * attributed to a session and are allowed to run to natural expiry rather than
 * being rejected, so deploying this does not sign everyone out.
 */
async function assertSessionIsActive(payload) {
  if (!payload?.sid) return;

  const session = await Session.findOne({ sessionId: payload.sid });
  if (!session) return;

  if (session.revokedAt) {
    throw ApiError.unauthorized('This session has been signed out. Please log in again.');
  }

  const timeoutMinutes = await sessionIdleTimeoutMinutes();
  if (timeoutMinutes && sessionIsIdle(session, timeoutMinutes)) {
    await Session.updateOne({ sessionId: payload.sid }, { $set: { revokedAt: new Date() } });
    throw ApiError.unauthorized(
      `Your session ended after ${timeoutMinutes} minutes of inactivity. Please log in again.`
    );
  }

  // Touched without awaiting the round trip: activity tracking must not add
  // latency to every authenticated request.
  Session.updateOne({ sessionId: payload.sid }, { $set: { lastActivityAt: new Date() } }).catch(() => {});
}

export function toRequestUser(user) {
  return {
    id: String(user._id),
    employeeId: user.employeeId ? String(user.employeeId) : null,
    name: user.name,
    email: user.email,
    role: user.role,
    department: user.department,
    title: user.title,
  };
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  const token = extractToken(req);
  if (!token) {
    throw ApiError.unauthorized('Authentication required. Please provide a valid access token.');
  }

  const payload = verifyAccessToken(token);
  const user = await User.findById(payload.sub);

  if (!user) throw ApiError.unauthorized('The account linked to this token no longer exists.');
  if (!user.isActive) throw ApiError.forbidden('This account has been deactivated. Contact your administrator.');
  if ((user.tokenVersion ?? 0) !== (payload.tokenVersion ?? 0)) {
    throw ApiError.unauthorized('This session has been revoked. Please log in again.');
  }

  await assertSessionIsActive(payload);

  // Enforced here, not only reported at login: until the password is changed
  // the account can identify itself, change the password, and sign out.
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(req.originalUrl.split('?')[0])) {
    throw new ApiError(403, 'You must change your password before continuing.', { code: PASSWORD_CHANGE_REQUIRED });
  }

  req.user = toRequestUser(user);
  req.userDoc = user;
  req.sessionId = payload.sid ?? null;
  return next();
});

/**
 * Populates req.user when a token is present but does not reject anonymous
 * callers. Used by endpoints whose response varies for signed-in users.
 */
export const optionalAuthenticate = asyncHandler(async (req, _res, next) => {
  const token = extractToken(req);
  if (!token) return next();
  try {
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub);
    if (user?.isActive) {
      await assertSessionIsActive(payload);
      req.user = toRequestUser(user);
      req.userDoc = user;
    }
  } catch {
    // An invalid token on an optional route is simply treated as anonymous.
  }
  return next();
});

/**
 * Reads the live permission set for a role, falling back to the built-in
 * defaults, through a short-lived in-process cache.
 *
 * Measured before the cache: one dashboard request for a non-Super-Admin role
 * issued **twelve identical `Role.findOne` queries** for the same document —
 * twelve `userHasPermission` call sites in the dashboard module, plus more
 * through `resolveDataScope`. After: one per role per request, and none at all
 * on a request that lands inside the TTL of an earlier one.
 *
 * The cache is cleared by post-hooks on the Role schema, so a permission change
 * applies on the next request rather than when the TTL happens to expire — see
 * `config/permissionCache.js`.
 */
export async function getPermissionsForRole(roleName) {
  /*
   * Super Admin never touched the database and still does not. It is frozen on
   * the way out because the list was previously returned BY REFERENCE from
   * DEFAULT_ROLE_PERMISSIONS: any caller that mutated it would have corrupted
   * the defaults for the whole process, and the cache makes that exposure
   * permanent rather than per-call.
   */
  if (roleName === ROLES.SUPER_ADMIN) {
    const cached = await getCachedPermissions(ROLES.SUPER_ADMIN);
    return cached ?? setCachedPermissions(ROLES.SUPER_ADMIN, DEFAULT_ROLE_PERMISSIONS[ROLES.SUPER_ADMIN]);
  }

  const cached = await getCachedPermissions(roleName);
  if (cached) return cached;

  const roleDoc = await Role.findOne({ name: roleName }).lean();
  /*
   * The DEFAULTS are cached too. On a database with no stored Role documents —
   * a fresh deployment — every lookup falls through to the defaults, and not
   * caching that case would mean the cache did nothing exactly where the query
   * count is highest.
   */
  return setCachedPermissions(roleName, roleDoc?.permissions ?? DEFAULT_ROLE_PERMISSIONS[roleName] ?? []);
}

export default authenticate;
