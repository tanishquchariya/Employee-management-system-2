/**
 * Every API call the frontend makes reaches a route this backend mounts.
 *
 * A frontend calling a path the API does not have fails only at runtime, as a
 * 404 ("Route GET /api/v1/... does not exist on this API"), on whichever page
 * uses it. This reads every call with the scanner the web app's build uses
 * (alkhomasi-ems-frontend/scripts/api-endpoints.mjs) and matches each against
 * the live Express route table with the matcher POST /meta/compatibility uses.
 *
 *   NODE_ENV=test node tests/verify-api-contract.mjs
 */
import path from 'path';
import { pathToFileURL } from 'url';
import { FRONTEND_DIR, FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

await import('../src/models/index.js');
await installMemoryDatabase();
const { routeTable } = await import('./helpers/route-table.mjs');
const { contractRoutes, missingEndpoints, routeFor } = await import('../src/utils/apiContract.js');
const scanner = await import(pathToFileURL(path.resolve(FRONTEND_DIR, 'scripts/api-endpoints.mjs')).href);

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); } else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}

const routes = contractRoutes(routeTable());
const { calls, unresolved } = scanner.scanApiCalls(path.resolve(FRONTEND_SRC));
console.log(`\nFrontend calls: ${calls.length} literal, ${unresolved.length} built from a variable; backend routes: ${routes.length}\n`);

check('Read a real number of frontend calls and routes (non-vacuity)', calls.length > 150 && routes.length > 150, `${calls.length} calls, ${routes.length} routes`);

const missing = missingEndpoints(calls, routes);
check('Every frontend call has a backend route with the same method and path', missing.length === 0,
  missing.map((c) => `${c.method} ${c.path} (${c.where})`).join('; '));

const unknownVariable = unresolved.filter((u) => !scanner.HELPER_FILES.some((f) => u.where.startsWith(f)));
check('Every call built from a variable is one of the scanned helpers', unknownVariable.length === 0,
  unknownVariable.map((u) => `${u.method} ${u.text} (${u.where})`).join('; '));

// The matcher itself, on cases a route parameter would otherwise swallow.
check('A misspelt literal is not matched by a validated :id route (GET /invoices/summry)', !routeFor({ method: 'GET', path: '/invoices/summry' }, routes));
check('A real literal route is matched (GET /invoices/summary)', Boolean(routeFor({ method: 'GET', path: '/invoices/summary' }, routes)));
check('A client parameter matches a route parameter (GET /invoices/:param/pdf)', Boolean(routeFor({ method: 'GET', path: '/invoices/:param/pdf' }, routes)));
check('The method matters (DELETE /invoices/summary is not served)', !routeFor({ method: 'DELETE', path: '/invoices/summary' }, routes));
check('The embedded endpoint list is de-duplicated and every entry is served',
  (() => { const list = scanner.endpointList(path.resolve(FRONTEND_SRC)); return list.length > 100 && list.length <= calls.length && missingEndpoints(list, routes).length === 0; })());

// ------------------------------------------------------------ the endpoints
const { createApp } = await import('../src/app.js');
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api/v1`;
const post = (body) => fetch(`${base}/meta/compatibility`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

const meta = await fetch(`${base}/meta`).then(async (r) => ({ status: r.status, body: await r.json() }));
check('GET /meta answers without signing in and names the build', meta.status === 200 && typeof meta.body?.data?.build?.commit === 'string' && Boolean(meta.body.data.build.source),
  JSON.stringify(meta));
const list = scanner.endpointList(path.resolve(FRONTEND_SRC));
const ok = await post({ endpoints: list, clientBuild: 'test' });
check('POST /meta/compatibility with the web app\'s own list: compatible, nothing missing',
  ok.status === 200 && ok.body.data.compatible === true && ok.body.data.missing.length === 0 && ok.body.data.checked === list.length, JSON.stringify(ok.body).slice(0, 300));
const old = await post({ endpoints: [{ method: 'GET', path: '/invoices/summary' }, { method: 'GET', path: '/payroll/forecast' }, { method: 'POST', path: '/invoices/:param/teleport' }] });
check('…and names exactly the endpoints this API lacks',
  old.status === 200 && old.body.data.compatible === false && JSON.stringify(old.body.data.missing.map((e) => e.path)) === '["/payroll/forecast","/invoices/:param/teleport"]', JSON.stringify(old.body.data));
const bad = await post({ endpoints: [{ method: 'FETCH', path: 'invoices' }] });
check('A malformed list is refused with 422', bad.status === 422, String(bad.status));
const health = await fetch(`${base.replace('/api/v1', '')}/health`).then((r) => r.json());
check('/health reports the API build', typeof health?.data?.build === 'string', JSON.stringify(health?.data));
server.close();

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
process.exit(failed ? 1 : 0);
