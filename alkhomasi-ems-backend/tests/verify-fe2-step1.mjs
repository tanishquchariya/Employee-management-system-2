/**
 * FE-2 STEP 1 — the refresh token the server reads is the one the server issued.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT WENT WRONG, AND WHY IT IS AN OUTAGE RATHER THAN A BUG
 *
 * `auth.controller.refresh` read `req.body?.refreshToken || req.cookies?.[...]`
 * — the body first. `authService.refresh` ROTATES on every call: it revokes the
 * presented session row and creates a new one under a new `sessionId`.
 *
 * So a client that keeps a copy of the refresh token in localStorage while the
 * server has already rotated the cookie presents a spent token whose `sid`
 * names an already-revoked row. The request is refused 401 and the client signs
 * the user out. Every client holding a stale copy, at roughly the same moment —
 * and FE-2 is what creates the stale copies, by design.
 *
 * §3 below corrects the first reading of this, which named the replay branch.
 *
 * Step 1 flips the precedence to cookie-first. These tests are what say it
 * worked.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE THREE TESTS, AND WHY THE THIRD IS THE ONLY ONE THAT REACHES THE FAILURE
 *
 *   1. Cookie only            — the new path works.
 *   2. Body only              — the old path still works (nothing is broken
 *                               for a client that has no cookie yet).
 *   3. Cookie AND a STALE body copy — the pre-rotation token is present and
 *                               must not be consulted.
 *
 * Tests 1 and 2 both pass under the OLD precedence: with only one token
 * present, which one is preferred cannot be observed. Only test 3 has two
 * tokens to choose between, and only test 3 makes the wrong choice fatal.
 *
 * Test 3 is paired with 3b, which presents the same spent token ALONE and
 * requires the session to be destroyed. Without 3b, test 3 would also pass if
 * the replay branch had quietly stopped working — a green light for the wrong
 * reason. 3b is the non-vacuity guard: it proves the stale token really is
 * poison, so test 3's success can only be the cookie having been preferred.
 *
 * The last section re-runs test 3 against a MUTATED copy of the controller
 * with the original body-first precedence restored, and requires it to fail.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THE HARNESS DOES AND DOES NOT PROVE
 *
 * It executes the real `auth.controller.js` and `auth.service.js` against a
 * mutating in-memory store (`stub-session-db.mjs`) and a round-tripping token
 * stub (`stub-jwt-functional.mjs`). It proves branch selection and the session
 * rows that result. It proves NOTHING about MongoDB, about cryptography, or
 * about what a browser sends — the cookie actually reaching the API
 * cross-origin is step 2's problem and cannot be tested here.
 *
 * The session under test is issued by `authService.login`, not assembled by
 * this file, so no part of the fixture is built from the test's own idea of
 * what a valid session row looks like.
 *
 *     npm test -- verify-fe2-step1
 * ─────────────────────────────────────────────────────────────────────────
 */
import { register } from 'node:module';
register(new URL('./stubs/audit/loader-auth.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/* DYNAMIC: static imports resolve before register() runs, and these modules
 * reach winston, dotenv, zod, mongoose, jsonwebtoken and bcryptjs. */
const controller = await import('../src/modules/auth/auth.controller.js');
const authService = await import('../src/modules/auth/auth.service.js');
const store = await import('./stubs/audit/stub-session-db.mjs');
const bcrypt = await import('./stubs/audit/stub-bcryptjs-functional.mjs');
const { refreshSourceCounts, resetRefreshSourceCounts } = await import('../src/modules/auth/refreshSource.js');

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    const r = await fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

/* ================================================================== *
 *  HARNESS
 * ================================================================== */

const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTROLLER = path.join(HERE, 'src/modules/auth/auth.controller.js');
const MUTANT = path.join(HERE, 'src/modules/auth/__mutant.auth.controller.js');

const EMAIL = 'ops@alkhomasi.example';
const PASSWORD = 'C0rrect!Horse';

function makeRes(onResponse) {
  const res = { statusCode: 200, body: null, cookies: {}, cleared: [] };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (payload) => { res.body = payload; onResponse(); return res; };
  res.send = () => { onResponse(); return res; };
  res.cookie = (name, value, options) => { res.cookies[name] = { value, options }; return res; };
  res.clearCookie = (name) => { res.cleared.push(name); return res; };
  return res;
}

/* `asyncHandler` returns undefined and routes rejections to next(), so neither
 * awaiting the handler nor catching around it observes the outcome. The only
 * two exits are a response being written and next() being called; this settles
 * on whichever happens. */
function invoke(handler, req) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    const res = makeRes(() => done({ res, error: null }));
    handler(req, res, (err) => done({ res, error: err ?? new Error('next() called with no error') }));
  });
}

const refreshRequest = ({ cookie, body }) => ({
  cookies: cookie ? { refreshToken: cookie } : {},
  body: body ? { refreshToken: body } : {},
  headers: { 'user-agent': 'verify-fe2-step1' },
  ip: '203.0.113.9',
});

/** A real sign-in: the session and its token come from the application. */
async function signIn() {
  store.resetStores();
  resetRefreshSourceCounts();
  store.seed('User', [{
    _id: 'user-1',
    __model: 'User',
    name: 'Ops User',
    email: EMAIL,
    /* Encoded by the stub itself rather than written out here, so this file
     * carries no opinion about the digest format. */
    password: bcrypt.hashSync(PASSWORD),
    role: 'HR Admin',
    isActive: true,
    tokenVersion: 0,
    failedLoginAttempts: 0,
    lockedUntil: null,
    employeeId: null,
  }]);
  store.seed('Session', []);
  const result = await authService.login({
    email: EMAIL, password: PASSWORD, userAgent: 'verify-fe2-step1', ipAddress: '203.0.113.9',
  });
  return result.refreshToken;
}

const sessions = () => store.rowsOf('Session');
const activeSessions = () => sessions().filter((s) => !s.revokedAt && s.expiresAt > new Date());
const issuedToken = (res) => res.body?.data?.refreshToken ?? null;

/* ================================================================== *
 *  0. THE HARNESS ITSELF
 *     A test whose setup silently does nothing reports whatever the
 *     first assertion happens to like. These four say the fixture is
 *     real before anything is concluded from it.
 * ================================================================== */
console.log('\n0. Harness preconditions');

await check('sign-in issues exactly one session row', async () => {
  const t0 = await signIn();
  if (!t0) return 'login returned no refresh token';
  if (sessions().length !== 1) return `expected 1 session row, got ${sessions().length}`;
  return activeSessions().length === 1 ? true : 'the issued session is not active';
});

await check('the store actually mutates (updateOne is not a no-op)', async () => {
  await signIn();
  const before = sessions()[0];
  if (before.revokedAt) return 'seeded session was already revoked';
  const Session = store.models.Session;
  await Session.updateOne({ _id: before._id }, { $set: { revokedAt: new Date() } });
  return sessions()[0].revokedAt ? true : 'updateOne did not change the row — every revocation assertion below would be vacuous';
});

await check('the jwt stub round-trips and rotation is observable', async () => {
  const jwt = await import('./stubs/audit/stub-jwt-functional.mjs');
  const a = jwt.sign({ sub: 'u', sid: 's', type: 'refresh' }, 'secret');
  const b = jwt.sign({ sub: 'u', sid: 's', type: 'refresh' }, 'secret');
  if (a === b) return 'two signings produced the same string — a rotation could never be seen';
  const payload = jwt.verify(a);
  return payload.sid === 's' && payload.type === 'refresh' ? true : 'payload did not survive the round trip';
});

await check('a spent token is genuinely spent (hashes differ after rotation)', async () => {
  const t0 = await signIn();
  const { error } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (error) return `the first refresh failed: ${error.message}`;
  const stored = sessions().map((s) => s.refreshTokenHash);
  const crypto = await import('crypto');
  const h0 = crypto.createHash('sha256').update(t0).digest('hex');
  return stored.filter((h) => h === h0).length === 1
    ? true
    : 'the spent token hash is not uniquely identifiable in the store';
});

/* ================================================================== *
 *  TEST 1 — cookie only
 * ================================================================== */
console.log('\n1. Refresh with the cookie only');

await check('cookie-only refresh succeeds', async () => {
  const t0 = await signIn();
  const { res, error } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (error) return `refresh failed: ${error.message}`;
  return res.body?.success === true ? true : `unexpected envelope: ${JSON.stringify(res.body)}`;
});

await check('cookie-only refresh rotates the token', async () => {
  const t0 = await signIn();
  const { res } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  const t1 = issuedToken(res);
  if (!t1) return 'no refresh token in the response body';
  return t1 !== t0 ? true : 'the same token came back — nothing rotated';
});

await check('cookie-only refresh re-sets the cookie to the NEW token', async () => {
  const t0 = await signIn();
  const { res } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  const set = res.cookies.refreshToken;
  if (!set) return 'no refresh cookie was set on the response';
  return set.value === issuedToken(res) && set.value !== t0
    ? true
    : 'the cookie was not updated to the newly issued token';
});

await check('cookie-only refresh revokes the old session and opens exactly one new one', async () => {
  const t0 = await signIn();
  const old = sessions()[0]._id;
  await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (sessions().length !== 2) return `expected 2 session rows, got ${sessions().length}`;
  const previous = sessions().find((s) => s._id === old);
  if (!previous?.revokedAt) return 'the presented session was not revoked';
  return activeSessions().length === 1 ? true : `expected 1 active session, got ${activeSessions().length}`;
});

await check('cookie-only refresh is counted as `cookie`', async () => {
  const t0 = await signIn();
  await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  const c = refreshSourceCounts();
  return c.cookie === 1 && c.bodyOnly === 0 && c.bothPresent === 0 && c.neither === 0
    ? true
    : `unexpected counts ${JSON.stringify(c)}`;
});

/* ================================================================== *
 *  TEST 2 — body only (a client with no cookie yet)
 * ================================================================== */
console.log('\n2. Refresh with the body only — backward compatibility');

await check('body-only refresh still succeeds', async () => {
  const t0 = await signIn();
  const { res, error } = await invoke(controller.refresh, refreshRequest({ body: t0 }));
  if (error) return `refresh failed: ${error.message}`;
  return res.body?.success === true ? true : `unexpected envelope: ${JSON.stringify(res.body)}`;
});

await check('body-only refresh rotates and revokes exactly as the cookie path does', async () => {
  const t0 = await signIn();
  const old = sessions()[0]._id;
  const { res } = await invoke(controller.refresh, refreshRequest({ body: t0 }));
  const t1 = issuedToken(res);
  if (!t1 || t1 === t0) return 'no rotation on the body path';
  if (!sessions().find((s) => s._id === old)?.revokedAt) return 'the presented session was not revoked';
  return activeSessions().length === 1 ? true : `expected 1 active session, got ${activeSessions().length}`;
});

await check('body-only refresh is counted as `bodyOnly`', async () => {
  const t0 = await signIn();
  await invoke(controller.refresh, refreshRequest({ body: t0 }));
  const c = refreshSourceCounts();
  return c.bodyOnly === 1 && c.cookie === 0 && c.bothPresent === 0
    ? true
    : `unexpected counts ${JSON.stringify(c)}`;
});

/* ================================================================== *
 *  TEST 3 — the specific failure: a fresh cookie and a STALE body copy
 * ================================================================== */
console.log('\n3. Cookie plus a pre-rotation body copy — the failure mode');

/** Sign in, refresh once, and hand back both the spent and the current token. */
async function rotateOnce() {
  const t0 = await signIn();
  const { res, error } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (error) throw new Error(`setup rotation failed: ${error.message}`);
  return { spent: t0, current: issuedToken(res) };
}

await check('3b (non-vacuity) — the spent token ALONE is refused, and the client is signed out', async () => {
  const { spent, current } = await rotateOnce();
  const before = sessions().length;
  const { error } = await invoke(controller.refresh, refreshRequest({ body: spent }));
  if (!error) return 'presenting a spent token SUCCEEDED — nothing in test 3 below would then prove anything';
  if (sessions().length !== before) return 'a new session was issued for a spent token';
  if (!current) return 'setup produced no current token';
  if (error.statusCode !== 401) return `expected a 401, got ${error.statusCode}`;
  return /no longer valid/i.test(error.message)
    ? true
    : `refused, but not on the revoked-session branch: ${error.message}`;
});

/*
 * WHICH BRANCH, EXACTLY — a correction to what this file first asserted.
 *
 * The original reading was that a stale token trips the REPLAY branch and
 * revokes the whole session. It does not, and the two checks below are why.
 *
 * Rotation revokes the presented session row and CREATES a new row with a
 * newly generated `sessionId`. A spent token's `sid` therefore points at a row
 * that is already revoked, so `!session.isActive()` fires first and the hash is
 * never compared. The replay branch is real — the check below reaches it by
 * corrupting a stored hash directly — but nothing in normal operation can route
 * to it, because `refreshTokenHash` is written once at session creation and
 * never rewritten, and no two tokens ever share a `sid`.
 *
 * The consequence for the user is unchanged and is still the reason step 1
 * exists: a 401 on refresh, which the client turns into a sign-out. The blast
 * radius is narrower than first stated — the user's OTHER sessions survive —
 * but every client holding a stale copy is signed out, all at once.
 */
await check('the replay branch is live — a corrupted stored hash does revoke wholesale', async () => {
  const { current } = await rotateOnce();
  const active = activeSessions()[0];
  active.refreshTokenHash = 'not-the-hash-of-any-token';
  const { error } = await invoke(controller.refresh, refreshRequest({ cookie: current }));
  if (!error) return 'a hash mismatch was accepted — the replay branch does not work at all';
  if (!/terminated|mismatch/i.test(error.message)) return `wrong branch: ${error.message}`;
  return activeSessions().length === 0 ? true : 'the replay branch fired without revoking the session';
});

await check('rotation can never reach the replay branch — the stored hash is written once', () => {
  const svc = strip(fs.readFileSync(path.join(HERE, 'src/modules/auth/auth.service.js'), 'utf8'));
  /* A write is `refreshTokenHash:` in an object literal or a `$set`. A read is
   * `session.refreshTokenHash`. If a second write ever appears, a rotation
   * could leave an ACTIVE row whose hash disagrees, and the wholesale revoke
   * becomes reachable — at which point this suite's premise needs revisiting. */
  const writes = (svc.match(/refreshTokenHash\s*:/g) ?? []).length;
  return writes === 1 ? true : `refreshTokenHash is assigned ${writes} times; expected exactly 1`;
});

await check('3 — cookie plus stale body SUCCEEDS', async () => {
  const { spent, current } = await rotateOnce();
  const { res, error } = await invoke(controller.refresh, refreshRequest({ cookie: current, body: spent }));
  if (error) return `the refresh failed: ${error.message}`;
  return res.body?.success === true ? true : `unexpected envelope: ${JSON.stringify(res.body)}`;
});

await check('3 — the stale body copy is never consulted (session survives, new one issued)', async () => {
  const { spent, current } = await rotateOnce();
  const before = sessions().length;
  const { res } = await invoke(controller.refresh, refreshRequest({ cookie: current, body: spent }));
  if (sessions().length !== before + 1) return 'no new session was issued — this was not a normal rotation';
  if (activeSessions().length !== 1) return `expected exactly 1 active session, got ${activeSessions().length} — the wholesale revoke fired`;
  const t2 = issuedToken(res);
  return t2 && t2 !== current && t2 !== spent ? true : 'the response did not carry a freshly issued token';
});

await check('3 — the reissued cookie is the new token, not the stale one', async () => {
  const { spent, current } = await rotateOnce();
  const { res } = await invoke(controller.refresh, refreshRequest({ cookie: current, body: spent }));
  const set = res.cookies.refreshToken;
  if (!set) return 'no cookie set on the response';
  return set.value !== spent && set.value !== current && set.value === issuedToken(res)
    ? true
    : 'the cookie was not replaced with the newly issued token';
});

await check('3 — both-present traffic is counted as `bothPresent`', async () => {
  const { spent, current } = await rotateOnce();
  resetRefreshSourceCounts();
  await invoke(controller.refresh, refreshRequest({ cookie: current, body: spent }));
  const c = refreshSourceCounts();
  return c.bothPresent === 1 && c.cookie === 0 && c.bodyOnly === 0
    ? true
    : `unexpected counts ${JSON.stringify(c)}`;
});

/* ================================================================== *
 *  4. LOGOUT USES THE SAME PRECEDENCE
 *     Two places read this cookie. If they disagree about which token
 *     is authoritative, a sign-out revokes a session the user is not on.
 * ================================================================== */
console.log('\n4. Logout reads the cookie first, for the same reason');

await check('logout with cookie and stale body revokes the CURRENT session', async () => {
  const { spent, current } = await rotateOnce();
  const currentRow = activeSessions()[0];
  const req = refreshRequest({ cookie: current, body: spent });
  req.user = { id: 'user-1', email: EMAIL };
  const { error } = await invoke(controller.logout, req);
  if (error) return `logout failed: ${error.message}`;
  const after = sessions().find((s) => s._id === currentRow._id);
  return after?.revokedAt ? true : 'the session the user was actually on is still active after signing out';
});

/* ================================================================== *
 *  5. REVERSE TEST — restore the defect and require the suite to catch it
 *     Rule 11: the mutation is code too. Each one is asserted to have
 *     changed the text before its effect is believed.
 * ================================================================== */
console.log('\n5. Reverse test — the original precedence must fail test 3');

async function withMutant(find, replace, body) {
  const source = fs.readFileSync(CONTROLLER, 'utf8');
  const occurrences = source.split(find).length - 1;
  if (occurrences !== 1) throw new Error(`mutation target appears ${occurrences} times, expected exactly 1: ${find}`);
  const mutated = source.replace(find, replace);
  if (mutated === source) throw new Error('the mutation changed nothing — a no-op mutation reads exactly like a guard that catches nothing');
  fs.writeFileSync(MUTANT, mutated, 'utf8');
  try {
    /* A cache-busting query so repeated mutations are not served the first copy. */
    const mod = await import(`../src/modules/auth/__mutant.auth.controller.js?v=${Date.now()}`);
    return await body(mod);
  } finally {
    fs.unlinkSync(MUTANT);
  }
}

await check('mutant: body-first precedence — test 3 fails (the refresh is refused)', async () => {
  return withMutant(
    'const refreshToken = cookieToken || bodyToken;',
    'const refreshToken = bodyToken || cookieToken;',
    async (mutant) => {
      const { spent, current } = await rotateOnce();
      const before = sessions().length;
      const { error } = await invoke(mutant.refresh, refreshRequest({ cookie: current, body: spent }));
      if (!error) return 'NOT CAUGHT — body-first precedence still passed test 3';
      if (sessions().length !== before) return 'NOT CAUGHT — the refresh failed but still issued a session';
      return /no longer valid/i.test(error.message)
        ? true
        : `caught, but on the wrong branch: ${error.message}`;
    }
  );
});

await check('mutant: body-first precedence — tests 1 and 2 still PASS', async () => {
  /* This is the point of the third test. If the single-token cases caught the
   * defect, test 3 would be redundant; they do not, so it is not. */
  return withMutant(
    'const refreshToken = cookieToken || bodyToken;',
    'const refreshToken = bodyToken || cookieToken;',
    async (mutant) => {
      const a = await signIn();
      const r1 = await invoke(mutant.refresh, refreshRequest({ cookie: a }));
      if (r1.error) return `cookie-only broke under the mutant: ${r1.error.message}`;
      const b = await signIn();
      const r2 = await invoke(mutant.refresh, refreshRequest({ body: b }));
      if (r2.error) return `body-only broke under the mutant: ${r2.error.message}`;
      return true;
    }
  );
});

await check('mutant: logout body-first — the wrong session is revoked', async () => {
  return withMutant(
    'const refreshToken = req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken;',
    'const refreshToken = req.body?.refreshToken || req.cookies?.[REFRESH_COOKIE];',
    async (mutant) => {
      const { spent, current } = await rotateOnce();
      const currentRow = activeSessions()[0];
      const req = refreshRequest({ cookie: current, body: spent });
      req.user = { id: 'user-1', email: EMAIL };
      await invoke(mutant.logout, req);
      const after = sessions().find((s) => s._id === currentRow._id);
      return after?.revokedAt
        ? 'NOT CAUGHT — the current session was revoked anyway'
        : true;
    }
  );
});

await check('mutant: recordRefreshSource removed — the counter checks notice', async () => {
  return withMutant(
    '  recordRefreshSource({ hasCookie: Boolean(cookieToken), hasBody: Boolean(bodyToken) });',
    '  /* removed by mutation */',
    async (mutant) => {
      const t0 = await signIn();
      resetRefreshSourceCounts();
      await invoke(mutant.refresh, refreshRequest({ cookie: t0 }));
      const c = refreshSourceCounts();
      return c.cookie === 0 && c.bodyOnly === 0 && c.bothPresent === 0
        ? true
        : `NOT CAUGHT — counts still moved: ${JSON.stringify(c)}`;
    }
  );
});

await check('no mutant file is left behind', () => (fs.existsSync(MUTANT) ? 'the mutant controller was not cleaned up' : true));

/* ================================================================== *
 *  5b. ROTATION HARDENING — atomic claim, family reuse, idle timeout
 * ================================================================== */
console.log('\n5b. Rotation hardening');

await check('two concurrent refreshes with ONE token: exactly one succeeds', async () => {
  const t0 = await signIn();
  const [a, b] = await Promise.all([
    invoke(controller.refresh, refreshRequest({ cookie: t0 })),
    invoke(controller.refresh, refreshRequest({ cookie: t0 })),
  ]);
  const wins = [a, b].filter((r) => !r.error).length;
  if (wins !== 1) return `${wins} refreshes succeeded — the session forked`;
  return activeSessions().length === 1 ? true : `expected 1 active session, got ${activeSessions().length}`;
});

await check('a rotated token re-presented within the grace window is refused, family kept', async () => {
  const { spent } = await rotateOnce();
  const { error } = await invoke(controller.refresh, refreshRequest({ body: spent }));
  if (!error) return 'the spent token was accepted';
  return activeSessions().length === 1 ? true : 'a multi-tab race would have signed the user out everywhere';
});

await check('a rotated token re-presented later revokes the WHOLE family', async () => {
  const { spent, current } = await rotateOnce();
  const spentRow = sessions().find((s) => s.revokedAt);
  spentRow.revokedAt = new Date(Date.now() - 60_000);
  const { error } = await invoke(controller.refresh, refreshRequest({ body: spent }));
  if (!error || !/no longer valid/i.test(error.message)) return `unexpected outcome: ${error?.message ?? 'accepted'}`;
  if (activeSessions().length !== 0) return 'the session descended from the stolen token is still active';
  const after = await invoke(controller.refresh, refreshRequest({ cookie: current }));
  return after.error ? true : 'the current token still refreshes after reuse was detected';
});

await check('rotation carries the family forward', async () => {
  await rotateOnce();
  const families = new Set(sessions().map((s) => s.familyId));
  return families.size === 1 && !families.has(undefined) ? true : `families: ${[...families].join(', ')}`;
});

await check('refresh enforces the idle timeout', async () => {
  const t0 = await signIn();
  sessions()[0].lastActivityAt = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  const { error } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (!error) return 'an idle session was refreshed';
  return /inactivity/i.test(error.message) ? true : `refused on another branch: ${error.message}`;
});

await check('the refresh body carries the CSRF token, equal to the cookie', async () => {
  const t0 = await signIn();
  const { res, error } = await invoke(controller.refresh, refreshRequest({ cookie: t0 }));
  if (error) return error.message;
  const token = res.body?.data?.csrfToken;
  if (!token) return 'no data.csrfToken in the refresh response';
  return token === res.cookies.csrfToken?.value ? true : 'body and cookie CSRF tokens differ';
});

/* ================================================================== *
 *  6. SOURCE PROPERTIES
 * ================================================================== */
console.log('\n6. Source properties');

const controllerSource = strip(fs.readFileSync(CONTROLLER, 'utf8'));

await check('no remaining body-before-cookie read in the controller', () => {
  const bad = /req\.body\??\.\??\[?['"]?refreshToken['"]?\]?\s*\|\|\s*req\.cookies/;
  return bad.test(controllerSource) ? 'a body-first read survives in auth.controller.js' : true;
});

await check('refreshSource holds presence booleans, never a token', async () => {
  const src = strip(fs.readFileSync(path.join(HERE, 'src/modules/auth/refreshSource.js'), 'utf8'));
  if (/refreshToken|cookieToken|bodyToken/.test(src)) return 'a token value reaches the counter module';
  return /hasCookie/.test(src) && /hasBody/.test(src) ? true : 'the module does not take presence booleans';
});

await check('the counters are exposed on /health and do not affect the verdict', async () => {
  const app = strip(fs.readFileSync(path.join(HERE, 'src/app.js'), 'utf8'));
  if (!/refreshSourceCounts\(\)/.test(app)) return '/health does not report the refresh-source counts';
  const healthy = app.match(/healthy[^\n]*/g) ?? [];
  return healthy.some((l) => /refreshSource/i.test(l))
    ? 'the health verdict depends on the counters — an instrument must not decide the outcome'
    : true;
});

/* ================================================================== */
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { failures.forEach((f) => console.log(`  - ${f}`)); process.exit(1); }
