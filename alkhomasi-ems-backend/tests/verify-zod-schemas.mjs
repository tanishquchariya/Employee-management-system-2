/**
 * Request schemas under zod 4.
 *
 * zod 4 applies `.default()` inside `.optional()` (so `.partial()` writes
 * every defaulted field on an update), makes `z.record(z.enum(...))`
 * exhaustive, and dropped `invalid_type_error` / `required_error` /
 * `errorMap`. Each would change behaviour without failing a type check.
 *
 *   NODE_ENV=test node tests/verify-zod-schemas.mjs
 */
import { z } from 'zod';

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); } else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}

const { patchOf } = await import('../src/utils/zodPatch.js');

// ---------------------------------------------------------------- every schema
console.log('\nNo optional field wraps a default (an absent key would be written)\n');
// The schemas the routes actually validate with: loading the app registers them.
await import('../src/models/index.js');
const { installMemoryDatabase } = await import('./helpers/memory-db.mjs');
await installMemoryDatabase();
const { createApp } = await import('../src/app.js');
createApp();
const { registeredSchemas } = await import('../src/middleware/validate.middleware.js');

/** Paths of optional nodes whose inner schema (past nullable) has a default. */
function optionalDefaults(schema, where, hits, seen = new Set()) {
  if (!schema?.def || seen.has(schema)) return;
  seen.add(schema);
  const { def } = schema;
  if (def.type === 'optional') {
    let inner = def.innerType;
    while (inner?.def?.type === 'nullable') inner = inner.def.innerType;
    if (inner?.def?.type === 'default') hits.push(where);
  }
  for (const key of ['innerType', 'in', 'out', 'element', 'valueType', 'keyType', 'left', 'right']) {
    if (def[key]) optionalDefaults(def[key], where, hits, seen);
  }
  if (def.type === 'object') for (const [k, v] of Object.entries(def.shape)) optionalDefaults(v, `${where}.${k}`, hits, seen);
  if (def.options) def.options.forEach((o, i) => optionalDefaults(o, `${where}|${i}`, hits, seen));
}

let schemasScanned = 0;
const hits = [];
let index = 0;
for (const schemas of registeredSchemas) {
  index += 1;
  for (const [source, schema] of Object.entries(schemas)) {
    if (!schema?.def) continue;
    schemasScanned += 1;
    const sample = schema.def.type === 'object' ? Object.keys(schema.def.shape).slice(0, 3).join(',') : schema.def.type;
    optionalDefaults(schema, `route schema #${index} ${source} (${sample})`, hits);
  }
}
check(`Scanned every route schema (non-vacuity: ${schemasScanned} from ${registeredSchemas.size} routes)`, schemasScanned > 150, String(schemasScanned));
check('No request schema applies a default to an absent optional key', hits.length === 0, hits.join('; '));

// ---------------------------------------------------------------- patchOf
console.log('\npatchOf\n');
const create = z.object({
  status: z.enum(['Active', 'Separated']).optional().default('Active'),
  address: z.string().max(5).optional().default(''),
  name: z.string().min(2, 'Name too short.'),
});
check('A plain .partial() WOULD write the defaults (the zod 4 behaviour this guards against)',
  JSON.stringify(create.partial().parse({ name: 'Ab' })) === '{"status":"Active","address":"","name":"Ab"}',
  JSON.stringify(create.partial().parse({ name: 'Ab' })));
check('patchOf writes only the keys sent', JSON.stringify(patchOf(create).parse({ name: 'Ab' })) === '{"name":"Ab"}',
  JSON.stringify(patchOf(create).parse({ name: 'Ab' })));
const tooShort = patchOf(create).safeParse({ name: 'A' });
check('patchOf keeps each field\'s validation and message', !tooShort.success && tooShort.error.issues[0].message === 'Name too short.',
  JSON.stringify(tooShort.error?.issues));
check('patchOf keeps enum validation', !patchOf(create).safeParse({ status: 'Retired' }).success);

const { updateEmployeeSchema } = await import('../src/modules/employees/employee.validation.js');
const phoneOnly = updateEmployeeSchema.body.parse({ phone: '9876543210' });
check('Updating only an employee\'s phone does not touch status, type, location or address',
  JSON.stringify(Object.keys(phoneOnly)) === '["phone"]', JSON.stringify(phoneOnly));

// ---------------------------------------------------------------- records
console.log('\nRecords keyed by an enum\n');
const matrix = [...registeredSchemas].map((v) => v.body).find((b) => b?.def?.shape?.matrix);
check('The role-matrix schema was found (non-vacuity)', Boolean(matrix));
const oneRole = matrix?.safeParse({ matrix: { 'Team Lead': ['leave.view'] } });
check('Saving the matrix for one role is accepted (zod 4 records keyed by an enum are exhaustive)',
  oneRole?.success === true, JSON.stringify(oneRole?.error?.issues));
check('An unknown role is still refused', matrix?.safeParse({ matrix: { Overlord: [] } }).success === false);

// ---------------------------------------------------------------- messages
console.log('\nCustom messages survive the zod 4 error API\n');
const { createSchema: createClientSchema } = await import('../src/modules/clients/client.validation.js');
const noTerms = createClientSchema?.body?.safeParse({});
const termsIssue = noTerms?.error?.issues.find((i) => i.path.join('.') === 'paymentTermsDays');
check('A missing required number says it is required', termsIssue?.message === 'Payment terms (days) are required.', termsIssue?.message);
const badTerms = createClientSchema?.body?.safeParse({ paymentTermsDays: 'soon' })?.error?.issues.find((i) => i.path.join('.') === 'paymentTermsDays');
check('A wrong type says what was expected', badTerms?.message === 'Payment terms must be a number of days.', badTerms?.message);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
process.exit(failed ? 1 : 0);
