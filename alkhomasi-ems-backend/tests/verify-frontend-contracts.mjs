/**
 * Contracts the frontend must hold that no single file can assert alone.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THREE PROPERTIES, ONE ORIGIN
 *
 * The cleanup that produced this suite was "delete `AddEditEmployeeDialog`
 * after porting any assertions worth keeping from its schema". Doing it turned
 * up the reason the instruction was worded that way:
 *
 *   - The dialog was imported by NOTHING. Dead for long enough that its
 *     validation had been forgotten.
 *   - It carried the better validation. `employeeFormSchema` mirrors the
 *     server's Indian-mobile rule, requires a deliberate gender choice, a base
 *     salary floor, and real emergency-contact details.
 *   - The form actually in use, `EmployeeEditDrawer`, checked three fields for
 *     emptiness — first name, last name, email — and not even the email's
 *     shape. So "abcdefg" was an acceptable phone number, and the server's
 *     `INDIAN_MOBILE_PATTERN` rejected it as an unexplained 422 after the whole
 *     record had been filled in.
 *
 * Deleting the dead file first would have thrown away the stricter half of the
 * pair, and nothing would have noticed. So: a check that dead modules are found
 * while they still have something to give, a check that the live form enforces
 * the shared schema, and a check that the schema still agrees with the server.
 *
 *     npm test -- verify-frontend-contracts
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
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

if (readIfPresent(`${FE}/App.tsx`) === null) {
  console.log(`\n  SKIP  the frontend is not present at ${FE}.`);
  process.exit(0);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full, out); continue; }
    if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
}

const FILES = walk(FE);
const SOURCES = new Map(FILES.map((f) => [f, strip(read(f))]));

console.log('\nDead modules');

check('every module under features/ and components/ is imported by something', () => {
  /*
   * Reference counted across the whole tree, by module NAME rather than by
   * resolved path: an import can be `./X`, `../X`, `../../features/y/X`, or a
   * barrel re-export, and resolving all of those properly is a module resolver.
   * The name is unique enough in this codebase and a false negative here costs
   * nothing — a file wrongly believed referenced simply is not reported.
   *
   * Entry points are excluded by construction: App, main, index barrels, and
   * anything a route lazily imports is referenced BY App.
   */
  const ENTRY = /\/(App|main|index|vite-env)\.tsx?$/;
  const orphans = [];
  for (const file of FILES) {
    if (ENTRY.test(file)) continue;
    // Unit tests are run by the test runner, never imported.
    if (/\.test\.tsx?$/.test(file)) continue;
    if (!/\/(features|components)\//.test(file)) continue;
    const name = path.basename(file).replace(/\.tsx?$/, '');
    let referenced = false;
    for (const [other, src] of SOURCES) {
      if (other === file) continue;
      if (new RegExp(`from\\s+'[^']*/${name}'`).test(src) || new RegExp(`import\\('[^']*/${name}'\\)`).test(src)) {
        referenced = true;
        break;
      }
    }
    if (!referenced) orphans.push(path.relative(FE, file));
  }
  return orphans.length === 0
    || `${orphans.join(', ')} — dead code holds rules nobody remembers, and deleting it without reading it loses them`;
});

console.log('\nThe employee form');

const DRAWER = SOURCES.get(path.join(FE, 'features/employees/components/EmployeeEditDrawer.tsx'));
const SCHEMA = readIfPresent(`${FE}/features/employees/employeeFormSchema.ts`);

check('the live employee form validates through the shared schema', () => {
  if (!DRAWER) return 'EmployeeEditDrawer was not found';
  if (!/employeeSchema\.safeParse\(/.test(DRAWER)) {
    return 'the form does not parse against employeeSchema — it is back to checking a few fields for emptiness';
  }
  /* And it must STOP on failure, not merely report one. */
  const at = DRAWER.indexOf('safeParse(');
  const after = DRAWER.slice(at, at + 900);
  return /if \(!parsed\.success\)[\s\S]{0,700}return;/.test(after)
    || 'a failed parse does not stop the submit, so the record is sent anyway';
});

check('every schema field is surfaced on the field that produced it', () => {
  if (!DRAWER || !SCHEMA) return 'the form or the schema was not found';
  /*
   * Derived from the schema, not from a list here: a field added to the schema
   * with no error binding would otherwise fail validation with nothing on
   * screen to say which input was wrong.
   */
  const fields = [...strip(SCHEMA).matchAll(/^\s{2}(\w+):\s/gm)].map((m) => m[1]);
  if (fields.length < 10) return `read only ${fields.length} fields from the schema`;
  const unbound = fields.filter((f) => f !== 'notes' && !DRAWER.includes(`errors.${f}`));
  return unbound.length === 0
    || `${unbound.join(', ')} can fail validation with nothing marked on screen`;
});

console.log('\nThe form agrees with the server');

check('the phone rule mirrors the server, normalise-then-test', () => {
  /*
   * A cross-codebase parity check, on the settings-parity pattern. The failure
   * this prevents is specific and has happened: the form accepted a shape the
   * server refuses, so the user filled in a whole employee record and got a 422
   * naming a field they thought was fine.
   *
   * Compared by BEHAVIOUR, not by string: both sides are run against the same
   * inputs. A regex that merely looks similar is not the claim.
   */
  if (!SCHEMA) return 'the schema was not found';
  const server = strip(read('src/utils/indianIdentifiers.js'));

  const fePattern = strip(SCHEMA).match(/const NORMALISED_INDIAN_MOBILE = (\/.*\/);/)?.[1];
  const bePattern = server.match(/INDIAN_MOBILE_PATTERN\s*=\s*(\/.*\/)/)?.[1]
    ?? server.match(/=\s*(\/\^\[6-9\][^;]*\/)/)?.[1];
  if (!fePattern) return 'the frontend does not declare a normalised mobile pattern';
  if (!bePattern) return 'could not read the server pattern to compare against';

   
  const fe = eval(fePattern);
   
  const be = eval(bePattern);

  const normalise = (input) => {
    const digits = String(input ?? '').replace(/[^\d]/g, '');
    if (!digits) return '';
    if (digits.length === 13 && digits.startsWith('091')) return digits.slice(3);
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    return digits;
  };

  const cases = [
    '9876543210', '98765 43210', '+91 98765 43210', '+919876543210', '09876543210',
    '5876543210', '987654321', '98765432101', 'abcdefg', '', '+1 (555) 123-4567',
  ];
  const disagreements = cases.filter((c) => fe.test(normalise(c)) !== be.test(normalise(c)));
  return disagreements.length === 0
    || `the two sides disagree on: ${disagreements.map((c) => `"${c}"`).join(', ')}`;
});

check('the form normalises before testing, as the server does', () => {
  if (!SCHEMA) return 'the schema was not found';
  const s = strip(SCHEMA);
  if (!/function normaliseIndianPhone/.test(s)) return 'the form has no normalisation step';
  return /isIndianMobile\s*=\s*\(input[^)]*\)\s*=>\s*\w+\.test\(normaliseIndianPhone\(input\)\)/.test(s)
    || 'the pattern is applied to raw input — "98765 43210" and "+91 98765 43210" are the two forms an Indian person is most likely to type, and both fail a raw-input regex';
});

check('gender starts unselected and must be chosen', () => {
  if (!SCHEMA) return 'the schema was not found';
  const s = strip(SCHEMA);
  const block = s.slice(s.indexOf('gender:'), s.indexOf('gender:') + 300);
  if (!/z\.literal\(''\)/.test(block)) {
    return 'the empty state is not accepted as input, so the form must pre-select a gender for whoever is being created';
  }
  return /refine\(\(v\) => v !== ''/.test(block)
    || 'the empty state is accepted and never rejected, so gender is effectively optional';
});

console.log('\nThe password policy');

check('the frontend password rules are at least as strict as the server, and the difference is named', () => {
  /*
   * Not "identical" — identical is the wrong test here. A frontend that refuses
   * a password the server would accept is a policy choice; a frontend that
   * ACCEPTS one the server refuses is a 422 the user cannot act on, and that is
   * the failure this checks for.
   *
   * The difference today: the frontend requires a special character and the
   * server does not. That is safe in direction and still a real divergence —
   * the user is being told a rule the system does not enforce — so it is
   * reported by name rather than tolerated silently.
   */
  const feSrc = readIfPresent(`${FE}/features/auth/schemas.ts`);
  if (feSrc === null) return 'the frontend auth schemas were not found';
  const fe = strip(feSrc);
  const be = strip(read('src/modules/auth/auth.validation.js'));
  /*
   * To the END of the statement, not a fixed number of characters.
   *
   * The slice was `+ 700`, which was enough until a comment was added inside
   * the schema and pushed the last rule past the window — so the check reported
   * the server as missing a rule it had just gained. A guard that reads a fixed
   * prefix of a construct is a guard that goes wrong the first time somebody
   * explains something.
   */
  const beStart = be.indexOf('export const passwordSchema');
  const beEnd = be.indexOf(';', be.indexOf('.regex', beStart) === -1 ? beStart : beStart);
  const beBlock = be.slice(beStart, be.indexOf('\n\n', beStart) === -1 ? beEnd + 1 : be.indexOf('\n\n', beStart));

  /*
   * The `be` patterns match the SOURCE TEXT of a regex literal, so their own
   * brackets must be escaped. `/[^A-Za-z0-9]\]\//` was written unescaped, which
   * makes `[^A-Za-z0-9]` a character class — "any character except a letter or
   * digit" — and it matched nothing useful. The special-character rule read as
   * absent on both sides for that reason, which is a check silently answering a
   * different question.
   */
  const RULES = [
    { name: 'minimum length 8', fe: /min\(8,/, be: /min\(8,/ },
    { name: 'a lowercase letter', fe: /lowercaseRegex/, be: /regex\(\/\[a-z\]\// },
    { name: 'an uppercase letter', fe: /uppercaseRegex/, be: /regex\(\/\[A-Z\]\// },
    { name: 'a number', fe: /numberRegex/, be: /regex\(\/\[0-9\]\// },
    { name: 'a special character', fe: /specialCharRegex/, be: /regex\(\/\[\^A-Za-z0-9\]\// },
  ];

  const serverOnly = RULES.filter((r) => r.be.test(beBlock) && !r.fe.test(fe)).map((r) => r.name);
  if (serverOnly.length) {
    return `the server requires ${serverOnly.join(', ')} and the form does not — a password that passes the form comes back as a 422`;
  }

  const formOnly = RULES.filter((r) => r.fe.test(fe) && !r.be.test(beBlock)).map((r) => r.name);
  if (formOnly.length) {
    console.log(`       note: the form additionally requires ${formOnly.join(', ')}, which the server does not enforce`);
  }
  return true;
});

check('the password strength meter has one implementation', () => {
  /*
   * There were two, computing the same five checks: one inline in
   * `FormPasswordInput` (bars only) and one in a component nothing imported
   * (bars plus a named requirement checklist). The dead one was the better one.
   */
  const input = readIfPresent(`${FE}/components/ui/form/FormPasswordInput.tsx`);
  if (input === null) return 'FormPasswordInput was not found';
  const src = strip(input);
  if (/const getPasswordStrength|strengthColors\s*=/.test(src)) {
    return 'FormPasswordInput scores the password itself again, beside the shared meter';
  }
  return /PasswordStrengthMeter/.test(src)
    || 'the input renders no strength meter at all';
});


/* ================================================================== *
 *  FABRICATED LITERALS — the backend's own list, pointed at the frontend
 *
 *  `FORBIDDEN_LITERALS` already exists and is already shared between
 *  `tests/verify-fabricated.mjs` (write paths) and `seed/demoChecks.js`
 *  (seeded rows). It had never been pointed at the frontend, and the
 *  frontend is where the last one was hiding: `PromotionModal` sends
 *  `approvedBy: 'Sophia Chen (VP Eng) & HR Board'` on every promotion —
 *  the record of WHO APPROVED a promotion, hardcoded. Two sibling files
 *  carry comments saying this exact defect was fixed for reviewers; the
 *  promotion path was missed because nothing looked.
 *
 *  One list, two trees.
 * ================================================================== */
console.log('\nFabricated literals in the frontend');

const { FORBIDDEN_LITERALS } = await import('../src/seed/fabricatedLiterals.js');

/*
 * VALUE positions only, and the distinction is structural rather than a guess.
 *
 * `placeholder="e.g. VP of Engineering"` is a JSX attribute — display text, and
 * a perfectly good example in a form hint. `approvedBy: 'Sophia Chen …'` is an
 * object property VALUE that is submitted to an API. JSX attributes are written
 * with `=`, object properties with `:`, so the two are told apart by syntax and
 * not by a list of attribute names I happen to think of as display.
 *
 * An earlier version of this check classified by attribute NAME and dropped
 * `title: 'Imported via CSV'` as display text. It is not display text — it is a
 * value on a timeline event. Getting that wrong in the safe direction is still
 * getting it wrong, so the name heuristic is gone and anything legitimate needs
 * an entry below with a reason.
 */
const VALUE_POSITION = (literal) => {
  const L = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [
    new RegExp(`\\w+\\s*:\\s*['"\`][^'"\`]*${L}`),      // property value
    new RegExp(`(\\|\\||\\?\\?)\\s*['"\`][^'"\`]*${L}`), // fallback
    /*
     * Initialisers, NAMED rather than "anything after an equals sign".
     *
     * The first version of this line was `(useState|=)`, and the check's own
     * self-test rejected it in the same run: `placeholder="e.g. VP of
     * Engineering"` is also an equals sign followed by a quote. A JSX attribute
     * and an assignment are not told apart by the `=`; they are told apart by
     * what precedes it, so the declaration keyword or the hook call is what is
     * matched.
     */
    new RegExp(`(?:useState|useRef)\\s*\\(\\s*['"\`][^'"\`]*${L}`),
    new RegExp(`\\b(?:const|let|var)\\s+\\w+\\s*=\\s*['"\`][^'"\`]*${L}`),
  ];
};

/**
 * Pages behind `envConfig.showDemoCredentials`, which `config/env.config.ts`
 * forces false on production builds. A component gallery and an API playground:
 * fabricated data is their subject matter, not a leak.
 */
const DEMO_ONLY = /design-system|AuthHubPage/;

/**
 * Legitimate uses, each with a reason. Same discipline as every other allowlist
 * here: a reason is mandatory, and an entry whose line no longer matches must be
 * removed rather than left to excuse whatever moved into it.
 */
const LITERAL_EXEMPT = Object.freeze({
  "services/employee.service.ts:Imported":
    'the title of a timeline event recording a real CSV import — "Imported via CSV" describes what happened, and the literal it collides with is the seed\'s placeholder department name.',
});

function feFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) feFiles(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

const LIT_ROOT = FRONTEND_SRC;
const litFiles = fs.existsSync(LIT_ROOT) ? feFiles(LIT_ROOT) : [];
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const literalHits = [];
for (const file of litFiles) {
  const rel = path.relative(LIT_ROOT, file).replace(/\\/g, '/');
  if (DEMO_ONLY.test(rel)) continue;
  const lines = stripComments(fs.readFileSync(file, 'utf8')).split('\n');
  lines.forEach((line, i) => {
    for (const literal of FORBIDDEN_LITERALS) {
      if (!line.includes(literal)) continue;
      if (!VALUE_POSITION(literal).some((re) => re.test(line))) continue;
      literalHits.push({ rel, line: i + 1, literal, text: line.trim().slice(0, 120) });
    }
  });
}

check('the frontend tree was actually scanned', () => {
  /* Non-vacuity. "No fabricated literals" and "no files read" print the same. */
  if (!litFiles.length) return `no frontend sources found at ${LIT_ROOT}`;
  return litFiles.length >= 200 || `only ${litFiles.length} file(s) scanned`;
});

check('the shared literal list is non-empty and is the backend\'s own', () => (
  FORBIDDEN_LITERALS.length >= 15
    || `the shared list has only ${FORBIDDEN_LITERALS.length} entries`
));

check('the value-position rule separates a submitted value from display text', () => {
  /*
   * Executed, not assumed: a JSX attribute must not match and a property value
   * must. Without this the check could pass by matching nothing at all.
   */
  const display = [
    'placeholder="e.g. VP of Engineering"',
    'label="Emergency Contact Phone"',
    'title="Leave Activity & System Notifications"',
  ];
  const values = [
    ["approvedBy: 'Sophia Chen (VP Eng) & HR Board',", 'Sophia Chen'],
    ["const [employeeId, set] = useState<string>(employees[0]?.id || 'emp-001');", 'emp-001'],
    ["const approver = 'Sophia Chen';", 'Sophia Chen'],
  ];
  const lits = ['VP of Engineering', 'Emergency Contact', 'System Notification'];
  for (const line of display) {
    for (const lit of lits) {
      if (VALUE_POSITION(lit).some((re) => re.test(line))) {
        return `a JSX display attribute is being read as a submitted value: ${line}`;
      }
    }
  }
  for (const [line, lit] of values) {
    if (!VALUE_POSITION(lit).some((re) => re.test(line))) {
      return `a submitted value is not being read as one: ${line}`;
    }
  }
  return true;
});

check('no seed placeholder is submitted as a value from the frontend', () => {
  const unexplained = literalHits.filter((h) => !LITERAL_EXEMPT[`${h.rel}:${h.literal}`]);
  return unexplained.length === 0
    || unexplained.map((h) => `${h.rel}:${h.line} sends "${h.literal}" — ${h.text}`).join(' | ');
});

check('every literal exemption still matches something', () => {
  /* An exemption that has drifted excuses whatever is at that key now. */
  const stale = Object.keys(LITERAL_EXEMPT)
    .filter((key) => !literalHits.some((h) => `${h.rel}:${h.literal}` === key));
  return stale.length === 0 || `${stale.join(', ')} no longer matches any line`;
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
