/**
 * The deployment configuration says what the deployment actually is.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * Neither repository contained a single file describing where either half is
 * deployed — no CI workflow, no Dockerfile, no nginx config, no firebase.json,
 * no Terraform. The committed configuration described a SAME-ORIGIN
 * deployment: `VITE_API_BASE_URL=/api/v1` is a path, which only resolves
 * because the Vite dev server proxies it. Production is Firebase Hosting
 * calling an API on EC2 — two origins — and nothing in either repo said so.
 *
 * Three properties follow from that shape, and each of them fails silently:
 *
 *   - `index.html` must not be cached, or FE-2's soak measures the wrong thing
 *     (a client holding a cached bundle makes no requests, so the counters read
 *     zero while those clients still exist).
 *   - `CORS_ORIGINS` must name exact origins and no patterns, because a cookie
 *     deployment cannot use a wildcard and because `*.web.app` is every
 *     Firebase site on the internet.
 *   - `trust proxy` must match the real number of proxies, or `req.ip` is a
 *     load balancer on every audit row and every rate limiter shares one bucket.
 *
 *     npm test -- verify-deployment-config
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_DIR } from './helpers/frontend-path.mjs';
import { register } from 'node:module';
/* The middleware imports the logger and env, which reach winston, dotenv and
 * zod. Stubbed, so the pure check below runs with no node_modules — the whole
 * point of it being a pure function. */
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';

/*
 * DYNAMIC, and that is not a style choice. Static imports are resolved before
 * any module body runs, so a top-level `import` of this middleware is resolved
 * before `register()` on the line above has executed — and winston is then
 * genuinely missing. Every suite here that touches a module with real
 * dependencies loads it this way for the same reason.
 */
const {
  proxyDepthMismatch,
  warnOnProxyDepthMismatch,
  proxyDepthState,
  resetProxyDepthReport,
  PROXY_DEPTH_NO_HEADER_THRESHOLD,
} = await import('../src/middleware/proxyDepth.js');

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readIfPresent = (f) => { try { return read(f); } catch { return null; } };
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const FE = FRONTEND_DIR;

/* ================================================================== *
 * 1. Hosting cache headers
 * ================================================================== */
console.log('\nFirebase Hosting');

const hostingRaw = readIfPresent(`${FE}/firebase.json`);

check('a hosting configuration exists', () =>
  hostingRaw !== null || `${FE}/firebase.json is missing — Hosting then uses its defaults, which cache aggressively`);

const hosting = hostingRaw ? JSON.parse(hostingRaw) : null;

check('index.html is served uncached', () => {
  if (!hosting) return 'no hosting configuration';
  const headers = hosting.hosting?.headers ?? [];
  const forHtml = headers.filter((h) => h.source === '/index.html' || h.source === '/');
  if (forHtml.length < 2) {
    /* Both, because Firebase serves the root path without rewriting the URL, so
     * a rule keyed on /index.html alone does not match a visit to "/". */
    return 'index.html and / must both carry the rule — a rule on one does not match the other';
  }
  const uncached = forHtml.every((h) =>
    (h.headers ?? []).some((k) => k.key.toLowerCase() === 'cache-control' && /no-cache|no-store|max-age=0/.test(k.value)));
  return uncached || 'the HTML is cacheable, so a deploy does not reach a browser holding the old one';
});

check('hashed assets keep a long cache', () => {
  if (!hosting) return 'no hosting configuration';
  const assets = (hosting.hosting?.headers ?? []).find((h) => h.source === '/assets/**');
  if (!assets) return 'no rule for /assets/**, so the hashed bundles are revalidated on every visit';
  const cc = (assets.headers ?? []).find((k) => k.key.toLowerCase() === 'cache-control')?.value ?? '';
  /* This is what makes the uncached HTML cheap. Without it the no-cache rule
   * above is a performance regression and somebody removes it. */
  return /immutable/.test(cc) && /max-age=\d{6,}/.test(cc)
    || `the asset cache is "${cc}" — hashed filenames make immutable safe, and without it the uncached HTML costs a full reload`;
});

check('build-info.json is served uncached', () => {
  if (!hosting) return 'no hosting configuration';
  const info = (hosting.hosting?.headers ?? []).find((h) => h.source === '/build-info.json');
  if (!info) return 'no rule for /build-info.json — a cached copy answers "which build is deployed" with the old build';
  return (info.headers ?? []).some((k) => /no-cache|no-store/.test(k.value))
    || 'the build identifier is cacheable, which defeats the one question it exists to answer';
});

check('no wildcard hostname pattern appears in the hosting config', () => {
  /* `*.web.app` in a rewrite, a header source or anywhere else is the same
   * mistake as in CORS_ORIGINS, and easier to miss here. */
  return !/\*\.web\.app|\*\.firebaseapp\.com/.test(hostingRaw ?? '')
    || 'a wildcard Firebase hostname is present';
});

/* ================================================================== *
 * 2. CORS
 * ================================================================== */
console.log('\nCORS origins');

const ENV_EXAMPLE = readIfPresent('.env.example') ?? '';
const APP = strip(read('src/app.js'));

check('the origin check is an exact list, not a pattern match', () => {
  const origin = APP.slice(APP.indexOf('origin('), APP.indexOf('origin(') + 400);
  if (!origin) return 'the CORS origin callback was not found';
  if (/RegExp|\.test\(|endsWith\(|startsWith\(/.test(origin)) {
    return 'the origin is matched by pattern — a pattern that admits preview hostnames admits every site that fits it';
  }
  return /corsOrigins\.includes\(origin\)/.test(origin)
    || 'the origin is not compared against the configured list';
});

check('credentials are enabled, which is what forbids a wildcard', () => {
  const block = APP.slice(APP.indexOf('cors('), APP.indexOf('cors(') + 900);
  return /credentials:\s*true/.test(block)
    || 'cookies will not be sent cross-origin without this, and FE-2 depends on them';
});

check('the example configuration warns against wildcards and preview channels', () => {
  /*
   * Read from the RAW file, deliberately: this check is about the comment
   * existing, and the value it guards is a default nobody should ship. The
   * inverse of rule 10 — here the prose IS the thing being asserted.
   */
  if (!/NO WILDCARDS/i.test(ENV_EXAMPLE)) return '.env.example does not say wildcards are forbidden';
  return /preview/i.test(ENV_EXAMPLE)
    || '.env.example does not address Firebase preview channels, which is where the wildcard gets added';
});

check('no wildcard origin is committed as a default', () =>
  !/CORS_ORIGINS=.*\*/.test(ENV_EXAMPLE) || 'a wildcard is in the committed default');

/* ================================================================== *
 * 3. Proxy depth — executed
 * ================================================================== */
console.log('\nProxy depth');

check('the trust-proxy depth is configured, not a literal', () => {
  return /app\.set\('trust proxy', env\.security\.trustProxyHops\)/.test(APP)
    || 'trust proxy is a literal — changing it for a two-proxy deployment needs a code change';
});

check('a deeper chain than configured is detected', () => {
  /* Two proxies reported, one configured: req.ip is the inner proxy. */
  const r = proxyDepthMismatch('203.0.113.9, 10.0.0.4', 1);
  return (r.mismatch && r.direction === 'too-low' && r.observed === 2)
    || `got ${JSON.stringify(r)}`;
});

check('a shallower chain than configured is detected', () => {
  /* One proxy reported, two configured: a client can prepend its own entry. */
  const r = proxyDepthMismatch('203.0.113.9', 2);
  return (r.mismatch && r.direction === 'too-high')
    || `got ${JSON.stringify(r)}`;
});

check('a matching chain is not reported', () => {
  const r = proxyDepthMismatch('203.0.113.9, 10.0.0.4', 2);
  return r.mismatch === false || `got ${JSON.stringify(r)}`;
});

check('a missing header with hops configured is reported', () => {
  /* Either nothing is in front, or a proxy is not forwarding. Both matter when
   * the configuration says there should be one. */
  const r = proxyDepthMismatch(undefined, 1);
  return (r.mismatch && r.direction === 'too-high') || `got ${JSON.stringify(r)}`;
});

check('a direct deployment with no hops configured is silent', () => {
  const r = proxyDepthMismatch(undefined, 0);
  return r.mismatch === false || `got ${JSON.stringify(r)}`;
});

/*
 * The middleware itself, executed. Everything below drives real requests through
 * it rather than reading it — the timing question ("does a health probe decide
 * the verdict?") cannot be answered by matching a string.
 */
function request(path, forwardedFor) {
  const req = { path, headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor } };
  let called = false;
  warnOnProxyDepthMismatch(req, {}, () => { called = true; });
  return { called, state: proxyDepthState() };
}

check('a health-check probe does not decide the verdict', () => {
  /*
   * ─────────────────────────────────────────────────────────────────────
   * THE FIRST REQUEST IS USUALLY A PROBE, AND A PROBE CARRIES NO HEADER.
   *
   * An ALB generates its health checks itself rather than forwarding them, so
   * they arrive with no `X-Forwarded-For`. The first version of this middleware
   * latched on the first request of any kind — which behind a balancer meant it
   * concluded "configured 1, observed 0", reported a mismatch that does not
   * exist in real traffic, and then stayed quiet forever having already fired.
   * ─────────────────────────────────────────────────────────────────────
   */
  resetProxyDepthReport();
  for (let i = 0; i < 200; i += 1) request('/health', undefined);
  const after = proxyDepthState();
  if (after.status !== 'pending') return `200 probes moved it to "${after.status}"`;
  return after.requestsWithoutHeader === 0
    || `probes were counted toward the no-header threshold (${after.requestsWithoutHeader})`;
});

check('the verdict comes from the first request that carries the header', () => {
  resetProxyDepthReport();
  request('/health', undefined);
  request('/api/v1/employees', undefined);          // one real request, no header yet
  const before = proxyDepthState();
  if (before.status !== 'pending') return `decided too early: ${before.status}`;

  request('/api/v1/employees', '203.0.113.9, 10.0.0.4');
  const after = proxyDepthState();
  return (after.status === 'hops-too-low' && after.observedHops === 2 && after.configuredHops === 1)
    || `got ${JSON.stringify(after)}`;
});

check('a matching chain records ok rather than staying silent', () => {
  /* "Never warned" is ambiguous between "correct" and "never evaluated". */
  resetProxyDepthReport();
  request('/api/v1/employees', '203.0.113.9');
  const after = proxyDepthState();
  return (after.status === 'ok' && after.observedHops === 1)
    || `got ${JSON.stringify(after)}`;
});

check('a header that never arrives is reported, but only after enough traffic', () => {
  resetProxyDepthReport();
  for (let i = 0; i < PROXY_DEPTH_NO_HEADER_THRESHOLD - 1; i += 1) request('/api/v1/x', undefined);
  if (proxyDepthState().status !== 'pending') return 'reported before the threshold';
  request('/api/v1/x', undefined);
  const after = proxyDepthState();
  return after.status === 'no-forwarded-header' || `got ${JSON.stringify(after)}`;
});

check('the verdict latches — a later request cannot overwrite it', () => {
  /* A client can send its own X-Forwarded-For. Re-evaluating on every request
   * would let one caller with a long header rewrite the recorded verdict. */
  resetProxyDepthReport();
  request('/api/v1/x', '203.0.113.9');
  const first = proxyDepthState();
  request('/api/v1/x', '1.1.1.1, 2.2.2.2, 3.3.3.3, 4.4.4.4');
  const second = proxyDepthState();
  return (first.status === second.status && first.observedHops === second.observedHops)
    || `the verdict changed from ${JSON.stringify(first)} to ${JSON.stringify(second)}`;
});

check('every request is passed on, whatever the verdict', () => {
  /* A diagnostic that can drop a request is worse than the problem it reports. */
  resetProxyDepthReport();
  const calls = [
    request('/health', undefined),
    request('/api/v1/x', undefined),
    request('/api/v1/x', '203.0.113.9, 10.0.0.4'),
    request('/api/v1/x', '203.0.113.9'),
  ];
  return calls.every((c) => c.called) || 'the middleware swallowed a request';
});

check('the state is exposed on /health, and does not change the verdict', () => {
  const app = strip(read('src/app.js'));
  if (!/proxyDepth: proxyDepthState\(\)/.test(app)) {
    return 'the hop-count state is only in the logs, which is the hardest place to read it on an EC2 instance';
  }
  const healthy = app.slice(app.indexOf('const healthy ='), app.indexOf('const healthy =') + 200);
  /* A wrong hop count degrades the audit trail; it does not make the service
   * unfit to receive traffic, and failing health on it removes an instance from
   * rotation for a configuration problem. */
  return !/proxyDepth/.test(healthy)
    || 'the health verdict depends on the hop count, so a configuration mismatch takes the instance out of rotation';
});

check('nothing anywhere reads X-Forwarded-For except this check', () => {
  /*
   * `trust proxy` is meant to be the SINGLE place client identity is resolved —
   * `req.ip` then feeds the audit rows, the sensitive-read rows, the denial
   * rows and every rate limiter. A handler reading the header itself gets the
   * raw, client-appendable value and bypasses the whole mechanism, and it would
   * look perfectly reasonable in review.
   *
   * A property of the code rather than a convention, which is the point.
   */
  const offenders = [];
  let scanned = 0;
  let reachedTheOneLegitimateReader = false;
  const walkSrc = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walkSrc(full); continue; }
      if (!/\.(js|mjs|cjs)$/.test(entry.name)) continue;
      scanned += 1;
      if (full.endsWith(path.join('middleware', 'proxyDepth.js'))) {
        /* The one file that is SUPPOSED to read the header. Reaching it is the
         * non-vacuity guard: a walk that silently visited nothing would report
         * "no offenders" and read exactly like a clean codebase. If the one
         * known reader is not found, the walk is broken, not the source. */
        reachedTheOneLegitimateReader = /x-forwarded-for/i.test(strip(read(full)));
        continue;
      }
      const code = strip(read(full));
      if (/x-forwarded-for/i.test(code)) offenders.push(full);
    }
  };
  walkSrc('src');
  if (!reachedTheOneLegitimateReader) {
    return `the walk never reached middleware/proxyDepth.js (scanned ${scanned} files) — this check proves nothing`;
  }
  return offenders.length === 0
    || `${offenders.join(', ')} read the header directly, bypassing trust proxy — the value there is whatever the caller sent`;
});

check('the warning names the consequence, not just the numbers', () => {
  const src = strip(read('src/middleware/proxyDepth.js'));
  const body = src.slice(src.indexOf('export function warnOnProxyDepthMismatch'));
  return /audit row/.test(body) && /rate limit/i.test(body)
    || 'the warning reports a mismatch without saying what it costs, so it reads as noise';
});

/* ================================================================== *
 * 4. The build identifier
 * ================================================================== */
console.log('\nBuild identifier');

const VITE = readIfPresent(`${FE}/vite.config.ts`);
const BUILD_INFO = readIfPresent(`${FE}/src/config/buildInfo.ts`);

check('the build id carries its provenance', () => {
  if (!VITE) return 'vite.config.ts was not found';
  /*
   * A bare hex string that is sometimes a commit and sometimes a clock reading
   * is worse than no identifier, because somebody looks it up in the repository.
   */
  return /source: 'env'|source: 'git'|source: 'timestamp'/.test(VITE)
    || 'the identifier does not record whether it is a commit or a timestamp';
});

check('a dirty working tree is recorded', () => {
  if (!VITE) return 'vite.config.ts was not found';
  return /git status --porcelain/.test(VITE)
    || 'a build from a modified tree is indistinguishable from one from the commit it names';
});

check('the identifier is reachable without running the bundle', () => {
  if (!VITE) return 'vite.config.ts was not found';
  return /build-info\.json/.test(VITE)
    || 'the build id exists only inside the bundle, so answering "which build is deployed" requires running it';
});

check('the running bundle can tell it is stale', () => {
  if (!BUILD_INFO) return 'buildInfo.ts was not found';
  if (!/checkForStaleBundle/.test(BUILD_INFO)) return 'there is no staleness check';
  /*
   * Three states, not two. A failed fetch reported as "current" is the exact
   * shape of false reassurance this whole file exists to avoid.
   */
  return /state: 'unknown'/.test(BUILD_INFO)
    || 'a check that could not be made is folded into "up to date"';
});

check('the build is reported at boot, unconditionally', () => {
  const main = readIfPresent(`${FE}/src/main.tsx`);
  if (main === null) return 'main.tsx was not found';
  const src = strip(main);
  if (!/buildLabel\(\)/.test(src)) return 'the build is not printed at start-up';
  /* Behind a debug flag is behind a flag nobody turned on before the incident. */
  return !/enableDebugLogs[\s\S]{0,80}buildLabel/.test(src)
    || 'the build line is gated on a debug flag';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
