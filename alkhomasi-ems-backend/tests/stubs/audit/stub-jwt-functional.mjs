/**
 * A FUNCTIONAL jsonwebtoken stand-in — the only harness that gets one.
 *
 * `stub-jsonwebtoken.mjs` refuses to sign or verify, deliberately: a test that
 * silently "verified" a fake token would be worse than no test, and no other
 * harness here needs tokens to work.
 *
 * The FE-2 step-1 tests do, for a specific reason. The failure they are about —
 * a spent refresh token revoking the whole session — happens only for a token
 * that VERIFIES and then fails the stored-hash comparison. A refusing stub can
 * only produce tokens that fail verification, which takes a different branch
 * entirely and proves nothing about the one under test.
 *
 * So this signs and verifies a deterministic, unsigned envelope. It is not
 * cryptography and makes no claim to be: it round-trips a payload and rejects a
 * malformed one, which is the whole of what these tests need from it. The claim
 * being tested is which branch the application takes, and that claim does not
 * depend on the signature algorithm.
 */
const MARKER = 'stub-jwt';

export function sign(payload, _secret, options = {}) {
  const body = { ...payload, iat: Date.now(), exp: Date.now() + 7 * 24 * 3600 * 1000, ...(options.jwtid ? { jti: options.jwtid } : {}) };
  /* A nonce, so two tokens signed for the same session differ — which is what
   * makes rotation observable at all. */
  body.nonce = `${Math.random()}`;
  return `${MARKER}.${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
}

export function verify(token) {
  if (typeof token !== 'string' || !token.startsWith(`${MARKER}.`)) {
    const err = new Error('invalid token');
    err.name = 'JsonWebTokenError';
    throw err;
  }
  const payload = JSON.parse(Buffer.from(token.slice(MARKER.length + 1), 'base64url').toString('utf8'));
  if (payload.exp && payload.exp < Date.now()) {
    const err = new Error('jwt expired');
    err.name = 'TokenExpiredError';
    throw err;
  }
  return payload;
}

export function decode(token) {
  try { return verify(token); } catch { return null; }
}

export default { sign, verify, decode };
