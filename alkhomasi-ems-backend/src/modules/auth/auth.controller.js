import * as authService from './auth.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { env } from '../../config/env.js';
import { recordRefreshSource } from './refreshSource.js';
import {
  CSRF_COOKIE, newCsrfToken, csrfCookieOptions,
} from '../../middleware/csrf.middleware.js';

const REFRESH_COOKIE = 'refreshToken';

/**
 * The refresh cookie's attributes. ONE function, and one flag behind them.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * FE-2 STEP 2. THIS COOKIE HAS NEVER REACHED THE API IN PRODUCTION.
 *
 * It was `sameSite: env.isProduction ? 'strict' : 'lax'`. This deployment is
 * Firebase Hosting → EC2, which is cross-site, and a Strict cookie is not sent
 * on a cross-site request AT ALL. So the cookie has been set on every login and
 * every refresh, stored by the browser, and never sent back — and every session
 * since launch has actually run on the localStorage copy. This step is the
 * first time the cookie works, which is why it cannot be last: removing the
 * localStorage path first would remove the only mechanism that currently works.
 *
 * `secure` and `sameSite` are derived from ONE flag rather than written as two
 * literals, because the invalid combination — `SameSite=None` without `Secure`
 * — is a cookie the browser discards silently, and two independent settings is
 * a way to express it. Here it is not expressible. `config/env.js` refuses at
 * boot if the flag is set without an HTTPS `API_PUBLIC_URL`.
 *
 * `maxAge` reads the parsed refresh lifetime rather than restating seven days.
 * A cookie outliving its session row, or the reverse, is a sign-out with no
 * error behind it — and the literal here was unrelated to the value the Session
 * row and the JWT were built from.
 *
 * `path` stays '/' rather than narrowing to the auth routes: `logout` clears
 * the cookie, and a clear on a different path is a cookie that survives
 * sign-out.
 * ─────────────────────────────────────────────────────────────────────────
 */
export function refreshCookieOptions() {
  const crossSite = env.security.cookieCrossSite;
  return {
    httpOnly: true,
    secure: crossSite || env.isProduction,
    sameSite: crossSite ? 'none' : 'lax',
    path: '/',
    maxAge: env.jwt.refreshExpiresInMs,
  };
}

/**
 * What `clearCookie` must be given to actually clear it.
 *
 * A cookie is identified by name, domain and path. Clearing with different
 * attributes than it was set with leaves the original in place — a sign-out
 * that returns 200 and leaves the session credential in the browser. Derived
 * from the same function rather than repeating `{ path: '/' }` at each of the
 * four call sites, which is how the two drift.
 */
export function clearRefreshCookieOptions() {
  const { httpOnly, secure, sameSite, path } = refreshCookieOptions();
  return { httpOnly, secure, sameSite, path };
}


/**
 * Issues the refresh cookie and its CSRF partner together.
 *
 * ONE function, called at both sites, because the two cookies are a pair: a
 * refresh cookie issued without a matching CSRF cookie is a session that fails
 * the check on its next refresh, and a CSRF cookie rotated without the refresh
 * cookie is a header that no longer matches. A fresh CSRF value per issue
 * rather than a persistent one, so a leaked token expires with the session it
 * was issued alongside.
 */
function issueSessionCookies(res, refreshToken) {
  const options = refreshCookieOptions();
  const csrfToken = newCsrfToken();
  res.cookie(REFRESH_COOKIE, refreshToken, options);
  res.cookie(CSRF_COOKIE, csrfToken, csrfCookieOptions(options));
  // Returned as well: a frontend on another origin cannot read a cookie set on
  // the API's origin, so it takes the value from the response body instead.
  return csrfToken;
}

/** Clears both, on the attributes they were set with. */
function clearSessionCookies(res) {
  const options = clearRefreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE, options);
  res.clearCookie(CSRF_COOKIE, { ...options, httpOnly: false });
}

/**
 * Renders a submitted identifier safe to store in an audit row.
 *
 * For an unknown-email attempt this string is attacker-controlled: it is
 * whatever was typed into the form. It is still worth recording — a run of
 * UNKNOWN_EMAIL rows is how account enumeration is spotted — but it is
 * stripped of control characters (which would break log lines and CSV rows)
 * and bounded in length before it goes anywhere near a document.
 */
const UNAUTHENTICATED_ACTOR = Object.freeze({ name: 'Unauthenticated', role: '', employeeId: '' });

function safeIdentifier(value) {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 160);
}

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  let result;
  try {
    result = await authService.login({
      email,
      password,
      userAgent: req.headers['user-agent'] || '',
      ipAddress: req.ip,
    });
  } catch (err) {
    // Every failed sign-in is recorded. Before this, the four failure paths in
    // authService.login threw without leaving any trace: a brute-force run
    // against a real account produced no audit rows at all, and a lockout was
    // visible only in an application log line. §3 and §8 both require the
    // attempt itself to be auditable.
    //
    // `req` is passed directly, never spread — see audit.service.readContext.
    // The submitted password is not referenced here and must never be.
    const reason = err?.auditFailureReason ?? 'UNEXPECTED_ERROR';
    const attempted = safeIdentifier(email);

    await audit.record(req, {
      action: 'auth.login_failed',
      module: 'Authentication',
      page: '/login',
      entityType: 'User',
      entityId: err?.auditActor?.id ?? '',
      description: `Failed sign-in attempt for ${attempted || 'an unspecified address'}.`,
      severity: 'warning',
      status: 'Failure',
      failureReason: reason,
      // The row is attributed to the account that was TARGETED, so that
      // "show me everything touching this account" surfaces attempts against
      // it. That is the security question actually asked of a failed-login
      // trail. It is not a claim that the account holder did anything — the
      // description says "attempt", and the IP, user agent and device columns
      // are what distinguish one attempt from another.
      //
      // When the address matches no account there is no identity to record,
      // so the row says so rather than inheriting the model's 'System'
      // default, which would read as the server having acted.
      actor: err?.auditActor ?? UNAUTHENTICATED_ACTOR,
    });

    if (err?.auditAccountLocked) {
      await audit.record(req, {
        action: 'auth.account_locked',
        module: 'Authentication',
        page: '/login',
        entityType: 'User',
        entityId: err?.auditActor?.id ?? '',
        description: `Account ${attempted} locked after ${err.auditFailedAttempts} consecutive failed sign-in attempts.`,
        severity: 'critical',
        status: 'Failure',
        failureReason: 'ACCOUNT_LOCKED_TRIGGERED',
        actor: err?.auditActor ?? UNAUTHENTICATED_ACTOR,
      });
    }

    throw err;
  }

  /*
   * The refresh token is set as an httpOnly cookie so it is not reachable from
   * JavaScript, alongside the readable CSRF token the client echoes back. The
   * body copy below is what older clients still use; FE-2 step 6 removes it.
   */
  const csrfToken = issueSessionCookies(res, result.refreshToken);

  // `{ ...req, user }` was used here to inject the freshly authenticated user.
  // A spread copies own enumerable properties only, and Express defines
  // `req.ip` as a getter on the request prototype, so the IP address was
  // silently dropped from the successful-login row — the single most
  // security-relevant event in the system. The actor is now passed in the
  // options and `req` is handed over untouched.
  //
  // `result.user.id` is the EMPLOYEE id when the account is linked to an
  // employee record (see User.toAuthUser), so the previous code also pointed
  // the `actor` field — declared `ref: 'User'` — at an Employee document.
  // `userId` is the User id.
  await audit.record(req, {
    action: 'auth.login',
    module: 'Authentication',
    page: '/login',
    entityType: 'User',
    entityId: result.user.userId,
    description: `${result.user.email} signed in successfully.`,
    actor: {
      id: result.user.userId,
      employeeId: result.user.employeeId ?? '',
      name: result.user.name,
      role: result.user.role,
    },
  });

  return sendSuccess(res, {
    message: 'Signed in successfully.',
    data: {
      user: result.user,
      token: result.accessToken,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
      mustChangePassword: result.mustChangePassword,
    },
  });
});

export const logout = asyncHandler(async (req, res) => {
  /* Cookie first, for the same reason as `refresh` below. The stakes are lower
   * here — the worst case is revoking the wrong session rather than revoking
   * every session — but the precedence has to be the same in both places or the
   * two disagree about which token is authoritative. */
  const refreshToken = req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken;
  await authService.logout({ refreshToken, userId: req.user?.id });
  clearSessionCookies(res);

  await audit.record(req, {
    action: 'auth.logout',
    module: 'Authentication',
    entityType: 'User',
    entityId: req.user?.id,
    description: `${req.user?.email || 'A user'} signed out.`,
  });

  return sendSuccess(res, { message: 'Signed out successfully. This session has been terminated.', data: null });
});

export const logoutAll = asyncHandler(async (req, res) => {
  await authService.logoutAllDevices(req.user.id);
  clearSessionCookies(res);

  await audit.record(req, {
    action: 'auth.logout_all',
    module: 'Authentication',
    entityType: 'User',
    entityId: req.user.id,
    description: 'All active sessions were revoked.',
    severity: 'warning',
  });

  return sendSuccess(res, { message: 'All active sessions have been signed out.', data: null });
});

export const refresh = asyncHandler(async (req, res) => {
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * FE-2 STEP 1. THE COOKIE WINS, AND THIS ONE LINE IS WHY THE SEQUENCE IS SAFE.
   *
   * It read `req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE]` — the
   * body first. `authService.refresh` ROTATES on every call: it revokes the
   * presented session row and creates a new one with a new `sessionId`.
   *
   * So any window in which a client holds a stale copy in localStorage while
   * the server has already rotated the cookie ends with that client presenting
   * a spent token. Its `sid` names a row that is already revoked, `isActive()`
   * is false, and the request is refused 401 — which the frontend turns into a
   * sign-out. Multiply by every logged-in user holding a stale copy and that is
   * the outage. FE-2 creates exactly that window, because the point of it is to
   * stop the client storing the body token at all.
   *
   * NOT the replay branch, which is what this comment first claimed. A hash
   * mismatch does revoke the whole session, but rotation cannot reach it:
   * `refreshTokenHash` is written once at session creation and never rewritten,
   * and no two tokens share a `sid`, so an ACTIVE row's hash can only disagree
   * if the row was tampered with. Narrower blast radius than first stated — the
   * user's other sessions survive — and the same outcome for the client in
   * front of you. See verify-fe2-step1.mjs §3, which proves both halves.
   *
   * With the cookie first, the value the server itself last issued is the one
   * that is checked, and a stale body copy is simply not consulted. Backward
   * compatible in both directions: a client with no cookie still works through
   * the body, and a client with both now uses the fresher of the two.
   *
   * Nothing else in FE-2 may ship before this has.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const cookieToken = req.cookies?.[REFRESH_COOKIE];
  const bodyToken = req.body?.refreshToken;
  const refreshToken = cookieToken || bodyToken;

  /* Measured, not assumed — step 5 of the sequence waits on these counts. See
   * refreshSource.js for what each one means and why they are per process. */
  recordRefreshSource({ hasCookie: Boolean(cookieToken), hasBody: Boolean(bodyToken) });

  const result = await authService.refresh({
    refreshToken,
    userAgent: req.headers['user-agent'] || '',
    ipAddress: req.ip,
  });

  const csrfToken = issueSessionCookies(res, result.refreshToken);

  return sendSuccess(res, {
    message: 'Session refreshed.',
    data: {
      user: result.user,
      token: result.accessToken,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
    },
  });
});

export const me = asyncHandler(async (req, res) => {
  const user = await authService.getCurrentUser(req.user.id);
  return sendSuccess(res, { message: 'Current user resolved.', data: { user, token: null } });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const result = await authService.requestPasswordReset(req.body.email);

  await audit.record(req, {
    action: 'auth.forgot_password',
    module: 'Authentication',
    description: `Password reset requested for ${req.body.email}.`,
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: `If an account exists for ${req.body.email}, password reset instructions have been sent to that address.`,
    data: env.security.exposeResetToken ? { resetToken: result.token } : null,
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  await authService.resetPassword(req.body);

  await audit.record(req, {
    action: 'auth.reset_password',
    module: 'Authentication',
    description: 'A password was reset via a reset token.',
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: 'Your password has been reset. You can now sign in with your new credentials.',
    data: null,
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const result = await authService.changePassword({
    userId: req.user.id,
    currentPassword: req.body.currentPassword,
    newPassword: req.body.newPassword,
    sessionId: req.sessionId,
    userAgent: req.headers['user-agent'] || '',
    ipAddress: req.ip,
  });
  // Every token was invalidated; this device continues on the replacement.
  const csrfToken = issueSessionCookies(res, result.refreshToken);

  await audit.record(req, {
    action: 'auth.change_password',
    module: 'Authentication',
    entityType: 'User',
    entityId: req.user.id,
    description: 'Password changed by the account owner.',
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: 'Your password has been updated. For security, other devices have been signed out.',
    data: {
      user: result.user,
      token: result.accessToken,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
    },
  });
});

export const sessions = asyncHandler(async (req, res) => {
  const list = await authService.listSessions(req.user.id);
  return sendSuccess(res, {
    message: 'Active sessions retrieved.',
    data: list.map((s) => ({
      id: String(s._id),
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
    })),
  });
});

export default { login, logout, logoutAll, refresh, me, forgotPassword, resetPassword, changePassword, sessions };
