/**
 * The product is Al Khomasi EMS. Nothing user-facing says WorkPulse.
 *
 * That was a confirmed decision with NO GUARD BEHIND IT, which is how four
 * outbound email templates survived the original branding patch still signed
 * "WorkPulse HR", "WorkPulse Security", and with the subject line "Reset your
 * WorkPulse password" — the subject and body of mail that leaves the system,
 * the most user-facing surface there is. `tests/verify-india-locale.mjs` could not
 * catch them because its scope is locale, currency and US terminology, not the
 * product name. This is its sibling rather than an extension of it, so each
 * file keeps one concern.
 *
 * The rule turns on CASE, and the case distinction is not a convention I
 * invented — it is what the codebase already does:
 *
 *   BRANDING is written `WorkPulse` with a capital P. Every occurrence was a
 *   human-readable product name: an email sign-off, a page title, a log line,
 *   a package description. All of those are wrong now.
 *
 *   INTERNAL IDENTIFIERS are lowercase: `workpulse_ems` (database),
 *   `workpulse-ems` (JWT issuer), `workpulse_system_settings_v1` and
 *   `workpulse_rbac_matrix_v1` and `workpulse_theme_mode` (localStorage keys),
 *   `workpulse-rbac-updated` and `workpulse-settings-updated` (DOM events),
 *   `workpulse-ems-backend` (package name). Those are NOT to be renamed, and
 *   the second half of this guard is what stops someone tidying them:
 *   renaming a JWT issuer invalidates every live token, renaming a
 *   localStorage key orphans every user's stored settings, and renaming the
 *   database is a migration. The confirmed decision says so explicitly.
 *
 * So: `WorkPulse` fails, lowercase `workpulse` passes only as an
 * identifier-shaped token, and the known internal identifiers are asserted to
 * still be there.
 *
 * Dependency-free. Comments are BLANKED rather than deleted, so line numbers
 * stay true — deleting them shifted every position after the first comment
 * block in an earlier inventory script of mine.
 */

import { FRONTEND_DIR } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';

const FE = FRONTEND_DIR;

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    const result = fn();
    if (result === true) {
      passed += 1;
      console.log(`  ok   ${name}`);
    } else {
      failures.push(`${name} — ${result}`);
      console.log(`  FAIL ${name} — ${result}`);
    }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

function blankComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^(\s*)\/\/.*$/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, (m) => m.replace(/[^\n]/g, ' '));
}

function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'logs') continue;
      out.push(...walk(full, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The scanned surface
 * ------------------------------------------------------------------ */

const CODE_EXTS = ['.js', '.mjs', '.ts', '.tsx', '.jsx'];
const TARGETS = [
  { label: 'backend src', dir: 'src' },
  { label: 'frontend src', dir: `${FE}/src` },
];

const files = [];
for (const target of TARGETS) {
  const found = walk(target.dir, CODE_EXTS);
  if (found.length === 0 && target.label === 'frontend src') continue;
  files.push(...found.map((file) => ({ file, label: target.label })));
}

// Plain-text surfaces that also carry the product name.
for (const extra of [`${FE}/index.html`, 'package.json', `${FE}/package.json`]) {
  if (fs.existsSync(extra)) files.push({ file: extra, label: 'metadata' });
}

const sources = files.map(({ file, label }) => ({
  file,
  label,
  code: file.endsWith('.json') || file.endsWith('.html')
    ? fs.readFileSync(file, 'utf8')
    : blankComments(fs.readFileSync(file, 'utf8')),
}));

console.log(`\n=== Product-name guard (${sources.length} files) ===\n`);

check('the scan found the source trees', () => {
  const be = sources.filter((s) => s.label === 'backend src').length;
  const fe = sources.filter((s) => s.label === 'frontend src').length;
  if (be < 50) return `only ${be} backend files; the checks below would pass vacuously`;
  if (fe === 0) return `SKIP-WORTHY: no frontend files found at ${FE}`;
  return true;
});

/* ------------------------------------------------------------------ *
 * 1. No branding-cased product name anywhere in code
 * ------------------------------------------------------------------ */

const BRANDED = /WorkPulse/;

function brandedOccurrences() {
  const hits = [];
  for (const { file, code } of sources) {
    code.split('\n').forEach((line, index) => {
      if (BRANDED.test(line)) hits.push({ file, line: index + 1, text: line.trim().slice(0, 90) });
    });
  }
  return hits;
}

check('no user-facing string says WorkPulse', () => {
  const hits = brandedOccurrences();
  return hits.length === 0
    || hits.map((h) => `${h.file}:${h.line}`).join(', ');
});

check('REVERSE TEST: the matcher catches every string that was removed', () => {
  // The four email-template strings and the two log lines, verbatim.
  const removed = [
    "body: 'Dear {{employee_name}},\\n\\nEnjoy your time off.\\n\\nWorkPulse HR',",
    "subject: 'Reset your WorkPulse password',",
    "your password stays unchanged.\\n\\nWorkPulse Security',",
    'logger.info(`WorkPulse EMS API listening on port ${env.port}`)',
    'logger.info(`Seeding WorkPulse EMS (build ${SEED_BUILD})...`)',
    '"description": "Production-ready REST API backend for WorkPulse EMS"',
  ];
  const missed = removed.filter((sample) => !BRANDED.test(sample));
  return missed.length === 0
    || `would not have caught: ${missed.length} of ${removed.length}`;
});

check('REVERSE TEST: the matcher does NOT catch the internal identifiers', () => {
  const internal = [
    "'mongodb://127.0.0.1:27017/workpulse_ems'",
    "issuer: 'workpulse-ems'",
    "export const RBAC_EVENT_NAME = 'workpulse-rbac-updated';",
    "localStorage.getItem('workpulse_rbac_matrix_v1')",
    "localStorage.setItem('workpulse_theme_mode', mode)",
    '"name": "workpulse-ems-backend"',
  ];
  const wrong = internal.filter((sample) => BRANDED.test(sample));
  return wrong.length === 0
    || `over-matches ${wrong.length}: renaming these breaks live tokens, stored settings or the database`;
});

/* ------------------------------------------------------------------ *
 * 2. Lowercase `workpulse` is allowed ONLY as an identifier
 * ------------------------------------------------------------------ */

const LOWER = /workpulse/g;
/** An identifier-shaped token: no whitespace around the name. */
const IDENTIFIER_SHAPED = /[A-Za-z0-9_.\-/:]workpulse|^workpulse|workpulse[A-Za-z0-9_.\-/:]/;

check('lowercase workpulse appears only inside identifiers', () => {
  const offenders = [];
  for (const { file, code } of sources) {
    code.split('\n').forEach((line, index) => {
      for (const m of line.matchAll(LOWER)) {
        const around = line.slice(Math.max(0, m.index - 1), m.index + 'workpulse'.length + 1);
        if (!IDENTIFIER_SHAPED.test(around)) {
          offenders.push(`${file}:${index + 1}`);
        }
      }
    });
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — lowercase workpulse in prose is still the product name`;
});

check('REVERSE TEST: prose usage would be caught', () => {
  const prose = 'message: "Welcome to workpulse, your HR system"';
  const line = prose;
  let caught = false;
  for (const m of line.matchAll(/workpulse/g)) {
    const around = line.slice(Math.max(0, m.index - 1), m.index + 'workpulse'.length + 1);
    if (!IDENTIFIER_SHAPED.test(around)) caught = true;
  }
  return caught === true || 'a prose mention with spaces around it would pass';
});

/* ------------------------------------------------------------------ *
 * 3. The internal identifiers must NOT be renamed
 * ------------------------------------------------------------------ */

/*
 * The inverse assertion, and the reason it exists: every one of these is a
 * breaking change to rename, and a well-meaning tidy-up of the product name is
 * exactly how one would get renamed. Turning "do not touch these" into an
 * enforced decision is cheaper than explaining it after a deployment.
 */
const MUST_SURVIVE = [
  { token: 'workpulse_ems', where: 'src/config/env.js', why: 'database name — renaming it is a migration' },
  { token: 'workpulse-ems', where: 'src/utils/jwt.js', why: 'JWT issuer — renaming invalidates every live token' },
  { token: 'workpulse-rbac-updated', where: `${FE}/src/config/permissions.ts`, why: 'DOM event name — renaming silently stops RBAC refresh' },
  { token: 'workpulse_system_settings_v1', where: `${FE}/src/repositories/settings.repository.ts`, why: 'localStorage key — renaming orphans stored settings' },
  { token: 'workpulse_theme_mode', where: `${FE}/src/store/middleware/persistenceMiddleware.ts`, why: 'localStorage key — renaming resets everyone to the default theme' },
];

for (const { token, where, why } of MUST_SURVIVE) {
  check(`internal identifier '${token}' is intact`, () => {
    if (!fs.existsSync(where)) return `SKIP: ${where} not present`;
    return fs.readFileSync(where, 'utf8').includes(token)
      || `gone from ${where} — ${why}`;
  });
}

check('the JWT issuer is the SAME string at every sign and verify site', () => {
  /*
   * Presence is not enough, and a reverse test proved it: renaming one of the
   * four `issuer:` values passed the "identifier is intact" check, because the
   * other three still contained the token.
   *
   * A PARTIAL rename here is worse than a complete one. Three functions sign
   * with the issuer and one verifies against it, so changing a subset makes
   * sign and verify disagree — tokens minted by one path fail validation on
   * another, and the symptom is intermittent auth failure rather than a clean
   * break.
   *
   * Derived: the values are collected from the file and compared to each other,
   * with no expected string written down.
   */
  const jwt = blankComments(fs.readFileSync('src/utils/jwt.js', 'utf8'));
  const issuers = [...jwt.matchAll(/issuer: '([^']+)'/g)].map((m) => m[1]);
  if (issuers.length < 4) return `found ${issuers.length} issuer values; expected at least 4 (3 sign + 1 verify)`;
  const distinct = [...new Set(issuers)];
  return distinct.length === 1
    || `${distinct.length} different issuers in one file (${distinct.join(', ')}) — sign and verify disagree`;
});

/* ------------------------------------------------------------------ *
 * 4. The product name that SHOULD be there
 * ------------------------------------------------------------------ */

check('the organisation name is present in the backend defaults', () => {
  const defaults = fs.readFileSync('src/modules/settings/settings.defaults.js', 'utf8');
  return /companyName: 'Alkhomasi Software Pvt\. Ltd\.'/.test(defaults)
    || 'the organisation default is no longer Alkhomasi Software Pvt. Ltd.';
});

check('email sign-offs use the placeholder, not a pinned name', () => {
  const defaults = blankComments(fs.readFileSync('src/modules/settings/settings.defaults.js', 'utf8'));
  if (/(WorkPulse|Al Khomasi) (HR|Security)/.test(defaults)) {
    return 'a sign-off is pinned to a product name instead of {{company_name}}';
  }
  return /\{\{company_name\}\} (HR|Security)/.test(defaults)
    || 'no {{company_name}} sign-off found';
});

check('every placeholder used by an email template is declared in its variables', () => {
  /*
   * Rule 9 in miniature, and the near-miss that prompted it: adding
   * `{{company_name}}` to three template bodies without adding `company_name`
   * to those templates' `variables` arrays would have rendered a literal
   * `{{company_name}}` in a live email. The body and the variables list are
   * two vocabularies.
   */
  /*
   * Comments BLANKED first — rule 6, which I broke writing this check.
   *
   * Reading the raw file, the docstring I added above `tpl-leave-approved`
   * ("sign-offs use {{company_name}}…") fell inside the PRECEDING template's
   * slice, and the check reported `tpl-payslip: company_name` — a template
   * whose body contains no such placeholder. A guard that fires on the prose
   * explaining a decision is the guard nobody keeps.
   */
  const defaults = blankComments(fs.readFileSync('src/modules/settings/settings.defaults.js', 'utf8'));

  /*
   * Split on the id boundaries rather than matching a whole object.
   *
   * A single pattern anchored on `{` + optional comment + `id:` found 3 of the
   * 5 templates — the two with a docstring between the brace and the id fell
   * out — and reported "this check cannot do its job", which is the right
   * failure but for a reason in the check rather than the code. Counting the
   * ids first and slicing between them cannot miss one.
   */
  const ids = [...defaults.matchAll(/id: '(tpl-[^']+)'/g)];
  const declaredCount = (defaults.match(/id: 'tpl-/g) ?? []).length;
  if (ids.length !== declaredCount || ids.length < 5) {
    return `parsed ${ids.length} of ${declaredCount} templates; this check cannot do its job`;
  }

  const templates = ids.map((m, i) => [
    null,
    m[1],
    defaults.slice(m.index, i + 1 < ids.length ? ids[i + 1].index : defaults.length),
  ]);

  const problems = [];
  for (const [, id, body] of templates) {
    const used = new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
    const declaredMatch = body.match(/variables: \[([^\]]*)\]/);
    const declared = new Set(
      declaredMatch ? [...declaredMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : []
    );
    const undeclared = [...used].filter((name) => !declared.has(name));
    if (undeclared.length) problems.push(`${id}: ${undeclared.join(', ')}`);
  }
  return problems.length === 0
    || `${problems.join(' | ')} — would render as a literal {{placeholder}} in a sent email`;
});

check('REVERSE TEST: an undeclared placeholder would be caught', () => {
  // The same logic, run against a template that uses one it does not declare.
  const fixture = `
      id: 'tpl-fixture',
      subject: 'Reset your {{company_name}} password',
      body: 'Hello {{employee_name}}, contact {{support_email}}.',
      variables: ['employee_name'],
      lastModified: 0,
  `;
  const used = new Set([...fixture.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
  const declared = new Set([...fixture.match(/variables: \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const undeclared = [...used].filter((name) => !declared.has(name));
  return (undeclared.length === 2 && undeclared.includes('company_name') && undeclared.includes('support_email'))
    || `found ${undeclared.length} undeclared, expected 2 — the check above cannot detect a real one`;
});

check('REVERSE TEST: a template declaring everything it uses passes', () => {
  const fixture = `
      id: 'tpl-ok',
      subject: 'Hello {{employee_name}}',
      body: 'Your {{leave_type}} is approved.',
      variables: ['employee_name', 'leave_type'],
      lastModified: 0,
  `;
  const used = new Set([...fixture.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
  const declared = new Set([...fixture.match(/variables: \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  return [...used].every((name) => declared.has(name))
    || 'the check rejects a correct template';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
