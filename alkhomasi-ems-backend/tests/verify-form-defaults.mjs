/**
 * A form must not submit a value the user never entered.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * The same defect has now been found in six dialogs, and each one filed a
 * value onto a real record that no human had chosen:
 *
 *   PromotionModal        approvedBy: 'Sophia Chen (VP Eng) & HR Board', with
 *                         a pre-written justification paragraph.
 *   SelfReviewModal       selfRating: 4.5 out of 5, on the employee's own
 *                         appraisal. The field was `required`, which a
 *                         pre-filled value always satisfies.
 *   FeedbackModal         tags: 'Technical Excellence, Ownership' — an
 *                         assessment the author never made.
 *   GoalModal             employeeId: employees[0]?.id — the goal was filed
 *                         against whoever the list returned first.
 *   SalaryStructureModal  providentFundPercent 8, healthInsurance 450,
 *                         taxBracket 20, and a 50%-of-CTC basic salary.
 *   TraineeBatchesPage    a mentor name, a programme and two dates.
 *
 * The shape is always the same: `useState(<literal>)` for a field that
 * `handleSubmit` puts into the object it sends. It reads as a helpful
 * default and it lands in the database as a fact.
 *
 * WHAT COUNTS AS A DEFAULT THAT IS FINE. A literal that is also one of the
 * options the control renders — `useState('Individual')` next to an
 * `options` list containing 'Individual' — is a visible selection in a
 * closed set: the user can see what is chosen before they submit. Zero,
 * empty string, false, null and undefined assert nothing. Everything else
 * is a value invented by the form.
 *
 * WHAT THIS CANNOT DO. It matches the initialiser against the submitted
 * object by NAME, so a field renamed on the way into the payload
 * (`{ rating: selfRating }`) is not followed. It does not read the
 * control, so a literal that is an option rendered from a variable rather
 * than an inline list needs an exemption.
 *
 *     npm test -- verify-form-defaults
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
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(path.join(FE_ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel, acc);
    else if (/\.tsx$/.test(e.name)) acc.push(rel);
  }
  return acc;
}

/* The calls that hand a payload onward. `mutate`/`mutateAsync` covers the
 * pages that submit straight from the form without an onSave prop. */
const SUBMIT_CALL = /\b(onSave|onSubmit|onAdd|onCreate|onApply|mutate|mutateAsync|createMutation\.mutate)\s*\(/;

/** A literal that asserts nothing: no value was chosen. */
function isEmptyLiteral(raw) {
  const v = raw.trim();
  return v === "''" || v === '""' || v === '``' || v === '0' || v === '-0'
    || v === 'false' || v === 'null' || v === 'undefined' || v === '[]' || v === '{}';
}

/** Collects `useState<...>(literal)` initialisers: name, literal, declared type. */
function stateLiterals(src) {
  const out = [];
  const re = /const\s*\[\s*(\w+)\s*,\s*set\w+\s*\]\s*=\s*useState\s*(<[^>]*>)?\s*\(([^()]*?)\)\s*;/g;
  let m;
  while ((m = re.exec(src))) out.push({ name: m[1], generic: m[2] ?? '', literal: m[3] });
  return out;
}

/*
 * A default drawn from a DECLARED CLOSED SET is a selection, not an
 * invention: `useState<'Praise' | 'Constructive' | 'Peer Review'>('Praise')`
 * picks the first of three values the control renders as three buttons, and
 * the user can see which one is chosen. A free-form literal — a time, an
 * email address, a rate — belongs to no set and names a fact nobody entered.
 */
function unionMembers(generic) {
  return new Set([...generic.matchAll(/'[^']*'/g)].map((m) => m[0]));
}

/** The body of every object literal passed to a submit call in this file. */
function submittedBlocks(src) {
  const blocks = [];
  const re = new RegExp(SUBMIT_CALL.source + String.raw`\s*(?:[\w.]+\s*,\s*)?\{`, 'g');
  while (re.exec(src)) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < src.length && depth > 0) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') depth -= 1;
      i += 1;
    }
    blocks.push(src.slice(re.lastIndex, i - 1));
  }
  return blocks;
}

/**
 * The body of each submit handler, so a value that is TRANSFORMED on the way
 * into the payload still counts as reaching the record. `tagInput` is split
 * on commas into `tags` and never appears in the submitted object under its
 * own name; matching the payload alone would have missed the pre-written
 * "Technical Excellence, Ownership".
 */
function submitHandlerBodies(src) {
  const bodies = [];
  const re = /const\s+(?:handle|on)\w*(?:Submit|Save|Add|Create|Apply)\s*=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]*)?=>\s*\{/g;
  while (re.exec(src)) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < src.length && depth > 0) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') depth -= 1;
      i += 1;
    }
    bodies.push(src.slice(re.lastIndex, i - 1));
  }
  return bodies;
}

/** Property names a submitted object carries, shorthand or `key: name`. */
function submittedNames(block) {
  const names = new Set();
  for (const m of block.matchAll(/(?:^|[,{\s])(\w+)\s*(?:,|$|\n)/g)) names.add(m[1]);
  for (const m of block.matchAll(/(\w+)\s*:\s*([A-Za-z_$][\w$]*)\s*(?:,|$|\n)/g)) {
    names.add(m[1]); names.add(m[2]);
  }
  return names;
}

/**
 * Literals a control offers as a choice: `{ value: 'X' }` in an options
 * array and `<option value="X">` in raw JSX. NOT a literal that merely
 * appears in a setter call — `setRequestedCheckIn('09:00 AM')` inside a
 * button handler is a reset to the same invented default, and counting it
 * as a rendered choice would excuse exactly the defect being looked for.
 */
function renderedOptionValues(src) {
  const values = new Set();
  for (const m of src.matchAll(/value:\s*('[^']*'|"[^"]*")/g)) values.add(quoted(m[1]));
  for (const m of src.matchAll(/<option\s+value=("[^"]*"|'[^']*'|\{'[^']*'\})/g)) values.add(quoted(m[1]));
  return values;
}

/**
 * Literals listed in a choices array — `const bonusCategories = ['Performance
 * Bonus', 'Spot Award', ...]` feeds a select whose options are built from it,
 * so the values never appear in a `value:` position. Two or more elements,
 * because a one-element array is not a set of choices: `['hr@company.com']`
 * is a default recipient, not a list to pick from.
 */
function choiceArrayValues(src) {
  const values = new Set();
  for (const m of src.matchAll(/\[((?:\s*'[^']*'\s*,){1,}\s*'[^']*'\s*),?\]/g)) {
    for (const lit of m[1].matchAll(/'[^']*'/g)) values.add(lit[0]);
  }
  return values;
}

/** Normalises any quoting to a single-quoted literal for comparison. */
function quoted(raw) {
  const inner = raw.replace(/^\{|\}$/g, '').trim().slice(1, -1);
  return `'${inner}'`;
}

const EXEMPT = new Map([
  // path::field -> why
]);

function findings(overrides = {}) {
  const out = [];
  for (const rel of [...walk('features'), ...walk('components')]) {
    const raw = overrides[rel] ?? fs.readFileSync(path.join(FE_ROOT, rel), 'utf8');
    const src = strip(raw);
    if (!SUBMIT_CALL.test(src)) continue;

    const blocks = submittedBlocks(src);
    if (!blocks.length) continue;
    const sent = new Set();
    for (const b of blocks) for (const n of submittedNames(b)) sent.add(n);
    for (const body of submitHandlerBodies(src)) {
      for (const m of body.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) sent.add(m[1]);
    }
    const options = renderedOptionValues(src);
    for (const v of choiceArrayValues(src)) options.add(v);

    for (const { name, generic, literal } of stateLiterals(src)) {
      if (!sent.has(name)) continue;
      if (isEmptyLiteral(literal)) continue;
      /*
       * An initialiser that is an object literal — the `formData` pattern —
       * is judged field by field. Reporting the whole object would name the
       * six empty fields beside the one invented value and read as noise.
       */
      const asObject = literal.trim();
      if (asObject.startsWith('{')) {
        for (const f of asObject.matchAll(/(\w+)\s*:\s*('[^']*'|"[^"]*"|[\d.]+|true)/g)) {
          const fieldLit = /^["']/.test(f[2]) ? quoted(f[2]) : f[2];
          if (isEmptyLiteral(f[2])) continue;
          if (options.has(fieldLit)) continue;
          if (EXEMPT.has(`${rel}::${name}.${f[1]}`)) continue;
          out.push(`${rel}: ${name}.${f[1]} = ${f[2]}`);
        }
        continue;
      }
      const lit = /^["'`]/.test(asObject) ? quoted(asObject) : asObject;
      // A default that is one of a declared closed set, or one the control
      // renders as an option, is a visible selection.
      if (options.has(lit)) continue;
      if (unionMembers(generic).has(lit)) continue;
      if (EXEMPT.has(`${rel}::${name}`)) continue;
      out.push(`${rel}: ${name} = ${literal.trim()}`);
    }
  }
  return out;
}

console.log('\nForm defaults that reach a record\n');

check('the frontend tree was actually scanned', () => {
  const n = [...walk('features'), ...walk('components')].length;
  return n > 50 ? true : `only ${n} component files found — wrong root?`;
});

check('a value transformed on the way into the payload still counts', () => {
  const src = strip(fs.readFileSync(path.join(FE_ROOT, 'features/performance/FeedbackModal.tsx'), 'utf8'));
  const bodies = submitHandlerBodies(src);
  if (!bodies.length) return 'no submit handler body was found in FeedbackModal';
  return bodies.some((b) => b.includes('tagInput') && !/\btagInput\s*[,:]/.test(b))
    ? true
    : 'tagInput is not reached through the handler body, so the widening is untested';
});

check('the submitted-object reader finds the fields a dialog sends', () => {
  const src = strip(fs.readFileSync(path.join(FE_ROOT, 'features/performance/SelfReviewModal.tsx'), 'utf8'));
  const names = new Set();
  for (const b of submittedBlocks(src)) for (const n of submittedNames(b)) names.add(n);
  return names.has('selfRating') && names.has('accomplishments')
    ? true
    : `read ${[...names].join(', ') || 'nothing'} from the submit call`;
});

check('an empty initialiser is not treated as a value', () =>
  isEmptyLiteral("''") && isEmptyLiteral('0') && !isEmptyLiteral('4.5')
    ? true : 'the empty-literal test does not separate 0 from 4.5');

check('REVERSE TEST: a reinstated prefilled rating is caught', () => {
  const rel = 'features/performance/SelfReviewModal.tsx';
  const raw = fs.readFileSync(path.join(FE_ROOT, rel), 'utf8');
  const mutated = raw.replace(
    /const \[selfRating, setSelfRating\] = useState<number \| ''>\(''\);/,
    "const [selfRating, setSelfRating] = useState<number>(4.5);"
  );
  if (mutated === raw) return 'the mutation changed nothing — the initialiser has been rewritten';
  const found = findings({ [rel]: mutated });
  return found.some((f) => f.includes('selfRating'))
    ? true : `the mutation was not caught (found: ${found.join('; ') || 'nothing'})`;
});

check('REVERSE TEST: a reinstated prefilled tag string is caught', () => {
  const rel = 'features/performance/FeedbackModal.tsx';
  const raw = fs.readFileSync(path.join(FE_ROOT, rel), 'utf8');
  const mutated = raw.replace(
    /const \[tagInput, setTagInput\] = useState\(''\);/,
    "const [tagInput, setTagInput] = useState('Technical Excellence, Ownership');"
  );
  if (mutated === raw) return 'the mutation changed nothing — the initialiser has been rewritten';
  return findings({ [rel]: mutated }).some((f) => f.includes('tagInput'))
    ? true : 'the mutation was not caught';
});

check('a choices array is read as a set of options', () => {
  const src = strip(fs.readFileSync(path.join(FE_ROOT, 'features/payroll/BonusDeductionModal.tsx'), 'utf8'));
  const vals = choiceArrayValues(src);
  return vals.has("'Performance Bonus'") && !choiceArrayValues("const r = ['hr@company.com'];").size
    ? true
    : `read ${vals.size} choice values; a one-element array must not count as a set`;
});

check('a literal the control renders as an option is accepted', () => {
  const src = strip(fs.readFileSync(path.join(FE_ROOT, 'features/performance/GoalModal.tsx'), 'utf8'));
  return renderedOptionValues(src).size > 0
    ? true : 'no option values were read from a file that renders a select';
});

const found = findings();
check('no form submits a value the user never entered', () =>
  found.length === 0 ? true : `${found.length} found:\n        ${found.join('\n        ')}`);

console.log(`\n  ---- ${[...walk('features'), ...walk('components')].length} component files read`);
console.log(`  ---- ${EXEMPT.size} exemption(s)\n`);
console.log(`${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('\nFailures:'); for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
