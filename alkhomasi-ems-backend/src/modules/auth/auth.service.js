import bcrypt from 'bcryptjs';
import { User } from '../../models/user.model.js';
import { Session } from '../../models/session.model.js';
import { LoginAttempt } from '../../models/loginAttempt.model.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getPermissionsForRole, sessionIdleTimeoutMinutes, sessionIsIdle } from '../../middleware/auth.middleware.js';
import {
  signAccessToken, signRefreshToken, signResetToken,
  verifyRefreshToken, verifyResetToken, generateOpaqueId, sha256, hashFragment,
} from '../../utils/jwt.js';
import { sendMail, isMailConfigured, MAIL_NOT_CONFIGURED } from '../../services/mail.service.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

/** The one message every sign-in failure returns, whatever the real reason. */
const GENERIC_LOGIN_FAILURE = 'The email address or password you entered is incorrect.';

/*
 * A rotated refresh token re-presented within this window is treated as two
 * tabs racing on one cookie, not as theft: refused, but the family survives.
 */
const ROTATION_GRACE_MS = 10_000;

let dummyHashPromise = null;

/**
 * Burns one real bcrypt comparison at the configured cost, so an unknown or
 * locked account takes as long to refuse as a wrong password does.
 */
async function burnPasswordCompare(password) {
  dummyHashPromise ??= bcrypt.hash('timing-equaliser-not-a-password', env.security.bcryptSaltRounds);
  await bcrypt.compare(String(password ?? ''), await dummyHashPromise).catch(() => false);
}

const attemptKey = (userId, ipAddress) => `${String(userId)}:${ipAddress || 'unknown'}`;

/**
 * Counts one failure for this (account, address) pair and locks the pair once
 * the threshold is reached. Returns what the audit rows need.
 */
async function recordFailedAttempt(user, ipAddress) {
  const key = attemptKey(user._id, ipAddress);
  const now = Date.now();
  const update = {
    $inc: { count: 1 },
    $set: { user: user._id, ipAddress: ipAddress || '', expiresAt: new Date(now + LOCK_DURATION_MS) },
  };
  let row;
  try {
    row = await LoginAttempt.findOneAndUpdate({ key }, update, { upsert: true, new: true }).lean();
  } catch (error) {
    // Two first failures racing on the upsert: the loser retries as an update.
    if (error?.code !== 11000) throw error;
    row = await LoginAttempt.findOneAndUpdate({ key }, update, { new: true }).lean();
  }

  const attempts = row?.count ?? 1;
  if (attempts < MAX_FAILED_ATTEMPTS) return { justLocked: false, attempts, lockedUntil: null };

  const lockedUntil = new Date(now + LOCK_DURATION_MS);
  await LoginAttempt.updateOne({ key }, { $set: { count: 0, lockedUntil, expiresAt: lockedUntil } });
  logger.warn('Sign-in locked for one address after repeated failures', { userId: String(user._id), ipAddress });
  return { justLocked: true, attempts, lockedUntil };
}

/**
 * Attaches the audit metadata for a failed sign-in to the error being thrown.
 *
 * The reason has to travel with the error because the two halves of the story
 * live in different places: only this service knows WHY an attempt failed (the
 * endpoint deliberately returns one generic message for an unknown email and a
 * wrong password, so the controller cannot tell them apart), and only the
 * controller has the `req` that the audit context is read from.
 *
 * These properties are consumed by the login controller and never serialised.
 * The error handler builds its response body field by field, so nothing added
 * here can leak into the HTTP response and re-open the account-enumeration hole
 * that the generic message exists to close.
 *
 * The submitted password is not among them, and must never be.
 */
function withAuditReason(error, failureReason, user = null, extra = {}) {
  error.auditFailureReason = failureReason;
  error.auditActor = user
    ? {
      id: String(user._id),
      employeeId: user.employeeId ? String(user.employeeId) : '',
      name: user.name,
      role: user.role,
      email: user.email,
    }
    : null;
  return Object.assign(error, extra);
}

/**
 * When the Session row expires.
 *
 * This used to parse `env.jwt.refreshExpiresIn` itself with
 * `Number.parseInt(raw, 10) || 7`, which reads `'168h'` as 168 DAYS while
 * jsonwebtoken reads the same string as 7 — a session row outliving its own
 * token twenty-four times over, with nothing reporting it. The value is parsed
 * once at boot now (config/env.js) and refused if it is not a bare-day value;
 * this derives from the parsed milliseconds and interprets nothing.
 */
function refreshExpiryDate() {
  return new Date(Date.now() + env.jwt.refreshExpiresInMs);
}

/**
 * The authenticated user, plus the permissions the SERVER says they hold.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THE PAYLOAD CARRIES THIS NOW.
 *
 * The frontend gated its navigation, routes and controls on a copy of
 * `DEFAULT_ROLE_PERMISSIONS` compiled into the bundle. Nothing ever fetched the
 * live matrix: `roleService.getMatrix()` existed and was called from nowhere.
 * So the moment an administrator edited role permissions, every OTHER client
 * went on hiding and showing things by the defaults while this server enforced
 * the stored `Role` documents — indefinitely, and with the save screen
 * announcing that sessions would pick the change up.
 *
 * `GET /roles/matrix` cannot fix that: it is gated on `roles.view`, which only
 * Super Admin and HR Admin hold, and it discloses every role's permissions.
 * A client does not need the matrix. It needs to know what IT may do, which is
 * not a disclosure at all — the user already knows by using the application.
 *
 * Resolved through `getPermissionsForRole`, so this is the same list the
 * middleware enforces, from the same cache, invalidated by the same hooks. One
 * source.
 * ─────────────────────────────────────────────────────────────────────────
 */
async function authPayload(user) {
  return { ...user.toAuthUser(), permissions: await getPermissionsForRole(user.role) };
}

/**
 * Creates a session row and its tokens. A sign-in starts a new family; a
 * rotation passes the family on, along with the last activity time so that a
 * refresh alone never counts as user activity for the idle timeout.
 */
async function issueSession(user, {
  userAgent = '', ipAddress = '', sessionId = generateOpaqueId(), familyId = null, lastActivityAt = null,
} = {}) {
  const refreshToken = signRefreshToken(user, sessionId);

  await Session.create({
    user: user._id,
    sessionId,
    familyId: familyId ?? sessionId,
    refreshTokenHash: sha256(refreshToken),
    userAgent,
    ipAddress,
    ...(lastActivityAt ? { lastActivityAt } : {}),
    expiresAt: refreshExpiryDate(),
  });

  return { accessToken: signAccessToken(user, sessionId), refreshToken, sessionId };
}

/**
 * Authenticates a set of credentials.
 *
 * Every failure (unknown email, wrong password, deactivated, locked) returns
 * the same 401 and message after the same bcrypt work, so the endpoint reveals
 * nothing about which accounts exist or what state they are in. The real reason
 * travels on the error for the audit row only.
 *
 * Lockout is per (account, client address): repeated failures from one address
 * lock that address out of that account, and nobody else.
 */
export async function login({ email, password, userAgent, ipAddress }) {
  const user = await User.findOne({ email }).select('+password');
  const genericFailure = () => ApiError.unauthorized(GENERIC_LOGIN_FAILURE);

  if (!user) {
    await burnPasswordCompare(password);
    throw withAuditReason(genericFailure(), 'UNKNOWN_EMAIL');
  }

  const attempt = await LoginAttempt.findOne({ key: attemptKey(user._id, ipAddress) }).lean();
  if (attempt?.lockedUntil && new Date(attempt.lockedUntil) > new Date()) {
    await burnPasswordCompare(password);
    throw withAuditReason(genericFailure(), 'ACCOUNT_LOCKED', user);
  }

  const matches = await user.comparePassword(password);

  if (!user.isActive) {
    throw withAuditReason(genericFailure(), 'ACCOUNT_DEACTIVATED', user);
  }

  if (!matches) {
    const { justLocked, attempts, lockedUntil } = await recordFailedAttempt(user, ipAddress);
    // Two distinct events when the fifth attempt lands: the failed attempt
    // itself, and the lockout it triggered. The controller writes both rows.
    throw withAuditReason(genericFailure(), 'BAD_PASSWORD', user, {
      auditAccountLocked: justLocked,
      auditFailedAttempts: attempts,
      auditLockedUntil: lockedUntil,
    });
  }

  await LoginAttempt.deleteOne({ key: attemptKey(user._id, ipAddress) });
  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await issueSession(user, { userAgent, ipAddress });
  return { user: await authPayload(user), ...tokens, mustChangePassword: user.mustChangePassword };
}

/**
 * Terminates the session behind the supplied refresh token. This is what makes
 * sign-out real: the server-side session row is revoked, so the refresh token
 * can never be exchanged for a new access token again.
 */
export async function logout({ refreshToken, userId }) {
  if (refreshToken) {
    try {
      const payload = verifyRefreshToken(refreshToken);
      await Session.updateOne(
        { sessionId: payload.sid, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      return;
    } catch {
      // Fall through: an unparseable token still ends the caller's session below.
    }
  }
  if (userId) {
    await Session.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }
}

/** Revokes every session for a user and invalidates all outstanding access tokens. */
export async function logoutAllDevices(userId) {
  await Session.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
}

const SESSION_INVALID = 'This session is no longer valid. Please sign in again.';

/**
 * A rotated token came back. Outside the grace window that means two parties
 * hold the chain (the legitimate client and whoever copied the token) with no
 * telling which is which, so every session in the family ends.
 */
async function revokeFamilyOnReuse(session) {
  const rotatedAgo = Date.now() - new Date(session.revokedAt).getTime();
  if (rotatedAgo <= ROTATION_GRACE_MS) return;
  const familyId = session.familyId ?? session.sessionId;
  await Session.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  logger.warn('Rotated refresh token re-presented; session family revoked', {
    userId: String(session.user), familyId,
  });
}

/**
 * Exchanges a refresh token for a fresh pair, rotating the stored token.
 * Rotation means a stolen refresh token becomes useless as soon as the
 * legitimate client next refreshes, and re-presenting a rotated token ends
 * every session descended from the same sign-in.
 */
export async function refresh({ refreshToken, userAgent, ipAddress }) {
  if (!refreshToken) throw ApiError.unauthorized('A refresh token is required.');

  const payload = verifyRefreshToken(refreshToken);
  const session = await Session.findOne({ sessionId: payload.sid });

  if (!session) throw ApiError.unauthorized(SESSION_INVALID);
  if (!session.isActive()) {
    if (session.replacedBy && session.refreshTokenHash === sha256(refreshToken)) {
      await revokeFamilyOnReuse(session);
    }
    throw ApiError.unauthorized(SESSION_INVALID);
  }
  if (session.refreshTokenHash !== sha256(refreshToken)) {
    // Hash mismatch implies a replayed or forged token: kill the whole session.
    await Session.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    throw ApiError.unauthorized('Refresh token mismatch detected. This session has been terminated.');
  }

  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) throw ApiError.unauthorized('The account for this session is unavailable.');
  if ((user.tokenVersion ?? 0) !== (payload.tokenVersion ?? 0)) {
    throw ApiError.unauthorized('This session has been revoked. Please sign in again.');
  }

  // The same idle rule the access path enforces; otherwise a refresh would
  // revive a session the policy has already ended.
  const timeoutMinutes = await sessionIdleTimeoutMinutes();
  if (sessionIsIdle(session, timeoutMinutes)) {
    await Session.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    throw ApiError.unauthorized(
      `Your session ended after ${timeoutMinutes} minutes of inactivity. Please log in again.`
    );
  }

  // Atomic claim: of two concurrent refreshes with one token, exactly one
  // matches `revokedAt: null` and goes on to issue a session.
  const nextSessionId = generateOpaqueId();
  const claimed = await Session.findOneAndUpdate(
    { sessionId: session.sessionId, revokedAt: null },
    { $set: { revokedAt: new Date(), replacedBy: nextSessionId } },
    { new: true }
  );
  if (!claimed) throw ApiError.unauthorized(SESSION_INVALID);

  const tokens = await issueSession(user, {
    userAgent,
    ipAddress,
    sessionId: nextSessionId,
    familyId: session.familyId ?? session.sessionId,
    lastActivityAt: session.lastActivityAt ?? session.createdAt,
  });
  return { user: await authPayload(user), ...tokens };
}

/** Returns the signed-in user, enriched with their employee record when linked. */
export async function getCurrentUser(userId) {
  const user = await User.findById(userId);
  if (!user) throw ApiError.unauthorized('Your account could not be found.');

  const authUser = await authPayload(user);
  if (user.employeeId) {
    const employee = await Employee.findById(user.employeeId).populate('department', 'name code').lean();
    if (employee) {
      authUser.employee = {
        id: String(employee._id),
        employeeCode: employee.employeeCode,
        fullName: `${employee.firstName} ${employee.lastName}`,
        designation: employee.designation,
        departmentId: employee.department ? String(employee.department._id) : null,
        departmentName: employee.department?.name || '',
        joinDate: employee.joinDate,
        status: employee.status,
        hasPhoto: Boolean(employee.avatarKey),
      };
    }
  }
  return authUser;
}

export const RESET_MAIL_UNAVAILABLE_MESSAGE =
  'Password reset email is not available: the mail service is not configured. Contact your administrator.';
export const RESET_LINK_UNAVAILABLE_MESSAGE =
  'Password reset email is not available: the application address (APP_BASE_URL) is not configured. '
  + 'Contact your administrator.';

/**
 * Refuses up front when a reset email could not be delivered, so nobody is
 * told to check an inbox that will stay empty. Checked before any lookup, so
 * the refusal is the same for every address. EXPOSE_RESET_TOKEN (never in
 * production) keeps the token-in-response flow for local testing.
 */
function assertResetDeliverable() {
  if (env.security.exposeResetToken) return;
  if (!isMailConfigured()) {
    throw new ApiError(503, RESET_MAIL_UNAVAILABLE_MESSAGE, { code: MAIL_NOT_CONFIGURED });
  }
  if (!env.appBaseUrl) {
    throw new ApiError(503, RESET_LINK_UNAVAILABLE_MESSAGE, { code: 'APP_BASE_URL_NOT_CONFIGURED' });
  }
}

/** "30m" -> "30 minutes"; null when the lifetime is not in a simple unit. */
export function describeLifetime(raw) {
  const match = /^(\d+)\s*([smhd])$/.exec(String(raw ?? '').trim());
  if (!match) return null;
  const n = Number(match[1]);
  const unit = { s: 'second', m: 'minute', h: 'hour', d: 'day' }[match[2]];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/** The reset email: plain India-English text plus a simple HTML version. */
export function buildResetEmail({ name, email, link, lifetime }) {
  const product = 'Al Khomasi EMS';
  const validity = lifetime ? ` within ${lifetime}` : '';
  const greeting = name ? `Dear ${name},` : 'Dear colleague,';
  const text = [
    greeting,
    '',
    `We received a request to reset the password for your ${product} account (${email}).`,
    '',
    `To choose a new password, please open the link below${validity}:`,
    link,
    '',
    'If you did not request this, you may safely ignore this email; your password will remain unchanged.',
    '',
    'Regards,',
    product,
  ].join('\n');
  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = [
    `<p>${escape(greeting)}</p>`,
    `<p>We received a request to reset the password for your ${product} account (${escape(email)}).</p>`,
    `<p>To choose a new password, please open the link below${escape(validity)}:</p>`,
    `<p><a href="${escape(link)}">Reset my password</a></p>`,
    `<p style="font-size:12px;color:#555">If the button does not work, copy this address into your browser:<br>${escape(link)}</p>`,
    '<p>If you did not request this, you may safely ignore this email; your password will remain unchanged.</p>',
    `<p>Regards,<br>${product}</p>`,
  ].join('\n');
  return { subject: `Reset your ${product} password`, text, html };
}

/**
 * Issues a password reset token and emails the link.
 *
 * The response is identical whether or not the email exists — the reset
 * email is sent in the background (not awaited), so neither the body nor the
 * timing tells an attacker which addresses are registered. A delivery failure
 * is logged.
 */
export async function requestPasswordReset(email) {
  assertResetDeliverable();

  const user = await User.findOne({ email }).select('+password');
  if (!user || !user.isActive) {
    logger.info('Password reset requested for an unknown or inactive account', { email });
    return { token: null, delivery: null };
  }

  const token = signResetToken(user);
  logger.info('Password reset token issued', { userId: String(user._id) });

  let delivery = null;
  if (isMailConfigured() && env.appBaseUrl) {
    const link = `${env.appBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const message = buildResetEmail({
      name: user.name, email: user.email, link, lifetime: describeLifetime(env.jwt.resetExpiresIn),
    });
    delivery = sendMail({ to: user.email, ...message }).catch((err) => {
      logger.error('Password reset email could not be sent', { userId: String(user._id), error: err.message });
      return null;
    });
  }

  // Returned only when EXPOSE_RESET_TOKEN=true outside production, so the flow
  // is testable without mail. config/env.js refuses the flag in production.
  return { token: env.security.exposeResetToken ? token : null, delivery };
}

/** Consumes a reset token, sets the new password, and revokes all sessions. */
export async function resetPassword({ token, newPassword }) {
  const payload = verifyResetToken(token);
  const user = await User.findById(payload.sub).select('+password');
  // A deactivated account must not be revivable through a link issued before
  // the deactivation.
  if (!user || !user.isActive) throw ApiError.badRequest('This password reset link is no longer valid.');

  // Single-use enforcement: the embedded digest stops matching once the
  // password has already been changed with this token.
  if (payload.pwd !== hashFragment(user.password)) {
    throw ApiError.badRequest('This password reset link has already been used. Please request a new one.');
  }

  user.password = newPassword;
  user.mustChangePassword = false;
  user.tokenVersion += 1;
  await user.save();

  await Session.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await LoginAttempt.deleteMany({ user: user._id });
  return { success: true };
}

/**
 * Changes the password for the signed-in user and signs out every other device.
 *
 * The token-version bump invalidates every outstanding token, the caller's
 * included, so the caller's device is kept signed in with a replacement
 * session in the same family. Every other session is revoked.
 */
export async function changePassword({
  userId, currentPassword, newPassword, sessionId = null, userAgent = '', ipAddress = '',
}) {
  const user = await User.findById(userId).select('+password');
  if (!user) throw ApiError.unauthorized('Your account could not be found.');

  const matches = await user.comparePassword(currentPassword);
  if (!matches) throw ApiError.badRequest('The current password you entered is incorrect.');

  user.password = newPassword;
  user.mustChangePassword = false;
  user.tokenVersion += 1;
  await user.save();

  const current = sessionId ? await Session.findOne({ sessionId, user: user._id }).lean() : null;
  await Session.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });

  const tokens = await issueSession(user, {
    userAgent,
    ipAddress,
    familyId: current?.familyId ?? current?.sessionId ?? null,
  });
  return { success: true, user: await authPayload(user), ...tokens };
}

export async function listSessions(userId) {
  return Session.find({ user: userId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .lean();
}

export default { login, logout, logoutAllDevices, refresh, getCurrentUser, requestPasswordReset, resetPassword, changePassword, listSessions };
