/**
 * No figure in a report is invented.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS ABOUT
 *
 * `reports.service.ts` built the bundle that the Reports screen renders AND
 * that the export writes to file. Two kinds of fiction were in it:
 *
 *   `computed || 285000`  — a fallback that fires on a ZERO, which is exactly
 *                           the case where zero is the answer. Roughly twenty
 *                           of them, across attendance rates, payroll totals,
 *                           headcounts and per-employee day counts.
 *
 *   `dailyTrends: [ {date:'Mon', present:95, …} ]` — not a fallback at all.
 *                           Fourteen series returned as literals, whatever the
 *                           data said, naming departments that do not exist in
 *                           this installation and including a fabricated
 *                           gender breakdown.
 *
 * Both reached an exported file. The standing constraint this violates is the
 * codebase's own: "No fabricated defaults. A missing value is refused, or
 * stored empty — never invented."
 *
 * The check is deliberately shaped around the EXPORT, not the screen: a wrong
 * number on a screen is corrected by the next refresh; a wrong number in a
 * spreadsheet somebody sent to an accountant is not.
 *
 *     npm test -- verify-report-figures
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

const FE = FRONTEND_SRC;
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readIfPresent = (f) => { try { return read(f); } catch { return null; } };

/** Comments out, string literals kept — see the note in verify-honest-controls. */
function strip(text) {
  let out = '';
  let i = 0;
  let inString = null;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') { out += next ?? ''; i += 2; continue; }
      if (c === inString) inString = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inString = c; out += c; i += 1; continue; }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      out += text.slice(i, end === -1 ? text.length : end + 2).replace(/[^\n]/g, ' ');
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

const raw = readIfPresent(`${FE}/services/reports.service.ts`);
if (raw === null) {
  console.log(`\n  SKIP  the frontend is not present at ${FE}.`);
  process.exit(0);
}
const SRC = strip(raw);
const lineOf = (index) => SRC.slice(0, index).split('\n').length;

console.log('\nFabricated fallbacks');

check('no computed figure falls back to a literal number', () => {
  /*
   * `x || 95`, `x ?? 285000`, `x || 22`. Deliberately catches `|| 0` too and
   * then excuses it by value, because `|| 0` is a legitimate coalesce of an
   * optional field and `|| 95` never is — the difference is the number, and
   * making that explicit here is better than a pattern that quietly permits
   * whatever somebody writes next.
   */
  const offenders = [];
  for (const m of SRC.matchAll(/(\|\||\?\?)\s*(-?\d+(?:\.\d+)?)\b/g)) {
    const value = Number(m[2]);
    if (value === 0) continue;
    if (value === 1 && /\.length\s*(\|\||\?\?)\s*1\b/.test(SRC.slice(Math.max(0, m.index - 40), m.index + 4))) {
      offenders.push(`line ${lineOf(m.index)}: a divide-by-zero guard of 1 — the rate it produces is computed against a denominator that does not exist`);
      continue;
    }
    offenders.push(`line ${lineOf(m.index)}: ${m[0].trim()}`);
  }
  return offenders.length === 0 || offenders.join(' | ');
});

check('a percentage with no denominator is zero, through one helper', () => {
  if (!/const pct = \(part: number, whole: number\)/.test(SRC)) {
    return 'there is no single place that answers "what does an empty set average to"';
  }
  const helper = SRC.slice(SRC.indexOf('const pct ='), SRC.indexOf('const pct =') + 200);
  if (!/whole > 0/.test(helper)) return 'the helper does not guard the denominator';
  /*
   * Every rate must go through it rather than doing its own division — and the
   * helper's OWN body is a division by 100, so the first version of this check
   * reported the definition of `pct` as a violation of the rule that everything
   * must use `pct`. Rule 10's neighbour: a check that extracts a pattern will
   * extract it from the thing it is asserting the existence of.
   */
  const helperAt = SRC.indexOf('const pct =');
  const helperEnd = SRC.indexOf('\n', helperAt);
  const rawDivisions = [...SRC.matchAll(/Math\.round\(\(([^)]*)\/([^)]*)\)\s*\*\s*100\)/g)]
    .filter((m) => m.index < helperAt || m.index > helperEnd);
  return rawDivisions.length === 0
    || `${rawDivisions.length} percentage(s) computed inline rather than through pct() — line ${lineOf(rawDivisions[0].index)}`;
});

console.log('\nSeries that were never derived');

/**
 * The series the bundle must produce, read from the TYPE rather than listed.
 *
 * Rule 4: a hand-written list here would pass as soon as somebody added a
 * fifteenth hardcoded series. The type is the source of what a report claims to
 * contain.
 */
function declaredSeries() {
  const types = readIfPresent(`${FE}/types/reports.ts`);
  if (types === null) return [];
  const t = strip(types);
  return [...t.matchAll(/^\s{2}(\w+):\s*\{[^}]*\}\[\];$/gm)].map((m) => m[1]);
}

const SERIES = declaredSeries();

check('the suite knows which series a report contains', () => {
  /* Non-vacuity. "No hardcoded series" is also what a walk that found no series
   * at all reports. */
  if (SERIES.length < 10) return `read only ${SERIES.length} series from the report types — expected the bundle's full set`;
  return SERIES.includes('dailyTrends') && SERIES.includes('genderBreakdown')
    || `the known-fabricated ones are missing from the list: ${SERIES.join(', ')}`;
});

check('every declared series is built from the data, not written out', () => {
  /*
   * A series assigned an array LITERAL of objects is a series that was typed in.
   * A series assigned an identifier, a `.map(`, or a spread of a Map is derived.
   * The distinction is the thing itself, not a naming convention.
   */
  const offenders = [];
  for (const series of SERIES) {
    const at = SRC.indexOf(`${series}:`);
    if (at === -1) continue;
    const after = SRC.slice(at + series.length + 1, at + series.length + 120).trim();
    if (/^\[\s*\{/.test(after)) {
      offenders.push(`${series} (line ${lineOf(at)}) is an array literal`);
    }
  }
  return offenders.length === 0
    || `${offenders.join(' | ')} — returned whatever the data says, because it does not read the data`;
});

check('no department name is written into this file', () => {
  /*
   * The hardcoded series named Engineering / Product & Design / Human Resources
   * / Finance / Sales & Marketing — the ORIGINAL demo departments, not the
   * confirmed Gwalior, Bengaluru and Indore ones. So the charts named
   * departments this installation does not have, which is how a fabricated
   * series announces itself if anyone looks.
   *
   * Department names come from the department records. None belongs in source.
   */
  const names = ['Engineering', 'Product & Design', 'Human Resources', 'Sales & Marketing'];
  const found = names.filter((n) => SRC.includes(`'${n}'`) || SRC.includes(`"${n}"`));
  return found.length === 0 || `${found.join(', ')} — a department name in source is a department the data did not supply`;
});

check('the gender breakdown is derived, and records an unknown rather than reassigning it', () => {
  const at = SRC.indexOf('genderBreakdown');
  if (at === -1) return 'no gender breakdown at all';
  const block = SRC.slice(Math.max(0, at - 600), at + 200);
  if (/\{\s*gender:\s*['"]Male['"]/.test(block)) {
    return 'it is a literal — fabricated demographic data in an exported HR report';
  }
  return /Not recorded/.test(block)
    || 'an employee with no recorded gender is being distributed across the others rather than counted as unknown';
});

console.log('\nFigures that cannot be derived');

check('a figure with no source is zero and says so, rather than carrying a number', () => {
  /*
   * `goalsCompleted` is not in the review record and is not derivable from
   * anything the bundle loads. It was 85 / 78 / 90 / 92 / 70. Zero is the
   * honest value; the comment beside it is what stops the next reader
   * "fixing" it back.
   */
  const at = SRC.indexOf('goalsCompleted');
  if (at === -1) return true;
  const value = SRC.slice(at, at + 40).match(/goalsCompleted:\s*([^,\n]+)/)?.[1]?.trim();
  return value === '0' || `goalsCompleted is ${value}, and nothing loaded here can compute it`;
});

check('departed counts come from an exit date, never from a status', () => {
  const at = SRC.indexOf('joiningTrend');
  if (at === -1) return true;
  const block = SRC.slice(Math.max(0, at - 1400), at + 200);
  if (/departed:\s*\d/.test(block)) return 'departed is a literal';
  if (/Terminated/.test(block)) {
    return "departed is inferred from status — that says somebody left, not which quarter, and placing them in the reporting quarter is an invented date in an exported figure";
  }
  return /exitDate/.test(block) || 'departed is not derived from an exit date';
});

check('every average salary guards its denominator, and none assumes a salary', () => {
  /*
   * EVERY site, not the first one. `indexOf('avgSalary')` found the payroll
   * average — correct code — and reported it for lacking a variable that
   * belongs to the department average two hundred lines further down. Rule 7a:
   * the string is somewhere else in the file, and the first match is rarely the
   * one a check is about.
   */
  if (/baseSalary\s*(\|\||\?\?)\s*\d/.test(SRC)) {
    return 'an employee with no recorded salary contributes a placeholder to a total';
  }
  const sites = [...SRC.matchAll(/avgSalary:\s*([^,\n]+)/g)];
  if (!sites.length) return 'no average salary is computed at all';
  const unguarded = sites.filter((m) => !/\?|: 0/.test(m[1]));
  if (unguarded.length) {
    return `line ${lineOf(unguarded[0].index)} divides without checking there is anything to divide by`;
  }
  /*
   * The department average specifically must be over the employees who HAVE a
   * salary, not over everyone in the department.
   *
   * Scoped to the `departments.map(...)` that BUILDS the rows, not to a window
   * measured backwards from where they are consumed — `departmentsList:` is a
   * reference two hundred lines away from the computation, and guessing the
   * distance between them is how a guard reads the wrong block and then reports
   * a defect that is not there.
   */
  const deptAt = SRC.indexOf('departments.map(');
  if (deptAt === -1) return 'the department rows are not built from the department records';
  let depth = 0;
  let deptEnd = deptAt;
  for (let i = SRC.indexOf('{', deptAt); i < SRC.length; i += 1) {
    if (SRC[i] === '{') depth += 1;
    else if (SRC[i] === '}') { depth -= 1; if (depth === 0) { deptEnd = i; break; } }
  }
  const deptBlock = SRC.slice(deptAt, deptEnd + 1);
  return /withSalary/.test(deptBlock)
    || 'the department average is taken over every employee rather than over the ones it was computed from';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
