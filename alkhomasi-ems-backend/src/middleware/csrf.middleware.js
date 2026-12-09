import crypto from 'crypto';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Double-submit CSRF protection for `/auth/refresh`.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * FE-2 STEP 3. THE PROTECTION LANDS WITH THE EXPOSURE, NOT AFTER IT.
 *
 * `SameSite=None` is precisely the setting that lets another site's page cause
 * the browser to send this cookie. Step 2 sets it. Without this, any page the
 * user visits could POST to `/auth/refresh`, the browser would attach the
 * refresh cookie, and the response would hand that page a fresh access token.
 *
 * The mechanism: a second cookie `csrfToken`, NOT httpOnly, carrying 32 random
 * bytes and the same sameSite/secure/path as the refresh cookie. A legitimate
 * client reads it with JavaScript and echoes it in `X-CSRF-Token`. A
 * cross-site attacker's page can cause the cookie to be SENT but cannot READ
 * it — same-origin policy — so it cannot produce the header.
 *
 * REPORT-ONLY to begin with. Every browser tab running the current frontend
 * sends no such header; refusing on day one signs all of them out, which is the
 * same outage this sequence exists to avoid, by a different route. It logs and
 * continues until `CSRF_ENFORCE` is set, which is FE-2 step 6.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS DOES NOT BUY, STATED SO NOBODY INFERS IT.
 *
 * Double-submit defends against cross-site request forgery. It does NOT defend
 * against XSS: a script running on the application's own origin can read the
 * CSRF cookie and the access token both. Moving the refresh token out of
 * localStorage is still worth it — it is the long-lived credential and it
 * becomes unreachable from script — but "XSS-proof" is not the claim.
 * ─────────────────────────────────────────────────────────────────────────
 */

export const CSRF_COOKIE = 'csrfToken';
export const CSRF_HEADER = 'x-csrf-token';

/** Report-only vs refusing: enforcing by default in production (config/env.js). */
export const csrfEnforced = () => env.security.csrfEnforce;

/** How many report-only requests arrived without a valid header. */
const state = { missing: 0, mismatched: 0, valid: 0 };
export const csrfReportState = () => ({ ...state, enforcing: csrfEnforced() });
export function resetCsrfReport() { state.missing = 0; state.mismatched = 0; state.valid = 0; }

export function newCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * The CSRF cookie's attributes.
 *
 * `httpOnly: false` is the point of it and not an oversight: the client has to
 * READ this value to echo it back. It carries no authority on its own — it is
 * compared against a header the attacker cannot set, and knowing it grants
 * nothing without also holding the refresh cookie.
 *
 * Everything else matches the refresh cookie, because a CSRF cookie with a
 * different sameSite or path than the credential it guards is one that arrives
 * when the credential does not, or the reverse.
 */
export function csrfCookieOptions(refreshOptions) {
  return {
    httpOnly: false,
    secure: refreshOptions.secure,
    sameSite: refreshOptions.sameSite,
    path: refreshOptions.path,
    maxAge: refreshOptions.maxAge,
  };
}

/**
 * Constant-time comparison.
 *
 * `a === b` on a secret leaks its prefix through timing. `timingSafeEqual`
 * throws on a length mismatch, which is itself a leak of the length, so the
 * lengths are compared first and a mismatch returns false without calling it.
 */
function timingSafeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function requireCsrfToken(req, _res, next) {
  const cookie = req.cookies?.[CSRF_COOKIE];
  const header = req.get(CSRF_HEADER);

  /*
   * NO COOKIE MEANS NO CLIENT TO CHECK AGAINST, AND IS NOT A PASS.
   *
   * A request arriving with neither cookie nor header is an older client that
   * has not been issued one yet — the case report-only exists for. It is
   * counted as missing rather than treated as valid, so the step-5 soak is
   * measuring the right thing: "nobody is failing this check" and "nobody is
   * being checked" are different states and must not produce the same number.
   */
  if (!cookie || !header) {
    state.missing += 1;
    const why = !cookie && !header ? 'neither cookie nor header'
      : !cookie ? 'header sent, no cookie' : 'cookie present, no header';
    if (csrfEnforced()) {
      return next(ApiError.forbidden(
        'This request is missing its CSRF token. Sign in again to obtain one.'
      ));
    }
    logger.warn(`CSRF report-only: ${why} on ${req.method} ${req.originalUrl} from ${req.ip}`);
    return next();
  }

  if (!timingSafeEquals(cookie, header)) {
    state.mismatched += 1;
    if (csrfEnforced()) {
      return next(ApiError.forbidden('This request carries a CSRF token that does not match.'));
    }
    logger.warn(`CSRF report-only: header does not match cookie on ${req.method} ${req.originalUrl} from ${req.ip}`);
    return next();
  }

  state.valid += 1;
  return next();
}

export default { requireCsrfToken, newCsrfToken, csrfCookieOptions, csrfReportState, CSRF_COOKIE, CSRF_HEADER };
