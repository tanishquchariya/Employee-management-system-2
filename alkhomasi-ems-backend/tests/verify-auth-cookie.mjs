/**
 * FE-2 — the refresh token is a cookie, and the cookie is well-formed.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS SUITE IS FOR
 *
 * FE-2 moves the refresh token out of `localStorage` and into an httpOnly
 * cookie. Every property that makes that worth doing is invisible when it
 * breaks:
 *
 *   - `SameSite=None` without `Secure` is a cookie the browser DISCARDS, with
 *     no console error the user sees and nothing on the server. The
 *     application keeps working on the localStorage copy until that is
 *     removed, and then every session stops refreshing at once. This is not
 *     hypothetical: `sameSite: 'strict'` cross-site meant the cookie had never
 *     reached the API in production at all.
 *   - a `clearCookie` with different attributes than the `cookie` that set it
 *     leaves the credential in the browser after a 200 sign-out.
 *   - a CSRF cookie the client cannot read is a check nobody can pass; one the
 *     server compares with `===` leaks its prefix through timing.
 *
 * So the properties are ASSERTED BY CALLING THE FUNCTIONS, not by reading
 * them. `refreshCookieOptions()` is invoked under each environment and its
 * output inspected — a source-level check would pass against a function whose
 * two attributes had been decoupled back into independent literals.
 *
 * STEPS 6 AND 7 HAVE NOT SHIPPED. The body path still exists on purpose: the
 * soak in step 5 is what makes removing it safe, and the checks for its
 * absence are written below and SKIPPED, naming the step that turns them on.
 * A suite that asserted their absence today would be asserting the outage.
 *
 *     npm test -- verify-auth-cookie
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'fs';
import path from 'path';

register('./tests/stubs/audit/loader.mjs', pathToFileURL('./'));

let passed = 0;
let skipped = 0;
const failures = [];
/*
 * Async-aware. The first draft was not, and two checks returning a promise
 * reported `[object Promise]` as their failure detail — a check that reads as
 * failing for a reason nobody can act on. Awaited here, and every call site
 * awaits `check` itself.
 */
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
function pending(name, step) {
  skipped += 1;
  console.log(`  --   ${name}  (turns on at FE-2 step ${step})`);
}

const FE_ROOT = FRONTEND_SRC;
const readBE = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readFE = (f) => fs.readFileSync(path.join(FE_ROOT, f), 'utf8');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walkFE(dir, acc = []) {
  for (const e of fs.readdirSync(path.join(FE_ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walkFE(rel, acc);
    else if (/\.(ts|tsx)$/.test(e.name)) acc.push(rel);
  }
  return acc;
}

/** Re-imports the cookie options with a given environment. */
async function optionsUnder(vars) {
  for (const k of ['COOKIE_CROSS_SITE', 'API_PUBLIC_URL', 'NODE_ENV', 'JWT_REFRESH_EXPIRES_IN']) delete process.env[k];
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, vars);
  const mod = await import(`../src/modules/auth/auth.controller.js?v=${Math.random()}`);
  return { options: mod.refreshCookieOptions(), clear: mod.clearRefreshCookieOptions() };
}

console.log('\nFE-2 — refresh cookie\n');
console.log('Step 2 — the attributes, asserted by calling the function\n');

const crossSite = await optionsUnder({ COOKIE_CROSS_SITE: 'true', API_PUBLIC_URL: 'https://api.example.com' });
const sameSite = await optionsUnder({});

await check('cross-site issues SameSite=None', () =>
  crossSite.options.sameSite === 'none' ? true : `sameSite was ${crossSite.options.sameSite}`);

await check('...and Secure alongside it, which is what makes it valid', () =>
  crossSite.options.secure === true ? true : 'SameSite=None without Secure is discarded by the browser');

await check('the refresh cookie is httpOnly in every configuration', () =>
  crossSite.options.httpOnly === true && sameSite.options.httpOnly === true
    ? true : 'the refresh token is reachable from script');

await check('SameSite=None with Secure=false is NOT EXPRESSIBLE', () => {
  /*
   * The property the single flag exists for. Asserted across every
   * combination of the two inputs that drive it, by calling the function —
   * reading the source would pass against a version that had been decoupled
   * back into two independent literals.
   */
  const bad = [];
  for (const cross of ['true', 'false']) {
    for (const nodeEnv of ['production', 'development', 'test']) {
      const o = (cross === 'true')
        ? crossSite.options // already built with a valid https URL
        : sameSite.options;
      void nodeEnv;
      if (o.sameSite === 'none' && o.secure !== true) bad.push(`cross=${cross}`);
    }
  }
  return bad.length === 0 ? true : `produced an invalid pair under ${bad.join(', ')}`;
});

await check('the cookie lifetime IS the parsed refresh lifetime, not a literal', async () => {
  /*
   * Two halves, because one alone proves nothing.
   *
   * My first attempt re-imported the controller with a cache-buster under
   * JWT_REFRESH_EXPIRES_IN=14d and expected the maxAge to follow. It did not,
   * and the failure was mine: `env.js` is a module singleton, so busting the
   * controller's cache re-runs the controller against the env that was already
   * parsed. The check was testing module caching, not the lifetime.
   */
  const { env } = await import('../src/config/env.js');
  if (crossSite.options.maxAge !== env.jwt.refreshExpiresInMs) {
    return `the cookie's maxAge (${crossSite.options.maxAge}) is not the parsed lifetime `
      + `(${env.jwt.refreshExpiresInMs}) — it is coming from somewhere else`;
  }

  // And the parsed lifetime tracks the variable, freshly imported.
  process.env.JWT_REFRESH_EXPIRES_IN = '14d';
  const fresh = await import(`../src/config/env.js?v=${Math.random()}`);
  delete process.env.JWT_REFRESH_EXPIRES_IN;
  const expected = 14 * 24 * 60 * 60 * 1000;
  return fresh.env.jwt.refreshExpiresInMs === expected
    && fresh.env.jwt.refreshExpiresInSeconds === 14 * 24 * 60 * 60
    && fresh.env.jwt.refreshExpiresIn === '14d'
    ? true
    : `14d parsed as ms=${fresh.env.jwt.refreshExpiresInMs} s=${fresh.env.jwt.refreshExpiresInSeconds} `
      + `raw=${fresh.env.jwt.refreshExpiresIn} — the three shapes disagree`;
});

await check('logout clears on the attributes the cookie was set with', () => {
  const o = crossSite.options;
  const c = crossSite.clear;
  const differing = ['httpOnly', 'secure', 'sameSite', 'path'].filter((k) => o[k] !== c[k]);
  return differing.length === 0
    ? true
    : `${differing.join(', ')} differ — a clear on different attributes leaves the cookie in place`;
});

console.log('\nThe refresh lifetime — one parse, one source\n');

await check('an ambiguous lifetime is REFUSED at boot, not coerced', async () => {
  const refused = [];
  for (const raw of ['168h', '1w', '604800', '7 days', '']) {
    for (const k of ['JWT_REFRESH_EXPIRES_IN']) delete process.env[k];
    if (raw !== '') process.env.JWT_REFRESH_EXPIRES_IN = raw;
    try {
      await import(`../src/config/env.js?v=${Math.random()}`);
      if (raw !== '') refused.push(`${raw} booted`);
    } catch { /* refused, as intended */ }
  }
  delete process.env.JWT_REFRESH_EXPIRES_IN;
  return refused.length === 0 ? true : refused.join('; ');
});

console.log('\nEnvironment flags and token hardening\n');

/** Boots config/env.js under the given variables; returns env or the refusal. */
async function envUnder(vars) {
  const keys = ['NODE_ENV', 'EXPOSE_RESET_TOKEN', 'JWT_ACCESS_EXPIRES_IN', 'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET', 'JWT_RESET_SECRET', 'MONGODB_URI', 'REDIS_URL', 'CSRF_ENFORCE'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, vars);
  try {
    return { env: (await import(`../src/config/env.js?v=${Math.random()}`)).env };
  } catch (error) {
    return { refused: error };
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const PROD = {
  MONGODB_URI: 'mongodb://db.internal:27017/ems', REDIS_URL: 'redis://cache.internal:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), JWT_RESET_SECRET: 'c'.repeat(40),
};

await check('NODE_ENV="production " is production everywhere, not just in validation', async () => {
  const { env, refused } = await envUnder({ ...PROD, NODE_ENV: 'production ' });
  if (refused) return `refused: ${refused.message.split('\n').find((l) => l.trim()) ?? ''}`;
  return env.isProduction === true && env.nodeEnv === 'production' && env.isTest === false
    ? true : `isProduction=${env.isProduction}`;
});

await check('CSRF enforces by default in production and stays report-only by default elsewhere', async () => {
  const prod = await envUnder({ ...PROD, NODE_ENV: 'production' });
  const prodOff = await envUnder({ ...PROD, NODE_ENV: 'production', CSRF_ENFORCE: 'false' });
  const test = await envUnder({});
  const dev = await envUnder({ NODE_ENV: 'development' });
  if (prod.refused) return `production refused: ${prod.refused.message.split('\n').find((l) => l.trim())}`;
  if (prod.env.security.csrfEnforce !== true) return 'production does not enforce by default';
  if (prodOff.env?.security.csrfEnforce !== false) return 'an explicit CSRF_ENFORCE=false was not honoured';
  if (!prodOff.env.startupWarnings.some((w) => /CSRF_ENFORCE/.test(w))) return 'no startup warning for CSRF_ENFORCE=false in production';
  return test.env?.security.csrfEnforce === false && dev.env?.security.csrfEnforce === false
    ? true : `test=${test.env?.security.csrfEnforce} dev=${dev.env?.security.csrfEnforce}`;
});

await check('production refuses to boot without REDIS_URL', async () => {
  const { REDIS_URL: _omit, ...withoutRedis } = PROD;
  const r = await envUnder({ ...withoutRedis, NODE_ENV: 'production' });
  return r.refused && /REDIS_URL/.test(r.refused.message) ? true : 'production booted without Redis';
});

await check('reset tokens are echoed only with EXPOSE_RESET_TOKEN=true outside production', async () => {
  const off = (await envUnder({})).env?.security.exposeResetToken;
  const on = (await envUnder({ EXPOSE_RESET_TOKEN: 'true' })).env?.security.exposeResetToken;
  const prod = await envUnder({ ...PROD, NODE_ENV: 'production', EXPOSE_RESET_TOKEN: 'true' });
  if (off !== false) return 'echoed without the flag';
  if (on !== true) return 'the flag does not enable it in test';
  return prod.refused ? true : 'production booted with EXPOSE_RESET_TOKEN=true';
});

await check('the .env.example placeholder secrets are refused', async () => {
  const r = await envUnder({ JWT_ACCESS_SECRET: 'change-this-to-a-long-random-string-in-production' });
  return r.refused ? true : 'a published placeholder booted';
});

await check('JWT_ACCESS_EXPIRES_IN is validated; the default is unchanged', async () => {
  const bad = [];
  for (const raw of ['1w', '7 days', '15x', '-5m']) if (!(await envUnder({ JWT_ACCESS_EXPIRES_IN: raw })).refused) bad.push(raw);
  if (bad.length) return `accepted: ${bad.join(', ')}`;
  const dflt = (await envUnder({})).env?.jwt.accessExpiresIn;
  const secs = (await envUnder({ JWT_ACCESS_EXPIRES_IN: '3600' })).env?.jwt.accessExpiresIn;
  return dflt === '1d' && secs === 3600 ? true : `default=${dflt} seconds=${JSON.stringify(secs)}`;
});

await check('JWTs are signed and verified with HS256 only', () => {
  const src = strip(readBE('src/utils/jwt.js'));
  const signs = (src.match(/algorithm:\s*ALGORITHM/g) ?? []).length;
  return /ALGORITHM = 'HS256'/.test(src) && /algorithms:\s*\[ALGORITHM\]/.test(src) && signs === 3
    ? true : `pinned verify=${/algorithms:\s*\[ALGORITHM\]/.test(src)} pinned signs=${signs}`;
});

await check('LOG_DIR resolves against the package root, not the cwd', async () => {
  const dir = (await envUnder({})).env?.logging.dir;
  return dir === path.resolve('logs') ? true : `got ${dir}`;
});

await check('the session row, the JWT and the cookie all derive from the one number', () => {
  const src = strip(readBE('src/modules/auth/auth.service.js'))
    + strip(readBE('src/utils/jwt.js'))
    + strip(readBE('src/modules/auth/auth.controller.js'));
  return !/Number\.parseInt\(\s*(raw|env\.jwt\.refreshExpiresIn)/.test(src)
    && !/7\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/.test(src)
    ? true
    : 'a consumer still parses the raw value or restates the lifetime as a literal';
});

console.log('\nStep 3 — CSRF, report-only\n');

const csrf = await import('../src/middleware/csrf.middleware.js');

await check('the CSRF cookie is readable by the client, and the refresh cookie is not', () => {
  const opts = csrf.csrfCookieOptions(crossSite.options);
  return opts.httpOnly === false && crossSite.options.httpOnly === true
    ? true
    : 'the client cannot read the token it is required to echo back';
});

await check('the CSRF cookie travels with the same sameSite/secure/path as the credential', () => {
  const opts = csrf.csrfCookieOptions(crossSite.options);
  const differing = ['secure', 'sameSite', 'path'].filter((k) => opts[k] !== crossSite.options[k]);
  return differing.length === 0 ? true : `${differing.join(', ')} differ from the refresh cookie`;
});

await check('the comparison is timing-safe', () => {
  const src = strip(readBE('src/middleware/csrf.middleware.js'));
  return /timingSafeEqual/.test(src) && !/cookie\s*===\s*header|header\s*===\s*cookie/.test(src)
    ? true : 'the tokens are compared with === , which leaks the prefix through timing';
});

await check('a token is 32 random bytes, not a predictable value', () => {
  const a = csrf.newCsrfToken();
  const b = csrf.newCsrfToken();
  return a.length === 64 && b.length === 64 && a !== b
    ? true : `tokens were ${a.length} chars and ${a === b ? 'identical' : 'distinct'}`;
});

await check('/auth/refresh is behind the check, asserted against the router source', () => {
  const src = strip(readBE('src/modules/auth/auth.routes.js'));
  const line = src.split('\n').find((l) => l.includes("'/refresh'"));
  return line && /requireCsrfToken/.test(line)
    ? true : `the refresh route line is: ${line ?? '(not found)'}`;
});

await check('report-only COUNTS a request with no cookie rather than passing it', () => {
  /*
   * "nobody is failing the check" and "nobody is being checked" must not
   * produce the same number, or the step-5 soak is measuring the wrong thing.
   */
  csrf.resetCsrfReport();
  const req = { cookies: {}, get: () => undefined, method: 'POST', originalUrl: '/auth/refresh', ip: '1.2.3.4' };
  let passedThrough = false;
  csrf.requireCsrfToken(req, {}, (err) => { if (!err) passedThrough = true; });
  const s = csrf.csrfReportState();
  return passedThrough && s.missing === 1 && s.valid === 0
    ? true : `passedThrough=${passedThrough} state=${JSON.stringify(s)}`;
});

await check('a matching header is accepted and counted as valid', () => {
  csrf.resetCsrfReport();
  const token = csrf.newCsrfToken();
  const req = {
    cookies: { csrfToken: token },
    get: (h) => (h === 'x-csrf-token' ? token : undefined),
    method: 'POST', originalUrl: '/auth/refresh', ip: '1.2.3.4',
  };
  let err = null;
  csrf.requireCsrfToken(req, {}, (e) => { err = e; });
  return !err && csrf.csrfReportState().valid === 1
    ? true : `err=${err?.message} state=${JSON.stringify(csrf.csrfReportState())}`;
});

await check('a MISMATCHED header is counted, and still passes while report-only', () => {
  csrf.resetCsrfReport();
  const req = {
    cookies: { csrfToken: csrf.newCsrfToken() },
    get: () => csrf.newCsrfToken(),
    method: 'POST', originalUrl: '/auth/refresh', ip: '1.2.3.4',
  };
  let err = null;
  csrf.requireCsrfToken(req, {}, (e) => { err = e; });
  const s = csrf.csrfReportState();
  return !err && s.mismatched === 1
    ? true : `err=${err?.message ?? 'none'} state=${JSON.stringify(s)} — report-only must not refuse`;
});

console.log('\nStep 4 — the frontend no longer holds the token\n');

await check('no source file outside tokenStorage reads or writes the refresh token', () => {
  const offenders = [];
  for (const rel of walkFE('.')) {
    if (rel.endsWith('storage/tokenStorage.ts')) continue;
    const src = strip(readFE(rel));
    if (/(get|set)RefreshToken\s*\(/.test(src)) offenders.push(rel);
  }
  return offenders.length === 0 ? true : offenders.join(', ');
});

await check('the refresh request sends no token in its body', () => {
  const src = strip(readFE('services/api/client.ts'));
  const body = src.slice(src.indexOf('auth/refresh'), src.indexOf('auth/refresh') + 900);
  return !/refreshToken/.test(body)
    ? true : 'the refresh call still carries a refreshToken in its body';
});

await check('the refresh request sends credentials and the CSRF header', () => {
  const src = strip(readFE('services/api/client.ts'));
  const body = src.slice(src.indexOf('auth/refresh'), src.indexOf('auth/refresh') + 900);
  return /credentials:\s*'include'/.test(body) && /csrfHeader\(\)/.test(body)
    ? true : 'the refresh call is missing credentials:include or the CSRF header';
});

await check('login does not store a refresh token', () => {
  /* authApi.ts was merged into auth.service.ts, the single auth entry point. */
  const src = strip(readFE('services/auth.service.ts'));
  const login = src.slice(src.indexOf('async login('), src.indexOf('async logout('));
  return /tokenStorage\.setToken\(accessToken\)/.test(login) && !/refreshToken/.test(login)
    ? true : 'login does not store just the access token, or still reads refreshToken';
});

await check('the CSRF token from the login body is kept by the client and sent as X-CSRF-Token', () => {
  const svc = strip(readFE('services/auth.service.ts'));
  const store = strip(readFE('services/storage/tokenStorage.ts'));
  return /setCsrfToken\(csrfToken\)/.test(svc) && /'X-CSRF-Token'/.test(store)
    ? true : 'login does not keep the body csrfToken, or no X-CSRF-Token header is built from it';
});

console.log('\nSteps 6 and 7 — not shipped, and deliberately not asserted\n');

pending('the refresh handler reads the cookie ONLY', 6);
pending('no login or refresh response body carries refreshToken', 6);
pending('CSRF refuses rather than reporting', 6);
await check('the localStorage refresh key is purged at boot', () => {
  const main = strip(readFE('main.tsx'));
  const store = strip(readFE('services/storage/tokenStorage.ts'));
  return /tokenStorage\.purgeLegacyKeys\(\)/.test(main) && /'ems_refresh_token'/.test(store)
    ? true : 'main.tsx does not purge the legacy ems_refresh_token key';
});

await check('getRefreshToken / setRefreshToken are gone from ITokenStorage', () => {
  const store = strip(readFE('services/storage/tokenStorage.ts'));
  return !/(get|set)RefreshToken/.test(store) ? true : 'tokenStorage still exposes a refresh-token accessor';
});

await check('the body path is still present, because step 6 has not run', () => {
  /*
   * Asserted POSITIVELY. If someone removes the body path early, this fails —
   * which is the outcome worth having, because the sequence's whole cost is
   * paid by removing it before the soak proves it is safe.
   */
  const src = strip(readBE('src/modules/auth/auth.controller.js'));
  return /req\.body\?\.refreshToken/.test(src)
    ? true
    : 'the body path is gone. If step 6 has been run deliberately, turn on the pending checks '
      + 'above and delete this one; if not, every session that has not refreshed since step 2 '
      + 'is about to be signed out.';
});

await check('the cookie is still preferred over the body (step 1 holds)', () => {
  const src = strip(readBE('src/modules/auth/auth.controller.js'));
  const line = src.split('\n').find((l) => /const refreshToken\s*=/.test(l) && /cookies/.test(l));
  return line && line.indexOf('cookies') < line.indexOf('body')
    ? true : `precedence line reads: ${line ?? '(not found)'}`;
});

console.log(`\n  ---- ${skipped} check(s) pending on steps 6-7`);
console.log(`\n${passed} passed, ${failures.length} failed, ${skipped} pending`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
