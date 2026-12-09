/**
 * Guards for the activity log & audit trail.
 *
 * Dependency-free on purpose: every module it imports
 * (config/sensitiveFields.js, utils/auditRedaction.js, models/auditImmutability.js,
 * models/auditImmutability.js) imports nothing itself, so this runs with no
 * node_modules and no database. The functions exercised here are the ones that
 * ship — not re-implementations of them.
 *
 * Static checks read the source text, which is the only way to assert a
 * negative about call sites ("nothing anywhere passes an unfiltered key
 * list"). Each one is pinned to a specific line pattern so that removing the
 * control it guards fails exactly one check.
 */

import { FRONTEND_DIR } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';
import { isSensitiveKey, redactChanges } from '../src/utils/auditRedaction.js';
import {
  SENSITIVE_EMPLOYEE_FIELDS,
  SENSITIVE_PAYROLL_FIELDS,
  SENSITIVE_ORG_FIELDS,
  NEVER_AUDIT_KEY_FRAGMENTS,
} from '../src/config/sensitiveFields.js';
import { AUDIT_MODULE_PAGES } from '../src/config/auditPages.js';
import {
  RETENTION_CATEGORIES,
  RETENTION_CATEGORY_KEYS,
  UNCATEGORISED,
  AGE_BUCKETS,
  categoryForModule,
  claimedModules,
} from '../src/config/auditRetention.js';
import {
  RetentionRefusal,
  resolveRetentionPolicy,
  assertPurgeAllowed,
  summariseRetention,
  summariseGrowth,
} from '../src/modules/audit/retention.js';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';
import {
  OUTCOME_LABELS,
  SEVERITY_LABELS,
  WITHHELD_LABELS,
  WITHHELD_FALLBACK,
} from '../src/config/auditVocabulary.js';
import {
  IMMUTABLE_QUERY_OPS,
  DUAL_SCOPE_OPS,
  refuseMutation,
  refuseResave,
  IMMUTABLE_MESSAGE,
} from '../src/models/auditImmutability.js';

const FE = FRONTEND_DIR;
const DEFAULT_SETTINGS_RETENTION = DEFAULT_SETTINGS.auditRetention;

/*
 * Retention fixtures record a source, because the resolver refuses a floor
 * that names nobody — and a fixture failing for THAT reason would report an
 * incomplete policy in checks that have nothing to do with attribution.
 */
const FIXTURE_FLOOR_SOURCE = 'Fixture — recorded by the suite, NOT a statutory citation.';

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

function read(file) {
  return fs.readFileSync(path.resolve(file), 'utf8');
}

function readIfPresent(file) {
  try {
    return read(file);
  } catch {
    return null;
  }
}

/** Every .js file under src/, for the "nothing anywhere does X" checks. */
function allBackendSources(dir = 'src') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...allBackendSources(full));
    else if (entry.name.endsWith('.js')) out.push({ file: full, text: read(full) });
  }
  return out;
}

/**
 * Strips comments before any "this pattern must not appear" check.
 *
 * Without this, six of these guards failed against correct code: the audit
 * service's docstring quotes `Object.keys(req.body)` deliberately, the login
 * controller's comment says the password must never be referenced, and the
 * page's comment records why "Verify Signatures" was removed. A guard that
 * fires on the explanation of a defect rather than the defect is a guard
 * nobody will keep.
 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

/** Splits a call's argument list on TOP-LEVEL commas only. */
function topLevelArgs(callText) {
  const open = callText.indexOf('(');
  if (open === -1) return [];
  const args = [];
  let depth = 0;
  let current = '';
  for (let i = open + 1; i < callText.length; i += 1) {
    const ch = callText[i];
    if (ch === ')' && depth === 0) break;
    if ('([{'.includes(ch)) depth += 1;
    if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

const SOURCES = allBackendSources();

/* ================================================================== *
 * 1. Redaction — the real functions
 * ================================================================== */
console.log('\nRedaction');

const MUST_REDACT = [
  'accountNumber', 'account_number', 'bankAccountNumber',
  'ifsc', 'IFSC', 'ifscCode',
  'baseSalary', 'allowances', 'deductions', 'payFrequency',
  'aadhaar', 'aadhaarLast4', 'aadhaarNumber', 'AADHAAR_NUMBER',
  'pan', 'uan', 'esicNumber', 'bankName',
  'password', 'newPassword', 'password_confirmation', 'currentPassword',
  'token', 'refreshToken', 'accessToken', 'apiKey', 'api_key',
  'authorization', 'cookie', 'otp', 'pin', 'cvv', 'secret',
];

for (const key of MUST_REDACT) {
  check(`isSensitiveKey('${key}')`, () => isSensitiveKey(key) === true || 'not treated as sensitive');
}

const MUST_NOT_REDACT = ['firstName', 'lastName', 'designation', 'department', 'status', 'joinDate', 'email', 'phone', 'location'];
for (const key of MUST_NOT_REDACT) {
  check(`isSensitiveKey('${key}') is false`, () => isSensitiveKey(key) === false || 'over-redacted; a non-sensitive field would lose its value');
}

check('every SENSITIVE_EMPLOYEE_FIELDS entry is caught', () => {
  const missed = SENSITIVE_EMPLOYEE_FIELDS.filter((f) => !isSensitiveKey(f));
  return missed.length === 0 || `not caught: ${missed.join(', ')}`;
});

check('SENSITIVE_EMPLOYEE_FIELDS includes aadhaarLast4 explicitly', () =>
  SENSITIVE_EMPLOYEE_FIELDS.includes('aadhaarLast4') || 'absent; the trainee/employee Aadhaar field would be recorded in clear');

check('NEVER_AUDIT_KEY_FRAGMENTS covers aadhaar, accountNumber, ifsc', () => {
  const needed = ['aadhaar', 'accountnumber', 'ifsc'];
  const flat = NEVER_AUDIT_KEY_FRAGMENTS.map((f) => f.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const missing = needed.filter((n) => !flat.includes(n));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

/* ------------------------------------------------------------------ *
 * The value-level assertion, and its reverse test.
 *
 * The diff below is what `audit.diff(before, after, Object.keys(req.body))`
 * produced for an HR user editing bank details: the unfiltered request keys,
 * with real values attached.
 * ------------------------------------------------------------------ */

const SECRET_VALUES = [
  '50123456789012',   // accountNumber
  'HDFC0001234',      // ifsc
  '1450000',          // baseSalary
  '4321',             // aadhaarLast4
  'ABCDE1234F',       // pan
  '100200300400',     // uan
];

const UNFILTERED_DIFF = {
  firstName: { from: 'Priya', to: 'Priya' },
  designation: { from: 'Analyst', to: 'Senior Analyst' },
  accountNumber: { from: '50111111111111', to: '50123456789012' },
  ifsc: { from: 'ICIC0000123', to: 'HDFC0001234' },
  baseSalary: { from: 1200000, to: 1450000 },
  aadhaarLast4: { from: '9999', to: '4321' },
  pan: { from: 'ZZZZZ9999Z', to: 'ABCDE1234F' },
  uan: { from: '900800700600', to: '100200300400' },
};

function leakedValues(payload) {
  const serialised = JSON.stringify(payload);
  return SECRET_VALUES.filter((value) => serialised.includes(value));
}

check('redactChanges removes every sensitive VALUE', () => {
  const leaked = leakedValues(redactChanges(UNFILTERED_DIFF));
  return leaked.length === 0 || `reached the row: ${leaked.join(', ')}`;
});

check('REVERSE TEST: the unfiltered diff does leak, so the check above is not vacuous', () => {
  const leaked = leakedValues(UNFILTERED_DIFF);
  return leaked.length === SECRET_VALUES.length
    || `expected all ${SECRET_VALUES.length} values to leak without redaction, saw ${leaked.length}; the assertion cannot detect a regression`;
});

check('redactChanges keeps the FACT of a sensitive change', () => {
  const out = redactChanges(UNFILTERED_DIFF);
  return (out.baseSalary?.changed === true && out.accountNumber?.changed === true)
    || 'the change was dropped entirely; an auditor cannot see that salary was edited';
});

check('redactChanges preserves non-sensitive values', () => {
  const out = redactChanges(UNFILTERED_DIFF);
  return out.designation?.to === 'Senior Analyst' || 'a non-sensitive field lost its value';
});

check('redactChanges tolerates null and non-objects', () =>
  (redactChanges(null) === null && redactChanges('x') === 'x') || 'threw or altered a non-object');

/* ================================================================== *
 * 2. Static guard — audit.diff is never handed an unfiltered key list
 * ================================================================== */
console.log('\nStatic guards: audit.diff call sites');

function diffCallSites() {
  const sites = [];
  for (const { file, text } of SOURCES) {
    // Comments are stripped first: the service's own docstring quotes the bad
    // patterns deliberately, and a guard that flags the explanation of a defect
    // is a guard that gets silenced.
    const code = stripComments(text);
    for (const m of code.matchAll(/audit\.diff\(/g)) {
      // Read to the matching close paren, NOT to the end of the line. Several
      // call sites now span four or five lines, and a line-based reader saw
      // only `audit.diff(` with no arguments at all — which made the
      // three-argument check fire on correct code.
      let depth = 0;
      let end = m.index;
      for (let i = m.index + 'audit.diff'.length; i < code.length; i += 1) {
        if (code[i] === '(') depth += 1;
        else if (code[i] === ')') {
          depth -= 1;
          if (depth === 0) { end = i + 1; break; }
        }
      }
      sites.push({
        file,
        line: code.slice(0, m.index).split('\n').length,
        // The character offset is recorded, not re-found. Two call sites with
        // identical text made `indexOf(site.text)` resolve both to the first
        // one, so a handler-scoped check reported a CORRECT site as an
        // offender alongside the real one.
        offset: m.index,
        text: code.slice(m.index, end),
      });
    }
  }
  return sites;
}

const DIFF_SITES = diffCallSites();

check('at least one audit.diff call site exists to guard', () =>
  DIFF_SITES.length > 0 || 'no call sites found; the guard below would pass vacuously');

check('every audit.diff call passes three arguments', () => {
  // The two-argument form fell back to Object.keys(after) before it was made
  // to fail closed, and `after` is often the request body or built from it.
  // It now returns null, so a forgotten field list costs a missing diff rather
  // than an unfiltered one — but a missing diff is still a defect, so the
  // call-site shape is checked as well as the function's behaviour.
  const offenders = DIFF_SITES.filter((site) => {
    const args = topLevelArgs(site.text.slice(site.text.indexOf('audit.diff(') + 'audit.diff'.length));
    return args.length < 3;
  });
  return offenders.length === 0
    || `${offenders.map((o) => `${o.file}:${o.line}`).join(', ')} — no field list, so no diff is recorded at all`;
});

/*
 * The "no bare Object.keys(req.body)" check that stood here has been RETIRED,
 * and the reason is the point: the control it enforced was in the wrong place.
 *
 * Phase 1 replaced the request-derived field list with a schema-derived
 * allowlist. That was right about the risk and wrong about the mechanism — the
 * allowlist and the objects being compared were in different namespaces
 * (`present()` returns `departmentId`, the schema has `department`), so it
 * silently dropped department transfers and manager reassignments from every
 * employee diff. `audit.diff` now intersects the field list with the keys the
 * SERVER built, which makes `Object.keys(req.body)` safe by construction and
 * makes namespace mismatch impossible.
 *
 * The check moved rather than disappeared: the intersection is asserted
 * FUNCTIONALLY, against the real `diff`, in verify-audit-record.mjs — including
 * the specific employee department/manager case that exposed the defect, and a
 * non-vacuity test proving the same input leaks without the intersection.
 */

check('the schema-derived allowlist is gone, not merely unused', () => {
  const offenders = SOURCES.filter(({ text }) => /diffableFields|auditFields\.js/.test(stripComments(text)));
  return offenders.length === 0
    || `${offenders.map((o) => o.file).join(', ')} — two sources of truth for what a field is`;
});

check('audit.diff intersects the field list with the server-built keys', () => {
  const text = read('src/modules/audit/audit.service.js');
  const body = text.slice(text.indexOf('export function diff('));
  const hasUnion = /Object\.keys\(before \?\? \{\}\)/.test(body) && /Object\.keys\(after \?\? \{\}\)/.test(body);
  const hasFilter = /if \(!serverKeys\.has\(key\)\) continue;/.test(body);
  return (hasUnion && hasFilter)
    || 'the field list is no longer narrowed to keys the server built; a caller could name anything';
});

check('audit.diff fails closed when no field list is given', () => {
  const text = read('src/modules/audit/audit.service.js');
  const body = text.slice(text.indexOf('export function diff('));
  if (/Object\.keys\(after\)/.test(body)) return 'the old Object.keys(after) fallback is back';
  return /fields\.length === 0/.test(body) && /return null/.test(body)
    ? true
    : 'no empty-field-list branch returning null';
});

/* ================================================================== *
 * 2b. The module -> page map
 * ================================================================== */
console.log('\nPage map');

const PAGES = read('src/config/auditPages.js');
const NAV = readIfPresent(`${FE}/src/config/navigation.ts`);

check('record() defaults the page from the module', () => {
  const text = read('src/modules/audit/audit.service.js');
  return /const screen = page \|\| pageForModule\(module\)/.test(text)
    || 'every call site would have to pass `page`, which is how a field goes stale';
});

check('every module value used in src/ has a page-map entry', () => {
  const used = new Set();
  for (const { text } of SOURCES) {
    for (const m of stripComments(text).matchAll(/module: '([^']+)'/g)) {
      /*
       * Skip aggregation field references. `_id: { module: '$module' }` in a
       * $group stage is not a module VALUE, and counting it as one made this
       * guard fail on a correct pipeline — a false alarm, which is worse than
       * no guard because it teaches you to ignore the output.
       */
      if (m[1].startsWith('$')) continue;
      used.add(m[1]);
    }
  }
  const missing = [...used].filter((m) => !new RegExp(`\\b${m}:`).test(PAGES));
  return missing.length === 0 || `${missing.join(', ')} — these rows would record a blank page`;
});

check('every page in the map is a real frontend route', () => {
  if (NAV === null) return 'SKIP: frontend not present';
  // Derived from navigation.ts, not a second hardcoded list: a route renamed
  // there must fail here rather than leave a stale string in sixty rows.
  const routes = new Set([...NAV.matchAll(/path: '([^']+)'/g)].map((m) => m[1]));
  routes.add('/login'); // not in the nav: unauthenticated
  const mapped = [...PAGES.matchAll(/^\s{2}[A-Za-z]+: '([^']+)'/gm)].map((m) => m[1]);
  const unknown = mapped.filter((p) => !routes.has(p));
  return unknown.length === 0 || `not declared in navigation.ts: ${unknown.join(', ')}`;
});

/**
 * Extracts (action, page, module) for every audit.record call site.
 *
 * Built by walking the options object from the `action:` key, so it reads the
 * same literals the running code does rather than a hand-kept list.
 */
function recordCallSites() {
  const sites = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    for (const m of code.matchAll(/action: '([^']+)'/g)) {
      const preceding = code.slice(Math.max(0, m.index - 400), m.index);
      if (!/audit\.record\(/.test(preceding)) continue;
      const window = code.slice(m.index, m.index + 700);
      sites.push({
        file,
        action: m[1],
        module: window.match(/module: '([^']+)'/)?.[1] ?? '',
        page: window.match(/page: '([^']*)'/)?.[1] ?? null,
        // `changes,` is an ES6 shorthand property with no colon. A colon-only
        // pattern missed four call sites — the same shorthand blind spot that
        // once hid 8 of the 20 AuditLog fields from the strict-mode check.
        hasChanges: /\n\s*changes\s*[:,]/.test(window),
        // A single-quoted description is a fixed string; a backtick one
        // interpolates.
        descriptionIsStatic: /description:\s*'/.test(window),
      });
    }
  }
  return sites;
}

const RECORD_SITES = recordCallSites();

check('the record call-site inventory is readable', () =>
  RECORD_SITES.length >= 20 || `parsed ${RECORD_SITES.length} sites; the checks below cannot do their job`);

check('Governance distinguishes the roles screen from the users screen', () => {
  // `page` being PRESENT is not the same claim as `page` being RIGHT. Governance
  // is one module value spanning two screens, so the only thing that makes the
  // field useful there is that the two screens differ.
  const governance = RECORD_SITES.filter((site) => site.module === 'Governance');
  if (governance.length < 2) return `only ${governance.length} Governance call site(s) found`;

  const rolePages = new Set(governance.filter((s) => s.action.startsWith('rbac.')).map((s) => s.page));
  const userPages = new Set(governance.filter((s) => s.action.startsWith('user.')).map((s) => s.page));

  if (rolePages.size === 0) return 'no rbac.* Governance actions found';
  if (userPages.size === 0) return 'no user.* Governance actions found';

  const overlap = [...rolePages].filter((p) => userPages.has(p));
  if (overlap.length) {
    return `a roles action and a users action both record page "${overlap[0]}" — the field cannot tell the two screens apart`;
  }
  if ([...rolePages, ...userPages].some((p) => !p)) {
    return 'a Governance call site records a blank page';
  }
  return true;
});

check('modules with no single screen pass page explicitly', () => {
  const nullModules = [...PAGES.matchAll(/^\s{2}([A-Za-z]+): null,/gm)].map((m) => m[1]);
  if (nullModules.length === 0) return 'no null entries; this check cannot do its job';
  const offenders = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    for (const m of code.matchAll(/module: '([^']+)'/g)) {
      if (!nullModules.includes(m[1])) continue;
      // Only real `audit.record` call sites. `seed.js` builds AuditLog
      // FIXTURES with the same field names and has no page to report; a check
      // that flagged them would have to be silenced, and a silenced check is
      // the beginning of an ignored one.
      const preceding = code.slice(Math.max(0, m.index - 400), m.index);
      if (!/audit\.record\(/.test(preceding)) continue;
      const window = code.slice(Math.max(0, m.index - 300), m.index + 300);
      if (!/page:/.test(window)) offenders.push(`${file} (${m[1]})`);
    }
  }
  return offenders.length === 0 || offenders.join(', ');
});

/* ================================================================== *
 * 3. Redaction is applied inside record(), not at call sites
 * ================================================================== */
console.log('\nStatic guards: redaction is unforgettable');

const AUDIT_SERVICE = read('src/modules/audit/audit.service.js');

check('record() redacts changes itself', () =>
  /changes:\s*redactChanges\(changes\)/.test(AUDIT_SERVICE)
  || 'record() writes `changes` unredacted; every call site would have to remember');

check('record() reads req.ip directly, never through a spread', () =>
  /ipAddress:\s*req\?\.ip/.test(AUDIT_SERVICE)
  || 'readContext no longer reads req.ip directly');

check('no audit.record call spreads req', () => {
  const offenders = [];
  for (const { file, text } of SOURCES) {
    text.split('\n').forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('*') || trimmed.startsWith('//')) return;
      if (/audit\.record\(\s*\{\s*\.\.\.req/.test(line)) offenders.push(`${file}:${index + 1}`);
    });
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — Express defines req.ip as a prototype getter, so a spread drops it`;
});

/* ================================================================== *
 * 3a2. Every money-shaped field a diff records is actually redacted
 * ================================================================== */
console.log('\nDiffed field names');

/*
 * The check that would have caught the worst defect of Phase 2b.
 *
 * 2b moved `annual CTC of ${structure.annualCTC}` out of a description and
 * into `changes`, on the stated grounds that `record()` reduces sensitive
 * fields to the withheld shape. It does — for the EMPLOYEE vocabulary, where
 * the field is `baseSalary`. Every payroll name fell through: `annualCTC`,
 * `grossSalary`, `netSalary`, `totalDeductions`, `specialAllowance`, `amount`
 * — sixteen of them. The figures were still in the row, just harder to see.
 *
 * So this walks the field-name lists the call sites ACTUALLY pass to
 * `audit.diff`, picks out every name that looks like money, and requires each
 * one to be a sensitive key. Derived from the source rather than from a list
 * of names I remembered to write down — which is the only version that covers
 * the next module.
 */
/*
 * Two corrections the reverse tests forced, in order:
 *   - `\btax\b` missed `professionalTax` — there is no word boundary before a
 *     capital inside a word — and `conveyance` was not in the pattern at all.
 *     Two of the sixteen that actually leaked would have gone on leaking.
 *   - `\bnet` matched `network`. The net-pay tokens are now spelled out.
 */
const MONEY_SHAPED = /(salary|ctc|gross|net(?:salary|pay|ctc|able)|amount|allowance|deduction|tax|fund|insurance|bonus|wage|payfrequency|basic|hra|conveyance|account)/i;

function diffedFieldNames() {
  const names = [];
  for (const site of DIFF_SITES) {
    // Only literal arrays can be read statically; a name reaching diff through
    // Object.keys(...) is covered by the redaction-at-record guard instead.
    for (const literal of site.text.matchAll(/\[([^\]]*)\]/g)) {
      for (const quoted of literal[1].matchAll(/'([^']+)'/g)) {
        names.push({ file: site.file, line: site.line, name: quoted[1] });
      }
    }
  }
  return names;
}

const DIFFED_NAMES = diffedFieldNames();

check('the diffed field-name lists are readable', () =>
  DIFFED_NAMES.length >= 20
  || `parsed ${DIFFED_NAMES.length} names; the check below would pass vacuously`);

check('every money-shaped diffed field name is redacted', () => {
  const leaking = DIFFED_NAMES
    .filter((entry) => MONEY_SHAPED.test(entry.name))
    .filter((entry) => !isSensitiveKey(entry.name));
  return leaking.length === 0
    || leaking.map((e) => `${e.name} (${e.file}:${e.line})`).join(', ');
});

check('REVERSE TEST: the money pattern matches the sixteen that leaked', () => {
  const leaked = ['grossSalary', 'netSalary', 'totalDeductions', 'incomeTax', 'providentFund',
    'employeeStateInsurance', 'professionalTax', 'annualCTC', 'monthlyGross', 'basic', 'hra',
    'specialAllowance', 'conveyance', 'medicalAllowance', 'otherAllowances', 'amount'];
  const missed = leaked.filter((name) => !MONEY_SHAPED.test(name));
  return missed.length === 0 || `would not have caught: ${missed.join(', ')}`;
});

check('REVERSE TEST: the money pattern does not match ordinary field names', () => {
  const safe = ['status', 'cycleKey', 'employeeName', 'effectiveDate', 'paymentDate',
    'paymentMethod', 'isLocked', 'lockedAt', 'notes', 'reason', 'category', 'type',
    'firstName', 'designation', 'approvalStage', 'rejectionReason', 'progress',
    // Pinned because an earlier version of the pattern matched it: `\bnet`
    // matches at the start of `network`.
    'network', 'networkSettings'];
  const wrong = safe.filter((name) => MONEY_SHAPED.test(name));
  return wrong.length === 0
    || `over-matches: ${wrong.join(', ')} — the guard would demand redaction of ordinary fields`;
});

check('the three exact-match lists stay purpose-scoped', () => {
  // Merging them would make the employee write guard — which imports
  // SENSITIVE_EMPLOYEE_FIELDS alone — start refusing payroll and organisation
  // fields it has no business knowing about.
  const overlap = SENSITIVE_EMPLOYEE_FIELDS.filter((f) =>
    SENSITIVE_PAYROLL_FIELDS.includes(f) || SENSITIVE_ORG_FIELDS.includes(f));
  return overlap.length === 0
    || `${overlap.join(', ')} appear in more than one list; a field must have one home`;
});

check('the employee write guard still reads the employee list alone', () => {
  const text = read('src/modules/employees/employee.service.js');
  if (/SENSITIVE_PAYROLL_FIELDS|SENSITIVE_ORG_FIELDS/.test(text)) {
    return 'employee.service imports a list outside its scope';
  }
  return /SENSITIVE_FIELDS = SENSITIVE_EMPLOYEE_FIELDS/.test(text)
    || 'employee.service no longer derives its list from sensitiveFields.js';
});

/* ================================================================== *
 * 3b. The free-text description is not a redaction bypass
 * ================================================================== */
console.log('\nDescriptions');

/*
 * Redaction protects `changes`. It cannot protect `description`, which is free
 * text a human writes and a human reads — and which is where the salary leak
 * actually was: `Salary structure saved with an annual CTC of ${structure.annualCTC}`
 * put a compensation figure in plaintext into a broadly-readable, CSV-exportable
 * row, while the structured field beside it was carefully redacted.
 *
 * The rule is that figures go in `changes`, which is redacted, and never in the
 * sentence. Names and dates stay in the sentence: `${employee.fullName}` is the
 * point of the row.
 */
/*
 * Two families, both kept out of a row's free text.
 *
 * FIGURES and IDENTIFIERS: compensation, banking, statutory numbers. The leak
 * that prompted this was `annual CTC of ${structure.annualCTC}`.
 *
 * FREE-TEXT CONTENT: a feedback comment, a leave comment, a review's written
 * assessment. These are opinions about a named person written by another named
 * person, and copying them into a collection with a wider readership than the
 * module they belong to changes who can read them. That the feedback exists, by
 * whom and about whom, is the audit fact — reverse-tested below so the pattern
 * cannot quietly stop matching them.
 */
const SENSITIVE_EXPR = /(salary|ctc|amount|netpay|net_|gross|accountnumber|ifsc|aadhaar|\bpan\b|uan|esicnumber|bankname|allowance|deduction|token|password|gstin|\btan\b|\bcomments?\b|feedbacktext|assessment)/i;

/**
 * Every `${...}` inside every template literal in an audit.record options
 * object.
 *
 * NOT `/description:\s*`...`/`. That pattern required the description to start
 * with a backtick, so a ternary —
 *
 *   description: before ? `revised to ${structure.annualCTC}` : `created`
 *
 * — matched nothing and the guard reported a clean pass on the exact leak it
 * was written for. Reverse-testing caught it: reinstating the CTC inside a
 * ternary branch failed no check.
 *
 * Scanning the whole options object also covers concatenated descriptions and
 * anything else interpolated into a row, which is the actual claim: no
 * sensitive value reaches a row's free text, however that text is assembled.
 */
function descriptionInterpolations() {
  const found = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    for (const m of code.matchAll(/audit\.record\(/g)) {
      let depth = 0;
      let end = m.index;
      for (let i = m.index + 'audit.record'.length; i < code.length; i += 1) {
        if (code[i] === '(') depth += 1;
        else if (code[i] === ')') {
          depth -= 1;
          if (depth === 0) { end = i + 1; break; }
        }
      }
      const options = code.slice(m.index, end);
      for (const literal of options.matchAll(/`([^`]*)`/g)) {
        for (const expr of literal[1].matchAll(/\$\{([^}]+)\}/g)) {
          found.push({ file, expr: expr[1].trim() });
        }
      }
    }
  }
  return found;
}

const INTERPOLATIONS = descriptionInterpolations();

check('audit descriptions are readable for interpolations', () =>
  INTERPOLATIONS.length >= 20 || `parsed ${INTERPOLATIONS.length}; the check below would pass vacuously`);

check('no audit description interpolates a sensitive value', () => {
  const offenders = INTERPOLATIONS.filter((i) => SENSITIVE_EXPR.test(i.expr));
  return offenders.length === 0
    || offenders.map((o) => `${o.file}: \${${o.expr}}`).join(', ');
});

check('REVERSE TEST: the pattern does match a known-bad expression', () => {
  const samples = ['structure.annualCTC', 'adjustment.amount', 'record.netSalary',
    'employee.accountNumber', 'feedback.comments', 'req.body.comment', 'review.assessment'];
  const missed = samples.filter((sample) => !SENSITIVE_EXPR.test(sample));
  return missed.length === 0 || `would not have caught: ${missed.join(', ')}`;
});

check('REVERSE TEST: the pattern does NOT match ordinary expressions', () => {
  const safe = ['employee.fullName', 'record.date', 'result.generatedCount', 'req.params.id',
    'template.name', 'before.status', 'report.frequency', 'created.capacity', 'employeesRetitled'];
  const wrong = safe.filter((sample) => SENSITIVE_EXPR.test(sample));
  return wrong.length === 0 || `over-matches: ${wrong.join(', ')} — the guard would block correct descriptions`;
});

/* ================================================================== *
 * 3c. One `changes` shape, and a delete that names its subject
 * ================================================================== */
console.log('\nRow shape');

check('no call site passes the request body as the change set', () => {
  const offenders = [];
  for (const { file, text } of SOURCES) {
    stripComments(text).split('\n').forEach((line, index) => {
      if (/changes:\s*req\.body/.test(line)) offenders.push(`${file}:${index + 1}`);
    });
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — records what a field became and not what it was, in a shape nothing else uses`;
});

check('every literal changes object uses one of the two settled shapes', () => {
  /*
   * Two shapes, both legitimate:
   *   { from, to }                          a recorded change
   *   { changed: true, withheld: '<why>' }  the fact only, value not stored
   *
   * The second cannot be normalised away — redaction has no `from` and no `to`
   * to show — so it is settled in `auditRedaction.WITHHELD` and referenced,
   * never re-spelled at a call site. Writing `{ changed: true }` by hand is
   * what produced a fourth shape on the avatar row, which this check caught.
   */
  const offenders = [];
  for (const { file, text } of SOURCES) {
    // `src/models/` declares `changes: { type: Mixed }` — a schema definition,
    // not a change set. Scoped to call sites rather than special-cased by name.
    if (file.startsWith('src/models/')) continue;
    for (const m of stripComments(text).matchAll(/changes:\s*\{([^;]{0,300}?)\},?\n/g)) {
      const body = m[1];
      const isDiffShape = /from:/.test(body) && /to:/.test(body);
      const isWithheldShape = /WITHHELD\.(sensitive|binary)/.test(body);
      if (!isDiffShape && !isWithheldShape) offenders.push(`${file}: ${body.trim().slice(0, 60)}`);
    }
  }
  return offenders.length === 0
    || `${offenders.join(' | ')} — another shape for the change viewer to reconcile`;
});

check('a diff field list is translated by whatever translates the write', () => {
  /*
   * Where a handler renames request fields on the way in, the field list has
   * to go through the same rename. The trainee handler maps `aadhaar` to
   * `aadhaarLast4`; a list from the raw request would drop it silently.
   *
   * Checked by finding handlers that call a mapper AND call audit.diff, and
   * requiring the diff's field list to come from the mapped object. Derived
   * from the mapper's own name rather than hardcoding "trainee".
   */
  const offenders = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    const mappers = [...code.matchAll(/function (map[A-Z]\w+)\(/g)].map((m) => m[1]);
    if (mappers.length === 0) continue;

    for (const site of DIFF_SITES.filter((d) => d.file === file)) {
      if (!/Object\.keys\(req\.body\)/.test(site.text)) continue;

      /*
       * Scoped to the HANDLER, not the file.
       *
       * A file-wide version flagged `updateBatch` — which is correct, because
       * batches have no Aadhaar field and never touch the mapper — purely
       * because the mapper exists elsewhere in the same file. A guard that
       * blocks correct code gets switched off, so the question has to be
       * whether THIS handler applies a rename.
       */
      const at = site.offset;
      const handlerStart = code.lastIndexOf('asyncHandler(', at);
      const window = code.slice(handlerStart === -1 ? 0 : handlerStart, at);
      const applied = mappers.filter((name) => new RegExp(`${name}\\(`).test(window));
      if (applied.length) offenders.push(`${file}:${site.line} (handler applies ${applied.join('/')})`);
    }
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — the field list bypasses the rename the write applies`;
});

check('the withheld shape is defined once and referenced, not re-spelled', () => {
  const offenders = [];
  for (const { file, text } of SOURCES) {
    if (file.endsWith('auditRedaction.js')) continue;
    if (/changed:\s*true/.test(stripComments(text))) offenders.push(file);
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — use auditRedaction.WITHHELD rather than writing the shape out`;
});

check('redaction emits the settled withheld shape', () => {
  const text = read('src/utils/auditRedaction.js');
  if (/\{ changed: true, redacted: true \}/.test(text)) {
    return 'still emitting the old { changed, redacted } spelling';
  }
  return /redacted\[key\] = isSensitiveKey\(key\) \? WITHHELD\.sensitive/.test(text)
    || 'redactChanges no longer uses WITHHELD.sensitive';
});

check('every WITHHELD variant carries a reason', () => {
  const text = read('src/utils/auditRedaction.js');
  const variants = [...text.matchAll(/^\s{2}(\w+): Object\.freeze\(\{([^}]*)\}\)/gm)];
  if (variants.length < 2) return `parsed ${variants.length} variants; this check cannot do its job`;
  const bad = variants.filter(([, , body]) => !/withheld:\s*'[a-z]+'/.test(body));
  return bad.length === 0
    || `${bad.map((v) => v[1]).join(', ')} — a withheld value with no stated reason reads as a privacy decision whether or not it is one`;
});

check('update-shaped actions record a change set', () => {
  const offenders = RECORD_SITES.filter((site) => {
    if (!/(\.update|_update|\.status_change)$/.test(site.action)) return false;
    return !site.hasChanges;
  });
  return offenders.length === 0
    || `${offenders.map((o) => `${o.action} (${o.file})`).join(', ')} — records that something changed without saying what`;
});

check('delete-shaped actions name what they deleted', () => {
  // A delete is the one action where the record is gone, so a fixed string
  // ('A payroll adjustment was removed.') answers nothing: there is nothing
  // left to look up by id.
  const offenders = RECORD_SITES.filter((site) => {
    if (!/(\.delete|_delete|\.revoke|\.deactivate)$/.test(site.action)) return false;
    return site.descriptionIsStatic;
  });
  return offenders.length === 0
    || `${offenders.map((o) => `${o.action} (${o.file})`).join(', ')} — a fixed description on a delete`;
});

/* ================================================================== *
 * 4. Model declares every field the service writes (mongoose strict)
 * ================================================================== */
console.log('\nModel: declared fields');

const MODEL = read('src/models/auditLog.model.js');

function createdKeys() {
  const start = AUDIT_SERVICE.indexOf('AuditLog.create({');
  if (start === -1) return null;
  const slice = AUDIT_SERVICE.slice(start, AUDIT_SERVICE.indexOf('});', start));
  // `action,` / `module,` are ES6 shorthand properties with no colon; a
  // colon-only pattern missed 8 of the 20 fields, including `page` and
  // `failureReason` — exactly the new ones this check exists to protect.
  return [...slice.matchAll(/^\s{6}([A-Za-z_][A-Za-z0-9_]*)\s*[:,]/gm)].map((m) => m[1]);
}

function schemaPaths() {
  const start = MODEL.indexOf('new mongoose.Schema(');
  const slice = MODEL.slice(start, MODEL.indexOf('{ timestamps: true }', start));
  return [...slice.matchAll(/^\s{4}([A-Za-z_][A-Za-z0-9_]*):\s*\{/gm)].map((m) => m[1]);
}

const WRITTEN = createdKeys();
const DECLARED = schemaPaths();

check('the AuditLog.create() field list is readable', () =>
  (WRITTEN && WRITTEN.length >= 15) || `parsed ${WRITTEN ? WRITTEN.length : 0} keys; this check cannot do its job`);

check('every field record() writes is declared on the schema', () => {
  const undeclared = WRITTEN.filter((key) => !DECLARED.includes(key));
  return undeclared.length === 0
    || `${undeclared.join(', ')} — mongoose strict:true DROPS undeclared paths silently, so these would never persist`;
});

for (const field of ['actorEmployeeId', 'page', 'failureReason', 'browser', 'operatingSystem', 'deviceType']) {
  check(`schema declares ${field}`, () => DECLARED.includes(field) || 'not declared');
}

/* ================================================================== *
 * 5. Write-once enforcement
 * ================================================================== */
console.log('\nModel: append-only');

check('refuseMutation passes an Error to next()', () => {
  let received;
  refuseMutation((err) => { received = err; });
  return (received instanceof Error && received.message === IMMUTABLE_MESSAGE)
    || 'did not refuse';
});

check('refuseResave allows the initial insert', () => {
  let received = 'not called';
  refuseResave.call({ isNew: true }, (err) => { received = err; });
  return received === undefined || `an insert was refused (${received})`;
});

check('refuseResave refuses a re-save', () => {
  let received;
  refuseResave.call({ isNew: false }, (err) => { received = err; });
  return (received instanceof Error) || 'an existing audit row could be overwritten via save()';
});

check('the model registers a hook for every op in the list', () =>
  /for \(const op of IMMUTABLE_QUERY_OPS\)/.test(MODEL)
  || 'the registration loop is gone, so a new op added to the list would not be hooked');

check('dual-scope ops are registered as document AND query middleware', () =>
  /DUAL_SCOPE_OPS\.includes\(op\)[\s\S]{0,200}document:\s*true,\s*query:\s*true/.test(MODEL)
  || 'doc.updateOne() / doc.deleteOne() would bypass the query-only hook');

check('updateOne and deleteOne are the dual-scope ops', () => {
  const missing = ['updateOne', 'deleteOne'].filter((op) => !DUAL_SCOPE_OPS.includes(op));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

check('model registers the save hook', () =>
  /pre\('save',\s*refuseResave\)/.test(MODEL) || 'not registered');

check('the mutating-op list covers the mongoose write helpers', () => {
  const needed = ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'];
  const missing = needed.filter((op) => !IMMUTABLE_QUERY_OPS.includes(op));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

check('nothing in the codebase updates or deletes AuditLog', () => {
  const offenders = [];
  for (const { file, text } of SOURCES) {
    if (file.endsWith('auditLog.model.js') || file.endsWith('auditImmutability.js')) continue;
    text.split('\n').forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('*') || trimmed.startsWith('//')) return;
      if (/AuditLog\.(updateOne|updateMany|replaceOne|findOneAndUpdate|findOneAndReplace|findOneAndDelete|deleteOne|deleteMany|bulkWrite)\s*\(/.test(line)) {
        offenders.push(`${file}:${index + 1}`);
      }
    });
  }
  return offenders.length === 0 || offenders.join(', ');
});

check('no AuditLog.bulkWrite anywhere (bulkWrite skips query middleware)', () => {
  const offenders = SOURCES.filter(({ text }) => /AuditLog\.bulkWrite/.test(text));
  return offenders.length === 0 || offenders.map((o) => o.file).join(', ');
});

check('the audit module exposes reads only', () => {
  const text = read('src/modules/audit/audit.module.js');
  const writes = [...text.matchAll(/router\.(post|put|patch|delete)\(/g)];
  return writes.length === 0 || `${writes.length} mutating route(s) on the audit trail`;
});

/* ================================================================== *
 * 5a2. Sensitive-read logging
 * ================================================================== */
console.log('\nSensitive reads');

const SENSITIVE_READ = read('src/modules/audit/sensitiveRead.js');

check('recordSensitiveRead has no parameter that could carry a value', () => {
  // The structural guarantee: `fields` takes NAMES. A `values` or `data`
  // parameter would make "log the access, never the values" a matter of
  // call-site discipline instead of a property of the function.
  const signature = SENSITIVE_READ.slice(
    SENSITIVE_READ.indexOf('export async function recordSensitiveRead'),
    SENSITIVE_READ.indexOf('}) {', SENSITIVE_READ.indexOf('export async function recordSensitiveRead'))
  );
  const forbidden = ['values', 'data', 'record', 'document', 'payload', 'body']
    .filter((param) => new RegExp(`\\n\\s{2}${param}\\s*[=,:]`).test(signature));
  return forbidden.length === 0 || `takes ${forbidden.join(', ')}`;
});

check('the field list is filtered through isSensitiveKey', () =>
  /\.filter\(\(field\) => isSensitiveKey\(field\)\)/.test(SENSITIVE_READ)
  || 'field names are passed through unchecked, so a value could ride in as a name');

check('field names must be plain identifiers', () =>
  /FIELD_NAME\.test\(field\)/.test(SENSITIVE_READ)
  || "isSensitiveKey alone accepts 'baseSalary = 1450000' — the substring rule matches and the value rides in");

check('every sensitive-read call site is a read route', () => {
  // A read row on a mutating route would mean the same request wrote twice and
  // the pair could disagree about what happened.
  const offenders = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    for (const m of code.matchAll(/recordSensitiveRead\(/g)) {
      const handlerStart = code.lastIndexOf('asyncHandler(', m.index);
      const window = code.slice(handlerStart === -1 ? 0 : handlerStart, m.index);
      if (/await (service|employeeService)\.(create|update|remove|delete|upsert)/.test(window)) {
        offenders.push(`${file}:${code.slice(0, m.index).split('\n').length}`);
      }
    }
  }
  return offenders.length === 0 || offenders.join(', ');
});

check('the audit trail read is recorded', () => {
  const text = read('src/modules/audit/audit.module.js');
  return /action: 'audit\.trail_read'/.test(text) || 'reading the trail leaves no trace';
});

check('only the audit LIST handler logs, not filters or stats', () => {
  const code = stripComments(read('src/modules/audit/audit.module.js'));
  const calls = [...code.matchAll(/recordSensitiveRead\(/g)];
  if (calls.length !== 1) return `${calls.length} read-logging calls; each endpoint of a page view would write its own row`;
  // The one call must sit inside `list`, not `filters` or `stats`.
  const listStart = code.indexOf('list: asyncHandler');
  const filtersStart = code.indexOf('filters: asyncHandler');
  return (calls[0].index > listStart && calls[0].index < filtersStart)
    || 'the call is outside the list handler';
});

check('the audit trail read is coalesced per actor', () => {
  const code = stripComments(read('src/modules/audit/audit.module.js'));
  return /coalesceKey: `audit-read:\$\{req\.user\?\.id/.test(code)
    || 'each request writes a row, and every row written is visible in the next read';
});

check('the trail read is recorded AFTER the query that returns it', () => {
  const code = stripComments(read('src/modules/audit/audit.module.js'));
  const query = code.indexOf('AuditLog.find(finalFilter)');
  const logged = code.indexOf('recordSensitiveRead(');
  return (query !== -1 && logged > query)
    || 'the row would appear in the result set it is recording';
});

check('coalescing is bounded and clears stale keys', () =>
  /lastRecorded\.size > \d+/.test(SENSITIVE_READ) && /lastRecorded\.delete\(/.test(SENSITIVE_READ)
  || 'the coalescing map grows for every actor that ever read the trail');

check('reading your own record is info, someone else\'s is warning', () =>
  /severity: ownRecord \? 'info' : 'warning'/.test(SENSITIVE_READ)
  || 'a read of another person\'s salary is recorded at the same level as a read of your own');

check('the employee read logs only when the fields were actually returned', () => {
  const code = stripComments(read('src/modules/employees/employee.controller.js'));
  const calls = [...code.matchAll(/recordSensitiveRead\(/g)];
  if (calls.length < 2) return `only ${calls.length} call site(s) in the employee controller`;
  const ungated = calls.filter((m) => {
    const preceding = code.slice(Math.max(0, m.index - 200), m.index);
    return !/if \(includeSensitive\) \{/.test(preceding);
  });
  return ungated.length === 0
    || 'a read row is written even when the service stripped the fields — the row would claim a read that did not happen';
});

check('the sensitive-field lists are the source, not a restated copy', () => {
  const code = stripComments(read('src/modules/employees/employee.controller.js'));
  if (/fields: \[\s*'baseSalary',\s*'bankName'/.test(code)) {
    return 'the employee controller restates the list instead of importing it';
  }
  return /fields: SENSITIVE_EMPLOYEE_FIELDS/.test(code)
    || 'the employee read does not draw its field list from sensitiveFields.js';
});

/* ================================================================== *
 * 5b. Module coverage
 * ================================================================== */
console.log('\nModule coverage');

const MODULE_DIRS = fs.readdirSync('src/modules', { withFileTypes: true })
  .filter((e) => e.isDirectory()).map((e) => e.name);

// Read-only modules genuinely have nothing to record. Named individually so
// adding a module cannot quietly join the exemption.
const READ_ONLY_MODULES = ['audit', 'dashboard', 'meta'];

check('every state-changing module records something', () => {
  const silent = MODULE_DIRS.filter((dir) => {
    if (READ_ONLY_MODULES.includes(dir)) return false;
    const files = allBackendSources(`src/modules/${dir}`);
    return !files.some(({ text }) => /audit\.record\(/.test(text));
  });
  return silent.length === 0 || `${silent.join(', ')} — actions in these modules leave no trace`;
});

check('designations records create, update and delete', () => {
  const text = read('src/modules/designations/designation.module.js');
  const missing = ['designation.create', 'designation.update', 'designation.delete']
    .filter((a) => !text.includes(`action: '${a}'`));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

check('a designation rename records how many employees it retitled', () => {
  const text = read('src/modules/designations/designation.module.js');
  return /modifiedCount/.test(text) && /employeesRetitled/.test(text)
    ? true
    : 'a rename cascades Employee.updateMany; the row must say how many records it rewrote';
});

check('the designation diff snapshots before mutating', () => {
  const text = read('src/modules/designations/designation.module.js');
  const body = text.slice(text.indexOf('update: asyncHandler'));
  const snapshot = body.indexOf('const before = existing.toObject()');
  const assign = body.indexOf('Object.assign(existing');
  return (snapshot !== -1 && snapshot < assign)
    || 'the diff compares the live document with itself and reports no change';
});

/* ================================================================== *
 * 5c. Route coverage, derived from the routers
 * ================================================================== */
console.log('\nRoute coverage');

/*
 * The coverage claim, taken from the route declarations rather than from a
 * list of action names.
 *
 * A list of expected actions is a hardcoded comparison value: it passes as long
 * as the actions it names exist, and says nothing about the route added last
 * week. Walking `router.post|put|patch|delete` and checking the handler body
 * for an `audit.record` call asks the actual question — is there any way to
 * change state through this API that leaves no trace.
 *
 * Getting the walk right mattered twice: reading the route call with `[^)]*`
 * stopped at the first paren inside `requirePermissions(...)` and found no
 * handler for 98 of 101 routes, and searching only the `*.routes.js` file
 * missed the 59 handlers that live in a sibling `*.controller.js`. Both
 * versions reported a clean pass.
 */

/** Mutating routes that deliberately do not write an audit row. */
const AUDIT_EXEMPT_ROUTES = Object.freeze({
  'POST /refresh': 'token rotation happens on every session refresh; the sign-in itself is recorded and this would bury it',
  'POST /preview': 'renders a certificate draft and writes nothing — a read with a POST body',
  'POST /compatibility': 'compares a client\'s endpoint list with the route table and writes nothing — a read with a POST body',
  'POST /avatar-urls (employees)': 'issues presigned read URLs for a page of the directory and writes nothing — a read with a POST body, which it is only because a list of ids does not belong in a query string. The singular GET beside it is not logged either; a photograph is directory information, and a row per rendered avatar would bury the rows that say someone opened a salary',
  'PATCH /read-all': 'a user marking their own notifications read',
  'PATCH /:id/read (notifications)': 'a user marking one of their own notifications read',
  'DELETE /clear': 'a user clearing their own notification list',
  'DELETE /:id (notifications)': 'a user dismissing one of their own notifications',
  'PATCH /notifications/:id/read': 'a user marking their own leave notification read',
});

/** Known-missing coverage, to be emptied by Phase 2c. */
/**
 * Known-missing coverage. EMPTY: Phase 2c logged all twenty.
 *
 * Kept rather than deleted so the next gap has an obvious home, and because
 * the self-clearing check below is what proved the list was actually paid off
 * rather than quietly edited.
 */
const AUDIT_COVERAGE_DEBT = Object.freeze([]);

function stripJs(text) {
  return stripComments(text);
}

/*
 * Brace-matched, and this is why it matters: the Phase 3 and Phase 4 export
 * checks originally sliced with `indexOf('};', start)`, which worked until a
 * handler contained `?? {};` — Phase 4's export does — and then silently
 * returned a fragment. Four checks failed on correct code, each reporting that
 * a control was missing when it was simply past the truncation point. A guard
 * that reads less of a handler than it claims to is how a control disappears
 * with nothing noticing.
 */
function handlerBody(code, name) {
  const patterns = [
    new RegExp(`export const ${name}\\s*=\\s*asyncHandler\\(`),
    new RegExp(`\\n\\s{2}${name}:\\s*asyncHandler\\(`),
    /*
     * A plain exported function, not wrapped in `asyncHandler`. Needed for the
     * DELEGATION walk below: the thing a handler hands the work to is an
     * ordinary function, and without this pattern it is unreadable and the
     * delegation check would silently answer "no audit.record here" for every
     * helper — passing routes as unlogged, or worse, being loosened until it
     * passed them as logged.
     */
    new RegExp(`export (?:async )?function ${name}\\s*\\(`),
  ];
  for (const re of patterns) {
    const m = code.match(re);
    if (!m) continue;
    let depth = 0;
    const start = m.index + m[0].length - 1;
    for (let i = start; i < code.length; i += 1) {
      if (code[i] === '(') depth += 1;
      else if (code[i] === ')') {
        depth -= 1;
        if (depth !== 0) continue;
        /*
         * `asyncHandler(` closes on the handler itself, so the paren slice IS
         * the body. `function name(` closes on the PARAMETER LIST, and slicing
         * there would hand back `(req, employee)` — a body with no
         * `audit.record` in it, for every helper, always. Walk the braces on.
         */
        if (!/function/.test(m[0])) return code.slice(start, i + 1);
        const open = code.indexOf('{', i);
        if (open === -1) return null;
        let braces = 0;
        for (let j = open; j < code.length; j += 1) {
          if (code[j] === '{') braces += 1;
          else if (code[j] === '}') { braces -= 1; if (braces === 0) return code.slice(open, j + 1); }
        }
        return null;
      }
    }
  }
  return null;
}

/**
 * Maps a local identifier to the file it was imported from.
 *
 * Handles `import * as ns from './x.js'` and `import { a, b } from './x.js'`,
 * which are the two shapes this codebase uses. Relative specifiers only: a
 * package import is not a file this walk can read, and pretending otherwise
 * would make the delegation check silently give up.
 */
function localImportMap(file, code) {
  const map = new Map();
  const dir = path.dirname(file);
  for (const m of code.matchAll(/import\s+(?:\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+'(\.[^']*)'/g)) {
    const target = path.normalize(path.join(dir, m[3]));
    if (m[1]) map.set(m[1], target);
    else for (const name of m[2].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)) {
      map.set(name, target);
    }
  }
  return map;
}

/**
 * Does this handler write an audit row, DIRECTLY or through one helper?
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THE DELEGATION HOP EXISTS, AND WHY IT IS EXACTLY ONE HOP
 *
 * The first version read only the handler's own body. That was right until two
 * routes — the HR photograph upload and the self-service one — were made to
 * share a single `storePhotograph()` so they could not drift apart on the size
 * cap, the key, or the delete-after-write ordering. The audit row moved with
 * the shared code, and this check reported the self-service route as writing
 * no trace. It was wrong, and the tempting fix was an exemption entry, which
 * would have silenced a correct guard with a false reason.
 *
 * One hop, not arbitrary depth. Following the whole call graph would mean this
 * check passes whenever `audit.record` is reachable from anywhere, which is
 * every route in the application. One hop matches the actual pattern — a
 * handler that finds its subject and hands the work to a named function — and
 * anything deeper still reads as unlogged and has to be accounted for by hand.
 * ─────────────────────────────────────────────────────────────────────────
 */
function bodyRecordsAudit(file, code, body, depth = 0) {
  if (/audit\.record\(/.test(body)) return true;
  if (depth > 0) return false;

  const imports = localImportMap(file, code);
  for (const call of body.matchAll(/(?:(\w+)\.)?(\w+)\s*\(/g)) {
    const [, ns, fn] = call;
    const targets = [];
    if (ns && imports.has(ns)) targets.push(imports.get(ns));
    else if (!ns && imports.has(fn)) targets.push(imports.get(fn));
    else if (!ns) targets.push(file);
    for (const target of targets) {
      const text = readIfPresent(target);
      if (text === null) continue;
      const targetCode = stripJs(text);
      const inner = handlerBody(targetCode, fn);
      if (inner !== null && bodyRecordsAudit(target, targetCode, inner, depth + 1)) return true;
    }
  }
  return false;
}

function mutatingRoutes() {
  const rows = [];
  for (const { file, text } of SOURCES) {
    if (!file.startsWith('src/modules/')) continue;
    const code = stripJs(text);
    for (const m of code.matchAll(/router\.(post|put|patch|delete)\(/g)) {
      let depth = 0;
      let end = m.index;
      for (let i = m.index + m[0].length - 1; i < code.length; i += 1) {
        if (code[i] === '(') depth += 1;
        else if (code[i] === ')') { depth -= 1; if (depth === 0) { end = i + 1; break; } }
      }
      const call = code.slice(m.index, end);
      const route = call.match(/'([^']*)'/)?.[1] ?? '';
      const args = topLevelArgs(call.slice(call.indexOf('(')));
      /*
       * ANY namespace, not just `controller.`. The routes file gained a second
       * one — `avatar.uploadAvatar` — and the old pattern matched neither
       * `avatar.uploadAvatar` nor anything else with a dot, so `name` came back
       * null and the route was simply unresolvable. That is the failure mode
       * this walk's own resolution check exists to catch, and it caught it; the
       * point of recording it here is that the namespace is not a fixed word.
       */
      const last = (args[args.length - 1] ?? '').trim();
      const name = last.match(/^(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)$/)?.[1] ?? null;

      let logged = null;
      if (name) {
        const dir = path.dirname(file);
        const candidates = [file, ...fs.readdirSync(dir)
          .filter((f) => f.endsWith('.controller.js')).map((f) => path.join(dir, f))];
        for (const candidate of candidates) {
          const candidateCode = stripJs(read(candidate));
          const body = handlerBody(candidateCode, name);
          if (body !== null) { logged = bodyRecordsAudit(candidate, candidateCode, body); break; }
        }
      }
      const moduleName = file.split('/')[2];
      rows.push({
        file, route, name, logged,
        key: `${m[1].toUpperCase()} ${route}`,
        qualified: `${m[1].toUpperCase()} ${route} (${moduleName})`,
      });
    }
  }
  return rows;
}

const ROUTES = mutatingRoutes();

check('the router walk resolves every mutating route to a handler', () => {
  const unresolved = ROUTES.filter((r) => r.logged === null);
  return (ROUTES.length >= 90 && unresolved.length === 0)
    || `${ROUTES.length} routes, ${unresolved.length} unresolved (${unresolved.slice(0, 5).map((r) => r.key).join(', ')}) — the coverage check cannot do its job`;
});

function classify(route) {
  if (AUDIT_EXEMPT_ROUTES[route.qualified] || AUDIT_EXEMPT_ROUTES[route.key]) return 'exempt';
  if (AUDIT_COVERAGE_DEBT.includes(route.qualified) || AUDIT_COVERAGE_DEBT.includes(route.key)) return 'debt';
  return 'unaccounted';
}

check('no mutating route is unlogged without being accounted for', () => {
  const unaccounted = ROUTES.filter((r) => r.logged === false && classify(r) === 'unaccounted');
  return unaccounted.length === 0
    || `${unaccounted.map((r) => `${r.key} -> ${r.name} (${r.file})`).join(', ')} — a new route that changes state and leaves no trace`;
});

check('nothing is listed as exempt or debt that is actually logged', () => {
  // Self-clearing: the moment Phase 2c logs one of these, its entry must go or
  // this fails. A debt list that survives being paid is a list nobody trusts.
  const stale = ROUTES.filter((r) => r.logged === true && classify(r) !== 'unaccounted');
  return stale.length === 0
    || `${stale.map((r) => r.key).join(', ')} — remove from the exempt/debt list`;
});

check('every exemption carries a reason', () => {
  const blank = Object.entries(AUDIT_EXEMPT_ROUTES).filter(([, reason]) => !reason || reason.length < 20);
  return blank.length === 0 || `${blank.map(([k]) => k).join(', ')} — an exemption without a reason is an omission`;
});

{
  const logged = ROUTES.filter((r) => r.logged === true).length;
  const debt = ROUTES.filter((r) => r.logged === false && classify(r) === 'debt').length;
  const exempt = ROUTES.filter((r) => r.logged === false && classify(r) === 'exempt').length;
  console.log(`  ---- ${ROUTES.length} mutating routes: ${logged} logged, ${exempt} exempt, ${debt} outstanding (Phase 2c)`);
}

/* ================================================================== *
 * 5d. The boot self-check
 * ================================================================== */
console.log('\nBoot self-check');

const SELF_CHECK = read('src/modules/audit/selfCheck.js');
const SERVER = read('src/server.js');
const APP = read('src/app.js');

check('the self-check writes through the real record() path', () =>
  /await audit\.record\(null, submitted\)/.test(SELF_CHECK)
  || 'writing via AuditLog.create directly would skip redaction, the page default and the user-agent parse — any of which can be what is broken');

check('the self-check reads the row back', () =>
  /AuditLog\.findOne\(\{ action: 'audit\.self_check', entityId: bootId \}\)/.test(SELF_CHECK)
  || 'record() returns nothing, so without a read-back a swallowed failure is undetectable');

check('the read-back compares VALUES, not just presence', () => {
  // A field dropped from the write but DECLARED on the schema reads back as its
  // default, so `field === undefined` misses it.
  if (/=== undefined \|\| row\[field\] === null\)/.test(SELF_CHECK) && !/!== submitted\[field\]/.test(SELF_CHECK)) {
    return 'a presence check misses a field that was dropped and silently defaulted';
  }
  return /row\[field\] !== submitted\[field\]/.test(SELF_CHECK)
    || 'no round-trip comparison';
});

check('the expected values are built from what was submitted', () =>
  /const submitted = \{/.test(SELF_CHECK)
  || 'a hand-written expectation can drift from the write it is checking');

check('the failure is logged at error level and says logging is not working', () => {
  /*
   * Bodies taken as a fixed window after each `logger.error(`, not captured by
   * a non-greedy match to `);`.
   *
   * The capturing version silently found only two of the three once a message
   * grew past its 400-character cap — a check that under-counts what it is
   * inspecting reports on the subset, which is the same failure as the
   * two-throw-shapes check in 2e.
   */
  const errors = [...SELF_CHECK.matchAll(/logger\.error\(/g)]
    .map((m) => SELF_CHECK.slice(m.index, m.index + 700));
  if (errors.length < 3) return `only ${errors.length} error log(s); each failure path needs one`;
  const silent = errors.filter((body) => !/NOT working|not recording/.test(body));
  return silent.length === 0
    || `${silent.length} failure path(s) log without saying the trail is not working`;
});

check('exactly one caller, in the bootstrap', () => {
  const callers = [];
  for (const { file, text } of SOURCES) {
    if (file.endsWith('selfCheck.js')) continue;
    for (const m of stripComments(text).matchAll(/runAuditSelfCheck\(/g)) {
      callers.push(`${file}:${stripComments(text).slice(0, m.index).split('\n').length}`);
    }
  }
  if (callers.length !== 1) {
    return `${callers.length} caller(s): ${callers.join(', ')} — "a row per boot" and "a row per request" are one misplaced call apart`;
  }
  return callers[0].startsWith('src/server.js')
    || `called from ${callers[0]}, not the bootstrap`;
});

check('it runs before the HTTP listener opens', () => {
  const code = stripComments(SERVER);
  const checked = code.indexOf('runAuditSelfCheck(');
  const listening = code.indexOf('app.listen(');
  return (checked !== -1 && listening !== -1 && checked < listening)
    || 'a request could be served before the trail is known to work';
});

check('it runs after the database connects', () => {
  const code = stripComments(SERVER);
  return code.indexOf('connectDatabase(') < code.indexOf('runAuditSelfCheck(')
    || 'the check would fail for the wrong reason';
});

check('it is not called from a route, middleware or request path', () => {
  const offenders = SOURCES.filter(({ file, text }) =>
    /runAuditSelfCheck\(/.test(stripComments(text))
    && (file.includes('/modules/') || file.includes('/middleware/'))
    && !file.endsWith('selfCheck.js'));
  return offenders.length === 0 || offenders.map((o) => o.file).join(', ');
});

check('a failing self-check fails the health check', () => {
  const code = stripComments(APP);
  if (!/getAuditSelfCheckState\(\)/.test(code)) return 'the health endpoint does not consult the self-check';
  return /const healthy = databaseOk && auditOk/.test(code)
    || 'the audit state is reported but does not affect the status code';
});

check('the health endpoint names the audit trail in its message', () => {
  const code = stripComments(APP);
  return /Audit trail is not recording/.test(code)
    || 'a 503 that does not say which component failed sends the reader to the wrong place';
});

check('the self-check does not block the boot', () => {
  const code = stripComments(SERVER);
  const at = code.indexOf('runAuditSelfCheck(');
  const window = code.slice(at, at + 200);
  return !/process\.exit|throw/.test(window)
    || 'an audit-write problem would take payroll and attendance offline with it';
});

/* ================================================================== *
 * 6. Failed sign-in and denial logging
 * ================================================================== */
console.log('\nSecurity events');

const AUTH_SERVICE = read('src/modules/auth/auth.service.js');
const AUTH_CONTROLLER = read('src/modules/auth/auth.controller.js');
const RBAC = read('src/middleware/rbac.middleware.js');
const AUTHZ_AUDIT = read('src/middleware/authorizationAudit.js');
const SCOPE = read('src/middleware/scope.js');

function loginBody() {
  const start = AUTH_SERVICE.indexOf('export async function login(');
  return AUTH_SERVICE.slice(start, AUTH_SERVICE.indexOf('export async function logout(', start));
}

const LOGIN = loginBody();

for (const reason of ['UNKNOWN_EMAIL', 'ACCOUNT_LOCKED', 'ACCOUNT_DEACTIVATED', 'BAD_PASSWORD']) {
  check(`login() tags its ${reason} path`, () =>
    LOGIN.includes(`'${reason}'`) || 'this failure path throws without an audit reason and would go unrecorded');
}

check('every throw in login() carries an audit reason', () => {
  const throws = [...LOGIN.matchAll(/^\s*throw\s+(.*)$/gm)].map((m) => m[1].trim());
  const untagged = throws.filter((t) => !t.startsWith('withAuditReason('));
  return untagged.length === 0 || `untagged: ${untagged.join(' | ')}`;
});

check('login() reports a lockout as a separate event', () =>
  /auditAccountLocked:\s*justLocked/.test(LOGIN) || 'the lockout is not distinguishable from the failed attempt');

check('the controller records auth.login_failed', () =>
  AUTH_CONTROLLER.includes("action: 'auth.login_failed'") || 'failed sign-ins are not recorded');

check('the controller records auth.account_locked as critical', () => {
  const code = stripComments(AUTH_CONTROLLER);
  const start = code.indexOf("action: 'auth.account_locked'");
  if (start === -1) return 'lockouts are not recorded';
  const block = code.slice(start, start + 700);
  // Every `severity:` in the block is checked, not just the first. A later
  // duplicate key silently wins in JavaScript, so "contains 'critical'
  // somewhere" is not the same claim as "is recorded as critical".
  const severities = [...block.matchAll(/severity:\s*'([a-z]+)'/g)].map((m) => m[1]);
  if (severities.length === 0) return 'no severity on the lockout row';
  if (severities.length > 1) return `${severities.length} severity keys on one row (${severities.join(', ')}); the last one wins`;
  return severities[0] === 'critical' || `recorded as '${severities[0]}', not critical`;
});

check('the failed-login handler never touches the submitted password', () => {
  const code = stripComments(AUTH_CONTROLLER);
  const start = code.indexOf('} catch (err) {');
  const block = code.slice(start, code.indexOf('throw err;', start));
  return !/\bpassword\b/.test(block) || 'the catch block references `password`';
});

check('withAuditReason does not attach the password to the error', () => {
  const start = AUTH_SERVICE.indexOf('function withAuditReason(');
  const body = AUTH_SERVICE.slice(start, AUTH_SERVICE.indexOf('\n}', start));
  return !/password/.test(body) || 'the thrown error carries the submitted password';
});

check('the successful-login row uses the User id, not the employee id', () => {
  const start = AUTH_CONTROLLER.indexOf("action: 'auth.login'");
  const block = AUTH_CONTROLLER.slice(start - 400, start + 600);
  return /id:\s*result\.user\.userId/.test(block)
    || 'actor points at result.user.id, which is the EMPLOYEE id while the field declares ref: User';
});

check('authorisation denials are recorded', () =>
  AUTHZ_AUDIT.includes("action: 'auth.permission_denied'") || 'denied access attempts leave no trace');

check('every RBAC guard tags its refusal', () => {
  /*
   * Counted against the guards that actually EXIST, not a fixed number, and
   * matched whether or not the guard is exported — counting only exported ones
   * let "drop the export keyword" satisfy the check by shrinking the
   * denominator, which is the arithmetic of a passing test rather than of a
   * covered guard.
   *
   * Now counts TAGS rather than recorder calls: the guards moved from calling
   * the recorder to tagging the error, so there is one recorder for every
   * refusal in the system instead of two mechanisms.
   */
  const code = stripComments(RBAC);
  const guards = [...code.matchAll(/function (require[A-Za-z]+)\(/g)].map((m) => m[1]);
  const tags = [...code.matchAll(/throw tagDenial\(/g)];
  if (guards.length === 0) return 'no RBAC guards found; this check cannot do its job';
  return tags.length >= guards.length
    || `${tags.length} tag(s) for ${guards.length} guard(s): ${guards.join(', ')}`;
});

check('no guard records a denial directly any more', () => {
  const offenders = SOURCES
    .filter(({ file }) => !file.endsWith('authorizationAudit.js'))
    .filter(({ text }) => /recordAuthorizationDenial\(/.test(stripComments(text)));
  return offenders.length === 0
    || `${offenders.map((o) => o.file).join(', ')} — two mechanisms for one concept is where the gap lives`;
});

check('there is exactly one recorder, in the error middleware', () => {
  const callers = SOURCES.filter(({ text }) => /recordDeniedError\(/.test(stripComments(text)))
    .filter(({ file }) => !file.endsWith('authorizationAudit.js'));
  if (callers.length !== 1) return `${callers.length} callers: ${callers.map((c) => c.file).join(', ')}`;
  return callers[0].file.endsWith('error.middleware.js')
    || `recorded from ${callers[0].file}, not the error middleware`;
});

check('every throw in scope.js is either tagged or a non-refusal', () => {
  /*
   * Every `throw`, not every throw of a shape I thought to look for.
   *
   * The first version matched `throw tagDenial(` or `throw ApiError.forbidden`
   * and counted the ratio — so replacing `tagDenial(` with any OTHER wrapper
   * made the refusal invisible to the check rather than failing it, and a
   * reverse test that untagged the cross-department refusal passed clean.
   *
   * Two throw shapes are legitimately untagged, and they are the only two:
   * `ApiError.internal` is a programming error, not a refusal, and
   * `ApiError.unauthorized` is a 401 — no credentials rather than insufficient
   * ones. Anything else must be tagged.
   */
  const code = stripComments(SCOPE);
  const throws = [...code.matchAll(/throw\s+([A-Za-z_.(]+)/g)].map((m) => ({
    target: m[1],
    line: code.slice(0, m.index).split('\n').length,
  }));
  if (throws.length < 6) return `parsed ${throws.length} throws; this check cannot do its job`;

  const ALLOWED_UNTAGGED = ['ApiError.internal', 'ApiError.unauthorized'];
  const offenders = throws.filter((t) =>
    !t.target.startsWith('tagDenial') && !ALLOWED_UNTAGGED.some((a) => t.target.startsWith(a)));
  return offenders.length === 0
    || offenders.map((o) => `line ${o.line}: throw ${o.target}`).join(', ');
});

check('all four previously-unlogged scope denials carry a reason', () => {
  const needed = ['CROSS_DEPARTMENT_REQUEST', 'UNRESOLVED_SUBJECT',
    'CROSS_EMPLOYEE_REQUEST', 'CROSS_DEPARTMENT_SUBJECT'];
  const missing = needed.filter((reason) => !SCOPE.includes(`'${reason}'`));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

check('the tag is only ever applied to a freshly thrown error', () => {
  /*
   * `tagDenial(err)` on a CAUGHT error would record a denial for an operation
   * that may have partially succeeded before failing — the row would say
   * "access refused" about something that had already happened. The 403-only
   * rule does not catch this: a rethrown 403 is still a 403.
   *
   * So every application must be `tagDenial(ApiError.…(` or
   * `tagDenial(new ApiError(` — a constructor call, never an identifier. A
   * variable as the first argument is by definition an error that came from
   * somewhere else.
   */
  const offenders = [];
  for (const { file, text } of SOURCES) {
    if (file.endsWith('authorizationAudit.js')) continue;
    const code = stripComments(text);
    for (const m of code.matchAll(/tagDenial\(\s*([A-Za-z_][A-Za-z0-9_.]*)/g)) {
      const firstArg = m[1];
      const constructed = firstArg.startsWith('ApiError.') || firstArg === 'new';
      if (!constructed) {
        offenders.push(`${file}:${code.slice(0, m.index).split('\n').length} — tagDenial(${firstArg})`);
      }
    }
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — tagging an error from elsewhere records a refusal for something that may have happened`;
});

check('the tag is applied in the same statement as the throw', () => {
  // A `const e = tagDenial(...)` held and thrown later is the same hazard one
  // step removed: the throw is no longer visibly the point of refusal.
  const offenders = [];
  for (const { file, text } of SOURCES) {
    if (file.endsWith('authorizationAudit.js')) continue;
    const code = stripComments(text);
    for (const m of code.matchAll(/tagDenial\(/g)) {
      const before = code.slice(Math.max(0, m.index - 12), m.index);
      if (!/throw\s+$/.test(before)) {
        offenders.push(`${file}:${code.slice(0, m.index).split('\n').length}`);
      }
    }
  }
  return offenders.length === 0
    || `${offenders.join(', ')} — tagDenial is not immediately thrown`;
});

check('the resolved scope reaches every scope tag', () => {
  // "Refused" is a row; "refused department X while scoped to department Y" is
  // what tells a probe apart from a misconfigured client.
  const code = stripComments(SCOPE);
  const tags = [...code.matchAll(/throw tagDenial\([\s\S]{0,600}?\n\s*\);/g)].map((m) => m[0]);
  if (tags.length < 6) return `parsed ${tags.length} tags; this check cannot do its job`;
  // Whitespace-tolerant. The first version required `scope` to be followed
  // immediately by a comma, colon or brace, so the shorthand `{ …, scope }`
  // — with a space before the closing brace — failed against correct code.
  const without = tags.filter((t) => !/\bscope\s*[,:}]/.test(t));
  return without.length === 0
    || `${without.length} of ${tags.length} scope tags carry no resolved scope`;
});

check('the cross-scope refusals also record what was REQUESTED', () => {
  const code = stripComments(SCOPE);
  // Only the three that compare a request against a scope can have a requested
  // value; the other three refuse before anything is asked for. Derived from
  // the reason name rather than counted.
  const crossReasons = ['CROSS_DEPARTMENT_REQUEST', 'CROSS_EMPLOYEE_REQUEST', 'CROSS_DEPARTMENT_SUBJECT'];
  const missing = crossReasons.filter((reason) => {
    const at = code.indexOf(`'${reason}'`);
    if (at === -1) return true;
    return !/requested:/.test(code.slice(at, at + 400));
  });
  return missing.length === 0
    || `${missing.join(', ')} — the row says access was refused without saying to what`;
});

check('business-rule refusals outside the authorisation layer are NOT tagged', () => {
  /*
   * The design property, enforced rather than described: the tag is what makes
   * a refusal an authorisation denial. Every `ApiError.forbidden` outside
   * scope.js and rbac.middleware.js is a domain rule saying no to an operation
   * the caller was entitled to attempt, and recording those would fill the
   * authorisation trail with rule violations.
   *
   * Counted from the source, so adding a business rule cannot silently change
   * the ratio, and tagging one fails here.
   */
  const AUTHZ_LAYER = ['src/middleware/scope.js', 'src/middleware/rbac.middleware.js'];
  let inLayer = 0;
  let outsideLayer = 0;
  const tagged = [];
  for (const { file, text } of SOURCES) {
    const code = stripComments(text);
    for (const m of code.matchAll(/ApiError\.forbidden\(/g)) {
      if (AUTHZ_LAYER.includes(file)) { inLayer += 1; continue; }
      outsideLayer += 1;
      const window = code.slice(Math.max(0, m.index - 120), m.index);
      if (/tagDenial\(\s*$/.test(window)) tagged.push(`${file}:${code.slice(0, m.index).split('\n').length}`);
    }
  }
  if (inLayer < 6) return `only ${inLayer} tagged refusals in the authorisation layer`;
  if (outsideLayer < 15) return `only ${outsideLayer} business-rule refusals found; the check is weak`;
  return tagged.length === 0
    || `${tagged.join(', ')} — a business rule tagged as an authorisation denial`;
});

check('only a 403 may carry the tag', () => {
  const text = read('src/middleware/authorizationAudit.js');
  return /if \(error\?\.statusCode !== 403\) return error;/.test(text)
    || 'a tag on a partially-succeeded operation would record a refusal that did not happen';
});

check('the denial is recorded before the response is built', () => {
  const code = stripComments(read('src/middleware/error.middleware.js'));
  const recorded = code.indexOf('recordDeniedError(');
  const responded = code.indexOf('res.status(');
  return (recorded !== -1 && recorded < responded)
    || 'the caller could observe a refusal that was never recorded';
});

check('the error handler cannot be broken by the audit write', () => {
  const code = stripComments(read('src/middleware/error.middleware.js'));
  const at = code.indexOf('recordDeniedError(');
  const window = code.slice(Math.max(0, at - 200), at + 200);
  return /try \{/.test(window) && /catch/.test(window)
    || 'an unhandled rejection inside an error handler is a process-level risk';
});

check('requireRoles is gone, not merely unused', () =>
  !/export function requireRoles/.test(RBAC)
  || 'dead code carrying a security control reads as coverage that is never reached');

check('nothing imports requireRoles', () => {
  const offenders = SOURCES.filter(({ text }) => /\brequireRoles\b/.test(stripComments(text)));
  return offenders.length === 0 || offenders.map((o) => o.file).join(', ');
});

check('every refusal in resolveDataScope is tagged too', () => {
  /*
   * These two were recorded directly before 2e, because `resolveDataScope` does
   * receive `req`. They are tagged now like the rest: the point of the single
   * recorder is that "does this function happen to hold a request" stops being
   * the thing that decides whether a refusal is audited.
   */
  const code = stripComments(SCOPE);
  const start = code.indexOf('export async function resolveDataScope(');
  const body = code.slice(start, code.indexOf('export async function applyScopeToFilter(', start));
  const tags = [...body.matchAll(/throw tagDenial\(/g)];
  return tags.length >= 2 || `only ${tags.length} of the 2 refusals in resolveDataScope are tagged`;
});

check('one definition of the denial recorder, shared by both middlewares', () => {
  const definitions = SOURCES.filter(({ text }) => /export async function recordAuthorizationDenial/.test(text));
  return definitions.length === 1 || `${definitions.length} definitions: ${definitions.map((d) => d.file).join(', ')}`;
});

check('the denial row excludes the query string', () => {
  // Pinned to the `path` assignment specifically. Searching the whole file
  // for the split() pattern passed while the page recorded the full URL,
  // because the `entityId` line a few lines down also splits.
  const code = stripComments(AUTHZ_AUDIT);
  const line = code.split('\n').find((l) => /const path =/.test(l));
  if (!line) return 'recordAuthorizationDenial does not derive a path at all';
  if (!/page:\s*path/.test(code)) return 'the page field is not the split path';
  return /\.split\('\?'\)\[0\]/.test(line)
    || `the full URL including caller-supplied query values is recorded: ${line.trim()}`;
});

/* ================================================================== *
 * 7. Permissions
 * ================================================================== */
console.log('\nPermissions');

const BE_PERMS = read('src/config/permissions.js');

check('backend defines audit.view and audit.export', () =>
  (BE_PERMS.includes("AUDIT_VIEW: 'audit.view'") && BE_PERMS.includes("AUDIT_EXPORT: 'audit.export'"))
  || 'not defined');

check('audit routes are gated on AUDIT_VIEW', () => {
  /*
   * Rewritten to read the ROUTE TABLE rather than scan the whole file.
   *
   * The original forbade PERMISSIONS.SETTINGS_MANAGE appearing anywhere in the
   * module, which was true of the defect it was written for and is not the
   * property it was trying to assert. Phase 4 added a retention-preview route
   * that legitimately requires SETTINGS_MANAGE *and* AUDIT_VIEW together, and
   * this guard failed on correct code. What matters is that the READ routes are
   * on audit.view, so that is what it now checks.
   */
  const text = stripComments(read('src/modules/audit/audit.module.js'));
  const gates = {};
  for (const m of text.matchAll(/const (\w+) = requirePermissions\(([^)]*)\)/g)) {
    gates[m[1]] = [...m[2].matchAll(/PERMISSIONS\.(\w+)/g)].map((x) => x[1]);
  }
  const routes = [...text.matchAll(/router\.get\('([^']*)',\s*(\w+)/g)].map((m) => ({ path: m[1], gate: m[2] }));
  if (!routes.length) return 'no GET routes found to inspect';

  const listRoute = routes.find((r) => r.path === '/');
  if (!listRoute) return 'the list route is gone';
  const listGate = gates[listRoute.gate] ?? [];
  if (!listGate.includes('AUDIT_VIEW')) {
    return `the list route is gated on ${listGate.join(', ') || listRoute.gate} rather than audit.view`;
  }
  if (listGate.some((p) => p === 'ROLES_MANAGE' || p === 'SETTINGS_MANAGE')) {
    return 'reading the log still requires the right to rewrite the permission matrix or reconfigure the organisation';
  }
  // Every read route must require audit.view; extra permissions on top are fine.
  const offenders = routes.filter((r) => !(gates[r.gate] ?? []).includes('AUDIT_VIEW'))
    .filter((r) => r.path !== '/export');
  return offenders.length === 0
    || `route(s) not requiring audit.view: ${offenders.map((r) => `${r.path} (${r.gate})`).join(', ')}`;
});

const FE_PERMS = readIfPresent(`${FE}/src/config/permissions.ts`);

check('HR Admin holds audit.view and audit.export by default', () => {
  const start = BE_PERMS.indexOf('[ROLES.HR_ADMIN]:');
  if (start === -1) return 'HR Admin has no default permission list';
  const block = BE_PERMS.slice(start, BE_PERMS.indexOf('[ROLES.HR_EXECUTIVE]:', start));
  const missing = ['AUDIT_VIEW', 'AUDIT_EXPORT'].filter((k) => !block.includes(`PERMISSIONS.${k}`));
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

check('the frontend HR Admin matrix matches', () => {
  if (FE_PERMS === null) return 'SKIP: frontend not present';
  const start = FE_PERMS.indexOf("'HR Admin': [");
  if (start === -1) return "no 'HR Admin' entry in the frontend matrix";
  const block = FE_PERMS.slice(start, FE_PERMS.indexOf("'HR Executive': [", start));
  const missing = ['AUDIT_VIEW', 'AUDIT_EXPORT'].filter((k) => !block.includes(`PERMISSIONS.${k}`));
  return missing.length === 0 || `the two role matrices have drifted; frontend HR Admin is missing: ${missing.join(', ')}`;
});

check('both audit permissions are in the permission catalog', () => {
  const missing = ['AUDIT_VIEW', 'AUDIT_EXPORT'].filter((k) => !BE_PERMS.includes(`PERMISSIONS.${k}, name:`));
  return missing.length === 0 || `absent from PERMISSION_CATALOG, so they cannot be granted in the RBAC screen: ${missing.join(', ')}`;
});

check('frontend mirrors audit.view and audit.export', () => {
  if (FE_PERMS === null) return 'SKIP: frontend not present';
  return (FE_PERMS.includes("AUDIT_VIEW: 'audit.view'") && FE_PERMS.includes("AUDIT_EXPORT: 'audit.export'"))
    || 'the two permission maps have drifted';
});

check('frontend route guard for /audit-logs uses AUDIT_VIEW', () => {
  if (FE_PERMS === null) return 'SKIP: frontend not present';
  return /'\/audit-logs':\s*\[PERMISSIONS\.AUDIT_VIEW\]/.test(FE_PERMS)
    || 'still guarded by ROLES_MANAGE / SETTINGS_MANAGE';
});

/* ================================================================== *
 * 7b. The deployer-facing handover note
 *
 * Two of these changes do not take effect by deploying code — the permission
 * grants and the Mongo role — and one of them looks like it has. That has to
 * be written where a deployer looks, not only in a report, so the note is
 * treated as a deliverable and checked like one.
 * ================================================================== */
console.log('\nHandover note');

const HANDOVER = readIfPresent('docs/audit-trail-deployment.md');

check('the deployment note exists', () =>
  HANDOVER !== null || 'docs/audit-trail-deployment.md is missing');

for (const [topic, needle] of [
  ['stored Role documents win over DEFAULT_ROLE_PERMISSIONS', 'stored?.permissions ?? DEFAULT_ROLE_PERMISSIONS'],
  ['grants on a live deployment go through the RBAC screen', 'Roles & Permissions'],
  ['HR Admin is named as the role to grant', 'HR Admin'],
  ['the Mongo append-only role', "actions: ['insert', 'find']"],
  ['the autoIndex consequence of that role', 'autoIndex'],
  ['the hook-firing probe', 'document middleware'],
  ['the bulkWrite gap', 'bulkWrite'],
  ['retention deletes nothing', 'no retention job'],
  ['the trail/payroll redaction disagreement', 'returns in full'],
  ['how to tell a pre-patch build from a patched one', 'pre-patch'],
  ['that /health now fails on a broken trail', 'auditTrail'],
]) {
  check(`the note covers: ${topic}`, () => {
    if (HANDOVER === null) return 'SKIP: note missing';
    return HANDOVER.includes(needle) || 'not mentioned';
  });
}

/* ================================================================== *
 * 8. One display vocabulary, shared with the export
 * ================================================================== */
console.log('\nPresenter parity');

const PRESENTER = readIfPresent(`${FE}/src/utils/auditPresenter.ts`);
const FE_AUDIT_SERVICE = readIfPresent(`${FE}/src/services/audit.service.ts`);
const PAGE = readIfPresent(`${FE}/src/features/audit-logs/AuditLogsPage.tsx`);

check('a shared presenter exists', () =>
  PRESENTER !== null || 'SKIP: frontend not present');

check('the presenter reads the stored status, not the severity', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  return /export function toOutcome/.test(PRESENTER) && /status\)\.toLowerCase\(\) === 'success'/.test(PRESENTER)
    ? true
    : 'outcome is not derived from the stored status field';
});

check('an unrecognised status is reported as a Failure, not a Success', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  return /=== 'success' \? 'Success' : 'Failure'/.test(PRESENTER)
    || 'an uninterpretable outcome could display as Success';
});

check('the API service maps through the presenter only', () => {
  if (FE_AUDIT_SERVICE === null) return 'SKIP: frontend not present';
  if (/entry\.severity === 'critical'/.test(FE_AUDIT_SERVICE)) {
    return 'status is still derived from severity with the stored status ignored';
  }
  return /\.map\(presentAuditLog\)/.test(FE_AUDIT_SERVICE) || 'does not use the presenter';
});

check('the page does not re-map rows a second time', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  return !/l\.performedBy|l\.details|l\.timestamp \|\|/.test(PAGE)
    || 'the page still has its own mapping pass with its own fallbacks';
});

check('filter options come from the presenter vocabularies', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const inlineStatus = /value:\s*'(SUCCESS|FAILED|WARNING|CRITICAL)'/.test(PAGE);
  if (inlineStatus) return 'inline uppercase status literals are back; the export and the filter would disagree again';
  return (PAGE.includes('OUTCOME_FILTER_OPTIONS') && PAGE.includes('SEVERITY_FILTER_OPTIONS'))
    || 'the page builds its own option lists';
});

check('the export accessor is the displayed label', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  return /accessorKey:\s*'timestampLabel'/.test(PAGE)
    || 'the timestamp column exports a raw value the screen never shows';
});

check('the fabricated "Verify Signatures" action is gone', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const code = stripComments(PAGE);
  if (/Verify Signatures|cryptographic/i.test(code)) {
    return 'the page still reports a signature verification it does not perform';
  }
  return (!/bulkActions/.test(code) && !/selectable/.test(code))
    || 'the bulk-action bar is back; nothing selects audit rows for an action any more';
});

check('the table\'s own client-side export is off', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const code = stripComments(PAGE);
  if (/exportable=\{(?!false\})/.test(code)) {
    return 'the table exports again; a button that serialises the LOADED PAGE is the defect Phase 3 removed';
  }
  return /exportable=\{false\}/.test(code) || 'the table no longer states its export is off — a default could turn it back on';
});

check('the page has a server-side export gated on audit.export', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const code = stripComments(PAGE);
  if (!/auditService\.exportCsv\(/.test(code)) return 'the page no longer calls the server-side export';
  if (!/canExportAudit/.test(code)) return 'the export control is not gated on audit.export';
  // Non-vacuity: the gate must wrap the control, not merely be imported.
  return /\{canExportAudit && \(/.test(code)
    || 'canExportAudit is read but does not gate the export control';
});

check('the export sends the ACTIVE filter, not the loaded rows', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const code = stripComments(PAGE);
  if (/exportCsv\((logs|rows|data|filtered)\b/.test(code)) {
    return 'the export is being handed row data again rather than a filter';
  }
  return /exportCsv\(activeFilters\)/.test(code)
    || 'the export does not pass activeFilters, so it can disagree with the table';
});


/* ================================================================== *
 * Phase 3 — vocabulary parity between the two renderers
 *
 * An audit row is now rendered in two places by two languages: the React
 * table, and the server-side CSV export. The export cannot import a
 * TypeScript presenter, so "one presenter" became "one definition, two
 * renderers, and a parity guard" — this section is that guard.
 *
 * Rule 9 applies directly. Both vocabularies are ENUMERATED FROM THEIR OWN
 * SOURCE: the backend side by importing the module and reading its objects,
 * the frontend side by parsing the literals out of the .ts file. Neither list
 * is written here by hand, because a hand-written list is a third vocabulary
 * and would pass while the two real ones disagreed.
 * ================================================================== */
console.log('\nVocabulary parity');

/** `export const NAME = ['a', 'b'] as const;` → ['a', 'b'] */
function tsStringArray(source, name) {
  const m = new RegExp('export const ' + name + '[^=]*=\\s*\\[([^\\]]*)\\]').exec(source);
  if (!m) return null;
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

/** `export const NAME: Record<string, string> = { k: 'v', ... };` → Map */
function tsRecord(source, name) {
  const start = new RegExp('export const ' + name + '\\b[^=]*=\\s*\\{').exec(source);
  if (!start) return null;
  const from = start.index + start[0].length;
  const end = source.indexOf('};', from);
  if (end === -1) return null;
  const body = source.slice(from, end);
  const out = new Map();
  for (const m of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:\s*'((?:[^'\\]|\\.)*)'/g)) {
    out.set(m[1], m[2].replace(/\\'/g, "'"));
  }
  return out;
}

/** `export const NAME = 'value';` → 'value' */
function tsConst(source, name) {
  const m = new RegExp("export const " + name + "\\s*=\\s*'((?:[^'\\\\]|\\\\.)*)'").exec(source);
  return m ? m[1].replace(/\\'/g, "'") : null;
}

check('the frontend presenter is parseable at all', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  const outcomes = tsStringArray(PRESENTER, 'AUDIT_OUTCOMES');
  const severities = tsStringArray(PRESENTER, 'AUDIT_SEVERITIES');
  const withheld = tsRecord(PRESENTER, 'WITHHELD_LABELS');
  const missing = [];
  if (!outcomes || !outcomes.length) missing.push('AUDIT_OUTCOMES');
  if (!severities || !severities.length) missing.push('AUDIT_SEVERITIES');
  if (!withheld || !withheld.size) missing.push('WITHHELD_LABELS');
  // Without this, every parity check below would pass on an empty parse.
  return missing.length === 0
    || `could not read ${missing.join(', ')} from auditPresenter.ts — every parity check below would pass vacuously`;
});

check('outcome labels agree between the CSV renderer and the table', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  const backend = Object.values(OUTCOME_LABELS).sort();
  const frontend = (tsStringArray(PRESENTER, 'AUDIT_OUTCOMES') ?? []).slice().sort();
  if (!backend.length) return 'OUTCOME_LABELS is empty on the backend';
  return backend.join('|') === frontend.join('|')
    || `backend [${backend.join(', ')}] vs presenter [${frontend.join(', ')}]`;
});

check('severity labels agree between the CSV renderer and the table', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  const backend = Object.values(SEVERITY_LABELS).sort();
  const frontend = (tsStringArray(PRESENTER, 'AUDIT_SEVERITIES') ?? []).slice().sort();
  if (!backend.length) return 'SEVERITY_LABELS is empty on the backend';
  return backend.join('|') === frontend.join('|')
    || `backend [${backend.join(', ')}] vs presenter [${frontend.join(', ')}]`;
});

check('every withheld reason reads identically on both sides', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  const frontend = tsRecord(PRESENTER, 'WITHHELD_LABELS');
  if (!frontend) return 'WITHHELD_LABELS not found in auditPresenter.ts';
  const backendKeys = Object.keys(WITHHELD_LABELS).sort();
  const frontendKeys = [...frontend.keys()].sort();
  if (backendKeys.join('|') !== frontendKeys.join('|')) {
    return `reasons differ: backend [${backendKeys.join(', ')}] vs presenter [${frontendKeys.join(', ')}]`;
  }
  const disagreements = backendKeys
    .filter((key) => WITHHELD_LABELS[key] !== frontend.get(key))
    .map((key) => `${key} ("${WITHHELD_LABELS[key]}" vs "${frontend.get(key)}")`);
  return disagreements.length === 0 || `same reason, different words: ${disagreements.join('; ')}`;
});

check('the withheld fallback agrees on both sides', () => {
  if (PRESENTER === null) return 'SKIP: frontend not present';
  const frontend = tsConst(PRESENTER, 'WITHHELD_FALLBACK');
  if (frontend === null) return 'WITHHELD_FALLBACK not found in auditPresenter.ts';
  return frontend === WITHHELD_FALLBACK
    || `backend "${WITHHELD_FALLBACK}" vs presenter "${frontend}"`;
});

check('the two withheld reasons do not read identically', () => {
  // The requirement, stated directly: "not stored because it is an image" and
  // "not stored because of who reads this" are different facts. A reader who
  // cannot tell them apart assumes the stricter meaning for both.
  const labels = Object.values(WITHHELD_LABELS);
  if (labels.length < 2) return `only ${labels.length} withheld reason(s) defined; nothing to distinguish`;
  if (new Set(labels).size !== labels.length) {
    return `backend renders two reasons with the same words: ${labels.join(' / ')}`;
  }
  if (PRESENTER === null) return true;
  const frontend = tsRecord(PRESENTER, 'WITHHELD_LABELS');
  const feLabels = frontend ? [...frontend.values()] : [];
  if (feLabels.length < 2) return 'the presenter defines fewer than two withheld reasons';
  if (new Set(feLabels).size !== feLabels.length) {
    return `the presenter renders two reasons with the same words: ${feLabels.join(' / ')}`;
  }
  // The drawer's short badge must distinguish them too — the long summary
  // agreeing is not enough if both rows show the same chip.
  const badges = tsRecord(PRESENTER, 'WITHHELD_BADGES');
  if (!badges || badges.size < 2) return 'WITHHELD_BADGES defines fewer than two badges';
  const badgeValues = [...badges.values()];
  return new Set(badgeValues).size === badgeValues.length
    || `both reasons carry the same badge: ${badgeValues.join(' / ')}`;
});

check('the drawer renders the two shapes through different branches', () => {
  const drawer = readIfPresent(`${FE}/src/features/audit-logs/AuditDetailDrawer.tsx`);
  if (drawer === null) return 'SKIP: frontend not present';
  const code = stripComments(drawer);
  const kinds = new Set([...code.matchAll(/kind === '([a-z]+)'/g)].map((m) => m[1]));
  const required = ['diff', 'withheld', 'unknown'];
  const missing = required.filter((k) => !kinds.has(k));
  if (missing.length) return `no branch for change kind(s): ${missing.join(', ')}`;
  // Non-vacuity: the withheld branch must show the reason, not just the word
  // "changed" — otherwise the two reasons collapse in the UI regardless of the
  // vocabulary agreeing.
  return /change\.badge/.test(code) && /change\.summary/.test(code)
    || 'the withheld branch does not render the reason badge and summary';
});

/* ================================================================== *
 * Phase 3 — one filter, three consumers
 * ================================================================== */
console.log('\nAudit query surface');

const AUDIT_MODULE = stripComments(read('src/modules/audit/audit.module.js'));


check('list, stats and export all build their filter with buildAuditFilter', () => {
  // Enumerated from the source, not asserted from memory: every asyncHandler in
  // the controller that reads req.query for filtering must use the one builder.
  const handlers = [...AUDIT_MODULE.matchAll(/^\s{2}(\w+):\s*asyncHandler/gm)].map((m) => m[1]);
  if (handlers.length < 3) return `found only ${handlers.length} controller handlers; expected at least 3`;
  const filtering = ['list', 'stats', 'exportCsv'];
  const absent = filtering.filter((name) => !handlers.includes(name));
  if (absent.length) return `handler(s) missing entirely: ${absent.join(', ')}`;

  const bodies = {};
  for (const name of filtering) {
    const start = AUDIT_MODULE.indexOf(`${name}: asyncHandler`);
    const nextStarts = handlers
      .map((h) => AUDIT_MODULE.indexOf(`${h}: asyncHandler`))
      .filter((i) => i > start);
    const end = nextStarts.length ? Math.min(...nextStarts) : AUDIT_MODULE.length;
    bodies[name] = AUDIT_MODULE.slice(start, end);
  }
  const offenders = filtering.filter((name) => !/buildAuditFilter\(req\.query\)/.test(bodies[name]));
  return offenders.length === 0
    || `${offenders.join(', ')} build their own filter; the CSV and the screen can disagree about "filtered"`;
});

check('the export is not paginated', () => {
  const body = handlerBody(AUDIT_MODULE, 'exportCsv');
  if (body === null) return 'exportCsv handler not found';
  if (/getPaginationParams|\.skip\(/.test(body)) {
    return 'the export paginates again — that is the defect, one page exported as if it were the search';
  }
  return /\.limit\(/.test(body) || 'the export has no row cap at all';
});

check('the export reports when it returned fewer rows than matched', () => {
  const body = handlerBody(AUDIT_MODULE, 'exportCsv');
  if (body === null) return 'the exportCsv handler is missing';
  if (!/countDocuments\(filter\)/.test(body)) {
    return 'the export never counts the matching set, so it cannot know it truncated';
  }
  return (/X-Audit-Export-Matching/.test(body) && /X-Audit-Export-Returned/.test(body))
    || 'a capped export would arrive silently short';
});

check('every custom response header the API sets is exposed to the browser', () => {
  /*
   * Rule 9, applied to a boundary that fails silently in ONE direction only.
   *
   * `res.setHeader('X-Audit-Export-Matching', …)` works perfectly on the
   * server. Cross-origin, the browser withholds any response header not named
   * in `Access-Control-Expose-Headers`, and `headers.get()` then returns null
   * — no error, no warning, in either console. The client reads 0 matching and
   * 0 returned, reports "exported 0 row(s)", and can never warn that a capped
   * export arrived short.
   *
   * So the header vocabulary is enumerated from the source that SETS them, and
   * checked against the list that EXPOSES them.
   */
  const set = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        for (const m of stripComments(read(full)).matchAll(/setHeader\(\s*'(X-[\w-]+)'/gi)) {
          set.add(m[1].toLowerCase());
        }
      }
    }
  };
  walk('src');
  if (!set.size) return 'no custom X- headers found anywhere; the comparison would be vacuous';

  const app = stripComments(read('src/app.js'));
  const m = /exposedHeaders:\s*\[([^\]]*)\]/.exec(app);
  if (!m) return 'app.js sets no exposedHeaders at all, so no custom header survives a cross-origin response';
  const exposed = new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1].toLowerCase()));

  const hidden = [...set].filter((h) => !exposed.has(h));
  return hidden.length === 0
    || `set but not exposed: ${hidden.join(', ')} — the client reads null cross-origin and shows a wrong number rather than an error`;
});

check('the export writes its own audit row', () => {
  const body = handlerBody(AUDIT_MODULE, 'exportCsv');
  if (body === null) return 'the exportCsv handler is missing';
  if (!/audit\.record\(req,/.test(body)) return 'an export leaves the system unrecorded';
  if (!/action: 'audit\.export'/.test(body)) return 'the export row does not carry the audit.export action';
  // The row has to say what left, not merely that something did.
  return /describeFilter\(req\.query\)/.test(body)
    || 'the export row does not record the filter, so nobody can tell afterwards what was taken';
});

check('export is gated on a permission the viewer does not automatically have', () => {
  const view = /requirePermissions\(PERMISSIONS\.AUDIT_VIEW\)/.test(AUDIT_MODULE);
  const exp = /requirePermissions\(PERMISSIONS\.AUDIT_EXPORT\)/.test(AUDIT_MODULE);
  if (!view || !exp) return `AUDIT_VIEW gate ${view ? 'present' : 'MISSING'}, AUDIT_EXPORT gate ${exp ? 'present' : 'MISSING'}`;
  const route = /router\.get\('\/export',\s*canExport\b/.test(AUDIT_MODULE);
  if (!route) return 'the /export route is not behind the export gate';
  // Non-vacuity: the two gates must be different middleware, or the check above
  // passes with both routes on the same permission.
  return !/const canExport = canAudit/.test(AUDIT_MODULE)
    || 'canExport is an alias of canAudit; reading and taking a copy are gated identically';
});

check('the status filter reaches the server', () => {
  // The filter the UI offered and the server ignored. It is shared by all three
  // schemas through filterFields, so assert it is in the shared object.
  const m = /const filterFields = \{([\s\S]*?)\n\};/.exec(AUDIT_MODULE);
  if (!m) return 'filterFields object not found';
  const fields = [...m[1].matchAll(/^\s{2}(\w+):/gm)].map((x) => x[1]);
  const required = ['search', 'module', 'action', 'severity', 'status', 'actorId', 'from', 'to'];
  const missing = required.filter((f) => !fields.includes(f));
  return missing.length === 0 || `filterFields is missing: ${missing.join(', ')}`;
});

check('the export row describes every filter the export accepts', () => {
  /*
   * Rule 9. `describeFilter` writes the human sentence into the audit row that
   * says what was taken. If a filter is added to `filterFields` and not to
   * `describeFilter`, the export silently records "with no filter" for a
   * narrowed export — so the vocabulary is enumerated from filterFields, its
   * own source, rather than listed here.
   */
  const m = /const filterFields = \{([\s\S]*?)\n\};/.exec(AUDIT_MODULE);
  if (!m) return 'filterFields object not found';
  const fields = [...m[1].matchAll(/^\s{2}(\w+):/gm)].map((x) => x[1]);
  if (fields.length < 5) return `parsed only ${fields.length} filter field(s); the comparison would be vacuous`;

  const csv = stripComments(read('src/modules/audit/auditCsv.js'));
  const start = csv.indexOf('export function describeFilter');
  if (start === -1) return 'describeFilter not found';
  const body = csv.slice(start, csv.indexOf('\n}', start));
  const described = [...body.matchAll(/query\.(\w+)/g)].map((x) => x[1]);
  const missing = fields.filter((f) => !described.includes(f));
  return missing.length === 0
    || `describeFilter ignores ${missing.join(', ')}; a narrowed export would be recorded as unfiltered`;
});

check('a bare `to` date includes that whole day', () => {
  // '2026-09-12' parses as midnight UTC, so $lte against it drops everything
  // that happened on the 12th — a range that silently omits its own last day.
  return /T23:59:59\.999Z/.test(AUDIT_MODULE)
    || 'a date-only `to` bound excludes the last day of the range';
});

check('filter options are read from the collection, not from source', () => {
  const body = handlerBody(AUDIT_MODULE, 'filters');
  if (body === null) return 'filters handler not found';
  const distincts = [...body.matchAll(/AuditLog\.distinct\('(\w+)'\)/g)].map((m) => m[1]);
  const required = ['module', 'action'];
  const missing = required.filter((f) => !distincts.includes(f));
  // `leave.decide` builds its action as `leave.${action.toLowerCase()}`, so
  // leave.approve and leave.reject appear in no static scan of the source.
  return missing.length === 0
    || `${missing.join(', ')} options are not read with distinct(); dynamically-built actions would be missing from the filter`;
});

check('the charts use the validated palette, not inline colours', () => {
  const charts = readIfPresent(`${FE}/src/features/audit-logs/AuditCharts.tsx`);
  if (charts === null) return 'SKIP: frontend not present';
  const code = stripComments(charts);
  const inline = [...code.matchAll(/(?:fill|stroke|stopColor)=\{?["']#[0-9a-fA-F]{3,8}["']\}?/g)];
  if (inline.length) return `${inline.length} inline hex colour(s) bypass the validated palette: ${inline[0][0]}`;
  const theme = readIfPresent(`${FE}/src/features/audit-logs/auditChartTheme.ts`);
  if (theme === null) return 'auditChartTheme.ts is missing; the palette has no single definition';
  const used = ['SERIES_PRIMARY', 'SERIES_SECONDARY', 'SERIES_CRITICAL'].filter((n) => code.includes(n));
  return used.length >= 2
    || `only ${used.length} palette token(s) in use; the charts are not drawing from the theme`;
});

check('the status colour is not reused as a series colour', () => {
  const charts = readIfPresent(`${FE}/src/features/audit-logs/AuditCharts.tsx`);
  if (charts === null) return 'SKIP: frontend not present';
  const code = stripComments(charts);
  // SERIES_CRITICAL is the reserved status red. A chart that pairs it with
  // another series is using a status colour to mean "series 2".
  const blocks = code.split(/<(?:BarChart|AreaChart|LineChart)/).slice(1);
  const offenders = blocks.filter((b) => {
    const chunk = b.split(/<\/(?:BarChart|AreaChart|LineChart)>/)[0];
    return chunk.includes('SERIES_CRITICAL')
      && (chunk.includes('SERIES_PRIMARY') || chunk.includes('SERIES_SECONDARY'));
  });
  if (!blocks.length) return 'no chart blocks found to inspect';
  return offenders.length === 0
    || `${offenders.length} chart(s) use the reserved status red alongside a categorical series`;
});

check('the failed sign-in series are disjoint', () => {
  /*
   * The stacked bar's two segments must count DIFFERENT rows. A first version
   * counted `auth.login_failed` and `auth.account_locked` into `count` and
   * reported lockouts as a subset of it, so the stack's height was
   * failures + lockouts — every lockout counted twice, in a chart whose whole
   * job is to say how many sign-ins failed.
   *
   * Asserting "the words login_failed and lockout both appear" is not enough:
   * the $match names login_failed too, so a `count: { $sum: 1 }` that counts
   * both actions leaves that text in place. So read the two accumulators and
   * require each to be conditional on its own action.
   */
  const accumulators = new Map();
  for (const m of AUDIT_MODULE.matchAll(
    /(\w+):\s*\{\s*\$sum:\s*\{\s*\$cond:\s*\[\{\s*\$eq:\s*\['\$action',\s*'([^']+)'\]\s*\}/g
  )) {
    accumulators.set(m[1], m[2]);
  }
  const count = accumulators.get('count');
  const lockouts = accumulators.get('lockouts');
  if (!count || !lockouts) {
    const got = [...accumulators].map(([k, v]) => `${k}→${v}`).join(', ') || 'none';
    return `the two series are not both action-conditional sums (found: ${got}); a segment counting every matched row double-counts the other`;
  }
  return count !== lockouts
    || `both segments count '${count}', so the stack's height is not the number of failed sign-ins`;
});

check('the page drives table, cards and charts from one filter object', () => {
  if (PAGE === null) return 'SKIP: frontend not present';
  const code = stripComments(PAGE);
  const uses = [...code.matchAll(/activeFilters/g)].length;
  if (uses < 4) return `activeFilters appears ${uses} time(s); at least the memo, the list query, the stats query and the export need it`;
  return /getStats\(activeFilters\)/.test(code) && /getAuditLogs\(activeFilters\)/.test(code)
    || 'the cards and the table read different populations, so their numbers describe different things';
});


/* ================================================================== *
 * Phase 4 — retention policy
 *
 * The claim under test is narrow and absolute: THE POLICY IS RECORDED AND
 * NOTHING IS DELETED. Most of these checks exist to make the second half stay
 * true as someone later builds the first half out.
 * ================================================================== */
console.log('\nRetention policy');

const RETENTION = stripComments(read('src/modules/audit/retention.js'));
const SETTINGS_MODULE = stripComments(read('src/modules/settings/settings.module.js'));
const SETTINGS_MODEL = stripComments(read('src/models/settings.model.js'));
const AUDIT_MODEL = stripComments(read('src/models/auditLog.model.js'));

check('every audit module belongs to exactly one retention category', () => {
  /*
   * Rule 9. The categories decide what a period applies to, so a module missing
   * from the table would be governed by no policy, and a module in two
   * categories would be governed by whichever the reduce happened to write
   * last. Both sets are enumerated from their own source.
   */
  const inPages = Object.keys(AUDIT_MODULE_PAGES);
  const claimed = claimedModules();
  if (!inPages.length || !claimed.length) return 'one of the two vocabularies came back empty';

  const uncovered = inPages.filter((m) => !claimed.includes(m));
  const phantom = claimed.filter((m) => !inPages.includes(m));

  // Duplicates: count occurrences across the category module lists themselves.
  const occurrences = Object.values(RETENTION_CATEGORIES).flatMap((c) => c.modules);
  const duplicated = occurrences.filter((m, i) => occurrences.indexOf(m) !== i);

  const problems = [];
  if (uncovered.length) problems.push(`governed by no category: ${uncovered.join(', ')}`);
  if (phantom.length) problems.push(`category names a module that does not exist: ${phantom.join(', ')}`);
  if (duplicated.length) problems.push(`in more than one category: ${[...new Set(duplicated)].join(', ')}`);
  return problems.length === 0 || problems.join('; ');
});

check('an unrecognised module is reported, never folded into a category', () => {
  // The dangerous direction: a renamed module silently inheriting a 90-day
  // period chosen for something else, with the rows simply gone afterwards.
  if (categoryForModule('SomeModuleThatDoesNotExist') !== UNCATEGORISED) {
    return 'an unknown module resolves to a real category';
  }
  if (categoryForModule(undefined) !== UNCATEGORISED) return 'a missing module resolves to a real category';
  // Non-vacuity: a real module must still resolve.
  return categoryForModule('Payroll') === 'payroll'
    || `a known module resolves to ${categoryForModule('Payroll')}`;
});

check('a shipped retention default carries its attribution, on both sides', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────
   * THIS CHECK USED TO ASSERT THE OPPOSITE, AND CATCHING THE REVERSAL IS WHY
   * IT EXISTED.
   *
   * It read "the retention period has no default on either side", because for
   * as long as no person had recorded a policy, a number in the defaults file
   * would have been a policy nobody chose. On 2026-09-25 the operator recorded
   * one — period 2,920 days, archive RETAIN_INDEFINITELY, and per-category
   * floors — and this guard failed, which is exactly the service a guard owes
   * a recorded decision when it is reversed.
   *
   * The invariant it enforces now is the one that actually protects the
   * reasoning: a shipped floor must say WHO determined it. The danger was never
   * the number; it was a number that reads as law because nothing beside it
   * says otherwise.
   *
   * The archive policy is additionally required to be non-destructive. Shipping
   * a default that would remove rows — if a purge existed — is a different act
   * from shipping one that keeps them, and only the second is something a
   * defaults file may do on an installation nobody has configured.
   * ───────────────────────────────────────────────────────────────────────
   */
  const be = DEFAULT_SETTINGS_RETENTION;
  if (!be) return 'auditRetention is missing from the backend defaults';
  const problems = [];

  const overrides = be.categoryOverrides ?? [];
  for (const o of overrides) {
    if (Number(o.statutoryFloorDays) > 0 && !String(o.floorSource ?? '').trim()) {
      problems.push(`"${o.category}" ships a floor of ${o.statutoryFloorDays} days with no floorSource`);
    }
  }

  const DESTRUCTIVE = ['ARCHIVE_THEN_DELETE', 'DELETE_AFTER_PERIOD'];
  if (DESTRUCTIVE.includes(String(be.archivePolicy))) {
    problems.push(`the default archive policy is "${be.archivePolicy}", which would remove rows`);
  }
  if (Number(be.retentionPeriodDays) > 0 && !String(be.policyConfirmedBy ?? '').trim()) {
    problems.push('a retention period is shipped with no policyConfirmedBy');
  }

  /* Every category in the catalogue is named. "Everything else" is not a
   * category, and one added later must not inherit a figure chosen before it
   * existed — a first draft of these defaults missed two. */
  const named = new Set(overrides.map((o) => o.category));
  const unnamed = RETENTION_CATEGORY_KEYS.filter((k) => !named.has(k));
  if (unnamed.length) problems.push(`no override names ${unnamed.join(', ')}`);

  const fe = readIfPresent(`${FE}/src/config/settingsDefaults.ts`);
  if (fe !== null) {
    const m = /auditRetention:\s*\{([\s\S]*?)\n {2}\},/.exec(fe);
    if (!m) problems.push('auditRetention is missing from the frontend defaults');
    else {
      const period = /retentionPeriodDays:\s*(\d+)/.exec(m[1]);
      const policy = /archivePolicy:\s*'([^']*)'/.exec(m[1]);
      if (!period || Number(period[1]) !== Number(be.retentionPeriodDays)) {
        problems.push(`frontend period ${period ? period[1] : 'absent'} != backend ${be.retentionPeriodDays}`);
      }
      if (!policy || policy[1] !== String(be.archivePolicy)) {
        problems.push(`frontend policy "${policy ? policy[1] : 'absent'}" != backend "${be.archivePolicy}"`);
      }
    }
  }
  return problems.length === 0
    || `${problems.join('; ')} — a floor with no source becomes law to whoever reads it next`;
});

check('REVERSE TEST: a floor with no source is caught', () => {
  const be = DEFAULT_SETTINGS_RETENTION;
  const mutated = (be?.categoryOverrides ?? []).map((o, i) => (i === 0 ? { ...o, floorSource: '' } : o));
  const offenders = mutated.filter((o) => Number(o.statutoryFloorDays) > 0 && !String(o.floorSource ?? '').trim());
  return offenders.length === 1
    ? true
    : `stripping one floorSource produced ${offenders.length} offender(s) — the reader is wrong`;
});

check('a statutory floor is attributed, never presented as law by the software', () => {
  /*
   * The original form of this check forbade a floor in the defaults entirely.
   * That was the right rule while no person had recorded one. What it was
   * really protecting is that this SOFTWARE never asserts a legal minimum on
   * its own authority — and that survives the operator recording one, as long
   * as the attribution travels with the number.
   *
   * So: a floor may exist, it must name its source, and the source must not
   * claim to be statute. The refusal text must still say a floor is a legal
   * determination rather than a missing default.
   */
  const be = DEFAULT_SETTINGS_RETENTION;
  const shipped = (be?.categoryOverrides ?? []).filter((o) => Number(o.statutoryFloorDays) > 0);

  for (const o of shipped) {
    const source = String(o.floorSource ?? '');
    if (!source.trim()) return `"${o.category}" ships a floor with no recorded source`;
    if (!/NOT a statutory citation|not a statutory/i.test(source)) {
      return `"${o.category}" records its floor source as "${source.slice(0, 80)}" without disclaiming `
        + 'that it is a statutory citation — the disclaimer is what stops the number reading as law';
    }
  }

  if (!/STATUTORY_FLOOR_REQUIRED/.test(RETENTION)) return 'nothing requires a statutory floor to be recorded';
  if (!/names nobody as having determined it/i.test(RETENTION)) {
    return 'the resolver does not refuse a floor that names nobody as having determined it';
  }
  return /legal determination/i.test(RETENTION)
    || 'the refusal does not say the floor is a legal determination rather than a missing default';
});

check('the purge gate cannot pass', () => {
  /*
   * The single most important check in Phase 4. The gate must refuse for EVERY
   * configuration, including a complete and internally consistent one, because
   * no purge exists and the model hooks refuse regardless. An implementer has
   * to delete PURGE_NOT_IMPLEMENTED, which is searchable and shows in a diff.
   */
  /*
   * `floorSource` is on every fixture because the resolver refuses an
   * unattributed floor — a fixture without it would make these policies
   * incomplete for a reason that has nothing to do with what they test.
   */
  const SRC = 'Fixture — recorded by the suite, NOT a statutory citation.';
  const floors = [
    { category: 'payroll', statutoryFloorDays: 2920, floorSource: SRC },
    { category: 'peopleData', statutoryFloorDays: 1095, floorSource: SRC },
    { category: 'workTime', statutoryFloorDays: 1095, floorSource: SRC },
  ];
  /*
   * The last two are FULLY VALID policies with no outstanding reason of their
   * own. Without them this check passed for the wrong reason: every earlier
   * fixture left a floor violation behind (a 2,555-day org period under a
   * 2,920-day payroll floor), so the refusal list was never empty and removing
   * the unconditional reason would not have been noticed.
   */
  const complete = [
    { category: 'payroll', statutoryFloorDays: 2920, retentionPeriodDays: 2920, floorSource: FIXTURE_FLOOR_SOURCE },
    { category: 'peopleData', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
    { category: 'workTime', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
  ];
  const configurations = [
    {},
    { retentionPeriodDays: 365 },
    { retentionPeriodDays: 2555, archivePolicy: 'RETAIN_INDEFINITELY', categoryOverrides: floors },
    { retentionPeriodDays: 2555, archivePolicy: 'ARCHIVE_THEN_DELETE', archiveDestination: 's3://x', categoryOverrides: floors },
    { retentionPeriodDays: 2555, archivePolicy: 'RETAIN_INDEFINITELY', categoryOverrides: complete },
    { retentionPeriodDays: 2555, archivePolicy: 'DELETE_AFTER_PERIOD', categoryOverrides: complete },
  ];
  const passed = [];
  for (const config of configurations) {
    try {
      assertPurgeAllowed(config);
      passed.push(JSON.stringify(config));
    } catch (err) {
      if (!(err instanceof RetentionRefusal)) return `threw ${err.name} rather than a RetentionRefusal`;
      if (!err.reasons.length) return 'refused with no reasons, so nobody can tell what to settle';
    }
  }
  return passed.length === 0
    || `the gate ALLOWED a purge for: ${passed.join(' | ')}`;
});

check('a retain-forever policy refuses for its OWN reason, not only the blanket one', () => {
  /*
   * Defence in depth, and it has to be tested as its own layer.
   *
   * `PURGE_NOT_IMPLEMENTED` is appended to every refusal, so the gate throws
   * whatever else is true — which means "the gate refuses" cannot detect
   * whether the non-destructive branch still works. A mutation that removed it
   * was caught by nothing. It matters because the blanket reason is the line an
   * implementer will delete first: the day it goes, a policy whose entire
   * content is "keep everything" must still refuse on its own terms.
   */
  const complete = [
    { category: 'payroll', statutoryFloorDays: 2920, retentionPeriodDays: 2920, floorSource: FIXTURE_FLOOR_SOURCE },
    { category: 'peopleData', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
    { category: 'workTime', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
  ];
  try {
    assertPurgeAllowed({ retentionPeriodDays: 2555, archivePolicy: 'RETAIN_INDEFINITELY', categoryOverrides: complete });
    return 'the gate allowed a purge under a retain-indefinitely policy';
  } catch (err) {
    if (!(err instanceof RetentionRefusal)) return `threw ${err.name}`;
    const own = err.reasons.filter((r) => !/PURGE_NOT_IMPLEMENTED/.test(r));
    if (!own.length) {
      return 'the only reason given is the blanket one; remove it and a keep-everything policy would permit deletion';
    }
    return own.some((r) => /does not ask for any row to be removed/.test(r))
      || `no reason names the non-destructive policy; reasons were: ${own.join(' | ')}`;
  }
});

check('a complete policy is still recognised as complete', () => {
  // Non-vacuity for the check above. If resolveRetentionPolicy could never
  // report a complete policy, "the gate always refuses" would be meaningless.
  const complete = {
    retentionPeriodDays: 2555,
    archivePolicy: 'DELETE_AFTER_PERIOD',
    categoryOverrides: [
      { category: 'payroll', statutoryFloorDays: 2920, retentionPeriodDays: 2920, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'peopleData', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'workTime', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
    ],
  };
  const policy = resolveRetentionPolicy(complete);
  return policy.configured
    || `a fully-specified policy still reports reasons: ${policy.reasons.join('; ')}`;
});

check('a period below a recorded statutory floor is clamped UP and reported', () => {
  /*
   * The save path is guarded by a zod refinement. This is the compute path,
   * which a settings document can reach by import, by a direct edit in Atlas,
   * or from a build that predates the floor. The first draft computed the
   * removal set from the SHORTER number.
   */
  /*
   * Every floor-required category carries a floor, so the ONLY possible reason
   * is the violation itself. The first version of this check left two floors
   * unset and then matched /statutory minimum/i — which also matches the
   * "no statutory minimum is recorded" reason, so it passed on a different
   * reason than the one it was written for, and a mutation that deleted the
   * violation reason went unnoticed.
   */
  const policy = resolveRetentionPolicy({
    retentionPeriodDays: 365,
    archivePolicy: 'DELETE_AFTER_PERIOD',
    categoryOverrides: [
      { category: 'payroll', statutoryFloorDays: 2920, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'peopleData', statutoryFloorDays: 90, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'workTime', statutoryFloorDays: 90, floorSource: FIXTURE_FLOOR_SOURCE },
    ],
  });
  if (policy.byCategory.payroll.retentionPeriodDays !== 2920) {
    return `the floor was not applied: effective period is ${policy.byCategory.payroll.retentionPeriodDays}`;
  }
  if (policy.byCategory.payroll.belowStatutoryFloor !== true) {
    return 'the clamped category is not flagged, so the screen cannot explain the difference';
  }
  if (policy.configured) return 'the contradiction was corrected silently rather than reported';
  // Matched on the phrase unique to the CLAMP, not to a missing floor.
  return policy.reasons.some((r) => /The minimum is being applied instead/.test(r))
    || `no reason explains the clamp; reasons were: ${policy.reasons.join(' | ')}`;
});

check('a legal hold suspends everything', () => {
  const held = resolveRetentionPolicy({
    retentionPeriodDays: 2555,
    archivePolicy: 'DELETE_AFTER_PERIOD',
    legalHoldActive: true,
    categoryOverrides: [
      { category: 'payroll', statutoryFloorDays: 2920, retentionPeriodDays: 2920, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'peopleData', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
      { category: 'workTime', statutoryFloorDays: 1095, floorSource: FIXTURE_FLOOR_SOURCE },
    ],
  });
  if (held.configured) return 'an active legal hold does not make the policy refuse';
  return held.reasons.some((r) => /legal hold/i.test(r)) || 'the refusal does not name the legal hold';
});

check('the row-level legal hold field is DECLARED on the schema', () => {
  /*
   * Not premature scaffolding — the specific bug this codebase has shipped four
   * times. Mongoose `strict: true` silently DROPS an undeclared path: the write
   * succeeds and the field is absent. If `legalHold` were added later alongside
   * the code that sets it, there is a window in which `legalHold: true` is
   * accepted and discarded, and a held row is indistinguishable from an
   * unheld one. For retention that particular silent drop is unrecoverable.
   */
  if (!/legalHold:\s*\{\s*type:\s*Boolean/.test(AUDIT_MODEL)) {
    return 'legalHold is not a declared schema path; a future write of it would be silently dropped';
  }
  if (!/legalHoldReason:\s*\{\s*type:\s*String/.test(AUDIT_MODEL)) {
    return 'legalHoldReason is not declared, so a hold could be set with no recorded reason';
  }
  // And it must actually be read, or declaring it proves nothing.
  return /legalHold/.test(RETENTION) || /legalHold/.test(AUDIT_MODULE)
    || 'the field is declared but nothing reads it, so a hold would have no effect';
});

check('held rows are excluded from every would-be-removed figure', () => {
  const byModuleAge = [
    { _id: { module: 'Payroll', bucket: 'y3_7' }, count: 100, held: 30 },
  ];
  const report = summariseRetention({
    byModuleAge,
    heldCount: 30,
    auditRetention: {
      retentionPeriodDays: 365,
      archivePolicy: 'DELETE_AFTER_PERIOD',
      /* All three floor-required categories carry one, or the policy is
       * incomplete and nothing is computed — which would make the exclusion
       * below untested rather than verified. */
      categoryOverrides: [
        { category: 'payroll', retentionPeriodDays: 365, statutoryFloorDays: 30, floorSource: FIXTURE_FLOOR_SOURCE },
        { category: 'peopleData', statutoryFloorDays: 30, floorSource: FIXTURE_FLOOR_SOURCE },
        { category: 'workTime', statutoryFloorDays: 30, floorSource: FIXTURE_FLOOR_SOURCE },
      ],
    },
  });
  const payroll = report.categories.find((c) => c.category === 'payroll');
  if (!payroll) return 'the payroll category is missing from the report';
  // Non-vacuity: there must be something to remove before the exclusion means anything.
  if (payroll.wouldBeRemoved === null) return 'nothing was computed, so the exclusion is untested';
  return payroll.wouldBeRemoved === 70
    || `expected 100 rows minus 30 held = 70, got ${payroll.wouldBeRemoved}`;
});

check('"not determined" is never reported as zero', () => {
  const report = summariseRetention({
    byModuleAge: [{ _id: { module: 'Payroll', bucket: 'y3_7' }, count: 100, held: 0 }],
    auditRetention: {},
  });
  const payroll = report.categories.find((c) => c.category === 'payroll');
  if (payroll.wouldBeRemoved !== null) {
    return `an unset policy reported wouldBeRemoved=${payroll.wouldBeRemoved}; 0 reads as "nothing would be lost"`;
  }
  return payroll.notDeterminedBecause.length > 0
    || 'null is returned with no explanation of why it was not determined';
});

check('the report totals equal the sum of their parts', () => {
  const report = summariseRetention({
    byModuleAge: [
      { _id: { module: 'Payroll', bucket: 'y3_7' }, count: 100, held: 0 },
      { _id: { module: 'Authentication', bucket: 'd0_30' }, count: 250, held: 0 },
      { _id: { module: 'NotAThing', bucket: 'y1_3' }, count: 7, held: 0 },
    ],
    auditRetention: {},
  });
  const summed = report.categories.reduce((s, c) => s + c.rows, 0);
  if (report.totals.rows !== summed) return `total ${report.totals.rows} vs parts ${summed}`;
  if (report.totals.rows !== 357) return `expected 357 rows, got ${report.totals.rows}`;
  return report.totals.unrecognisedModules.includes('NotAThing')
    || 'an unrecognised module was counted but not named';
});

check('the affected-rows report is not a bare count', () => {
  const report = summariseRetention({
    byModuleAge: [{ _id: { module: 'Payroll', bucket: 'y3_7' }, count: 100, held: 0 }],
    monthly: [{ _id: '2026-01', count: 10 }, { _id: '2026-03', count: 30 }],
    auditRetention: {},
  });
  const missing = [];
  if (!Array.isArray(report.categories) || !report.categories.length) missing.push('rows by category');
  if (!report.categories[0] || !Object.keys(report.categories[0].ageDistribution ?? {}).length) missing.push('age distribution');
  if (!report.growth || !Array.isArray(report.growth.months) || !report.growth.months.length) missing.push('growth per month');
  return missing.length === 0 || `the report is missing: ${missing.join(', ')}`;
});

check('a month with no rows appears as a gap, not as absent', () => {
  // February is missing from the aggregation output entirely. A chart that
  // skipped it would draw January straight to March and hide a silent gap.
  const { growth } = summariseRetention({
    monthly: [{ _id: '2026-01', count: 10 }, { _id: '2026-03', count: 30 }],
    auditRetention: {},
  });
  const feb = growth.months.find((m) => m.month === '2026-02');
  if (!feb) return `February is absent; months are ${growth.months.map((m) => m.month).join(', ')}`;
  return feb.rows === 0 || `February reports ${feb.rows} rows`;
});

check('the growth average excludes the incomplete current month', () => {
  // A partial month read as a full one makes growth appear to halve on the
  // first of every month, and somebody reads that as the trail having stopped.
  const now = Date.UTC(2026, 8, 13);
  const monthly = [
    { _id: '2026-06', count: 300 }, { _id: '2026-07', count: 300 },
    { _id: '2026-08', count: 300 }, { _id: '2026-09', count: 10 },
  ];
  const growth = summariseGrowth(monthly, now);
  if (growth.completeMonthsUsed.includes('2026-09')) return 'the current, partial month is in the average';
  if (growth.averageRowsPerMonth !== 300) {
    return `expected 300 from the three complete months, got ${growth.averageRowsPerMonth}`;
  }
  if (growth.currentMonthPartial !== true) return 'the report does not say the current month is partial';
  // The partial month is still REPORTED, just not averaged — dropping it would
  // make the newest activity invisible.
  return growth.months.some((m) => m.month === '2026-09' && m.rows === 10)
    || 'the current month was excluded from the series as well as from the average';
});

check('the new settings section is wired through every layer', () => {
  /*
   * Adding a settings section used to be a FOUR-place change: the model, the
   * defaults, `sectionSchemas`, and a hand-written `allowed` array in the
   * service. The fourth was invisible until someone tried to save, and the
   * failure read as "auditRetention is not a valid settings section" in a build
   * where it plainly was. The array is now derived; this asserts all four agree.
   */
  const layers = {
    'settings model': /auditRetention:\s*\{/.test(SETTINGS_MODEL),
    'backend defaults': !!DEFAULT_SETTINGS_RETENTION,
    'section schema': /auditRetention:\s*z\.object\(/.test(SETTINGS_MODULE),
  };
  const missing = Object.entries(layers).filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length) return `auditRetention is missing from: ${missing.join(', ')}`;

  const service = stripComments(read('src/modules/settings/settings.service.js'));
  if (/const allowed = \[/.test(service)) {
    return 'the allowed-section list is hand-written again; a new section will be rejected by the save route';
  }
  return /const allowed = Object\.keys\(DEFAULT_SETTINGS\)/.test(service)
    || 'the allowed-section list is not derived from DEFAULT_SETTINGS';
});

check('a typo\'d category key cannot be saved', () => {
  // An override naming a category that does not exist would save cleanly, show
  // in the UI, and govern no rows at all.
  return /RETENTION_CATEGORY_KEYS\.includes\(o\.category\)/.test(SETTINGS_MODULE)
    || 'category keys are validated as "a string" rather than against the real category list';
});

check('the retention categories agree with the frontend validator', () => {
  const validator = readIfPresent(`${FE}/src/validation/settings.validator.ts`);
  if (validator === null) return 'SKIP: frontend not present';
  const m = /RETENTION_CATEGORY_KEYS = \[([\s\S]*?)\] as const/.exec(validator);
  if (!m) return 'RETENTION_CATEGORY_KEYS not found in the frontend validator';
  const fe = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  const be = [...RETENTION_CATEGORY_KEYS].sort();
  if (!fe.length) return 'the frontend list parsed empty; the comparison would be vacuous';
  return fe.join('|') === be.join('|')
    || `backend [${be.join(', ')}] vs frontend [${fe.join(', ')}]`;
});

check('nothing in the codebase deletes an audit row', () => {
  /*
   * The claim, asserted directly rather than inferred from "we did not write a
   * purge". Any deletion call against AuditLog anywhere is a failure, and the
   * model hooks refusing deleteMany is the backstop that makes it true even for
   * code this scan cannot see.
   */
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const code = stripComments(read(full));
        for (const m of code.matchAll(/AuditLog\.(deleteMany|deleteOne|findOneAndDelete|bulkWrite|remove)\s*\(/g)) {
          offenders.push(`${full}: AuditLog.${m[1]}()`);
        }
      }
    }
  };
  walk('src');
  if (offenders.length) return offenders.join('; ');
  // Non-vacuity: the immutability hooks must still cover deletion, or this
  // check would pass on a codebase with no protection at all.
  const deleteOps = IMMUTABLE_QUERY_OPS.filter((op) => /delete/i.test(op));
  return deleteOps.length >= 2
    || `only ${deleteOps.length} delete op(s) are hooked; a purge could be added without tripping anything`;
});

check('the export settings are enforced, not merely stored', () => {
  /*
   * Phase 4 found `general.auditLogLevel` one screen away: an enum, a form
   * control, validation on both sides, and NO consumer. It was removed rather
   * than wired, because "Minimal" would have been a supported way to reduce
   * coverage on an append-only trail designed so coverage cannot be reduced.
   * These two controls were added in the same phase, so both do what they say —
   * and a guard asserts it rather than a comment claiming it.
   */
  const body = handlerBody(AUDIT_MODULE, 'exportCsv');
  if (body === null) return 'the exportCsv handler is missing';
  const problems = [];
  if (!/exportRequiresReason/.test(body)) problems.push('exportRequiresReason is never read by the export');
  if (!/exportMaxRows/.test(body)) problems.push('exportMaxRows is never read by the export');
  if (!/ApiError\.unprocessable/.test(body)) problems.push('a missing reason does not refuse the export');
  return problems.length === 0 || problems.join('; ');
});

check('the inert audit-verbosity control has not come back', () => {
  /*
   * `general.auditLogLevel` was removed in Phase 4 — an enum with a form
   * control, validation on both sides, and no consumer, so none of its three
   * values changed what was recorded. It is guarded rather than merely deleted
   * because the obvious "fix" for the next person who notices the gap is to
   * re-add the field, and the reason it is gone is not that it was unused: a
   * "Minimal" setting is a supported way to drop rows from an append-only
   * compliance trail designed so that coverage cannot be reduced.
   *
   * The comments that explain the removal are stripped first — rule 6, which
   * this very phase tripped over inside the settings parity guard.
   */
  const files = [
    'src/models/settings.model.js',
    'src/modules/settings/settings.defaults.js',
    'src/modules/settings/settings.module.js',
  ];
  const offenders = files.filter((file) => /auditLogLevel/.test(stripComments(read(file))));
  const fe = [
    `${FE}/src/types/settings.ts`,
    `${FE}/src/config/settingsDefaults.ts`,
    `${FE}/src/validation/settings.validator.ts`,
    `${FE}/src/features/settings/tabs/GeneralConfigTab.tsx`,
  ];
  for (const file of fe) {
    const text = readIfPresent(file);
    if (text !== null && /auditLogLevel/.test(stripComments(text))) offenders.push(file);
  }
  if (offenders.length) {
    return `auditLogLevel is declared again in ${offenders.join(', ')} — if audit verbosity is wanted, `
      + 'it has to be a control something reads, and reducing coverage on an append-only trail is a decision, not a setting';
  }
  // Non-vacuity: the comment explaining the removal must still be findable, or
  // the next person re-adds it for the reason it was removed.
  return /auditLogLevel/.test(read('src/models/settings.model.js'))
    || 'the removal is undocumented in settings.model.js; nothing tells the next reader why the field is absent';
});

check('the export ceiling cannot exceed the system hard cap', () => {
  const body = handlerBody(AUDIT_MODULE, 'exportCsv');
  if (body === null) return 'the exportCsv handler is missing';
  // A configured 50,000,000 must not become the effective limit.
  return /Math\.min\(configuredMax, EXPORT_HARD_CAP\)/.test(body)
    || 'a configured maximum is not bounded by EXPORT_HARD_CAP';
});

check('the preview writes its own audit row and removes nothing', () => {
  const body = handlerBody(AUDIT_MODULE, 'retentionPreview');
  if (body === null) return 'the retentionPreview handler is missing';
  /*
   * Matched on CALLS, not on the word. `/remove/i` flagged the handler's own
   * message — "Nothing was removed." — which is the opposite of a defect, and a
   * guard that fails on an honest description is one somebody disables.
   */
  const removals = [...body.matchAll(/\.(deleteOne|deleteMany|findOneAndDelete|remove|bulkWrite)\s*\(|\$unset/g)];
  if (removals.length) return `the preview handler calls ${removals.map((m) => m[0]).join(', ')}`;
  if (!/action: 'audit\.retention_preview'/.test(body)) return 'the preview does not record that it was run';
  return /countDocuments\(\{ legalHold: true \}\)/.test(body)
    || 'the preview does not count held rows, so it cannot exclude them';
});

check('the preview route needs both settings and audit permissions', () => {
  const m = /const canManageRetention = requirePermissions\(([^)]*)\)/.exec(AUDIT_MODULE);
  if (!m) return 'the preview route has no dedicated permission gate';
  const required = [...m[1].matchAll(/PERMISSIONS\.(\w+)/g)].map((x) => x[1]);
  if (!required.includes('SETTINGS_MANAGE') || !required.includes('AUDIT_VIEW')) {
    return `gated on ${required.join(', ')}; the preview reads the trail from the settings screen and needs both`;
  }
  return /router\.get\('\/retention-preview',\s*canManageRetention\b/.test(AUDIT_MODULE)
    || 'the route does not use that gate';
});

check('one timezone constant drives both the day and month buckets', () => {
  // A daily series and a monthly total that disagree about when a day starts
  // report different numbers for the same rows on the 1st.
  const literals = [...AUDIT_MODULE.matchAll(/timezone: '([^']+)'/g)].map((m) => m[1]);
  if (literals.length) return `${literals.length} inline timezone literal(s): ${[...new Set(literals)].join(', ')}`;
  // The app zone (utils/dates.js), which the trend window's day keys also use.
  return /timezone: IST/.test(AUDIT_MODULE) && /const IST = APP_TIME_ZONE;/.test(AUDIT_MODULE)
    || 'the buckets do not share one timezone constant';
});

check('the age buckets leave no gap and no overlap', () => {
  /*
   * A row falling between two buckets vanishes from the distribution, and the
   * category total then disagrees with the sum of its buckets — in the report
   * that decides what gets deleted.
   */
  if (AGE_BUCKETS.length < 3) return `only ${AGE_BUCKETS.length} bucket(s) defined`;
  if (AGE_BUCKETS[0].minDays !== 0) return `the first bucket starts at ${AGE_BUCKETS[0].minDays}, not 0`;
  if (AGE_BUCKETS[AGE_BUCKETS.length - 1].maxDays !== null) return 'the last bucket is bounded, so the oldest rows fall outside every bucket';
  for (let i = 1; i < AGE_BUCKETS.length; i += 1) {
    const prev = AGE_BUCKETS[i - 1];
    const next = AGE_BUCKETS[i];
    if (prev.maxDays === null) return `bucket ${prev.id} is unbounded but is not last`;
    if (next.minDays !== prev.maxDays + 1) {
      return `gap or overlap between ${prev.id} (…${prev.maxDays}) and ${next.id} (${next.minDays}…)`;
    }
  }
  return true;
});

/* ================================================================== *
 * Summary
 * ================================================================== */
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
