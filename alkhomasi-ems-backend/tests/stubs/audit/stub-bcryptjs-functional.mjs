/**
 * A FUNCTIONAL bcryptjs stand-in, for the FE-2 step-1 tests only.
 *
 * `stub-bcryptjs.mjs` refuses every call, deliberately: no other harness here
 * has any business depending on password hashing, and a stub that silently
 * "compared" digests would let a broken credential check pass.
 *
 * These tests do need it, for one reason: the session under test has to be
 * issued by the real `authService.login`, not hand-built by the test. A fixture
 * assembled from the test's own idea of how a session row looks cannot tell you
 * whether the code that reads it is right — so the sign-in is performed by the
 * application, and the application calls bcrypt.
 *
 * THIS IS NOT HASHING. It is a reversible encoding with a marker prefix. It
 * makes no claim about work factors, salts, or resistance to anything. The
 * claim under test is which refresh token the controller selects; that claim
 * does not depend on the password digest algorithm, and the sign-in here is
 * setup rather than subject. Nothing in this file may be used to assert
 * anything about credential security.
 */
const MARKER = 'stub-bcrypt$';

export function hashSync(plain) {
  return `${MARKER}${Buffer.from(String(plain), 'utf8').toString('base64url')}`;
}
export async function hash(plain) { return hashSync(plain); }

export function compareSync(candidate, stored) {
  return typeof stored === 'string' && stored === hashSync(candidate);
}
export async function compare(candidate, stored) { return compareSync(candidate, stored); }

export function genSaltSync() { return `${MARKER}salt`; }
export async function genSalt() { return genSaltSync(); }

export default { hash, hashSync, compare, compareSync, genSalt, genSaltSync };
