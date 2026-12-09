/**
 * The sensitive-field write guard, EXECUTED — both halves of the boundary.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * `tests/verify-authz.mjs` asserts this rule over HTTP, and it needs a running
 * server and a database, so it does not run in every environment. It also
 * spent two phases asserting the OPPOSITE of the shipped rule: it expected a
 * 200 with the sensitive fields silently dropped, because a stale doc comment
 * in `employee.service.js` still described that behaviour after Phase 2e had
 * replaced it. A suite carrying a known-wrong assertion trains people to read
 * its failure count as normal.
 *
 * So the rule is executed here too, against the function that ships, with no
 * express and no mongoose. Both halves, because either one alone passes
 * against a broken guard:
 *
 *   A REAL CHANGE to a sensitive field  → refused, 403, naming the fields.
 *   AN UNCHANGED ECHO of the same field → accepted, field dropped. The edit
 *     drawer submits the whole form, so refusing echoes would break ordinary
 *     editing while protecting nothing.
 *
 * The field list is read from `config/sensitiveFields.js`, never typed here:
 * a field added there must be covered without anyone remembering (rule 9).
 *
 *     npm test -- verify-sensitive-write
 * ─────────────────────────────────────────────────────────────────────────
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'fs';

register('./tests/stubs/audit/loader.mjs', pathToFileURL('./'));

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

const { assertNoSensitiveChanges } = await import('../src/modules/employees/employee.service.js');
const { SENSITIVE_EMPLOYEE_FIELDS } = await import('../src/config/sensitiveFields.js');

/** A stored employee carrying a value for every sensitive field. */
const EXISTING = {
  designation: 'Software Engineer',
  phone: '9876543210',
  baseSalary: 840000,
  bankName: 'HDFC Bank',
  accountNumber: '50100123456789',
  ifsc: 'HDFC0001234',
  allowances: 12000,
  deductions: 3400,
  payFrequency: 'Monthly',
  pan: 'ABCDE1234F',
  uan: '101234567890',
  esicNumber: '3100123456',
  aadhaarLast4: '4321',
};

/** A value of the same type that differs from the stored one. */
function differentValue(field) {
  const current = EXISTING[field];
  if (typeof current === 'number') return current + 1;
  return `${current}X`;
}

function refusalFor(payload) {
  try {
    assertNoSensitiveChanges(payload, EXISTING);
    return null;
  } catch (err) {
    return err;
  }
}

console.log('\nThe sensitive-field write guard\n');

check('the guard and the field list both loaded', () =>
  typeof assertNoSensitiveChanges === 'function' && SENSITIVE_EMPLOYEE_FIELDS.length >= 11
    ? true
    : `guard=${typeof assertNoSensitiveChanges}, fields=${SENSITIVE_EMPLOYEE_FIELDS.length}`);

check('the fixture covers every sensitive field the config declares', () => {
  const missing = SENSITIVE_EMPLOYEE_FIELDS.filter((f) => !Object.hasOwn(EXISTING, f));
  return missing.length === 0
    ? true
    : `no stored value for ${missing.join(', ')} — a field was added to the config and this `
      + 'fixture would have tested it against undefined';
});

check('EVERY sensitive field refuses a real change', () => {
  const notRefused = [];
  for (const field of SENSITIVE_EMPLOYEE_FIELDS) {
    const err = refusalFor({ [field]: differentValue(field) });
    if (!err || err.statusCode !== 403) notRefused.push(`${field} (${err ? err.statusCode : 'accepted'})`);
  }
  return notRefused.length === 0 ? true : `not refused: ${notRefused.join(', ')}`;
});

check('EVERY sensitive field accepts an unchanged echo, and is dropped from it', () => {
  const wrong = [];
  for (const field of SENSITIVE_EMPLOYEE_FIELDS) {
    let cleaned;
    try {
      cleaned = assertNoSensitiveChanges({ designation: 'Staff Engineer', [field]: EXISTING[field] }, EXISTING);
    } catch (err) {
      wrong.push(`${field} refused an echo (${err.message.slice(0, 40)})`);
      continue;
    }
    if (Object.hasOwn(cleaned, field)) wrong.push(`${field} survived into the update payload`);
    if (cleaned.designation !== 'Staff Engineer') wrong.push(`${field}: the legitimate field was lost`);
  }
  return wrong.length === 0 ? true : wrong.join('; ');
});

check('the refusal names the attempted fields and the permission', () => {
  const err = refusalFor({ baseSalary: 999999, accountNumber: '00000000', designation: 'Senior Engineer' });
  if (!err) return 'the request was accepted';
  const m = err.message;
  return /baseSalary/.test(m) && /accountNumber/.test(m) && /View Compensation Data/.test(m)
    ? true
    : `message was: ${m}`;
});

check('a refusal is all-or-nothing — the legitimate field does not apply either', () => {
  /*
   * The half of the rule the stale HTTP test got backwards. It threw, so no
   * cleaned payload exists to apply: there is nothing to assert about
   * `designation` except that no caller receives a payload at all.
   */
  const err = refusalFor({ baseSalary: 999999, designation: 'Senior Engineer' });
  return err && err.statusCode === 403 && err.message.includes('baseSalary')
    ? true
    : `got ${err ? `${err.statusCode}: ${err.message}` : 'an accepted payload with a changed salary in it'}`;
});

check('a payload touching no sensitive field passes through untouched', () => {
  const cleaned = assertNoSensitiveChanges({ designation: 'Staff Engineer', phone: '9000000000' }, EXISTING);
  return cleaned.designation === 'Staff Engineer' && cleaned.phone === '9000000000'
    ? true
    : `got ${JSON.stringify(cleaned)}`;
});

check('a numeric echo is compared by VALUE, not by type', () => {
  // The edit drawer sends form values, so a number arrives as a string.
  let cleaned;
  try {
    cleaned = assertNoSensitiveChanges({ baseSalary: String(EXISTING.baseSalary) }, EXISTING);
  } catch (err) {
    return `"840000" was refused as a change against 840000: ${err.message.slice(0, 60)}`;
  }
  return !Object.hasOwn(cleaned, 'baseSalary') ? true : 'the echoed salary survived into the payload';
});

/* ── The reverse test ──────────────────────────────────────────────────── */

/*
 * The mutant is the REAL MODULE with the refusal removed, written beside the
 * original so its relative imports resolve, imported through the same stub
 * loader, and deleted afterwards.
 *
 * My first attempt at this reconstructed the guard body with `new Function`
 * and called it with no arguments. It threw — for the wrong reason — and the
 * check read that as "still refuses" and reported a failure. The mutation is
 * code too, and a mutation that fails for its own reasons tests nothing.
 */
const MUTANT = './src/modules/employees/mutant-no-refusal.service.js';
let mutantVerdict;
try {
  const src = fs.readFileSync('./src/modules/employees/employee.service.js', 'utf8');
  const guardStart = src.indexOf('export function assertNoSensitiveChanges');
  const throwStart = src.indexOf('throw ApiError.forbidden(', guardStart);
  const throwEnd = src.indexOf(');', src.indexOf('View Compensation Data', throwStart)) + 2;

  if (guardStart === -1 || throwStart === -1) {
    mutantVerdict = 'the guard or its refusal could not be located — it has been rewritten';
  } else {
    const mutated = src.slice(0, throwStart) + '/* refusal removed by the reverse test */' + src.slice(throwEnd);
    if (mutated === src) {
      mutantVerdict = 'the mutation changed nothing';
    } else {
      fs.writeFileSync(MUTANT, mutated);
      const { assertNoSensitiveChanges: mutantGuard } = await import(`../${MUTANT.slice(2)}?t=${Date.now()}`);

      const stillRefused = [];
      const survived = [];
      for (const field of SENSITIVE_EMPLOYEE_FIELDS) {
        const payload = { designation: 'Senior Engineer', [field]: differentValue(field) };
        try {
          const cleaned = mutantGuard(payload, EXISTING);
          // The old behaviour: accepted, and the changed value silently gone.
          if (Object.hasOwn(cleaned, field)) survived.push(field);
        } catch {
          stillRefused.push(field);
        }
      }
      mutantVerdict = stillRefused.length === 0 && survived.length === 0
        ? true
        : `stillRefused=[${stillRefused.join(', ')}] survived=[${survived.join(', ')}]`;
    }
  }
} finally {
  if (fs.existsSync(MUTANT)) fs.unlinkSync(MUTANT);
}

check('REVERSE TEST: with Phase 2e\'s refusal removed, a real change is silently accepted', () =>
  mutantVerdict);

check('REVERSE TEST: the mutant is gone from disk', () =>
  !fs.existsSync(MUTANT) ? true : 'the mutated module was left behind');

console.log(`\n  ---- ${SENSITIVE_EMPLOYEE_FIELDS.length} sensitive fields, each tested in both directions`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
