/**
 * Backend defects found by the browser journeys (alkhomasi-ems-frontend/e2e),
 * pinned here so they stay fixed without a browser.
 *
 *   NODE_ENV=test node tests/verify-browser-findings.mjs
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { buildSearchFilter } = await import('../src/utils/pagination.js');
const { findBuiltIndex } = await import('../src/db/indexes.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
async function login(email, password = 'Password@123') {
  const r = await call('POST', '/auth/login', null, { email, password });
  return r.body?.data?.accessToken;
}

const HR = await login('marcus.sterling@company.com');

section('Directory search by full name');
{
  const full = await call('GET', '/employees?search=David%20Kim', HR);
  const names = (full.body?.data ?? []).map((e) => `${e.firstName} ${e.lastName}`);
  record('"David Kim" finds David Kim (first and last name are separate fields)',
    full.status === 200 && names.includes('David Kim'), JSON.stringify({ status: full.status, names }));
  const one = await call('GET', '/employees?search=David', HR);
  record('a single word still matches as before', (one.body?.data ?? []).some((e) => e.lastName === 'Kim'));
  const none = await call('GET', '/employees?search=David%20Zzzz', HR);
  record('every word must match: "David Zzzz" finds nobody', (none.body?.data ?? []).length === 0,
    JSON.stringify((none.body?.data ?? []).map((e) => e.firstName)));
  record('blank search is no filter', buildSearchFilter('   ', ['a']) === null);
}

section('Index verification with two indexes on one key pattern');
{
  const built = [
    { key: { employee: 1 }, name: 'employee_1' },
    { key: { employee: 1 }, name: 'fnf_one_active_per_employee', unique: true, partialFilterExpression: { isActive: true } },
  ];
  const partial = findBuiltIndex(built, { employee: 1 }, { unique: true, partialFilterExpression: { isActive: true } });
  const plain = findBuiltIndex(built, { employee: 1 }, {});
  record('the partial unique declaration matches the partial unique index', partial?.name === 'fnf_one_active_per_employee');
  record('the plain declaration matches the plain index', plain?.name === 'employee_1');
}

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
process.exit(0);
