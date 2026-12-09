/**
 * Guards for the derived unique-constraint tables in `tests/helpers/memory-db.mjs`.
 *
 * The defect: those tables were hand-written, which made the in-memory store a
 * SECOND SOURCE OF TRUTH about which constraints exist. It had drifted —
 * `PayrollRun`'s two partial unique indexes were absent, so the payroll
 * concurrency guard passed every test while refusing nothing, and
 * `CertificateLog.verificationToken` was missing too.
 *
 * Dependency-free: the derivation lives in `tests/helpers/derive-index-constraints.mjs`,
 * which imports nothing, and the model declarations are read from source. The
 * thing being guarded was wrong precisely because it could only be checked
 * where mongoose was installed.
 *
 *     npm test -- verify-index-derivation
 */
import { register } from 'node:module';
/* The real model files reach mongoose, winston, dotenv and zod. Stubbed, so the
 * declarations below are the ACTUAL declared objects rather than a copy of them
 * re-derived from source text — see the partialFilterExpression section. */
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';
import { deriveConstraints, UNSUPPORTED_REASONS } from './helpers/derive-index-constraints.mjs';

/* DYNAMIC: static imports resolve before register() runs. */
const mongoose = (await import('mongoose')).default;
const {
  assertPartialFiltersSupported,
  unsupportedPartialFilterOperators,
  PARTIAL_FILTER_OPERATORS,
} = await import('../src/db/partialFilters.js');
const { keySignature, sameFilter } = await import('../src/db/indexes.js');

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
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** The balanced `{...}` or `[...]` starting at `from`. */
function block(src, from, open = '{', close = '}') {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    if (src[i] === open) depth += 1;
    else if (src[i] === close) { depth -= 1; if (depth === 0) return src.slice(from, i + 1); }
  }
  return '';
}

/**
 * The unique indexes each model declares, read from the model SOURCE.
 *
 * Attribution is per schema VARIABLE, not per file. A first version attributed
 * every schema in a file to that file's last `mongoose.model()` call and
 * produced six findings that did not exist.
 */
const PARTIAL_PRESENT = Object.freeze({ partialFilterPresent: true });

function declaredFromSource() {
  const out = {};
  for (const file of fs.readdirSync('src/models')) {
    if (!file.endsWith('.model.js')) continue;
    const src = strip(read(path.join('src/models', file)));
    const varToModel = new Map();
    for (const m of src.matchAll(/mongoose\.model\(\s*'(\w+)'\s*,\s*(\w+)\s*\)/g)) varToModel.set(m[2], m[1]);

    for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*new mongoose\.Schema\(/g)) {
      const model = varToModel.get(m[1]);
      if (!model) continue;
      const body = block(src, src.indexOf('{', m.index + m[0].length - 1));
      for (const fm of body.matchAll(/(\w+):\s*\{[^{}]*unique:\s*true[^{}]*\}/g)) {
        (out[model] ??= []).push([{ [fm[1]]: 1 }, { unique: true }]);
      }
    }
    for (const m of src.matchAll(/(\w+)\.index\(\s*\{([^}]*)\}\s*,\s*/g)) {
      const model = varToModel.get(m[1]);
      if (!model) continue;
      const opts = block(src, src.indexOf('{', m.index + m[0].length - 1));
      if (!/unique:\s*true/.test(opts)) continue;
      const spec = Object.fromEntries([...m[2].matchAll(/(\w+):\s*(-?1)/g)].map((x) => [x[1], Number(x[2])]));
      const options = { unique: true };
      /*
       * PRESENT, contents not read here — and that is deliberate rather than a
       * shortcut. Parsing a nested object literal out of source text with a
       * regex is how `$ne: ''` stayed invisible: the old code substituted
       * `{ parsed: true }` and the suite then compared a placeholder against a
       * placeholder. The real contents are taken from the loaded schemas in the
       * `partialFilterExpression` section below, and the two derivations are
       * required to agree on WHICH indexes have one.
       */
      if (/partialFilterExpression/.test(opts)) options.partialFilterExpression = PARTIAL_PRESENT;
      (out[model] ??= []).push([spec, options]);
    }
  }
  return out;
}

console.log('Derivation');

check('the derivation is pure and importable with no dependencies', () => {
  const src = read('tests/helpers/derive-index-constraints.mjs');
  const imports = [...src.matchAll(/^import .*/gm)].map((m) => m[0]);
  return imports.length === 0 || `it imports: ${imports.join('; ')}`;
});

check('a single-field unique index becomes a single constraint', () => {
  const r = deriveConstraints([[{ email: 1 }, { unique: true }]], 'Probe');
  return (r.single.join(',') === 'email' && !r.compound.length && !r.unsupported.length)
    || JSON.stringify(r);
});

check('a compound unique index becomes a compound constraint', () => {
  const r = deriveConstraints([[{ employee: 1, date: 1 }, { unique: true }]], 'Probe');
  return (r.compound.length === 1 && r.compound[0].join('+') === 'employee+date' && !r.single.length)
    || JSON.stringify(r);
});

check('a non-unique index is ignored entirely', () => {
  const r = deriveConstraints([[{ createdAt: -1 }, {}], [{ actor: 1, createdAt: -1 }, {}]], 'Probe');
  return (!r.single.length && !r.compound.length && !r.unsupported.length) || JSON.stringify(r);
});

check('a partial unique index is UNSUPPORTED, not silently enforced', () => {
  /*
   * The direction matters. Enforcing it as unconditional would refuse the
   * SECOND RUN of a payroll cycle forever; dropping it silently is what let the
   * concurrency guard pass while refusing nothing. Neither — it is recorded.
   */
  const r = deriveConstraints([
    [{ cycleKey: 1, operation: 1 }, { unique: true, partialFilterExpression: { status: 'running' } }],
  ], 'PayrollRun');
  if (r.compound.length || r.single.length) return 'the partial index was enforced as if it were unconditional';
  if (r.unsupported.length !== 1) return `${r.unsupported.length} unsupported entries, expected 1`;
  const u = r.unsupported[0];
  return (u.model === 'PayrollRun' && u.fields.join('+') === 'cycleKey+operation' && u.reason === UNSUPPORTED_REASONS.partial)
    || JSON.stringify(u);
});

console.log('\nAgainst the real model declarations');

const DECLARED = declaredFromSource();

check('the model sources parsed at all', () => {
  const models = Object.keys(DECLARED);
  return models.length >= 12 || `only ${models.length} model(s) with unique indexes found; the checks below would be vacuous`;
});

check('the two constraints the hand-written tables were missing are now derived', () => {
  /*
   * The specific drift that prompted this. Named, because "the derivation works"
   * is a claim about a function and this is a claim about the defect.
   */
  const problems = [];

  const run = deriveConstraints(DECLARED.PayrollRun ?? [], 'PayrollRun');
  if (run.unsupported.length !== 2) {
    problems.push(`PayrollRun: ${run.unsupported.length} unsupported constraint(s), expected 2`);
  }
  if (run.single.length || run.compound.length) {
    problems.push('PayrollRun: a partial index is being enforced unconditionally');
  }

  const cert = deriveConstraints(DECLARED.CertificateLog ?? [], 'CertificateLog');
  if (!cert.single.includes('verificationToken')) {
    problems.push(`CertificateLog: verificationToken not derived (got ${cert.single.join(', ') || 'nothing'})`);
  }
  return problems.length === 0 || problems.join('; ');
});

check('every model with a declared unique index produces a constraint or an unsupported entry', () => {
  // Nothing may be silently dropped: a declared constraint is enforced or named.
  const lost = [];
  for (const [model, indexes] of Object.entries(DECLARED)) {
    const r = deriveConstraints(indexes, model);
    const produced = r.single.length + r.compound.length + r.unsupported.length;
    if (produced !== indexes.length) {
      lost.push(`${model}: ${indexes.length} declared, ${produced} accounted for`);
    }
  }
  return lost.length === 0 || lost.join('; ');
});

console.log('\nmemory-db wiring');

check('memory-db no longer carries hand-written constraint tables', () => {
  const code = strip(read('tests/helpers/memory-db.mjs'));
  if (/const UNIQUE = \{\s*\w+:/.test(code)) return 'the UNIQUE table has literal entries again';
  if (/const COMPOUND = \{\s*\w+:/.test(code)) return 'the COMPOUND table has literal entries again';
  return /deriveConstraints\(/.test(code) || 'memory-db does not derive its constraints';
});

check('the tables are derived BEFORE the models are installed', () => {
  // `persist` reads them on every write. Deriving afterwards would enforce
  // nothing on the first rows written.
  const code = strip(read('tests/helpers/memory-db.mjs'));
  const body = code.slice(code.indexOf('export function installMemoryDatabase'));
  const derive = body.indexOf('deriveAllConstraints()');
  const install = body.indexOf('.forEach(install)');
  if (derive === -1) return 'constraints are never derived at install time';
  return derive < install || 'models are installed before the constraints are derived';
});

check('every in-memory harness reports its unenforced constraints', () => {
  /*
   * The report is the point. A harness that installs the store and never says
   * which constraints are inert lets an unenforced one pass as enforced — the
   * failure this whole change exists to close.
   */
  const harnesses = ['tests/verify-authz.mjs', 'tests/verify-e2e.mjs', 'tests/verify-config.mjs', 'tests/verify-fabricated.mjs'];
  const silent = harnesses.filter((f) => {
    const code = strip(read(f));
    return /installMemoryDatabase\(\)/.test(code) && !/assertIndexConstraintsVerified\(/.test(code);
  });
  if (silent.length) return `${silent.join(', ')} install the store without reporting what it cannot enforce`;
  // Non-vacuity: the list must actually name files that install the store.
  const installers = harnesses.filter((f) => /installMemoryDatabase\(\)/.test(strip(read(f))));
  return installers.length === harnesses.length
    || `only ${installers.length} of ${harnesses.length} listed harnesses install the store; the list is stale`;
});

check('the report names the constraint, not just a count', () => {
  const code = strip(read('tests/helpers/memory-db.mjs'));
  /*
   * Scoped to the PRINTING block. `u.model` and `u.fields` also appear in the
   * `unverified` list built above it, so a file-wide match survived the names
   * being removed from the output — the same string-not-behaviour mistake this
   * session keeps producing.
   */
  const body = code.slice(code.indexOf('export function assertIndexConstraintsVerified'));
  /* The guard used to be `if (!silent && unverified.length)` and is now
   * `if (!silent)`, because the inventory line prints whether or not anything
   * is unverified — "all 14 accounted for" is the answer a reader wants most. */
  const at = body.indexOf('if (!silent)');
  if (at === -1) return 'the report has no printing block';
  const printing = body.slice(at, body.indexOf('return {', at));
  if (!/u\.model/.test(printing) || !/u\.fields/.test(printing)) {
    return 'the printed report does not name which constraints are inert, only how many';
  }
  return /has not been exercised/.test(printing)
    || 'the report does not say what an unenforced constraint means for a test that relied on it';
});

check('the report returns rather than throws', () => {
  // Same discipline as the aggregation guard: a harness that cannot enforce one
  // constraint should still run its other assertions.
  const code = strip(read('tests/helpers/memory-db.mjs'));
  const body = code.slice(code.indexOf('export function assertIndexConstraintsVerified'));
  const end = body.indexOf('\n}');
  return !/throw /.test(body.slice(0, end))
    || 'the report throws, which would stop harnesses from running their other assertions';
});

check('the inventory states how many constraints EXIST, not only how many were handled', () => {
  const code = strip(read('tests/helpers/memory-db.mjs'));
  const body = code.slice(code.indexOf('export function assertIndexConstraintsVerified'));
  if (!/let declared = 0;/.test(body)) {
    return 'the report gives an enforced count and an unverified count with nothing to check them against';
  }
  /*
   * Counted from the SAME schemas the derivation reads — rule 4. A number typed
   * here would pass as soon as a model gained an index, which is the moment it
   * most needs to fail.
   */
  /*
   * The first version of this matched `Model\.schema\?\.indexes\(\)` — a spelling
   * that appears nowhere: the source tests `Model.schema?.indexes === 'function'`
   * (no parens) and then calls `Model.schema.indexes()` (no `?.`). Matching a
   * spelling rather than the behaviour, for the umpteenth time. What matters is
   * that the total is counted by walking the registered models and filtering on
   * the index option, so that is what is asserted.
   */
  const counting = body.slice(body.indexOf('let declared = 0;'), body.indexOf('const accountedFor'));
  if (!/Object\.values\(mongoose\.models\)/.test(counting)) {
    return 'the declared total does not walk the registered models';
  }
  return /options\.unique/.test(counting) && /\.indexes\(\)/.test(counting)
    || 'the declared total is not read from the schemas\' own index declarations';
});

check('a constraint reaching neither list is reported as a mismatch', () => {
  const code = strip(read('tests/helpers/memory-db.mjs'));
  const body = code.slice(code.indexOf('export function assertIndexConstraintsVerified'));
  if (!/const unaccounted = declared - accountedFor;/.test(body)) {
    return 'nothing compares the declared total against what was handled';
  }
  return /if \(unaccounted !== 0\)[\s\S]{0,300}MISMATCH/.test(body)
    || 'the difference is computed and never reported — which is the same as not computing it';
});

check('the inventory numbers are returned, not only printed', () => {
  /* A suite running with `silent: true` still has to be able to assert on them,
   * and a caller that can only read them off stdout cannot. */
  const code = strip(read('tests/helpers/memory-db.mjs'));
  const body = code.slice(code.indexOf('export function assertIndexConstraintsVerified'));
  const ret = body.slice(body.indexOf('return {'));
  return /declared/.test(ret) && /unaccounted/.test(ret)
    || 'the declared total and the mismatch are printed but not returned';
});


/* ================================================================== *
 *  partialFilterExpression — what MongoDB will actually accept
 *
 *  `PayrollRun` declared `$ne: ''`. MongoDB rewrites that to
 *  `$not { $eq }`, refuses it, and `createIndex` fails — so the index
 *  never existed and the uniqueness it enforces never applied. Every
 *  check that looked at it compared the declaration against a fixture
 *  built from the same declaration, which can only agree with itself.
 *  These run against the declared objects and a written-down operator
 *  list, with no database.
 * ================================================================== */
console.log('\npartialFilterExpression');

/* Loading the models is what registers them. Enumerated from the directory:
 * a model added later must be covered without anyone remembering. */
const MODEL_FILES = fs.readdirSync('src/models').filter((f) => f.endsWith('.model.js'));
const loadFailures = [];
for (const file of MODEL_FILES) {
  try { await import(`../src/models/${file}`); } catch (err) { loadFailures.push(`${file}: ${err.message}`); }
}

check('every model file loads, so nothing is checked by omission', () => (
  loadFailures.length === 0 || loadFailures.join('; ')
));

check('the loaded registry is not empty', () => {
  const n = Object.keys(mongoose.models).length;
  return n >= 10 || `only ${n} model(s) registered; every check below would be vacuous`;
});

check('the stub records index declarations rather than discarding them', () => {
  /*
   * It returned `this` and had no `indexes()` at all, which is why the contents
   * of a partial filter could not be seen offline. Non-vacuity for everything
   * below: if nothing is recorded, no unsupported operator can be found.
   *
   * Counting declarations is NOT enough — a stub that records only the implicit
   * single-field indexes from `unique: true` paths still reaches a plausible
   * total while every explicit `.index()` call is discarded, which is exactly
   * the blind spot being closed. So the two shapes that can ONLY come from an
   * explicit call are required by name.
   */
  const all = Object.values(mongoose.models).flatMap((M) => M.schema?.indexes?.() ?? []);
  const compound = all.filter(([spec]) => Object.keys(spec ?? {}).length > 1).length;
  const partial = all.filter(([, o = {}]) => o.partialFilterExpression).length;
  if (!compound) return 'no compound index is visible — explicit .index() calls are being discarded';
  if (!partial) return 'no partial index is visible — the operator checks below would pass trivially';
  /* The floor stays low deliberately: a number near the current total would go
   * stale the first time a model is removed, and the two structural assertions
   * above are what actually close the blind spot. For the record, this stub
   * reports 33 models and 90 declared indexes — the same figures the seed
   * printed against a real MongoDB on 2026-09-13. */
  return all.length >= 15 || `only ${all.length} index declaration(s) visible`;
});

check('the source scan and the loaded schemas agree on which indexes are partial', () => {
  /* Two independent derivations of the same fact. If the regex scan drifts from
   * what the models actually declare, this is what says so. */
  const fromSource = new Set();
  for (const [model, indexes] of Object.entries(DECLARED)) {
    for (const [spec, options = {}] of indexes) {
      if (options.partialFilterExpression) fromSource.add(`${model}{${Object.keys(spec).join('+')}}`);
    }
  }
  const fromSchema = new Set();
  for (const [name, Model] of Object.entries(mongoose.models)) {
    for (const [spec, options = {}] of Model.schema?.indexes?.() ?? []) {
      if (options.unique === true && options.partialFilterExpression) {
        fromSchema.add(`${name}{${Object.keys(spec).join('+')}}`);
      }
    }
  }
  if (!fromSchema.size) return 'no partial unique index found in the loaded schemas';
  const onlySource = [...fromSource].filter((k) => !fromSchema.has(k));
  const onlySchema = [...fromSchema].filter((k) => !fromSource.has(k));
  return (!onlySource.length && !onlySchema.length)
    || `source-only: ${onlySource.join(', ') || 'none'}; schema-only: ${onlySchema.join(', ') || 'none'}`;
});

check('the operator list is written down, not derived from the schemas', () => {
  /* Deriving the permitted set from what the models happen to use would have
   * declared `$ne` permitted, which is the original defect with extra steps. */
  const src = strip(read('src/db/partialFilters.js'));
  if (/mongoose|schema|models/i.test(src.slice(0, src.indexOf('export function')))) {
    return 'the allowlist module reads the schemas';
  }
  return PARTIAL_FILTER_OPERATORS.includes('$eq') && !PARTIAL_FILTER_OPERATORS.includes('$ne')
    || `unexpected allowlist: ${PARTIAL_FILTER_OPERATORS.join(' ')}`;
});

check('$ne is rejected — the exact expression that failed on MongoDB', () => {
  const bad = unsupportedPartialFilterOperators({ idempotencyKey: { $type: 'string', $ne: '' } });
  return bad.join(',') === '$ne' || `got [${bad.join(',')}]`;
});

check('the replacement expression is accepted', () => {
  const bad = unsupportedPartialFilterOperators({ idempotencyKey: { $type: 'string', $gt: '' } });
  return bad.length === 0 || `got [${bad.join(',')}]`;
});

check('a bare value is an implicit $eq and is permitted', () => (
  unsupportedPartialFilterOperators({ status: 'running' }).length === 0 || 'a plain equality was rejected'
));

check('an unsupported operator is found when NESTED, not only at the top', () => {
  /* The one that broke this codebase was two levels down. A check that only
   * looked at top-level keys would have passed it. */
  const bad = unsupportedPartialFilterOperators({ $and: [{ a: { $not: { $eq: 1 } } }, { b: { $exists: true } }] });
  return bad.join(',') === '$not' || `got [${bad.join(',')}]`;
});

check('$or and $in are refused by default and permitted only on opt-in', () => {
  /* Accepted on 6.0, rejected on 5.0 — and the failure is a silently missing
   * constraint, so the default has to be the strict one. */
  const off = unsupportedPartialFilterOperators({ $or: [{ a: 1 }] });
  const on = unsupportedPartialFilterOperators({ $or: [{ a: 1 }] }, { allowMongo60: true });
  if (off.join(',') !== '$or') return `default should refuse $or, got [${off.join(',')}]`;
  return on.length === 0 || `opt-in should permit $or, got [${on.join(',')}]`;
});

check('every declared partial filter in this codebase is one MongoDB accepts', () => {
  const result = assertPartialFiltersSupported(mongoose.models);
  /* Derived, not asserted as a literal: every partial filter the loaded schemas
   * declare must be the number the guard reports having examined. A guard that
   * skipped one would report fewer. */
  const declared = Object.values(mongoose.models)
    .flatMap((M) => M.schema?.indexes?.() ?? [])
    .filter(([, o = {}]) => o.partialFilterExpression).length;
  if (declared < 2) return `only ${declared} partial filter(s) declared; PayrollRun alone declares 2`;
  return result.filtersChecked === declared
    || `${declared} partial filter(s) declared but the guard examined ${result.filtersChecked}`;
});

check('the guard THROWS on a bad filter rather than returning a report', () => {
  /* A seed that carries on past this produces a database that looks complete
   * and enforces less than it claims. */
  const planted = {
    Probe: { schema: { indexes: () => [[{ a: 1 }, { unique: true, partialFilterExpression: { a: { $ne: '' } } }]] } },
  };
  try {
    assertPartialFiltersSupported(planted);
    return 'NOT CAUGHT — a $ne filter was accepted';
  } catch (err) {
    return /\$ne/.test(err.message) && /Probe/.test(err.message)
      || `threw, but without naming the operator or the model: ${err.message}`;
  }
});

check('the guard refuses an empty registry rather than passing', () => {
  try { assertPartialFiltersSupported({}); return 'an empty registry passed'; }
  catch (err) { return /no mongoose models/i.test(err.message) || err.message; }
});

check('db:setup runs the guard BEFORE it builds any index', () => {
  const src = strip(read('src/db/indexes.js'));
  const body = src.slice(src.indexOf('export async function syncIndexes'));
  const guard = body.indexOf('assertPartialFiltersSupported(');
  const build = body.indexOf('createIndex(');
  if (guard === -1) return 'the index sync never checks the filters';
  if (build === -1) return 'createIndex is not called in syncIndexes any more';
  return guard < build || 'indexes are built before the filters are checked';
});

/* ================================================================== *
 *  keySignature — a text index is not stored the way it is declared
 * ================================================================== */
console.log('\nIndex signatures');

check('a declared text index and the built one produce the same signature', () => {
  /*
   * MongoDB returns a text index as `key: { _fts: 'text', _ftsx: 1 }` with the
   * field names moved into `weights`. The first version built its signature
   * from `key` alone, so no text index could ever match one — and the first
   * fresh install reported Employee's as "was not built" about an index that had
   * just been built correctly.
   */
  const declared = keySignature({ firstName: 'text', lastName: 'text', email: 'text' });
  const built = keySignature(
    { _fts: 'text', _ftsx: 1 },
    { email: 1, firstName: 1, lastName: 1 }
  );
  return declared === built || `declared ${declared} !== built ${built}`;
});

check('the signature is order-independent for the text fields only', () => {
  const a = keySignature({ b: 'text', a: 'text' });
  const b = keySignature({ a: 'text', b: 'text' });
  return a === b || `${a} !== ${b}`;
});

check('a compound text index keeps its non-text fields and their order', () => {
  const declared = keySignature({ department: 1, name: 'text' });
  const built = keySignature({ department: 1, _fts: 'text', _ftsx: 1 }, { name: 1 });
  if (declared !== built) return `declared ${declared} !== built ${built}`;
  return /^department:1\|text\(name\)$/.test(declared) || `unexpected shape: ${declared}`;
});

check('an ordinary index signature is unchanged, and order still matters', () => {
  if (keySignature({ employee: 1, date: -1 }) !== 'employee:1|date:-1') return 'plain signature changed shape';
  return keySignature({ employee: 1, date: -1 }) !== keySignature({ date: -1, employee: 1 })
    || 'field order stopped mattering for a compound index';
});

check('a text index does NOT collide with a plain index over the same fields', () => (
  keySignature({ title: 'text' }) !== keySignature({ title: 1 })
    || 'a text index and a regular index on the same field share a signature'
));

check('sameFilter compares NESTED operators', () => {
  /*
   * It was `JSON.stringify(a, Object.keys(a).sort())` — the second argument is a
   * replacer, not a sort order, and an array there whitelists property names at
   * every level. Both filters below serialised to `{"idempotencyKey":{}}`, so
   * any two filters over the same field compared equal.
   */
  const declared = { idempotencyKey: { $type: 'string', $gt: '' } };
  const different = { idempotencyKey: { $type: 'string', $ne: 'anything-at-all' } };
  if (sameFilter(declared, different)) return 'two different filters still compare equal';
  return sameFilter(declared, { idempotencyKey: { $gt: '', $type: 'string' } })
    || 'the same filter in a different key order compares unequal';
});

check('sameFilter still treats absent and absent as equal, and absent and present as not', () => {
  if (!sameFilter(undefined, undefined)) return 'two non-partial indexes compare unequal';
  return !sameFilter({ a: 1 }, undefined) || 'a partial index matched a non-partial one';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
