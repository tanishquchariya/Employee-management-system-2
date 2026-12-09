/**
 * Times the main list, dashboard and report endpoints against a running API
 * and lists the collection scans MongoDB's profiler saw while they ran.
 *
 *   API_BASE=http://127.0.0.1:5000/api/v1 MONGODB_URI=... node scripts/perf/measure.mjs [--runs 15] [--out file.json]
 *
 * Signs in as the seeded personas (changing a first-sign-in password to
 * PERF_PASSWORD if required). Prints p50/p95 per endpoint and persona.
 */
import fs from 'fs';
import mongoose from 'mongoose';

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:5000/api/v1';
const argv = process.argv.slice(2);
const RUNS = Number(argv[argv.indexOf('--runs') + 1] || 15);
const OUT = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? 'Password@123';
const NEW_PASSWORD = process.env.PERF_PASSWORD ?? 'Perf#Measure2026';

async function call(method, path, token, body) {
  const started = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const ms = performance.now() - started;
  let json = null;
  try { json = JSON.parse(text); } catch { /* binary */ }
  return { status: res.status, body: json, ms, bytes: text.length };
}

async function signIn(email) {
  let r = await call('POST', '/auth/login', null, { email, password: NEW_PASSWORD });
  if (r.status !== 200) {
    r = await call('POST', '/auth/login', null, { email, password: SEED_PASSWORD });
    if (r.status !== 200) throw new Error(`sign-in ${email}: ${r.status} ${r.body?.message}`);
    if (r.body.data.mustChangePassword || r.body.data.user?.mustChangePassword) {
      await call('POST', '/auth/change-password', r.body.data.accessToken, { currentPassword: SEED_PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
      r = await call('POST', '/auth/login', null, { email, password: NEW_PASSWORD });
    }
  }
  return r.body.data.accessToken;
}

const personas = {
  'Super Admin': await signIn('eleanor.vance@company.com'),
  'Department Manager': await signIn('sophia.chen@company.com'),
  Employee: await signIn('david.kim@company.com'),
  'Project Manager': await signIn('priya.nair@company.com'),
};
const SA = personas['Super Admin'];
const month = new Date().toISOString().slice(0, 7);
const deptId = (await call('GET', '/departments', SA)).body?.data?.[0]?.id;

const ENDPOINTS = [
  ['Super Admin', '/dashboard'],
  ['Department Manager', '/dashboard'],
  ['Employee', '/dashboard'],
  ['Super Admin', '/dashboard/search?q=load'],
  ['Super Admin', '/employees?page=1&limit=20'],
  ['Super Admin', '/employees?page=1&limit=20&search=tester'],
  ['Super Admin', '/employees?page=50&limit=20&sortBy=firstName&sortOrder=asc'],
  ['Department Manager', '/employees?page=1&limit=20'],
  ['Super Admin', '/employees/options'],
  ['Super Admin', '/departments'],
  ['Super Admin', `/departments/${deptId}/analytics`],
  ['Super Admin', '/attendance?page=1&limit=50'],
  ['Super Admin', `/attendance/monthly-report?month=${month}`],
  ['Super Admin', '/attendance/summary'],
  ['Super Admin', '/attendance/late-entries'],
  ['Employee', `/attendance/calendar?month=${month}`],
  ['Super Admin', '/leave?page=1&limit=20'],
  ['Super Admin', '/leave/calendar'],
  ['Super Admin', '/payroll?page=1&limit=50'],
  ['Super Admin', '/payroll/summary'],
  ['Super Admin', '/payroll/analytics'],
  ['Employee', '/payroll?page=1&limit=12'],
  ['Super Admin', '/projects?page=1&limit=20'],
  ['Super Admin', '/projects/summary'],
  ['Project Manager', '/projects?page=1&limit=20'],
  ['Super Admin', '/invoices?page=1&limit=20'],
  ['Super Admin', '/invoices/summary'],
  ['Super Admin', '/invoices/receivables'],
  ['Project Manager', '/invoices?page=1&limit=20'],
  ['Super Admin', '/credit-notes'],
  ['Super Admin', '/audit-logs?page=1&limit=50'],
  ['Super Admin', '/audit-logs/stats'],
  ['Super Admin', '/reports/data'],
  ['Department Manager', '/reports/data'],
  ['Super Admin', '/performance/reviews?page=1&limit=50'],
  ['Super Admin', '/performance/goals?page=1&limit=100'],
  ['Super Admin', '/performance/analytics'],
  ['Super Admin', '/performance/cycles'],
  ['Super Admin', '/performance/feedback'],
  ['Super Admin', '/notifications'],
  ['Super Admin', '/timesheets/approvals'],
];

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
await db.command({ profile: 0 });

// Timing pass with the profiler off; it slows every operation it records.
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const results = [];
for (const [persona, path] of ENDPOINTS) {
  const times = [];
  let last;
  for (let i = 0; i < RUNS; i += 1) {
    last = await call('GET', path, personas[persona]);
    times.push(last.ms);
  }
  const row = { persona, path, status: last.status, p50: Math.round(pct(times, 50)), p95: Math.round(pct(times, 95)), kb: Math.round(last.bytes / 1024) };
  results.push(row);
  console.log(`${String(row.status).padEnd(4)} p50 ${String(row.p50).padStart(5)}ms  p95 ${String(row.p95).padStart(5)}ms  ${String(row.kb).padStart(6)}kB  ${persona.padEnd(18)} ${path}`);
}

// Plan pass: one call each with every operation profiled.
await db.collection('system.profile').drop().catch(() => {});
// The default 1 MB profile would keep only the last few endpoints.
await db.createCollection('system.profile', { capped: true, size: 512 * 1024 * 1024 });
await db.command({ profile: 2 });
for (const [persona, path] of ENDPOINTS) await call('GET', path, personas[persona]);
await db.command({ profile: 0 });
const scans = await db.collection('system.profile').aggregate([
  {
    $match: {
      ns: { $not: /system\.|sessions|loginattempts/ },
      $or: [{ planSummary: /COLLSCAN/ }, { hasSortStage: true }, { docsExamined: { $gt: 2000 } }],
    },
  },
  {
    $group: {
      _id: { ns: '$ns', plan: '$planSummary', sort: '$hasSortStage', filter: { $ifNull: ['$command.filter', '$command.pipeline'] } },
      n: { $sum: 1 }, docs: { $max: '$docsExamined' }, returned: { $max: '$nreturned' }, ms: { $max: '$millis' },
    },
  },
  { $sort: { docs: -1 } },
  { $limit: 60 },
]).toArray();
console.log('\nCollection scans, in-memory sorts and large examinations (most docs examined first):');
for (const s of scans) {
  console.log(`  ${String(s.docs).padStart(8)} ex ${String(s.returned ?? '').padStart(6)} ret ${String(s.ms).padStart(5)}ms${s._id.sort ? ' SORT' : ''}  ${s._id.ns.split('.').pop()}  ${String(s._id.plan ?? "").slice(0, 50)}  ${String(JSON.stringify(s._id.filter) ?? "").slice(0, 140)}`);
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ results, scans }, null, 2));
await mongoose.disconnect();
