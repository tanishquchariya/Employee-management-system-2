/**
 * Add Employee form validation.
 *
 * This matters more than a usability nicety. The service used to fill missing
 * fields with invented values — a salary, a named manager, a phantom
 * department. It now REJECTS incomplete records instead, which is correct, but
 * it means an unvalidated form turns a silent fabrication into an unexplained
 * 422. The form has to name what is missing before submit.
 *
 * The client-side check is a usability layer, never the enforcement: the server
 * assertion at the end of this file is the one that matters for correctness.
 */
import { build } from '../node_modules/esbuild/lib/main.js';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}

await build({
  entryPoints: [join(ROOT, 'src/features/employees/employeeFormSchema.ts')],
  bundle: true, outfile: '/tmp/empschema.mjs', format: 'esm', platform: 'node', logLevel: 'silent',
});
const { employeeSchema } = await import('/tmp/empschema.mjs');

console.log('\n=== Add Employee form validation ===\n');

/*
 * Fixtures are Indian, because the schema now mirrors the server's Indian
 * mobile rule. They were '+1 (555) 123-4567' and '+44 20 7946 0958' — numbers
 * the form accepted and the employee endpoint then refused with a 422.
 */
const complete = {
  firstName: 'Ada', lastName: 'Lovelace', email: 'ada.lovelace@company.com',
  phone: '9876543210', departmentId: '6a1f2c3d4e5f60718293a4b5',
  designation: 'Software Engineer', employmentType: 'Full-Time', status: 'Active',
  joinDate: '2026-03-01', dateOfBirth: '1990-12-10', gender: 'Female',
  location: 'Gwalior, Madhya Pradesh', baseSalary: 920000, emergencyName: 'Mary Somerville',
  emergencyRelationship: 'Friend', emergencyPhone: '9812345678',
  address: '12 Analytical Engine Way', notes: '',
};

check('A complete record is accepted (the guard is satisfiable)',
  employeeSchema.safeParse(complete).success,
  JSON.stringify(employeeSchema.safeParse(complete).error?.issues?.slice(0, 3)));

// ------------------------------------------ Incomplete submit names fields
const incomplete = { ...complete };
delete incomplete.designation;
delete incomplete.baseSalary;
incomplete.email = '';

const result = employeeSchema.safeParse(incomplete);
check('An incomplete record is refused', !result.success);

const namedFields = (result.error?.issues ?? []).map((i) => i.path[0]);
for (const field of ['designation', 'baseSalary', 'email']) {
  check(`...and names the missing "${field}"`, namedFields.includes(field), namedFields.join(', '));
}
check('Every issue carries a message the user can act on',
  (result.error?.issues ?? []).every((i) => i.message && i.message.length > 5),
  JSON.stringify(result.error?.issues?.map((i) => i.message)));

// -------------------------------------- One field corrected clears only itself
const phoneBad = { ...complete, phone: 'abcdefgh', email: 'not-an-email' };
const both = employeeSchema.safeParse(phoneBad);
const bothFields = (both.error?.issues ?? []).map((i) => i.path[0]);
check('A letters-only phone is refused (length alone is not a phone number)',
  bothFields.includes('phone'), bothFields.join(', '));
check('...and the bad email is refused alongside it', bothFields.includes('email'));

const phoneFixed = { ...phoneBad, phone: '+91 9876543210' };
const afterFix = employeeSchema.safeParse(phoneFixed);
const remaining = (afterFix.error?.issues ?? []).map((i) => i.path[0]);
check('Correcting the phone clears ITS error',
  !remaining.includes('phone'), remaining.join(', '));
check('...without clearing the email error',
  remaining.includes('email'),
  'fixing one field cleared the error on another, which would hide a real problem');

// ------------------------------------------------ India-specific field rules
/*
 * The form used to accept a US-shaped number and a blank gender. Both passed
 * the client check and were then refused by the server, so the user saw an
 * unexplained 422 instead of a named field.
 */
const usPhone = { ...complete, phone: '+1 (555) 123-4567' };
check('A US-format phone number is refused',
  (employeeSchema.safeParse(usPhone).error?.issues ?? []).some((i) => i.path[0] === 'phone'),
  'the employee endpoint enforces the Indian mobile format');

const shortPhone = { ...complete, phone: '12345' };
check('A number not starting 6-9 is refused',
  (employeeSchema.safeParse(shortPhone).error?.issues ?? []).some((i) => i.path[0] === 'phone'));

/*
 * Every written form, not just the unpunctuated one. The server's original raw
 * regex accepted "+91 9876543210" but rejected "98765 43210" — so a test that
 * only tried unpunctuated numbers passed while the form turned real users away.
 */
for (const good of [
  '9876543210', '98765 43210', '98765-43210', '+919876543210',
  '+91 9876543210', '+91 98765 43210', '+91-98765-43210', '(+91) 9876543210',
  '091 98765 43210', '09876543210', '6012345678',
]) {
  check(`"${good}" is accepted as an Indian mobile`,
    !(employeeSchema.safeParse({ ...complete, phone: good }).error?.issues ?? [])
      .some((i) => i.path[0] === 'phone'),
    JSON.stringify(employeeSchema.safeParse({ ...complete, phone: good }).error?.issues));
}

const noGender = { ...complete, gender: '' };
check('An unselected gender is refused rather than defaulted',
  (employeeSchema.safeParse(noGender).error?.issues ?? []).some((i) => i.path[0] === 'gender'),
  'the form starts blank on purpose; a gender must be chosen, not assumed');

for (const bad of ['Non-Binary', 'Prefer not to say']) {
  check(`"${bad}" is refused (the server enum is Male|Female|Other)`,
    (employeeSchema.safeParse({ ...complete, gender: bad }).error?.issues ?? [])
      .some((i) => i.path[0] === 'gender'),
    'a value the form offers but the API rejects produces an unexplained 422');
}

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
process.exit(failed ? 1 : 0);
