/**
 * The demo seed's own checks: the employee-code counter it leaves behind and
 * the invariants that must hold over the demo rows. Database-level invariants
 * (indexes, roles, settings, admin) belong to db:setup (src/db/setup.js), which
 * runs first and reports with the same table.
 */
import mongoose from 'mongoose';
import { logger } from '../config/logger.js';
import { INVARIANT_STATUS } from '../db/setup.js';

const { PASS, FAIL } = INVARIANT_STATUS;

/**
 * Sets each code prefix's counter to the NUMERIC maximum the seed wrote.
 *
 * Without this the first employee created through the API finds no counter and
 * falls into `nextEmployeeCode`'s recovery branch, which derives from the
 * maximum — and whose own comment says it is not concurrency-safe. Two
 * simultaneous creates immediately after a fresh seed would then collide, with
 * the unique index as the only backstop.
 *
 * Numeric, not lexicographic. `"EMP-9999" > "EMP-10000"` as strings, which is
 * the defect the counter exists to prevent.
 *
 * `$max` rather than `$set`, so running it twice cannot lower a counter that has
 * since advanced.
 */
export async function seedEmployeeCodeCounter() {
  const { Employee } = await import('../models/employee.model.js');
  const { Counter } = await import('../models/counter.model.js');

  const employees = await Employee.find({}).select('employeeCode').lean();
  const maxByPrefix = new Map();
  const unparseable = [];

  for (const row of employees) {
    const match = /^([A-Za-z]+)-(\d+)$/.exec(String(row.employeeCode ?? ''));
    if (!match) { unparseable.push(row.employeeCode); continue; }
    const prefix = match[1].toUpperCase();
    const number = Number.parseInt(match[2], 10);
    if (number > (maxByPrefix.get(prefix) ?? 0)) maxByPrefix.set(prefix, number);
  }

  if (unparseable.length) {
    throw new Error(
      `${unparseable.length} seeded employee code(s) do not match <PREFIX>-<number>: `
      + `${unparseable.slice(0, 5).join(', ')}. The counter cannot be seeded from codes it cannot parse, `
      + 'and the next generated code would collide.'
    );
  }
  if (!maxByPrefix.size) {
    throw new Error('No employee codes were written, so the counter cannot be seeded. The seed did not do what it claims.');
  }

  const seeded = [];
  for (const [prefix, max] of maxByPrefix) {
    const doc = await Counter.findOneAndUpdate(
      { prefix },
      { $max: { seq: max } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    seeded.push({ prefix, seq: doc.seq });
  }

  logger.info(`  counter ......... ${seeded.map((c) => `${c.prefix}=${c.seq}`).join(', ')}`);
  return { counters: seeded };
}

/** The ids of every row already in the database, so verifyDemo can judge only what the demo wrote. */
export async function snapshotRowIds() {
  const ids = new Set();
  for (const Model of Object.values(mongoose.models)) {
    for (const row of await Model.find({}).select('_id').lean()) ids.add(String(row._id));
  }
  return ids;
}

/**
 * Invariants over the demo rows; each result carries where it was checked.
 * `preexisting` (from snapshotRowIds) excludes rows that were there before the
 * demo loaded — a sign-in on the set-up database records a real IP address.
 */
export async function verifyDemo({ preexisting = new Set() } = {}) {
  const results = [];
  const add = (name, status, detail, provenance) => results.push({ name, status, detail, provenance });

  const { Employee } = await import('../models/employee.model.js');
  const { Counter } = await import('../models/counter.model.js');
  const { LeaveRequest } = await import('../models/leave.model.js');
  const { PayrollRun } = await import('../models/payrollRun.model.js');
  const { DEFAULT_SETTINGS } = await import('../modules/settings/settings.defaults.js');

  /* ---- 3: no stale claim ---- */
  const runRows = await PayrollRun.countDocuments({});
  add('PayrollRun is empty', runRows === 0 ? PASS : FAIL,
    runRows === 0 ? 'no rows' : `${runRows} row(s) — a stale "running" claim would block the first real cycle`, 'database');

  /* ---- 4: DATA-1, the leave vocabulary ---- */
  const storedTypes = await LeaveRequest.distinct('leaveType');
  const configured = new Set((DEFAULT_SETTINGS.leaveRules.leaveTypes ?? []).map((t) => t.code));
  const strays = storedTypes.filter((t) => !configured.has(t));
  add('LeaveRequest.leaveType holds only configured codes',
    strays.length ? FAIL : PASS,
    strays.length
      ? `display names or unknown codes stored: ${strays.join(', ')}`
      : `${storedTypes.length} distinct code(s), all configured`,
    'database');

  /* ---- 5: employee codes and the counter ---- */
  const codes = (await Employee.find({}).select('employeeCode').lean()).map((e) => String(e.employeeCode ?? ''));
  const counters = await Counter.find({}).lean();
  const counterByPrefix = new Map(counters.map((c) => [c.prefix, c.seq]));
  const codeProblems = [];
  const maxByPrefix = new Map();
  for (const code of codes) {
    const m = /^([A-Za-z]+)-(\d+)$/.exec(code);
    if (!m) { codeProblems.push(`"${code}" does not match <PREFIX>-<number>`); continue; }
    const prefix = m[1].toUpperCase();
    if (!counterByPrefix.has(prefix)) codeProblems.push(`no counter for prefix ${prefix}`);
    const n = Number.parseInt(m[2], 10);
    if (n > (maxByPrefix.get(prefix) ?? 0)) maxByPrefix.set(prefix, n);
  }
  for (const [prefix, max] of maxByPrefix) {
    const seq = counterByPrefix.get(prefix);
    if (seq !== undefined && seq !== max) {
      codeProblems.push(`counter ${prefix}=${seq} but the highest code written is ${max}`);
    }
  }
  if (!codes.length) codeProblems.push('no employees were written at all');
  add('every employee code matches its counter, at the numeric maximum',
    codeProblems.length ? FAIL : PASS,
    codeProblems.join('; ') || `${codes.length} code(s), counters ${[...maxByPrefix].map(([p, n]) => `${p}=${n}`).join(', ')}`,
    'database');

  /* ---- 8: no fabricated defaults in what was actually written ---- */
  /*
   * This invariant is NARROWER than asked for, and the difference is
   * deliberate — see the report.
   *
   * `tests/verify-fabricated.mjs` carries the list of literals the service layer used
   * to invent, and it deliberately scopes its scan to records created DURING
   * its run rather than to seeded rows, with a comment explaining why: the seed
   * names Sophia Chen as a genuine approver. Running that list against seeded
   * rows fails on the seed's own demo organisation.
   *
   * Checked: only one literal on that list is actually in the seed
   * ("Sophia Chen", seven occurrences — a seeded Department Manager who really
   * is the approver, reviewer and author on those records). The rest appear
   * nowhere in it.
   *
   * So the literal list is imported from the guard rather than copied, and the
   * one legitimate value is exempted BY NAME with the reason attached. A
   * literal the seed does not declare is still a fabrication if it reaches a
   * row, and that is what this catches.
   */
  const SEEDED_PEOPLE_EXEMPT = new Set(['Sophia Chen']);
  const fabricationProblems = [];
  {
    const { FORBIDDEN_LITERALS } = await import('./fabricatedLiterals.js');
    const candidates = FORBIDDEN_LITERALS.filter((lit) => !SEEDED_PEOPLE_EXEMPT.has(lit));
    if (!candidates.length) fabricationProblems.push('the literal list came back empty; this check would pass vacuously');

    for (const [name, Model] of Object.entries(mongoose.models)) {
      const rows = (await Model.find({}).lean()).filter((row) => !preexisting.has(String(row._id)));
      if (!rows.length) continue;
      const blob = JSON.stringify(rows);
      for (const literal of candidates) {
        if (blob.includes(literal)) fabricationProblems.push(`${name} contains "${literal}"`);
      }
    }
  }
  add('no fabricated default literal reaches a seeded row',
    fabricationProblems.length ? FAIL : PASS,
    fabricationProblems.join('; ') || `${SEEDED_PEOPLE_EXEMPT.size} documented exemption(s); nothing else leaked`,
    'database');

  return results;
}

export default { seedEmployeeCodeCounter, verifyDemo };
