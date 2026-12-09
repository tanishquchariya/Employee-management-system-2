/**
 * A screen must not state something it failed to find out.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * Two defects, one shape — a control or a panel making a claim about DATA that
 * it never successfully read.
 *
 *   E. Thirteen of nineteen feature pages never looked at `isError`. Every
 *      query defaults to `[]`, so a failed fetch rendered an empty list under
 *      the page's own heading: "No payroll records", "No Audit Records / No
 *      report audit events recorded.", "No departments are visible to this
 *      account." Each is an assertion about the world, produced by a request
 *      that never completed. The audit one is the worst: a screen whose entire
 *      purpose is to be believed about what happened, saying nothing happened.
 *
 *   F. The employee directory declared seven columns sortable and handed the
 *      table ONE server page, so a header click reordered ten rows and looked
 *      like it had sorted a directory of forty-five. Export CSV wrote the same
 *      ten rows under a message that named the right number and read as
 *      complete.
 *
 * WHAT IT CANNOT DO. It reads for the PRESENCE of a failure path, not for
 * whether the message is well worded. A page that destructures `isError` and
 * renders it nowhere would pass the first check and fail the second; a page
 * that renders it somewhere useless passes both.
 *
 *     npm test -- verify-frontend-honesty
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

const FE_ROOT = FRONTEND_SRC;
const read = (f) => fs.readFileSync(path.join(FE_ROOT, f), 'utf8');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(path.join(FE_ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel, acc);
    else if (/\.tsx$/.test(e.name)) acc.push(rel);
  }
  return acc;
}

/**
 * Every surface that FETCHES — a page, a tab or a drawer that calls useQuery.
 *
 * Derived from the tree rather than listed here, so a page added later is
 * covered without anyone remembering. That is the `ROLE_WRITE_OPS` lesson.
 */
const FETCHERS = walk('features')
  .map((rel) => ({ rel, src: strip(read(rel)) }))
  .filter((f) => /useQuery\s*\(/.test(f.src))
  /* The component gallery and the auth console are behind
   * envConfig.showDemoCredentials, which production builds force false. */
  .filter((f) => !/design-system|AuthHubPage/.test(f.rel));

console.log('\nE. A failed fetch never reads as empty data');

check('the frontend tree was scanned and fetchers were found', () => {
  if (FETCHERS.length < 15) return `only ${FETCHERS.length} fetching surface(s) found; every check below would be vacuous`;
  return true;
});

check('every fetching surface has a failure path', () => {
  /*
   * `isError` destructured, or a shared failure component rendered. Either is
   * evidence the surface can say "this did not load"; neither proves the
   * wording is good, which is the documented limit of this suite.
   */
  const silent = FETCHERS
    .filter((f) => !/isError/.test(f.src) && !/DataLoadError/.test(f.src) && !/StateView/.test(f.src))
    .map((f) => f.rel);
  return silent.length === 0
    || `${silent.join(', ')} — a failed fetch there renders as an empty result`;
});

check('a surface that reads isError also renders something with it', () => {
  const dead = FETCHERS
    .filter((f) => /isError:\s*(\w+)/.test(f.src))
    .filter((f) => {
      const names = [...f.src.matchAll(/isError:\s*(\w+)/g)].map((m) => m[1]);
      /* Each alias must appear again somewhere other than its own declaration. */
      return names.some((n) => (f.src.match(new RegExp(`\\b${n}\\b`, 'g')) ?? []).length < 2);
    })
    .map((f) => f.rel);
  return dead.length === 0 || `${dead.join(', ')} — isError is captured and never used`;
});

check('the audit surface does not claim "no events" on a failed fetch', () => {
  /* Named, because it is the one place where an empty state is a statement
   * about what people did rather than about what the data holds. */
  const src = strip(read('features/reports/ReportAuditLogTab.tsx'));
  if (!/isError/.test(src)) return 'ReportAuditLogTab still has no failure path';
  const empty = src.slice(src.indexOf('emptyState'), src.indexOf('emptyState') + 400);
  return /auditFailed|isError/.test(empty)
    || 'the empty state is unconditional, so a failed fetch still reads "No Audit Records"';
});

check('the shared failure notice says the result is incomplete', () => {
  const src = read('components/common/StateView.tsx');
  if (!/export const DataLoadError/.test(src)) return 'DataLoadError does not exist';
  return /not an empty result|incomplete/i.test(src)
    || 'the notice does not distinguish a failure from an empty result, which is its whole purpose';
});

console.log('\nF. A control does what its label says');

check('the directory sort setters are live', () => {
  const src = strip(read('features/employees/EmployeeListPage.tsx'));
  if (/_setSortBy|_setSortOrder/.test(src)) return 'the sort setters are still underscore-prefixed and unused';
  const used = /setSortBy\s*\(/.test(src) && /setSortOrder\s*\(/.test(src);
  return used || 'the sort setters exist but are never called, so the server is always asked for one order';
});

check('the directory hands sorting to the server, not to the page it was given', () => {
  const src = strip(read('features/employees/EmployeeListPage.tsx'));
  if (!/paginated=\{false\}/.test(src)) return true; // the table holds everything; internal sorting is honest
  if (!/onSortChange=/.test(src)) return 'the table sorts internally over one server page while declaring columns sortable';
  return /searchable=\{false\}/.test(src)
    || 'the table\'s own search is still enabled over a single page, beside a search box that queries the server';
});

check('a controlled table does not sort again in memory', () => {
  const src = strip(read('components/ui/EnterpriseDataTable.tsx'));
  if (!/isSortControlled/.test(src)) return 'the table has no controlled-sort mode';
  const sorted = src.slice(src.indexOf('const sortedData'), src.indexOf('const sortedData') + 400);
  return /if \(isSortControlled\) return filteredData;/.test(sorted)
    || 'controlled mode still re-sorts the rows it was handed';
});

check('controlled sorting is opt-in, so existing tables are untouched', () => {
  const src = strip(read('components/ui/EnterpriseDataTable.tsx'));
  return /const isSortControlled = typeof onSortChange === 'function';/.test(src)
    || 'the table cannot tell whether the caller owns sorting, so every consumer is affected';
});

check('CSV export covers the filtered set, not the visible page', () => {
  const src = strip(read('features/employees/EmployeeListPage.tsx'));
  const at = src.indexOf('const handleExportCSV');
  if (at === -1) return 'the export handler is gone';
  const body = src.slice(at, at + 2200);
  /*
   * The handler must not reference the PAGE at all.
   *
   * A first version matched `exportEmployeesToCSV(paginatedEmployees` and a
   * reverse test walked straight past it by assigning the page to a local
   * first: `const rows = paginatedEmployees?.data ?? []`. What matters is not
   * how the page reaches the writer but that it reaches it at all, so the
   * whole handler is checked for any mention of the paginated result.
   */
  if (/paginatedEmployees/.test(body)) {
    return 'the export handler still reads the visible page';
  }
  if (!/employeeService\.getEmployees\(/.test(body)) return 'export does not re-query';
  return /search,[\s\S]{0,200}departmentId,/.test(body)
    || 'the export query does not carry the screen\'s filters, so the file would not match the screen';
});

check('an over-large export is REFUSED, not silently truncated', () => {
  /*
   * The loud half. A CSV quietly missing rows is worse than one never written,
   * because nothing about the file says so.
   */
  const src = strip(read('features/employees/EmployeeListPage.tsx'));
  const at = src.indexOf('const handleExportCSV');
  const body = src.slice(at, at + 2200);
  if (!/EXPORT_LIMIT/.test(body)) return 'there is no cap at all';
  if (!/total >\s*EXPORT_LIMIT/.test(body)) return 'the cap is applied without comparing it to the matching total';
  return /no file was written|return;/i.test(body)
    || 'the over-limit branch does not stop before writing';
});

check('the export message no longer reads as complete when it is not', () => {
  const src = strip(read('features/employees/EmployeeListPage.tsx'));
  const at = src.indexOf('const handleExportCSV');
  const body = src.slice(at, at + 2200);
  return /matching the current filters/.test(body)
    || 'the success message does not say what the file actually contains';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
