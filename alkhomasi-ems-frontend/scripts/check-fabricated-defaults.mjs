/**
 * Guard against fabricated defaults returning.
 *
 * This pattern has now been found three separate times, each by accident rather
 * than by looking: `createDepartment` inventing a budget and OKRs,
 * `overtimeRateMultiplier || 1.5` pricing overtime at a rate nobody set, and
 * `createEmployee`/`bulkImport` inventing a salary and a named manager. A
 * fourth discovery by accident is a matter of time, so the literals themselves
 * are asserted absent.
 *
 * Grep-based on purpose. A type-level rule cannot express "this string is a
 * guess about a specific person", and the failure mode being prevented is
 * someone reaching for `|| 'something plausible'` under deadline — which a
 * textual check catches regardless of how it is written.
 *
 * Run as part of `npm test`.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src');

/**
 * Rules, in two tiers.
 *
 * Precision matters more than coverage here. A guard that fires on
 * `alt={name || 'User'}` will be silenced rather than heeded, and then it
 * protects nothing — so ambiguous words are only flagged where they are being
 * ASSIGNED TO A FIELD that identifies a person, an amount or a place.
 *
 * Read-side display defaults are deliberately out of scope; they are a separate
 * question from writing an invented value into a record.
 */

/** Tier 1: unambiguous. These are never legitimate anywhere in src/. */
const FORBIDDEN_ANYWHERE = [
  "'Sophia Chen'",                 // a real person credited with others' work
  "'VP of Engineering'",
  "'emp-001'", "'dept-001'",       // phantom ids matching no record
  "'EMP-000'", "'EMP-001'",
  // 'Emergency Contact' is only a fabrication when it is the NAME of a
  // contact. As a tab label or heading it is correct English, so it is checked
  // as an identity-field assignment below rather than flagged anywhere.
  "'Contact Person'",
  "'Project Crunch'", "'Biometric scanner failure'",
  "'Quarterly performance reward'", "'Strong contributor.'",
  "'Great leadership during Q2 launch!'",
  "'Exceptional Q2 deliverables and team mentorship.'",
  "'Headquarters (Main Entrance)'", "'Company HQ'",
  "'System Notification'", "'Untitled Certificate'",
  "'Mid-Year Review 2026'",
  'images.unsplash.com',           // stock photos standing in for colleagues
];

/**
 * Tier 2: words that are legitimate in general but not as the value of these
 * fields. `'Employee'` is a role; `lastName: 'Employee'` is a fabricated person.
 */
const IDENTITY_FIELDS = [
  'firstName', 'lastName', 'fullName', 'employeeName', 'managerName', 'name',
  'leadMentor', 'signeeTitle',
  'reviewerName', 'authorName', 'approverName', 'userName', 'employeeCode',
  'employeeId', 'departmentId', 'userId', 'issuedByName', 'createdBy',
];
const IDENTITY_PLACEHOLDERS = [
  "'New'", "'Employee'", "'Imported'", "'Staff'", "'User'", "'Manager'",
  "'sys'", "'General'", "'Emergency Contact'", "'Sophia Chen'", "'VP of Engineering'",
];

/** Money and dates, flagged only in fallback position on a written field. */
const VALUE_FIELDS = [
  'baseSalary', 'annualCTC', 'monthlyBaseSalary', 'amount', 'rating', 'hours',
  'hra', 'transportAllowance', 'medicalAllowance', 'specialAllowance', 'dearnessAllowance',
  'providentFundPercent', 'healthInsuranceMonthly', 'taxBracketPercentage',
  'rateMultiplier', 'overtimeRateMultiplier', 'payrollCycle', 'effectiveDate',
  'targetDate', 'employeeHireDate', 'joinDate', 'ipAddress',
  'requestedCheckIn', 'requestedCheckOut', 'annualBudget', 'spentBudget',
  /*
   * Fields whose absence must reach the server.
   *
   * The backend rejects an import row missing any of these — but that guard is
   * only reachable if the client stops filling the gap first. A fallback here
   * makes a server-side control unreachable, which no API-level test can
   * detect: the request arrives complete, so the server has nothing to refuse.
   */
  'designation', 'firstName', 'lastName', 'employeeId', 'leaveType',
  'cycleName', 'reviewerName', 'authorName', 'newDesignation',
];

/*
 * `message`, `title`, `category`, `reason`, `startDate` and `email` are
 * deliberately NOT listed. Each is legitimately defaulted on the read side —
 * `err.message || 'Failed to save…'` on a caught error is correct handling, not
 * an invented record. Listing them produced 20 false positives, and a guard
 * that cries wolf gets silenced, which is worse than not having it. They are
 * covered instead by the assertRequired guards in the services themselves.
 */

/** Files that legitimately contain these strings. */
function isExempt(path) {
  return (
    path.includes('/validation/assertRequired') ||
    path.endsWith('check-fabricated-defaults.mjs') ||
    // The component gallery. Static sample data is the point of the page, and
    // nothing there is written to a record.
    path.includes('/design-system/')
  );
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue;
      walk(full, files);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Strips comments before scanning.
 *
 * Several of these literals now appear ONLY in comments explaining what was
 * removed and why. Flagging those would force the explanation to be deleted to
 * keep the check green, which would lose the reason the code looks as it does.
 */
function stripComments(source) {
  return source
    // Block comments are replaced by the same number of newlines, so every
    // subsequent line keeps its original number. Deleting them outright shifted
    // the reported line and pointed at unrelated code.
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ''))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const violations = [];

/** True when the line assigns or falls back to `literal` for one of `fields`. */
function assignsTo(line, fields, literal) {
  return fields.some((field) => {
    const direct = new RegExp(`\\b${field}\\s*:\\s*${escapeRegExp(literal)}`);
    const fallback = new RegExp(`\\b${field}\\s*:[^,;]*?(\\|\\||\\?\\?)\\s*${escapeRegExp(literal)}`);
    return direct.test(line) || fallback.test(line);
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

for (const file of walk(SRC)) {
  if (isExempt(file)) continue;

  const code = stripComments(readFileSync(file, 'utf8'));

  code.split('\n').forEach((line, i) => {
    const record = (found) =>
      violations.push({ file: relative(ROOT, file), line: i + 1, found, text: line.trim().slice(0, 100) });

    for (const literal of FORBIDDEN_ANYWHERE) {
      if (line.includes(literal)) record(literal);
    }

    for (const placeholder of IDENTITY_PLACEHOLDERS) {
      if (assignsTo(line, IDENTITY_FIELDS, placeholder)) record(`${placeholder} assigned to an identity field`);
    }

    // Any literal number or quoted string as a fallback on a value-bearing
    // field. The specific value does not matter — inventing one at all does.
    // A line that is itself a required-field assertion is the remedy, not the
    // defect. Likewise `parseFloat(...) || 0` style parsing guards.
    if (/assertRequired\(/.test(line)) return;

    for (const field of VALUE_FIELDS) {
      const pattern = new RegExp(`\\b${field}\\s*:[^,;]*?(\\|\\||\\?\\?)\\s*('[^']+'|[0-9][0-9_.]*)`);
      const match = pattern.exec(line);
      if (match) record(`fallback ${match[1]} ${match[2]} on "${field}"`);
    }
  });
}

/*
 * Service methods that claim success without making a request.
 *
 * `generatePayrollCycle` checked a permission, issued no request, and returned
 * `{ success: true, generatedCount: 12 }` — so the Run Payroll Cycle button
 * reported success for work that never happened. Nothing in the type system or
 * the linter objects to a stub; it looks exactly like a working method.
 *
 * Flags any service method returning a `success: true` literal without calling
 * a repository or the API client anywhere in its body.
 */
const stubViolations = [];
for (const file of walk(join(ROOT, 'src', 'services'))) {
  if (isExempt(file)) continue;
  const code = stripComments(readFileSync(file, 'utf8'));
  const methodPattern = /\n  (?:async )?(\w+)\s*\([^)]*\)[^{]*\{([\s\S]*?)\n  \}/g;
  let match;
  while ((match = methodPattern.exec(code)) !== null) {
    const [, name, body] = match;
    /*
     * Any hardcoded result, not just `success: true`.
     *
     * The first version looked only for that literal, and a reverse-test showed
     * it missing the actual defect: `generatePayrollCycle` returned
     * `{ generatedCount: 12 }` — a fabricated COUNT, no success flag in sight.
     * The class is "returns a made-up result without doing the work", so the
     * check is for a returned object literal carrying a hardcoded value.
     */
    const returnsLiteralResult =
      /return\s*\{[^}]*\b(success:\s*true|\w+:\s*\d+)/.test(body);
    if (!returnsLiteralResult) continue;
    /*
     * Any outward call counts: a repository, the API client, another service,
     * or an awaited module-level helper. The first version of this check looked
     * only for repository and apiClient calls, so two genuinely-fixed methods
     * that delegate to a helper stayed flagged — a guard that cannot be
     * satisfied by correct code gets disabled rather than heeded.
     */
    const callsOut = /(Repo|Repository)\.\w+\(|apiClient\.|this\.\w*[Ss]ervice\.|await\s+\w+\(|await this\.\w+\./.test(body);
    if (!callsOut) {
      stubViolations.push({ file: relative(ROOT, file), method: name });
    }
  }
}

if (stubViolations.length) {
  console.log('\n=== Stubbed service methods ===\n');
  console.log(`  FAIL  ${stubViolations.length} method(s) report success without making a request:\n`);
  stubViolations.forEach((v) => console.log(`    ${v.file}  ->  ${v.method}()`));
  console.log('\n  A method that returns success for work it never performed is worse than\n  one that throws: the caller shows a confirmation for nothing.\n');
  process.exit(1);
}

console.log('\n=== Fabricated-default guard ===\n');

if (violations.length === 0) {
  console.log(`  PASS  No forbidden literal appears as a fallback or assignment`);
  console.log(`        (${FORBIDDEN_ANYWHERE.length} literals, ${IDENTITY_FIELDS.length} identity fields, ${VALUE_FIELDS.length} value fields)\n`);
  process.exit(0);
}

console.log(`  FAIL  ${violations.length} fabricated default(s) found:\n`);
violations.forEach((v) => {
  console.log(`    ${v.file}:${v.line}`);
  console.log(`      found ${v.found} in:  ${v.text}`);
});
console.log(
  '\n  A missing value is refused, or stored empty when it merely describes the\n' +
  '  record. It is never invented. See services/validation/assertRequired.ts.\n'
);
process.exit(1);
