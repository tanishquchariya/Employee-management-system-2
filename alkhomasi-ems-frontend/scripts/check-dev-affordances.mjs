/**
 * Development affordances must not be reachable in a production build.
 *
 * Two reached production before this existed: the seeded-login panel and the
 * error-simulation toggle. Both were found incidentally. A sweep then showed
 * the toggle sat on a five-switch simulator wired into the LIVE request and
 * response interceptors, guarded by nothing but a comment saying "developer
 * aids only" — a statement of intent, which is why it survived review.
 *
 * The claim this checks is about the SETTERS, not the UI. A hidden control with
 * a live setter is precisely the defect: hiding a button does not stop anything
 * else calling the function behind it.
 *
 * Run under a production-shaped build: the flag off, simulation impossible.
 */
import { build } from '../node_modules/esbuild/lib/main.js';
import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}

/** Builds a module with the dev flag set to `enabled`. */
async function loadConfig(enabled, outfile, mode = 'production') {
  await build({
    entryPoints: [join(ROOT, 'src/services/api/config.ts')],
    bundle: true, outfile, format: 'esm', platform: 'node', logLevel: 'silent',
    define: {
      'import.meta.env.MODE': `"${mode}"`,
      'import.meta.env.DEV': mode === 'production' ? 'false' : 'true',
      'import.meta.env.PROD': mode === 'production' ? 'true' : 'false',
      'import.meta.env.VITE_API_BASE_URL': '"/api/v1"',
      'import.meta.env.VITE_APP_TITLE': '"WorkPulse"',
      'import.meta.env.VITE_DEBUG_LOGS': '"false"',
      'import.meta.env.VITE_SHOW_DEMO_CREDENTIALS': enabled ? '"true"' : '"false"',
    },
  });
  return import(`${outfile}?v=${Date.now()}`);
}

console.log('\n=== Development affordances ===\n');

// ------------------------------------------------- Simulator setters
const prod = await loadConfig(false, '/tmp/sim-prod.mjs');

check('Simulation defaults to inert',
  prod.getSimulatorConfig().forceErrorState === false
  && prod.getSimulatorConfig().forceNetworkOffline === false,
  JSON.stringify(prod.getSimulatorConfig()));

/*
 * The reverse-test, against the instance that prompted this guard: force the
 * simulator on with the flag off, and confirm it did not take.
 */
prod.toggleGlobalErrorState(true);
check('toggleGlobalErrorState is a NO-OP with the flag off',
  prod.getSimulatorConfig().forceErrorState === false,
  'simulated errors were switched on in a production build');

prod.updateSimulatorConfig({
  forceErrorState: true, forceNetworkOffline: true, forceUnauthorized: true,
  forceValidationError: true, latencyMs: 5000,
});
const after = prod.getSimulatorConfig();
check('updateSimulatorConfig is a NO-OP with the flag off',
  after.forceErrorState === false && after.forceNetworkOffline === false
  && after.forceUnauthorized === false && after.forceValidationError === false,
  JSON.stringify(after));
check('...including latency, so no request can be stalled',
  after.latencyMs === 0, `latencyMs=${after.latencyMs}`);
check('isGlobalErrorStateActive reports the real state, not the request',
  prod.isGlobalErrorStateActive() === false);

/*
 * The guard must be satisfiable by correct code, or it gets disabled rather
 * than heeded. A first version built this case with MODE=production and it
 * failed — correctly, since `showDemoCredentials` requires a non-production
 * build AND the flag. That was the test misconfigured, not the guard.
 *
 * Worth asserting separately: the flag alone does NOT enable simulation in a
 * production build.
 */
const prodWithFlag = await loadConfig(true, '/tmp/sim-prod-flag.mjs', 'production');
prodWithFlag.toggleGlobalErrorState(true);
check('The flag alone does not enable simulation in a PRODUCTION build',
  prodWithFlag.getSimulatorConfig().forceErrorState === false,
  'setting VITE_SHOW_DEMO_CREDENTIALS in production re-enables failure simulation');

const dev = await loadConfig(true, '/tmp/sim-dev.mjs', 'development');
dev.toggleGlobalErrorState(true);
check('With the flag ON the toggle still works (the aid is not broken)',
  dev.getSimulatorConfig().forceErrorState === true,
  'simulation is unusable in development, which means it will be worked around');

// ------------------------------------------------------- Dev routes
console.log('');
const appSource = readFileSync(join(ROOT, 'src/App.tsx'), 'utf8');

check('The design-system route is behind the dev flag',
  /envConfig\.showDemoCredentials && \(\s*\n?\s*<Route path="design-system"/.test(appSource),
  'the component gallery is routed unconditionally in production');

// ------------------------------------------- No unguarded dev entry points
const headerSource = readFileSync(join(ROOT, 'src/components/layout/Header.tsx'), 'utf8');
/*
 * The auth console (a "mock API" page that signed in as a demo account) was
 * removed outright. Nothing may route to or advertise /auth again.
 */
const searchSource = readFileSync(join(ROOT, 'src/components/layout/GlobalSearchModal.tsx'), 'utf8');
const quickSource = readFileSync(join(ROOT, 'src/components/layout/QuickActionsMenu.tsx'), 'utf8');
check('No /auth route exists',
  !/<Route path="auth"/.test(appSource) && !/AuthHubPage/.test(appSource),
  'the removed auth console is routed again');
check('Nothing links to /auth',
  ![headerSource, searchSource, quickSource].some((src) => /['"]\/auth['"]/.test(src)),
  'a menu advertises /auth, which does not exist');

check('The simulation toggle in the header is behind the dev flag',
  /envConfig\.showDemoCredentials && \(/.test(headerSource),
  'the error-simulation control renders for every user');

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
process.exit(failed ? 1 : 0);
