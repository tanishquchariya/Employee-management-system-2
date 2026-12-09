/**
 * Runs every verification suite, each in its own process, and exits non-zero
 * if any fails. One list, so `npm test` and CI cannot drift apart again.
 *
 *   node tests/run-suites.mjs            every suite that needs no database
 *   node tests/run-suites.mjs --db       also the suites that need a real MongoDB
 *   node tests/run-suites.mjs verify-e2e verify-authz   just those
 */
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(TESTS_DIR, '..');

const SUITES = [
  'verify-index-derivation', 'verify-timezone', 'verify-india-locale', 'verify-statutory',
  'verify', 'verify-seed', 'verify-db-commands', 'verify-payroll-seed', 'verify-seed-dryrun',
  'verify-contract', 'verify-e2e', 'verify-authz', 'verify-directory-access', 'verify-config',
  'verify-fabricated', 'verify-money3', 'verify-payroll-batch',
  'verify-leavetype', 'verify-leave-workflow', 'verify-settings-parity', 'verify-audit',
  'verify-audit-record', 'verify-permission-cache', 'verify-product-name', 'verify-storage',
  'verify-verification', 'verify-honest-controls', 'verify-report-figures',
  'verify-frontend-contracts', 'verify-deployment-config', 'verify-fe2-step1',
  'verify-rbac-alignment', 'verify-frontend-honesty', 'verify-form-defaults',
  'verify-sensitive-write', 'verify-auth-cookie', 'verify-documents',
  'verify-mail-and-scheduler', 'verify-employment-status', 'verify-fnf', 'verify-browser-findings',
  'verify-department-budget', 'verify-projects', 'verify-invoices', 'verify-invoice-pdf', 'verify-invoice-reminders', 'verify-route-matrix',
  'verify-payroll-qa',
  'verify-core-hr',
  'verify-time-qa',
  'verify-policy-decisions',
  'verify-carry-forward',
  'verify-zod-schemas',
  'verify-api-contract',
];

// Need a reachable MongoDB replica set (MONGODB_URI) and, for verify-realdb,
// Redis (REDIS_URL). Each uses its own ems_it_* database and drops it.
const DB_SUITES = ['verify-db-setup-realdb', 'verify-realdb'];

const args = process.argv.slice(2);
const named = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\.mjs$/, ''));
const selected = named.length ? named : [...SUITES, ...(args.includes('--db') ? DB_SUITES : [])];

/* The in-memory suites never see the real services: a shared Redis would carry
 * caches and rate-limit counters from one suite's throwaway store into the next. */
function suiteEnv(suite) {
  const env = { ...process.env, NODE_ENV: 'test' };
  if (!DB_SUITES.includes(suite)) delete env.REDIS_URL;
  return env;
}

const failed = [];
for (const suite of selected) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [path.join(TESTS_DIR, `${suite}.mjs`)], {
    cwd: BACKEND_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: suiteEnv(suite),
    encoding: 'utf8',
    timeout: 300_000,
  });
  const ok = result.status === 0;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${suite}  (${seconds}s)`);
  if (!ok) {
    failed.push(suite);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n');
    console.log(output.slice(-40).map((line) => `      ${line}`).join('\n'));
  }
}

console.log(`\n${selected.length - failed.length}/${selected.length} suites passed.`);
if (failed.length) {
  console.log(`Failed: ${failed.join(', ')}`);
  process.exit(1);
}
