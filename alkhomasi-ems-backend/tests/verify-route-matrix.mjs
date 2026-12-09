/**
 * Route × persona security matrix, over EVERY route the API mounts.
 *
 * The route list is read from the Express router stacks (route-table.mjs), not
 * typed here, so a route added tomorrow is in the matrix tomorrow. For each:
 *
 *   - no token, a tampered token, a token signed with another secret, an
 *     `alg: none` token and a refresh token used as an access token → 401;
 *   - every persona whose role lacks the route's permission gate → 403 from
 *     the gate (the handler never runs), never 2xx and never 422 first;
 *   - every persona holding it, on GET routes → no 5xx and no gate refusal;
 *   - Super Admin, every write route with an empty body and unknown ids → no 5xx.
 *
 * A route with no permission gate must be listed in SELF_SERVICE with the
 * reason it is safe for any signed-in user; a public route in PUBLIC.
 *
 * Then cross-cutting checks: NoSQL operator and regex injection, pagination
 * caps, oversized payloads, security headers, production error bodies,
 * mass assignment, CSRF on cookie-authenticated refresh with CSRF_ENFORCE=true,
 * the auth rate limit, and IDOR in the performance module.
 */
process.env.CSRF_ENFORCE = 'true';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000000';
process.env.AUTH_RATE_LIMIT_MAX = '40';

import jwt from 'jsonwebtoken';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

// Dynamic from here on: the settings above must be in place before config/env.js loads.
await import('../src/models/index.js');
installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { routeTable } = await import('./helpers/route-table.mjs');
const { env } = await import('../src/config/env.js');
const { DEFAULT_ROLE_PERMISSIONS, ROLES } = await import('../src/config/permissions.js');
const { getPermissionsForRole } = await import('../src/middleware/auth.middleware.js');
const { errorHandler } = await import('../src/middleware/error.middleware.js');
const { AuditLog } = await import('../src/models/auditLog.model.js');

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}${env.apiPrefix}`;

let passed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`);
}
function section(title) { console.log(`\n=== ${title} ===`); }

async function call(method, path, { token, body, headers = {}, raw } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, headers: res.headers, text };
}

const PERSONAS = {
  [ROLES.SUPER_ADMIN]: 'eleanor.vance@company.com',
  [ROLES.HR_ADMIN]: 'marcus.sterling@company.com',
  [ROLES.HR_EXECUTIVE]: 'ethan.wright@company.com',
  [ROLES.DEPARTMENT_MANAGER]: 'sophia.chen@company.com',
  [ROLES.PAYROLL_MANAGER]: 'rachel.green@company.com',
  [ROLES.TEAM_LEAD]: 'lucas.moreno@company.com',
  [ROLES.EMPLOYEE]: 'david.kim@company.com',
  [ROLES.GUEST]: 'alex.rivera@guest.com',
  [ROLES.PROJECT_MANAGER]: 'priya.nair@company.com',
};

const sessions = {};
for (const [role, email] of Object.entries(PERSONAS)) {
  const r = await call('POST', '/auth/login', { body: { email, password: 'Password@123' } });
  const setCookie = r.headers.getSetCookie?.() ?? [];
  sessions[role] = { token: r.body?.data?.accessToken, user: r.body?.data?.user, cookies: setCookie };
  if (!sessions[role].token) throw new Error(`Could not sign in as ${role}: ${r.status} ${r.body?.message}`);
}
const SA = sessions[ROLES.SUPER_ADMIN].token;

// ---------------------------------------------------------------- inventory
/*
 * Routes any signed-in user may call, each scoping to the caller in its
 * handler. Adding a route without a permission gate means adding it here,
 * with the reason, after checking the handler does that scoping.
 */
const SELF_SERVICE = {
  'GET /auth/me': 'the caller',
  'POST /auth/logout': 'the caller\'s session',
  'POST /auth/logout-all': 'the caller\'s sessions',
  'POST /auth/change-password': 'the caller\'s password',
  'GET /auth/sessions': 'the caller\'s sessions',
  'GET /dashboard/': 'blocks built per permission in the handler',
  'GET /dashboard/search': 'results filtered per permission in the handler',
  'GET /profile/': 'the caller\'s own record',
  'PATCH /profile/': 'the caller\'s own record (allow-listed fields)',
  'GET /profile/avatar-url': 'the caller\'s photo',
  'PUT /profile/avatar': 'the caller\'s photo',
  'GET /profile/documents': 'the caller\'s documents',
  'POST /profile/documents': 'the caller\'s documents',
  'GET /profile/documents/:documentId/download': 'the caller\'s documents',
  'DELETE /profile/documents/:documentId': 'the caller\'s documents',
  'GET /profile/timeline': 'the caller\'s timeline',
  'GET /notifications/stats': 'notifications addressed to the caller',
  'GET /notifications/': 'notifications addressed to the caller',
  'PATCH /notifications/read-all': 'notifications addressed to the caller',
  'DELETE /notifications/clear': 'notifications addressed to the caller',
  'PATCH /notifications/:id/read': 'recipient checked in the handler',
  'DELETE /notifications/:id': 'recipient checked in the handler',
  'GET /certificates/': 'own certificates, or all with employees.view_full (handler)',
  'GET /certificates/:id': 'own certificate, or any with employees.view_full (handler)',
};
const PUBLIC = {
  'POST /auth/login': 'sign-in (rate limited)',
  'POST /auth/refresh': 'refresh cookie + CSRF token',
  'POST /auth/forgot-password': 'rate limited, generic answer',
  'POST /auth/reset-password': 'single-use reset token, rate limited',
  'GET /config': 'public branding/config subset',
  'GET /verify/:token': 'certificate verification by unguessable token (own limiter)',
  'GET /meta/': 'the running API build id; no data',
  'POST /meta/compatibility': 'which of a client\'s endpoints this API lacks, from the route table; reads and writes no data',
};

const routes = routeTable();
const key = (r) => `${r.method} ${r.path}`;

section(`Inventory: ${routes.length} routes`);
for (const r of routes) {
  if (!r.authenticated) {
    check(`${key(r)} is public by design`, Boolean(PUBLIC[key(r)]), 'public route not in PUBLIC — authenticate it or justify it');
  } else if (!r.gates.length) {
    check(`${key(r)} ungated route is listed as self-service`, Boolean(SELF_SERVICE[key(r)]),
      'authenticated route with no permission gate — add requirePermissions or justify it in SELF_SERVICE');
  }
}
for (const listed of [...Object.keys(SELF_SERVICE), ...Object.keys(PUBLIC)]) {
  check(`${listed} still exists`, routes.some((r) => key(r) === listed), 'stale entry');
}

// ---------------------------------------------------------------- paths
const SAMPLE = {
  weekStart: '2026-10-26', cycle: '2026-10', section: 'general', name: ROLES.EMPLOYEE,
  token: 'not-a-real-token',
};
const FAKE_ID = '5f0000000000000000000001';
const materialise = (path) => path.replace(/:(\w+)/g, (_, p) => SAMPLE[p] ?? FAKE_ID);

// ---------------------------------------------------------------- 401s
section('Authentication: missing, tampered, foreign-secret, alg=none and wrong-type tokens');
const [h, p, s] = SA.split('.');
const tampered = `${h}.${p}.${s.slice(0, -2)}${s.slice(-2) === 'AA' ? 'BB' : 'AA'}`;
const decoded = jwt.decode(SA);
const forged = jwt.sign({ ...decoded }, 'x'.repeat(48), { algorithm: 'HS256' });
const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${p}.`;
// An Employee's token re-pointed at the Super Admin account, keeping the Employee's signature.
const [eh, , es] = sessions[ROLES.EMPLOYEE].token.split('.');
const elevated = `${eh}.${Buffer.from(JSON.stringify({ ...jwt.decode(sessions[ROLES.EMPLOYEE].token), sub: decoded.sub })).toString('base64url')}.${es}`;
const refreshCookie = sessions[ROLES.EMPLOYEE].cookies.find((c) => c.startsWith('refreshToken='));
const refreshToken = refreshCookie ? decodeURIComponent(refreshCookie.split(';')[0].split('=').slice(1).join('=')) : null;

const BAD_TOKENS = { none: null, tampered, forged, algNone: none, payloadEdited: elevated };
if (refreshToken) BAD_TOKENS.refreshAsAccess = refreshToken;

for (const r of routes.filter((x) => x.authenticated)) {
  for (const [label, token] of Object.entries(BAD_TOKENS)) {
    const res = await call(r.method, materialise(r.path), { token, body: r.method === 'GET' ? undefined : {} });
    check(`${key(r)} with ${label} token → 401`, res.status === 401, `got ${res.status}`);
  }
}

// ---------------------------------------------------------------- 403s
section('Permission gates: every persona lacking a route\'s permission is refused by the gate');
const granted = {};
for (const role of Object.keys(PERSONAS)) granted[role] = await getPermissionsForRole(role);
for (const role of Object.keys(PERSONAS)) {
  const defaults = DEFAULT_ROLE_PERMISSIONS[role] ?? [];
  check(`${role}: seeded permissions match the defaults`,
    role === ROLES.SUPER_ADMIN || [...defaults].sort().join() === [...granted[role]].sort().join());
}
const satisfies = (role, gates) => role === ROLES.SUPER_ADMIN || gates.every((g) => (g.rule === 'all'
  ? g.permissions.every((x) => granted[role].includes(x))
  : g.permissions.some((x) => granted[role].includes(x))));
const GATE_REFUSAL = /is missing the required permission|requires one of/;

const matrix = [];
for (const r of routes.filter((x) => x.authenticated && x.gates.length)) {
  const row = { route: key(r), cells: {} };
  for (const role of Object.keys(PERSONAS)) {
    if (satisfies(role, r.gates)) { row.cells[role] = 'allow'; continue; }
    row.cells[role] = 'deny';
    const res = await call(r.method, materialise(r.path), {
      token: sessions[role].token, body: r.method === 'GET' ? undefined : {},
    });
    check(`${role} → ${key(r)} refused by its gate`,
      res.status === 403 && GATE_REFUSAL.test(res.body?.message ?? ''),
      `got ${res.status}: ${res.body?.message ?? ''}`);
  }
  matrix.push(row);
}

/*
 * 503 STORAGE_NOT_CONFIGURED is the honest answer with no S3 bucket. The audit
 * export streams through a Mongo cursor, which the in-memory store lacks; it
 * is exercised for real by verify-realdb.
 */
const handled = (r, res) => res.status < 500
  || (res.status === 503 && res.body?.code === 'STORAGE_NOT_CONFIGURED')
  || (key(r) === 'GET /audit-logs/export' && /cursor is not a function/.test(res.body?.message ?? ''));

section('Holders of a GET route\'s permission reach the handler without a server error');
for (const r of routes.filter((x) => x.authenticated && x.method === 'GET')) {
  for (const role of Object.keys(PERSONAS)) {
    if (r.gates.length && !satisfies(role, r.gates)) continue;
    const res = await call('GET', materialise(r.path), { token: sessions[role].token });
    check(`${role} → ${key(r)} handled`, handled(r, res) && !GATE_REFUSAL.test(res.body?.message ?? ''),
      `got ${res.status}: ${res.body?.message ?? ''}`);
  }
}

section('Every write route answers an empty body with a client error, not a crash');
// Writes that change only the caller's own read state, or compute without storing.
const NOT_AUDITED = {
  'PATCH /notifications/read-all': 'caller\'s read markers',
  'DELETE /notifications/clear': 'caller\'s own inbox',
  'POST /certificates/preview': 'renders, stores nothing',
  'POST /employees/avatar-urls': 'read (batched presign)',
  'POST /reports/exports': 'download, audited as an export where it applies',
};
const SKIP_WRITES = new Set(['POST /settings/reset', 'POST /roles/reset', 'POST /settings/import', 'PUT /roles/matrix']);
for (const r of routes.filter((x) => x.authenticated && x.method !== 'GET' && !x.path.startsWith('/auth/'))) {
  if (SKIP_WRITES.has(key(r))) continue;
  const rowsBefore = await AuditLog.countDocuments({});
  const res = await call(r.method, materialise(r.path), { token: SA, body: {} });
  if (res.status < 300 && !NOT_AUDITED[key(r)]) {
    check(`Super Admin → ${key(r)} succeeded and wrote an audit row`, (await AuditLog.countDocuments({})) > rowsBefore);
  }
  check(`Super Admin → ${key(r)} with {} → < 500`, handled(r, res), `got ${res.status}: ${res.body?.message ?? ''}`);
}

// ---------------------------------------------------------------- injection
section('NoSQL operator and regex injection');
{
  const op = await call('POST', '/auth/login', { body: { email: { $ne: null }, password: { $ne: null } } });
  check('login with $ne operators is refused', op.status === 422 || op.status === 401, `got ${op.status}`);
  const op2 = await call('POST', '/auth/login', { body: { email: 'david.kim@company.com', password: { $gt: '' } } });
  check('login with an operator password is refused', op2.status === 422 || op2.status === 401, `got ${op2.status}`);

  const LIST_SEARCH = ['/employees', '/departments', '/designations', '/clients', '/projects', '/invoices', '/audit-logs',
    '/leave', '/attendance', '/payroll', '/trainees', '/certificates', '/dashboard/search', '/users', '/fnf'];
  const PROBES = ['search[$ne]=x', 'search[$regex]=.*', 'search=.*', 'search=(a%2B)%2B%24', 'search=C%2B%2B%20Team',
    'search=%5C', 'status[$ne]=Active', 'department[$gt]=', 'q=(.*){30}', 'sortBy=__proto__', 'sortBy[$ne]=1'];
  for (const path of LIST_SEARCH) {
    for (const probe of PROBES) {
      const res = await call('GET', `${path}?${probe}`, { token: SA });
      check(`GET ${path}?${probe} → no server error`, res.status < 500, `got ${res.status}: ${res.body?.message ?? ''}`);
    }
  }
  // An operator smuggled into a body field must not widen a write.
  const all = await call('GET', '/performance/goals?limit=200', { token: SA });
  const before = all.body?.data?.length;
  const res = await call('PATCH', '/performance/goals/%7B%22$ne%22:null%7D', { token: SA, body: { progress: 10 } });
  check('operator in a path id is refused', res.status === 422 || res.status === 400 || res.status === 404, `got ${res.status}`);
  const after = (await call('GET', '/performance/goals?limit=200', { token: SA })).body?.data?.length;
  check('goal count unchanged by the operator probe', before === after);
}

section('Pagination limits');
for (const path of ['/employees', '/performance/reviews', '/performance/goals', '/invoices', '/audit-logs', '/projects', '/leave', '/attendance', '/clients', '/payroll']) {
  const res = await call('GET', `${path}?limit=1000000&page=1`, { token: SA });
  const limit = res.body?.meta?.limit;
  check(`GET ${path}?limit=1000000 is capped or refused`,
    res.status === 422 || (res.status === 200 && (limit === undefined ? (res.body?.data?.length ?? 0) <= 500 : limit <= 500)),
    `got ${res.status}, meta.limit=${limit}`);
  const neg = await call('GET', `${path}?page=-5&limit=-1`, { token: SA });
  check(`GET ${path}?page=-5&limit=-1 → client error or normalised`, neg.status < 500, `got ${neg.status}`);
}

section('Oversized and malformed payloads');
{
  const big = JSON.stringify({ message: 'x'.repeat(6 * 1024 * 1024) });
  const res = await call('POST', '/performance/feedback', { token: SA, raw: big });
  check('6 MB body → 413', res.status === 413, `got ${res.status}`);
  check('413 body carries no stack', !res.text.includes('at ') || !/node_modules|\.js:\d+/.test(res.text));
  const bad = await call('POST', '/performance/feedback', { token: SA, raw: '{"employeeId":' });
  check('malformed JSON → 400', bad.status === 400, `got ${bad.status}`);
  check('malformed JSON body carries no stack', !/\.js:\d+/.test(bad.text));
  const deep = await call('POST', '/performance/feedback', {
    token: SA, body: { employeeId: FAKE_ID, message: 'hello there', tags: Array.from({ length: 5000 }, () => 'x') },
  });
  check('5,000-element array is refused by validation', deep.status === 422, `got ${deep.status}`);
}

section('Security headers');
{
  const res = await call('GET', '/config');
  const hdr = (n) => res.headers.get(n);
  check('X-Content-Type-Options: nosniff', hdr('x-content-type-options') === 'nosniff');
  check('X-Frame-Options set', Boolean(hdr('x-frame-options')));
  check('Strict-Transport-Security set', /max-age=\d+/.test(hdr('strict-transport-security') ?? ''));
  check('Content-Security-Policy set', Boolean(hdr('content-security-policy')));
  check('Referrer-Policy set', Boolean(hdr('referrer-policy')));
  check('no X-Powered-By', !hdr('x-powered-by'));
  const denied = await fetch(`${BASE}/config`, { headers: { Origin: 'https://evil.example' } });
  check('a foreign CORS origin is refused with 403', denied.status === 403, `got ${denied.status}`);
  check('a foreign origin gets no Access-Control-Allow-Origin', !denied.headers.get('access-control-allow-origin'));
}

section('Error bodies in production mode');
{
  const wasProduction = env.isProduction;
  env.isProduction = true;
  const sent = {};
  const res = { status(code) { sent.status = code; return this; }, json(body) { sent.body = body; return this; } };
  const internal = new Error('connect ECONNREFUSED 10.0.0.7:27017 at /srv/app/src/modules/x.js:42');
  await errorHandler(internal, { method: 'GET', originalUrl: '/x', headers: {}, get: () => undefined }, res, () => {});
  env.isProduction = wasProduction;
  check('a 500 in production says nothing internal', sent.status === 500
    && !/ECONNREFUSED|10\.0\.0\.7|\.js/.test(JSON.stringify(sent.body)) && !('stack' in sent.body),
  JSON.stringify(sent.body));
  const notFound = await call('GET', '/no-such-route', { token: SA });
  check('unknown route → 404 without stack', notFound.status === 404 && !notFound.body?.stack);
  const cast = await call('GET', '/employees/not-an-id', { token: SA });
  check('bad id → 4xx without stack', cast.status >= 400 && cast.status < 500 && !cast.body?.stack, `got ${cast.status}`);
}

// ---------------------------------------------------------------- CSRF
section('CSRF with CSRF_ENFORCE=true on the cookie-authenticated refresh');
{
  check('CSRF_ENFORCE=true is in effect', env.security.csrfEnforce === true);
  // A session of its own: a successful refresh rotates it, which would sign the persona out.
  const fresh = await call('POST', '/auth/login', { body: { email: PERSONAS[ROLES.PROJECT_MANAGER], password: 'Password@123' } });
  const pm = { cookies: fresh.headers.getSetCookie?.() ?? [] };
  const cookieHeader = pm.cookies.map((c) => c.split(';')[0]).join('; ');
  const csrf = pm.cookies.find((c) => c.startsWith('csrfToken='))?.split(';')[0].split('=')[1];
  const noHeader = await call('POST', '/auth/refresh', { headers: { Cookie: cookieHeader }, body: {} });
  check('refresh with the cookie but no CSRF header → 403', noHeader.status === 403, `got ${noHeader.status}`);
  const wrong = await call('POST', '/auth/refresh', { headers: { Cookie: cookieHeader, 'X-CSRF-Token': 'forged' }, body: {} });
  check('refresh with a mismatched CSRF header → 403', wrong.status === 403, `got ${wrong.status}`);
  if (csrf) {
    const good = await call('POST', '/auth/refresh', { headers: { Cookie: cookieHeader, 'X-CSRF-Token': decodeURIComponent(csrf) }, body: {} });
    check('refresh with a matching CSRF header → 200', good.status === 200, `got ${good.status}: ${good.body?.message}`);
  } else {
    check('login issues a csrfToken cookie', false, pm.cookies.join(' | '));
  }
  const cookieOnly = await call('GET', '/employees', { headers: { Cookie: cookieHeader } });
  check('a cookie alone never authenticates an API call', cookieOnly.status === 401, `got ${cookieOnly.status}`);
}

// ---------------------------------------------------------------- mass assignment + IDOR (performance)
section('Performance: mass assignment, scoping and completed-review immutability');
{
  const tok = (role) => sessions[role].token;
  const emp = sessions[ROLES.EMPLOYEE].user;
  const lead = sessions[ROLES.TEAM_LEAD].user;
  const all = (await call('GET', '/employees?limit=200', { token: SA })).body?.data ?? [];
  const leadSelf = all.find((e) => String(e.id) === String(lead.employeeId));
  const outsider = all.find((e) => e.departmentName && e.departmentName !== leadSelf?.departmentName && String(e.id) !== String(emp.employeeId));
  const insider = all.find((e) => e.departmentName === leadSelf?.departmentName && String(e.id) !== String(lead.employeeId));
  const colleague = all.find((e) => String(e.id) !== String(emp.employeeId) && String(e.id) !== String(lead.employeeId));

  const auditBefore = await AuditLog.countDocuments({});

  // Cycle mass assignment
  const cyc = await call('POST', '/performance/cycles', { token: SA, body: { name: 'Matrix Cycle', startDate: '2026-07-01', endDate: '2026-09-30' } });
  check('cycle created', cyc.status === 201, `got ${cyc.status}: ${cyc.body?.message}`);
  const cycleId = cyc.body?.data?.id;
  const patched = await call('PATCH', `/performance/cycles/${cycleId}`, {
    token: SA, body: { description: 'Edited', participantCount: 9999, completedCount: 9999, createdBy: 'Mallory', _id: FAKE_ID },
  });
  check('cycle PATCH applies allowed fields', patched.status === 200 && patched.body?.data?.description === 'Edited',
    `got ${patched.status}: ${patched.body?.message}`);
  check('cycle PATCH ignores counts, author and _id', patched.body?.data?.participantCount !== 9999
    && patched.body?.data?.createdBy !== 'Mallory' && patched.body?.data?.id === cycleId);
  const badDates = await call('PATCH', `/performance/cycles/${cycleId}`, { token: SA, body: { endDate: '2026-01-01' } });
  check('cycle PATCH refuses an end before the stored start', badDates.status === 422, `got ${badDates.status}`);
  const badStatus = await call('PATCH', `/performance/cycles/${cycleId}`, { token: SA, body: { status: 'Bogus' } });
  check('cycle PATCH refuses an unknown status', badStatus.status === 422, `got ${badStatus.status}`);

  // Reviews: department scope for manage_dept
  const outRev = await call('POST', '/performance/reviews', { token: tok(ROLES.TEAM_LEAD), body: { employeeId: outsider.id, cycleName: 'Matrix Cycle', rating: 4 } });
  check('team lead cannot review someone outside their department', outRev.status === 403, `got ${outRev.status}: ${outRev.body?.message}`);
  const selfRev = await call('POST', '/performance/reviews', { token: tok(ROLES.TEAM_LEAD), body: { employeeId: lead.employeeId, cycleName: 'Matrix Cycle', rating: 5 } });
  check('team lead cannot review themselves', selfRev.status === 403, `got ${selfRev.status}`);
  const inRev = await call('POST', '/performance/reviews', {
    token: tok(ROLES.TEAM_LEAD),
    body: { employeeId: insider.id, cycleName: 'Matrix Cycle', rating: 4, status: 'Self Review Pending', reviewer: FAKE_ID, reviewerName: 'Mallory', employee: outsider.id },
  });
  check('team lead reviews a department member', inRev.status === 201, `got ${inRev.status}: ${inRev.body?.message}`);
  check('review body cannot pick its subject via `employee`', inRev.body?.data?.employeeId === insider.id);
  check('review author comes from the session, not the body', String(inRev.body?.data?.reviewer) === String(lead.userId) && inRev.body?.data?.reviewerName === lead.name,
    `reviewer=${inRev.body?.data?.reviewer} name=${inRev.body?.data?.reviewerName} lead=${lead.id}/${lead.name}`);

  const hrRev = await call('POST', '/performance/reviews', { token: SA, body: { employeeId: outsider.id, cycleName: 'Matrix Cycle', rating: 3, status: 'In Progress' } });
  const leadEditsOutside = await call('PATCH', `/performance/reviews/${hrRev.body?.data?.id}`, { token: tok(ROLES.TEAM_LEAD), body: { rating: 1 } });
  check('team lead cannot edit an out-of-department review', leadEditsOutside.status === 403, `got ${leadEditsOutside.status}`);
  const leadReadsOutside = await call('GET', `/performance/reviews/${hrRev.body?.data?.id}`, { token: tok(ROLES.TEAM_LEAD) });
  check('team lead cannot open an out-of-department review', leadReadsOutside.status === 403, `got ${leadReadsOutside.status}`);
  const leadReadsInside = await call('GET', `/performance/reviews/${inRev.body?.data?.id}`, { token: tok(ROLES.TEAM_LEAD) });
  check('team lead opens a department review', leadReadsInside.status === 200, `got ${leadReadsInside.status}`);
  const leadList = (await call('GET', '/performance/reviews?limit=200', { token: tok(ROLES.TEAM_LEAD) })).body?.data ?? [];
  const deptIds = new Set(all.filter((e) => e.departmentName === leadSelf.departmentName).map((e) => String(e.id)));
  check('team lead\'s review list stays in their department', leadList.length > 0 && leadList.every((r) => deptIds.has(String(r.employeeId))),
    leadList.map((r) => r.employeeName).join(','));
  const leadAnalytics = (await call('GET', '/performance/analytics', { token: tok(ROLES.TEAM_LEAD) })).body?.data;
  check('team lead\'s analytics cover only their department',
    (leadAnalytics?.departmentRatings ?? []).every((d) => d.department === leadSelf.departmentName));

  // Employee: own only
  const empList = (await call('GET', '/performance/reviews?limit=200', { token: tok(ROLES.EMPLOYEE) })).body?.data ?? [];
  check('employee lists only their own reviews', empList.every((r) => r.employeeId === emp.employeeId));
  const empReads = await call('GET', `/performance/reviews/${hrRev.body?.data?.id}`, { token: tok(ROLES.EMPLOYEE) });
  check('employee cannot open a colleague\'s review', empReads.status === 403, `got ${empReads.status}`);
  const empSelfOther = await call('POST', `/performance/reviews/${hrRev.body?.data?.id}/self-review`, {
    token: tok(ROLES.EMPLOYEE), body: { accomplishments: 'Not mine to write', selfRating: 5 },
  });
  check('employee cannot self-review a colleague\'s appraisal', empSelfOther.status === 403, `got ${empSelfOther.status}`);

  const goals = (await call('GET', '/performance/goals?limit=200', { token: SA })).body?.data ?? [];
  const othersGoal = goals.find((g) => g.employeeId !== emp.employeeId);
  const empEditsGoal = await call('PATCH', `/performance/goals/${othersGoal.id}`, { token: tok(ROLES.EMPLOYEE), body: { progress: 100 } });
  check('employee cannot update a colleague\'s goal', empEditsGoal.status === 403, `got ${empEditsGoal.status}`);
  const empGoalForOther = await call('POST', '/performance/goals', {
    token: tok(ROLES.EMPLOYEE), body: { employeeId: colleague.id, title: 'Planted goal', targetDate: '2026-12-31' },
  });
  check('employee cannot file a goal against a colleague', empGoalForOther.status === 403, `got ${empGoalForOther.status}`);
  const ownGoal = await call('POST', '/performance/goals', {
    token: tok(ROLES.EMPLOYEE), body: { title: 'My own goal', targetDate: '2026-12-31', progress: 10 },
  });
  check('employee files their own goal', ownGoal.status === 201 && ownGoal.body?.data?.employeeId === emp.employeeId, `got ${ownGoal.status}`);
  const ownProgress = await call('PATCH', `/performance/goals/${ownGoal.body?.data?.id}`, { token: tok(ROLES.EMPLOYEE), body: { progress: 40 } });
  check('employee updates their own goal\'s progress', ownProgress.status === 200 && ownProgress.body?.data?.progress === 40, `got ${ownProgress.status}`);
  const leadDeletesOutside = await call('DELETE', `/performance/goals/${goals.find((g) => g.departmentName !== leadSelf.departmentName)?.id}`, { token: tok(ROLES.TEAM_LEAD) });
  check('team lead cannot delete an out-of-department goal', leadDeletesOutside.status === 403, `got ${leadDeletesOutside.status}`);

  // Completed reviews are final, self-review included
  const ownReview = await call('POST', '/performance/reviews', { token: SA, body: { employeeId: emp.employeeId, cycleName: 'Matrix Cycle', rating: 4, status: 'Self Review Pending' } });
  const selfOk = await call('POST', `/performance/reviews/${ownReview.body?.data?.id}/self-review`, {
    token: tok(ROLES.EMPLOYEE), body: { accomplishments: 'Shipped the billing module.', selfRating: 4, selfReview: { status: 'Draft' } },
  });
  check('employee submits a self-review on their own appraisal', selfOk.status === 200 && selfOk.body?.data?.selfReview?.status === 'Submitted',
    `got ${selfOk.status}: ${selfOk.body?.message}`);
  check('submitting moves the review to Pending Review', selfOk.body?.data?.status === 'Pending Review');
  const complete = await call('PATCH', `/performance/reviews/${ownReview.body?.data?.id}`, { token: SA, body: { status: 'Completed' } });
  check('reviewer completes the review', complete.status === 200, `got ${complete.status}`);
  const editCompleted = await call('PATCH', `/performance/reviews/${ownReview.body?.data?.id}`, { token: SA, body: { rating: 1, status: 'Completed' } });
  check('a completed review cannot be edited', editCompleted.status === 409, `got ${editCompleted.status}`);
  const delCompleted = await call('DELETE', `/performance/reviews/${ownReview.body?.data?.id}`, { token: SA });
  check('a completed review cannot be deleted', delCompleted.status === 409, `got ${delCompleted.status}`);
  const pmEmployee = sessions[ROLES.HR_EXECUTIVE].user.employeeId;
  const completedNoSelf = await call('POST', '/performance/reviews', { token: SA, body: { employeeId: pmEmployee, cycleName: 'Matrix Cycle 2', rating: 4, status: 'Completed' } });
  check('a review can be filed as completed', completedNoSelf.status === 201, `got ${completedNoSelf.status}: ${completedNoSelf.body?.message}`);
  const late = await call('POST', `/performance/reviews/${completedNoSelf.body?.data?.id}/self-review`, {
    token: tok(ROLES.HR_EXECUTIVE), body: { accomplishments: 'Added after the fact.', selfRating: 5 },
  });
  check('no self-review can be added to a completed review', late.status === 409, `got ${late.status}`);

  // Closed cycles take no reviews
  await call('PATCH', `/performance/cycles/${cycleId}`, { token: SA, body: { status: 'Closed' } });
  const intoClosed = await call('POST', '/performance/reviews', { token: SA, body: { employeeId: pmEmployee, cycleName: 'Matrix Cycle', rating: 4 } });
  check('a closed cycle takes no new review', intoClosed.status === 409, `got ${intoClosed.status}: ${intoClosed.body?.message}`);
  const rename = await call('PATCH', `/performance/cycles/${cycleId}`, { token: SA, body: { name: 'Renamed Cycle' } });
  check('a cycle with reviews cannot be renamed', rename.status === 409, `got ${rename.status}`);

  // Salary impact needs employees.view_salary
  await call('POST', '/performance/promotions', { token: SA, body: { employeeId: insider.id, newDesignation: 'Matrix Principal', effectiveDate: '2026-10-01', salaryImpact: 150000 } });
  const dmPromotions = (await call('GET', '/performance/promotions', { token: tok(ROLES.DEPARTMENT_MANAGER) })).body?.data ?? [];
  check('department manager sees promotions without the pay change', dmPromotions.length > 0 && dmPromotions.every((x) => !('salaryImpact' in x)));
  const hrPromotions = (await call('GET', '/performance/promotions', { token: tok(ROLES.HR_ADMIN) })).body?.data ?? [];
  check('HR Admin sees the recorded pay change', hrPromotions.some((x) => x.salaryImpact === 150000));

  const auditAfter = await AuditLog.countDocuments({});
  check('performance writes above were audited', auditAfter - auditBefore >= 10, `${auditAfter - auditBefore} new rows`);
}

section('Cross-module IDOR: another person\'s records by id');
{
  const emp = sessions[ROLES.EMPLOYEE];
  const leaves = (await call('GET', '/leave?limit=200', { token: SA })).body?.data ?? [];
  const theirs = leaves.find((l) => l.employeeId !== emp.user.employeeId);
  const comment = await call('POST', `/leave/${theirs.id}/comments`, { token: emp.token, body: { comment: 'Reading your leave' } });
  check('employee cannot comment on (and so read) a colleague\'s leave', comment.status === 403, `got ${comment.status}`);
  const cancel = await call('PATCH', `/leave/${theirs.id}/cancel`, { token: emp.token, body: {} });
  check('employee cannot withdraw a colleague\'s leave', cancel.status === 403, `got ${cancel.status}`);
  const all = (await call('GET', '/employees?limit=200', { token: SA })).body?.data ?? [];
  const colleague = all.find((e) => e.id !== emp.user.employeeId);
  const structure = await call('GET', `/payroll/salary-structures/${colleague.id}`, { token: emp.token });
  check('employee cannot read a colleague\'s salary structure', structure.status === 403, `got ${structure.status}`);
  const projectsOf = await call('GET', `/projects/by-employee/${colleague.id}`, { token: emp.token });
  check('employee cannot read a colleague\'s project assignments', projectsOf.status === 403, `got ${projectsOf.status}`);
  const avatar = await call('POST', `/employees/${colleague.id}/avatar`, { token: emp.token, body: {} });
  check('employee cannot replace a colleague\'s photograph', avatar.status === 403, `got ${avatar.status}`);
  const searched = (await call('GET', `/attendance?limit=200&search=${encodeURIComponent(colleague.firstName)}`, { token: emp.token })).body?.data ?? [];
  check('an employee\'s attendance search stays within their own records',
    searched.every((a) => String(a.employeeId) === String(emp.user.employeeId)), `${searched.length} rows incl. others`);
  const record = (await call('GET', `/employees/${colleague.id}`, { token: emp.token })).body?.data ?? {};
  check('a colleague is a directory entry for an employee', record.accessLevel === 'directory' && !('baseSalary' in record) && !('dateOfBirth' in record));
  const pm = sessions[ROLES.PROJECT_MANAGER];
  const invoices = (await call('GET', '/invoices?limit=100', { token: SA })).body?.data ?? [];
  const pmInvoices = new Set(((await call('GET', '/invoices?limit=100', { token: pm.token })).body?.data ?? []).map((i) => i.id));
  for (const inv of invoices.filter((i) => !pmInvoices.has(i.id))) {
    const read = await call('GET', `/invoices/${inv.id}`, { token: pm.token });
    check('project manager cannot open another project\'s invoice', read.status === 403, `got ${read.status}`);
  }
}

section('Profile mass assignment');
{
  const before = (await call('GET', '/profile', { token: sessions[ROLES.EMPLOYEE].token })).body?.data;
  await call('PATCH', '/profile', {
    token: sessions[ROLES.EMPLOYEE].token,
    body: { role: ROLES.SUPER_ADMIN, baseSalary: 9999999, employmentStatus: 'Separated', department: FAKE_ID, designation: 'CEO' },
  });
  const after = (await call('GET', '/profile', { token: sessions[ROLES.EMPLOYEE].token })).body?.data;
  const me = (await call('GET', '/auth/me', { token: sessions[ROLES.EMPLOYEE].token })).body?.data;
  check('profile PATCH cannot change role', (me?.role ?? me?.user?.role) === ROLES.EMPLOYEE, JSON.stringify(me).slice(0, 120));
  check('profile PATCH cannot change designation or department',
    before?.designation === after?.designation && String(before?.departmentId ?? before?.department) === String(after?.departmentId ?? after?.department));
}

// ---------------------------------------------------------------- rate limit (last: it spends the auth budget)
section('Auth rate limit');
{
  let limited = false;
  for (let i = 0; i < 60 && !limited; i += 1) {
    const r = await call('POST', '/auth/login', { body: { email: 'nobody@company.com', password: 'Wrong@12345' } });
    if (r.status === 429) limited = true;
  }
  check('repeated sign-in attempts are rate limited (429)', limited);
}

server.close();

console.log('\nRoute × persona matrix (A = reaches handler, - = refused by gate):');
const roles = Object.keys(PERSONAS);
console.log(`${''.padEnd(56)} ${roles.map((r) => r.split(' ').map((w) => w[0]).join('').padEnd(3)).join(' ')}`);
for (const row of matrix) {
  console.log(`${row.route.padEnd(56).slice(0, 56)} ${roles.map((r) => (row.cells[r] === 'allow' ? 'A' : '-').padEnd(3)).join(' ')}`);
}

console.log(`\n${passed} passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
