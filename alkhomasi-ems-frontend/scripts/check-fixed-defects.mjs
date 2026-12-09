/**
 * Regression guards for defects that have already been fixed once.
 *
 * Not a general test suite. Each check pins ONE previously-shipped defect whose
 * fix would look fine in review if it were undone — a cycle key seeded from a
 * label, or a `devOnly` flag dropped from a nav entry. Both of these were found
 * by using the running app, not by reading the code, which is the argument for
 * a guard rather than a note.
 *
 * Dependency-free and static, so it runs without node_modules.
 * `check-dev-affordances.mjs` needs esbuild; this deliberately does not.
 *
 * Comments are BLANKED rather than deleted, so line numbers stay true and a
 * pattern check cannot match the prose explaining the defect it guards.
 */
import { readFileSync, existsSync, readdirSync } from 'fs';

const ROOT = new URL('..', import.meta.url).pathname;

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    const result = fn();
    if (result === true) {
      passed += 1;
      console.log(`  ok    ${name}`);
    } else {
      failures.push(`${name} — ${result}`);
      console.log(`  FAIL  ${name}\n        ${result}`);
    }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL  ${name}\n        threw ${err.message}`);
  }
}

function source(rel) {
  const path = `${ROOT}${rel}`;
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^(\s*)\/\/.*$/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, (m) => m.replace(/[^\n]/g, ' '));
}

console.log('\n=== Regression guards for previously-fixed defects ===\n');

/* ================================================================== *
 * B3 — "Run Payroll Cycle" 422s every time
 *
 * The page held the DISPLAY LABEL ('August 2026') as its cycle state and sent
 * it to endpoints that validate ^\d{4}-\d{2}$, so every run was rejected — and
 * because the mutation reported nothing either way, the rejection was
 * invisible. The same mismatch broke the Bonuses tab, which compared the label
 * against `BonusDeduction.payrollCycle` (a key) and therefore always showed
 * nothing.
 *
 * Reverting is a one-line change that reads naturally: seeding the state from
 * the formatter instead of the key generator looks like a display decision.
 * ================================================================== */
console.log('B3 — payroll cycle key');

const PAYROLL = source('src/features/payroll/PayrollPage.tsx');

check('the payroll page is readable', () =>
  (PAYROLL && PAYROLL.length > 1000) || 'src/features/payroll/PayrollPage.tsx not found');

check('cycle state is seeded from the KEY generator, not a label', () => {
  const seed = PAYROLL.match(/useState<string>\(\(\) => ([A-Za-z]+)\(\)\)/);
  if (!seed) return 'no cycle useState seeded from a function call';
  return seed[1] === 'currentPayrollCycleKey'
    || `seeded from ${seed[1]}() — a label here is a value the payroll endpoints reject`;
});

check('no cycle state is seeded from the label formatter', () =>
  !/useState[^\n]*formatPayrollCycleLabel/.test(PAYROLL)
  || 'the display formatter is being used as state');

check('cycle options carry the key as value and the label only for display', () => {
  const option = PAYROLL.match(/return \{ value: ([A-Za-z]+), label: ([A-Za-z]+)\(([A-Za-z]+)\) \};/);
  if (!option) return 'the derived cycle option shape has changed';
  const [, value, formatter, formatted] = option;
  if (value !== formatted) return `value is ${value} but the label formats ${formatted} — they must be the same key`;
  return formatter === 'formatPayrollCycleLabel'
    || `labels built with ${formatter}()`;
});

check('the cycle sent to the API falls back to a key, not a label', () => {
  const fallback = PAYROLL.match(/const currentCycleKey = [^\n;]*?: ([A-Za-z]+)\(\);/);
  if (!fallback) return 'no currentCycleKey fallback found';
  return fallback[1] === 'currentPayrollCycleKey'
    || `falls back to ${fallback[1]}()`;
});

check('NON-VACUITY: the label formatter is still used somewhere', () =>
  /formatPayrollCycleLabel\(/.test(PAYROLL)
  || 'no label formatting at all, so the checks above would pass on a page that shows raw keys');

/* ================================================================== *
 * B13 — /design-system 404s but the sidebar links to it
 *
 * Not a routing bug: the route is deliberately gated behind
 * `envConfig.showDemoCredentials`, and the NAV ENTRY was not. Dropping the
 * `devOnly` flag from one entry restores a sidebar link to a route that does
 * not exist in production, and nothing else fails.
 * ================================================================== */
console.log('\nB13 — dev-only nav gating');

const NAV = source('src/config/navigation.ts');

check('the navigation config is readable', () =>
  (NAV && NAV.length > 1000) || 'src/config/navigation.ts not found');

check('NavItem still declares devOnly', () =>
  /devOnly\?: boolean;/.test(NAV)
  || 'the flag is gone from the type, so no entry can carry it');

check('the /design-system entry is marked devOnly', () => {
  const at = NAV.indexOf("path: '/design-system'");
  if (at === -1) return 'the /design-system nav entry is gone';
  // Look within the entry's own object, not the whole file.
  const window = NAV.slice(Math.max(0, at - 400), at + 400);
  return /devOnly: true/.test(window)
    || 'the entry no longer carries devOnly — the sidebar would link to a route that 404s in production';
});

check('the nav filter honours devOnly against the dev flag', () => {
  const filter = NAV.match(/if \(item\.devOnly && !([A-Za-z.]+)\)/);
  if (!filter) return 'no devOnly filter in the nav builder';
  return /showDemoCredentials/.test(filter[1])
    || `gated on ${filter[1]}, not the dev-affordance flag`;
});

check('NON-VACUITY: devOnly gates exactly the entries that need it', () => {
  // If every entry carried the flag, the checks above would pass while the
  // whole sidebar vanished in production.
  const flagged = (NAV.match(/devOnly: true/g) ?? []).length;
  const entries = (NAV.match(/path: '\//g) ?? []).length;
  if (flagged === 0) return 'no entry carries devOnly';
  if (flagged >= entries) return `${flagged} of ${entries} entries are devOnly — the sidebar would be empty in production`;
  return true;
});

check('the 404 page does not offer the same dead link', () => {
  for (const rel of ['src/features/misc/NotFoundPage.tsx', 'src/features/NotFoundPage.tsx', 'src/App.tsx']) {
    const text = source(rel);
    if (!text) continue;
    if (/to="\/design-system"|href="\/design-system"/.test(text)) {
      return `${rel} links to /design-system without the dev gate`;
    }
  }
  return true;
});

/* ================================================================== *
 * App shell and dashboards (QA pass, October 2026)
 * ================================================================== */

check('dashboards carry no literal KPI figures', () => {
  // Each of these was a hard-coded card value shown to every user.
  const literals = ['142 / 148', '96% Present Rate', '5 Onboarded', '100% On Track', '3 This Week</', '4 Direct Reports', '3 Present Today', '87.5%', 'On Track for Q3', '2 Scheduled</'];
  for (const rel of ['src/features/dashboard/components/HRAdminDashboard.tsx', 'src/features/dashboard/components/ManagerDashboard.tsx']) {
    const text = source(rel);
    if (!text) return `${rel} is missing`;
    const hit = literals.find((l) => text.includes(l));
    if (hit) return `${rel} shows the literal "${hit}"`;
  }
  return true;
});

check('dashboard approval queues are not frozen into state before the data arrives', () => {
  for (const rel of ['src/features/dashboard/components/HRAdminDashboard.tsx', 'src/features/dashboard/components/ManagerDashboard.tsx']) {
    const text = source(rel);
    if (/useState\(\s*initialPending/.test(text)) return `${rel} seeds its queue from the first (empty) render`;
  }
  return true;
});

check('declining leave from the manager dashboard calls the server', () => {
  const text = source('src/features/dashboard/components/ManagerDashboard.tsx');
  return /managerRejectLeave\(/.test(text) || 'Decline only updates local state';
});

check('Tailwind dark: utilities follow the theme class, not only the OS', () => {
  const css = source('src/index.css');
  return /@custom-variant dark \(&:where\(\.dark, \.dark \*\)\)/.test(css) || 'no @custom-variant dark — dark: classes ignore the theme toggle';
});

check('reduced motion is honoured', () => {
  const css = source('src/index.css');
  return /prefers-reduced-motion: reduce/.test(css) || 'no prefers-reduced-motion rule';
});

check('sign-in navigates once (no delayed second navigation)', () => {
  const text = source('src/features/auth/LoginPage.tsx');
  return !/setTimeout\(\s*\(\)\s*=>\s*\{?\s*navigate\(/.test(text) || 'a delayed navigate remounts the forced password-change form';
});

check('the reset page renders no unrendered template or endpoint jargon', () => {
  const text = source('src/features/auth/ResetPasswordPage.tsx');
  if (/'[^'`]*\{envConfig\.appTitle\}[^'`]*'/.test(text)) return 'a single-quoted string contains {envConfig.appTitle}';
  if (/POST \/reset-password/.test(text)) return 'endpoint name shown to users';
  return true;
});

check('header and quick actions only offer pages the role can open', () => {
  const header = source('src/components/layout/Header.tsx');
  if (!/canAccessRoute\('\/settings'\)/.test(header)) return 'profile menu links to /settings for every role';
  const quick = source('src/components/layout/QuickActionsMenu.tsx');
  if (!/hasPermission\(act\.permission\)/.test(quick)) return 'quick actions are not filtered by permission';
  const search = source('src/components/layout/GlobalSearchModal.tsx');
  if (!/canAccessRoute\(/.test(search)) return 'global search offers pages regardless of access';
  return true;
});

/*
 * The login route preloaded the animation library (~124 kB) because the
 * providers above every route (ThemeContext, ToastContext), the sign-in
 * layout and the eagerly imported app shell used it.
 */
check('the sign-in route does not load the animation library', () => {
  for (const rel of ['src/context/ThemeContext.tsx', 'src/context/ToastContext.tsx', 'src/components/layout/AuthLayout.tsx', 'src/App.tsx']) {
    if (/from ['"](motion|framer-motion)(\/[^'"]*)?['"]/.test(source(rel))) return `${rel} imports motion`;
  }
  if (/^import \{[^}]*\bMainLayout\b[^}]*\} from/m.test(source('src/App.tsx'))) return 'App.tsx imports MainLayout eagerly (it pulls motion into the entry chunk)';
  return true;
});

/*
 * Dark mode: feature pages carried light-only colour classes (text-*-600,
 * bg-*-50, border-*-200 …) with no dark: counterpart, unreadable or glaring on
 * the dark theme. A class literal holding one must also hold a dark: variant
 * for that property (or use theme tokens such as text-primary/bg-muted).
 */
check('feature colour classes have a dark-mode counterpart', () => {
  const COLORS = 'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';
  const token = new RegExp(`(?<![\\w:/-])((?:[a-z-]+:)*)(text|bg|border)-(${COLORS})-(50|100|200|300|600|700|800|900)(/\\d+)?(?![\\w/-])`, 'g');
  const needsDark = (prop, shade, alpha) => (prop === 'text' ? Number(shade) >= 600 : !alpha && Number(shade) <= 300);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(`${ROOT}${dir}`, { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!rel.endsWith('.tsx') || rel.endsWith('.test.tsx')) continue;
      const text = source(rel);
      for (const [, , body] of text.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
        const words = body.split(/\s+/).filter(Boolean);
        if (!words.length || words.filter((w) => /^[a-z0-9:[\]/.%#()_-]+$|^\$\{/.test(w)).length < words.length * 0.8) continue;
        for (const m of body.matchAll(token)) {
          const [, variants, prop, , shade, alpha] = m;
          if (variants.includes('dark:') || !needsDark(prop, shade, alpha)) continue;
          if (new RegExp(`dark:${variants.replace(/[-:]/g, '\\$&')}${prop}-`).test(body)) continue;
          offenders.push(`${rel}: ${m[0]}`);
        }
      }
    }
  };
  walk('src/features');
  return offenders.length === 0 || `${offenders.length} without dark: — ${offenders.slice(0, 5).join('; ')}`;
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
