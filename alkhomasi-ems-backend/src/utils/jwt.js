import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

// Pinned on both sides so a token can never choose its own verification algorithm.
const ALGORITHM = 'HS256';

/**
 * Access tokens carry only what middleware needs for authorisation decisions.
 * Role lives in the signed payload so it cannot be tampered with client-side.
 */
/**
 * `sessionId` is optional so that tokens issued before session tracking existed
 * continue to verify. A token without one cannot have its idle time checked and
 * is allowed to run to its natural expiry rather than being rejected, which
 * would sign every user out the moment this deploys.
 */
export function signAccessToken(user, sessionId = null) {
  return jwt.sign(
    {
      sub: String(user._id),
      sid: sessionId ? String(sessionId) : undefined,
      employeeId: user.employeeId ? String(user.employeeId) : null,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion ?? 0,
      type: 'access',
    },
    env.jwt.accessSecret,
    { algorithm: ALGORITHM, expiresIn: env.jwt.accessExpiresIn, issuer: 'workpulse-ems' }
  );
}

export function signRefreshToken(user, sessionId) {
  return jwt.sign(
    {
      sub: String(user._id),
      sid: sessionId,
      tokenVersion: user.tokenVersion ?? 0,
      type: 'refresh',
    },
    env.jwt.refreshSecret,
    /*
     * SECONDS, not the string. jsonwebtoken parses `'7d'` with its own rules
     * and `Number.parseInt` parsed it with different ones; handing it a number
     * removes the second interpretation entirely. The number comes from the
     * one boot-time parse in config/env.js.
     */
    { algorithm: ALGORITHM, expiresIn: env.jwt.refreshExpiresInSeconds, issuer: 'workpulse-ems' }
  );
}

export function signResetToken(user) {
  return jwt.sign(
    { sub: String(user._id), email: user.email, type: 'reset', pwd: hashFragment(user.password) },
    env.jwt.resetSecret,
    { algorithm: ALGORITHM, expiresIn: env.jwt.resetExpiresIn, issuer: 'workpulse-ems' }
  );
}

/**
 * A short digest of the current password hash. Embedding it in the reset token
 * makes the token single-use: once the password changes, the digest no longer
 * matches and the old link stops working.
 */
export function hashFragment(passwordHash = '') {
  return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 16);
}

function verify(token, secret, expectedType) {
  try {
    const payload = jwt.verify(token, secret, { algorithms: [ALGORITHM], issuer: 'workpulse-ems' });
    if (expectedType && payload.type !== expectedType) {
      throw ApiError.unauthorized('Token type mismatch.');
    }
    return payload;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Your session has expired. Please log in again.');
    }
    throw ApiError.unauthorized('Invalid or malformed authentication token.');
  }
}

export const verifyAccessToken = (token) => verify(token, env.jwt.accessSecret, 'access');
export const verifyRefreshToken = (token) => verify(token, env.jwt.refreshSecret, 'refresh');
export const verifyResetToken = (token) => verify(token, env.jwt.resetSecret, 'reset');

export function generateOpaqueId(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export default { signAccessToken, signRefreshToken, signResetToken, verifyAccessToken, verifyRefreshToken, verifyResetToken };
