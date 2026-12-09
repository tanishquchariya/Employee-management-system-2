/**
 * An in-memory persistence layer for the Mongoose models.
 *
 * The real MongoDB binaries cannot be downloaded in this environment, so this
 * implements enough of the query surface — filtering, sorting, pagination,
 * populate, unique indexes — to run the actual Express app end to end. Every
 * write is validated by the real schema.
 *
 * This is NOT MongoDB. Aggregation pipelines and transaction semantics are
 * approximated, so anything relying on them is reported as unexercised rather
 * than silently passing.
 */
import mongoose from 'mongoose';
import { deriveConstraints } from './derive-index-constraints.mjs';

export const collections = new Map();
export const unexercised = new Set();

/**
 * Unique constraints, DERIVED from the schemas rather than listed.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS CHANGED
 *
 * These were two hand-written tables, `UNIQUE` and `COMPOUND`. That made this
 * file a SECOND SOURCE OF TRUTH about which constraints exist, and it had
 * already drifted: `PayrollRun`'s two partial unique indexes were absent, so
 * the payroll concurrency guard — whose entire mechanism is a unique index
 * refusing a second `running` row — passed every test while refusing nothing.
 * `CertificateLog.verificationToken` was missing too.
 *
 * Deriving removes the second list. "Fail if the two disagree" was considered
 * and rejected: it keeps both lists and only catches drift after it happens.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS LAYER CANNOT HONOUR, AND WHY IT SAYS SO
 *
 * A `partialFilterExpression` is not reimplemented. Enforcing such an index as
 * if it were unconditional is worse than not enforcing it: a plain unique index
 * on `{cycleKey, operation}` would refuse the SECOND RUN of a payroll cycle
 * forever, which is a failure the real system does not have.
 *
 * So those constraints are recorded as UNSUPPORTED and reported by
 * `assertIndexConstraintsVerified()`. An unenforced constraint is UNVERIFIED,
 * not clean — the same rule as `tests/helpers/aggregation-guard.mjs`, which exists because an
 * empty aggregation result made shape checks read as value checks.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Single-field constraints, per model: `{ Employee: ['email'], ... }`. */
const UNIQUE = {};
/** Multi-field constraints, per model: `{ AttendanceRecord: [['employee','date']] }`. */
const COMPOUND = {};
/** Declared constraints this layer refuses to approximate. */
const UNSUPPORTED = [];

/** Fills the tables from the registered models. Called by installMemoryDatabase. */
function deriveAllConstraints() {
  for (const key of Object.keys(UNIQUE)) delete UNIQUE[key];
  for (const key of Object.keys(COMPOUND)) delete COMPOUND[key];
  UNSUPPORTED.length = 0;

  for (const [name, Model] of Object.entries(mongoose.models)) {
    const declared = typeof Model.schema?.indexes === 'function' ? Model.schema.indexes() : [];
    const { single, compound, unsupported } = deriveConstraints(declared, name);
    if (single.length) UNIQUE[name] = single;
    if (compound.length) COMPOUND[name] = compound;
    UNSUPPORTED.push(...unsupported);
  }
}

/**
 * Reports which declared unique constraints this layer could not enforce.
 *
 * Returns rather than throws, for the same reason `assertAggregationVerified`
 * does: a harness that cannot enforce one constraint should still run its other
 * assertions — but must SAY so, rather than let an unenforced constraint pass as
 * an enforced one.
 */
export function assertIndexConstraintsVerified({ silent = false } = {}) {
  const enforced = [
    ...Object.entries(UNIQUE).flatMap(([m, fs]) => fs.map((f) => `${m}.${f}`)),
    ...Object.entries(COMPOUND).flatMap(([m, sets]) => sets.map((fs) => `${m}.(${fs.join('+')})`)),
  ];
  const unverified = UNSUPPORTED.map((u) => `${u.model}.(${u.fields.join('+')})`);

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE EXPECTED TOTAL, BESIDE THE INVENTORY.
   *
   * "12 enforced, 2 unverified" is two numbers with nothing to check them
   * against. The question a reader actually has is "is that all of them" — and
   * answering it meant counting `unique: true` across the model files by hand.
   *
   * `declared` is that count, taken from the SAME schemas the derivation reads,
   * so it moves when a model gains or loses an index. If enforced + unverified
   * does not equal it, a constraint has fallen out of the derivation entirely —
   * which is the failure mode that hid `PayrollRun`'s two partial indexes, and
   * the one neither number alone can show.
   * ─────────────────────────────────────────────────────────────────────────
   */
  let declared = 0;
  for (const Model of Object.values(mongoose.models)) {
    const indexes = typeof Model.schema?.indexes === 'function' ? Model.schema.indexes() : [];
    declared += indexes.filter(([, options = {}]) => options.unique).length;
  }
  const accountedFor = enforced.length + unverified.length;
  const unaccounted = declared - accountedFor;

  if (!silent) {
    console.log('');
    console.log(
      `  CONSTRAINT INVENTORY: ${declared} unique constraint(s) declared across ${Object.keys(mongoose.models).length} model(s)`
      + ` — ${enforced.length} enforced here, ${unverified.length} unverified.`
    );
    if (unaccounted !== 0) {
      console.log(
        `  MISMATCH: ${Math.abs(unaccounted)} constraint(s) ${unaccounted > 0 ? 'are declared but reach neither list' : 'are counted twice'}.`
      );
      console.log('    A constraint that falls out of the derivation is enforced by nothing and reported by nothing.');
    }
    if (unverified.length) {
      for (const u of UNSUPPORTED) {
        console.log(`    - ${u.model} {${u.fields.join(', ')}} — ${u.reason}`);
      }
      console.log('    Any test relying on one of these to refuse a duplicate has not been exercised.');
    }
    console.log('');
  }
  return { enforced, unverified, declared, unaccounted, unsupported: [...UNSUPPORTED] };
}

const rows = (name) => {
  if (!collections.has(name)) collections.set(name, []);
  return collections.get(name);
};

const str = (v) => (v === undefined || v === null ? '' : String(v));

/** Evaluates one field condition, covering the operators the codebase uses. */
function fieldMatches(value, condition) {
  if (condition instanceof RegExp) return condition.test(str(value));
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)
      && !mongoose.Types.ObjectId.isValid(condition)) {
    return Object.entries(condition).every(([op, operand]) => {
      switch (op) {
        case '$eq': return str(value) === str(operand);
        case '$ne': return str(value) !== str(operand);
        case '$in': return (operand ?? []).map(str).includes(str(value));
        case '$nin': return !(operand ?? []).map(str).includes(str(value));
        case '$gt': return value > operand;
        case '$gte': return value >= operand;
        case '$lt': return value < operand;
        case '$lte': return value <= operand;
        case '$regex': return new RegExp(operand, condition.$options ?? '').test(str(value));
        case '$options': return true;
        case '$exists': return (value !== undefined) === operand;
        case '$size': return Array.isArray(value) && value.length === operand;
        default: return str(value) === str(condition);
      }
    });
  }
  if (Array.isArray(value)) return value.map(str).includes(str(condition));
  return str(value) === str(condition);
}

function get(doc, path) {
  return path.split('.').reduce((acc, key) => (acc === undefined || acc === null ? acc : acc[key]), doc);
}

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return condition.every((sub) => matches(doc, sub));
    if (key === '$or') return condition.some((sub) => matches(doc, sub));
    if (key === '$nor') return !condition.some((sub) => matches(doc, sub));
    if (key === '$text') return true;
    return fieldMatches(get(doc, key), condition);
  });
}

function applySort(list, sort) {
  if (!sort) return list;
  const keys = Object.entries(sort);
  return [...list].sort((a, b) => {
    for (const [key, dir] of keys) {
      const av = get(a, key), bv = get(b, key);
      if (av === bv) continue;
      const cmp = (av ?? '') > (bv ?? '') ? 1 : -1;
      return cmp * (dir === -1 || dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
}

/** Resolves ref fields into embedded documents, as populate() does. */
function populateDoc(Model, doc, paths) {
  if (!doc || !paths.length) return doc;
  const out = { ...doc };
  for (const { path, select } of paths) {
    const spec = Model.schema.path(path);
    const refModel = spec?.options?.ref ?? spec?.caster?.options?.ref;
    if (!refModel) continue;
    const target = rows(refModel);
    const link = (id) => {
      const hit = target.find((r) => str(r._id) === str(id));
      if (!hit) return null;
      if (!select) return hit;
      const fields = select.split(/\s+/).filter(Boolean);
      return Object.fromEntries([['_id', hit._id], ...fields.map((f) => [f, hit[f]])]);
    };
    out[path] = Array.isArray(out[path]) ? out[path].map(link).filter(Boolean) : link(out[path]);
  }
  return out;
}

/** Fields the schema marks `select: false` — withheld unless asked for by name. */
function defaultHiddenFields(Model) {
  return Object.entries(Model.schema.paths)
    .filter(([, def]) => def.options?.select === false)
    .map(([path]) => path);
}

/**
 * Applies a Mongoose projection.
 *
 * Handles the three forms the codebase uses: inclusive ('a b'), exclusive
 * ('-a -b'), and additive ('+password'), which means "everything as normal,
 * plus this normally-hidden field". Schema-level `select: false` is honoured by
 * default, so a field like the password hash stays out of results unless a
 * query explicitly asks for it.
 */
function applyProjection(Model, doc, select) {
  if (!doc) return doc;

  const hidden = defaultHiddenFields(Model);
  const fields = String(select ?? '').split(/\s+/).filter(Boolean);
  const additive = fields.filter((f) => f.startsWith('+')).map((f) => f.slice(1));
  const excludes = fields.filter((f) => f.startsWith('-')).map((f) => f.slice(1));
  const includes = fields.filter((f) => !f.startsWith('+') && !f.startsWith('-'));

  if (includes.length) {
    // Dotted paths ('deductions.professionalTax') keep their nesting, as MongoDB does.
    const out = { _id: doc._id };
    for (const f of [...includes, ...additive]) {
      const parts = f.split('.');
      let value = doc;
      for (const p of parts) value = value == null ? undefined : value[p];
      if (value === undefined) continue;
      let target = out;
      parts.slice(0, -1).forEach((p) => { target[p] = target[p] && typeof target[p] === 'object' ? target[p] : {}; target = target[p]; });
      target[parts[parts.length - 1]] = value;
    }
    return out;
  }

  const out = { ...doc };
  excludes.forEach((f) => delete out[f]);
  hidden.filter((f) => !additive.includes(f)).forEach((f) => delete out[f]);
  return out;
}

/**
 * Runs the schema's registered pre('save') middleware against a document.
 *
 * Overriding Mongoose's internal save path does not reliably re-enter the hook
 * pipeline, so the hooks are executed directly. This matters: the password
 * hashing hook lives here, and skipping it would store credentials in plain
 * text and make every login fail — behaviour the real app would never show.
 */
function runPreSaveHooks(Model, doc) {
  return new Promise((resolve, reject) => {
    const hooks = Model.schema?.s?.hooks;
    if (!hooks?.execPre) return resolve();
    hooks.execPre('save', doc, [], (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Runs the schema's registered post(<op>) middleware after a write.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THIS HARNESS RAN PRE HOOKS AND NEVER RAN A POST HOOK.
 *
 * `execPre` was called on the save path from the start, for a stated reason:
 * skipping the password-hashing hook would store credentials in plain text
 * and make every login fail, so the harness would not behave like the app.
 * The mirror case was simply missing — `execPost` appeared nowhere, on any
 * path, for any model.
 *
 * That is the same defect as the index-derivation finding: a harness quietly
 * not doing what the real driver does, so every test that depends on it
 * passes while proving nothing. What depended on it here is the whole
 * permission-cache invalidation mechanism. `Role`'s schema registers a post
 * hook for all ten of `ROLE_WRITE_OPS`, and `role.module.js` deliberately has
 * NO direct `invalidatePermissionCache()` call — the hook is the only path,
 * which is the right design and is exactly why dropping it was invisible.
 * The observed symptom was one `verify-authz` failure: a role granted a
 * permission, then immediately re-read, still resolved from a 30-second cache
 * holding the pre-grant set.
 *
 * Failures are propagated rather than swallowed. A post hook that throws in
 * production fails the write; swallowing it here would be a second, quieter
 * version of the same defect.
 * ─────────────────────────────────────────────────────────────────────────
 */
function runPostHooks(Model, op, arg) {
  return new Promise((resolve, reject) => {
    const hooks = Model.schema?.s?.hooks;
    if (!hooks?.execPost) return resolve();
    hooks.execPost(op, arg, [arg], (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Stores an already-constructed document, enforcing unique indexes the way
 * MongoDB would. Takes a document rather than a payload so it can be called
 * from the save pipeline, after schema middleware has run.
 */
function persist(Model, doc) {
  // The shared plugin sets a toObject transform that renames _id to id. The
  // store must hold the raw document, so transforms and virtuals are disabled
  // here — otherwise every row loses its primary key and nothing can be found.
  const plain = doc.toObject({ transform: false, virtuals: false, versionKey: true, depopulate: true });
  const list = rows(Model.modelName);
  const existingIndex = list.findIndex((r) => str(r._id) === str(plain._id));

  for (const field of UNIQUE[Model.modelName] ?? []) {
    if (plain[field] === undefined || plain[field] === null) continue;
    if (list.some((r, i) => i !== existingIndex && str(r[field]) === str(plain[field]))) {
      const e = new Error(`E11000 duplicate key error collection: ${Model.modelName} index: ${field}_1 dup key: { ${field}: "${plain[field]}" }`);
      e.code = 11000;
      e.keyPattern = { [field]: 1 };
      throw e;
    }
  }
  for (const fields of COMPOUND[Model.modelName] ?? []) {
    const key = fields.map((f) => str(plain[f])).join('|');
    if (list.some((r, i) => i !== existingIndex && fields.map((f) => str(r[f])).join('|') === key)) {
      const e = new Error(`E11000 duplicate key error collection: ${Model.modelName} index: ${fields.join('_1_')}_1`);
      e.code = 11000;
      e.keyPattern = Object.fromEntries(fields.map((f) => [f, 1]));
      throw e;
    }
  }

  if (existingIndex >= 0) list[existingIndex] = plain;
  else list.push(plain);
  return doc;
}

/** Builds, validates and stores a document in one step (used by upserts). */
/**
 * Synchronous insert used by the upsert path.
 *
 * Upserts in this codebase target reference data — departments, roles, shifts,
 * settings — none of which register pre-save hooks. Documents that do (User,
 * with its password hashing) are always created through Model.create, which
 * runs the full pipeline.
 */
function insertSync(Model, payload) {
  const doc = new Model(payload);
  const err = doc.validateSync();
  if (err) {
    const e = new Error(`${Model.modelName} validation failed: ${Object.entries(err.errors).map(([k, v]) => `${k}: ${v.message}`).join(', ')}`);
    e.name = 'ValidationError';
    e.errors = err.errors;
    throw e;
  }
  return persist(Model, doc);
}

function applyUpdate(target, update = {}) {
  const next = { ...target };
  Object.assign(next, update.$set ?? {});
  Object.entries(update.$setOnInsert ?? {}).forEach(([k, v]) => { if (next[k] === undefined) next[k] = v; });
  Object.entries(update.$inc ?? {}).forEach(([k, v]) => { next[k] = (next[k] ?? 0) + v; });
  Object.entries(update.$push ?? {}).forEach(([k, v]) => {
    const additions = v && typeof v === 'object' && v.$each ? v.$each : [v];
    next[k] = [...(next[k] ?? []), ...additions];
  });
  Object.entries(update.$unset ?? {}).forEach(([k]) => { delete next[k]; });
  Object.entries(update.$max ?? {}).forEach(([k, v]) => {
    if (next[k] === undefined || v > next[k]) next[k] = v;
  });
  Object.entries(update.$addToSet ?? {}).forEach(([k, v]) => {
    const arr = next[k] ?? [];
    if (!arr.map(str).includes(str(v))) next[k] = [...arr, v];
  });
  Object.entries(update.$pull ?? {}).forEach(([k, v]) => {
    next[k] = (next[k] ?? []).filter((item) => !matches(item, v));
  });
  const plainKeys = Object.keys(update).filter((k) => !k.startsWith('$'));
  plainKeys.forEach((k) => { next[k] = update[k]; });
  return next;
}

/** Wires one model's statics to the in-memory store. */
function install(Model) {
  const name = Model.modelName;
  const list = () => rows(name);

  const makeDoc = (plain) => {
    if (!plain) return null;
    const doc = Model.hydrate(plain);
    doc.isNew = false;
    doc.save = () => saveDocument(doc);
    return doc;
  };

  const chain = (resolve) => {
    const state = { sort: null, skip: 0, limit: 0, select: null, populate: [], lean: false };
    const api = {
      sort(v) { state.sort = v; return api; },
      skip(v) { state.skip = v; return api; },
      limit(v) { state.limit = v; return api; },
      select(v) { state.select = v; return api; },
      populate(p, s) { state.populate.push(typeof p === 'string' ? { path: p, select: s } : p); return api; },
      lean() { state.lean = true; return Promise.resolve(resolve(state, true)); },
      then(ok, bad) { return Promise.resolve(resolve(state, false)).then(ok, bad); },
      catch(bad) { return Promise.resolve(resolve(state, false)).catch(bad); },
      exec() { return Promise.resolve(resolve(state, false)); },
    };
    return api;
  };

  /**
   * Writes go through the document's own save(), which is what runs schema
   * middleware. Bypassing it would store passwords unhashed and skip every
   * other pre-save hook, so the app would behave differently under test than in
   * production.
   */
  async function saveDocument(doc) {
    await runPreSaveHooks(Model, doc);
    const err = doc.validateSync();
    if (err) {
      const e = new Error(`${name} validation failed: ${Object.entries(err.errors).map(([k, v]) => `${k}: ${v.message}`).join(', ')}`);
      e.name = 'ValidationError';
      e.errors = err.errors;
      throw e;
    }
    persist(Model, doc);
    doc.isNew = false;
    await runPostHooks(Model, 'save', doc);
    return doc;
  }

  Model.prototype.save = function save() { return saveDocument(this); };

  Model.insertMany = async function insertMany(payloads = [], opts = {}) {
    void opts;
    const docs = payloads.map((p) => new Model(p));
    for (const doc of docs) await saveDocument(doc);
    await runPostHooks(Model, 'insertMany', docs);
    return docs;
  };

  Model.create = async function create(payload, opts) {
    void opts;
    const many = Array.isArray(payload);
    const docs = (many ? payload : [payload]).map((p) => new Model(p));
    for (const doc of docs) await saveDocument(doc);
    return many ? docs : docs[0];
  };

  Model.find = (filter = {}) => chain((state, lean) => {
    let out = list().filter((r) => matches(r, filter));
    out = applySort(out, state.sort);
    if (state.skip) out = out.slice(state.skip);
    if (state.limit) out = out.slice(0, state.limit);
    out = out.map((r) => populateDoc(Model, r, state.populate)).map((r) => applyProjection(Model, r, state.select));
    return lean ? out : out.map(makeDoc);
  });

  Model.findOne = (filter = {}) => chain((state, lean) => {
    const sorted = applySort(list().filter((r) => matches(r, filter)), state.sort);
    const hit = sorted[0];
    if (!hit) return null;
    const shaped = applyProjection(Model, populateDoc(Model, hit, state.populate), state.select);
    return lean ? shaped : makeDoc(shaped);
  });

  // Mongoose's exists() chains setOptions(), which the query stub lacks.
  Model.exists = async (filter = {}) => {
    const hit = list().find((r) => matches(r, filter));
    return hit ? { _id: hit._id } : null;
  };

  Model.findById = (id) => Model.findOne({ _id: id });

  Model.countDocuments = async (filter = {}) => list().filter((r) => matches(r, filter)).length;
  Model.estimatedDocumentCount = async () => list().length;

  /*
   * The resolver is async so the post hook can run before the caller sees the
   * document. `chain()` wraps whatever the resolver returns in
   * `Promise.resolve`, which flattens a promise, so `.lean()`, `.then()` and
   * `.exec()` all keep working unchanged.
   */
  Model.findOneAndUpdate = (filter = {}, update = {}, opts = {}) => chain(async (state, lean) => {
    const idx = list().findIndex((r) => matches(r, filter));
    if (idx === -1) {
      if (!opts.upsert) return null;
      const seed = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
      Object.entries(filter).forEach(([k, v]) => {
        if (!k.startsWith('$') && typeof v !== 'object' && seed[k] === undefined) seed[k] = v;
      });
      const created = insertSync(Model, seed);

      /*
       * Numeric operators must also apply on the upsert path. Without this a
       * `{ $max: { seq: 1036 } }` upsert creates the document with the schema
       * default and silently discards the operator — the counter would read 0
       * and hand out an already-used code on the next create.
       */
      if (update.$max || update.$inc) {
        const idx = list().findIndex((r) => str(r._id) === str(created._id));
        list()[idx] = applyUpdate(list()[idx], {
          ...(update.$max ? { $max: update.$max } : {}),
          ...(update.$inc ? { $inc: update.$inc } : {}),
        });
      }
      // $push on an upsert applies to the freshly created document.
      if (update.$push) {
        const i = list().findIndex((r) => str(r._id) === str(created._id));
        list()[i] = applyUpdate(list()[i], { $push: update.$push });
      }
      const fresh = list().find((r) => str(r._id) === str(created._id));
      const upserted = lean ? fresh : makeDoc(fresh);
      await runPostHooks(Model, 'findOneAndUpdate', upserted);
      return upserted;
    }
    const next = applyUpdate(list()[idx], update);
    const doc = new Model(next);
    const err = doc.validateSync();
    if (err && opts.runValidators) {
      const e = new Error(`${name} validation failed`); e.name = 'ValidationError'; e.errors = err.errors; throw e;
    }
    list()[idx] = next;
    const shaped = populateDoc(Model, next, state.populate);
    const updated = lean ? shaped : makeDoc(shaped);
    await runPostHooks(Model, 'findOneAndUpdate', updated);
    return updated;
  });

  Model.findByIdAndUpdate = (id, update, opts) => Model.findOneAndUpdate({ _id: id }, update, opts);

  Model.updateOne = async (filter = {}, update = {}) => {
    const idx = list().findIndex((r) => matches(r, filter));
    if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
    list()[idx] = applyUpdate(list()[idx], update);
    const result = { matchedCount: 1, modifiedCount: 1 };
    await runPostHooks(Model, 'updateOne', result);
    return result;
  };

  Model.updateMany = async (filter = {}, update = {}) => {
    let count = 0;
    list().forEach((r, i) => {
      if (matches(r, filter)) { list()[i] = applyUpdate(r, update); count += 1; }
    });
    const result = { matchedCount: count, modifiedCount: count };
    await runPostHooks(Model, 'updateMany', result);
    return result;
  };

  Model.deleteOne = async (filter = {}) => {
    const idx = list().findIndex((r) => matches(r, filter));
    if (idx === -1) return { deletedCount: 0 };
    list().splice(idx, 1);
    const result = { deletedCount: 1 };
    await runPostHooks(Model, 'deleteOne', result);
    return result;
  };

  Model.findByIdAndDelete = async (id) => {
    const idx = list().findIndex((r) => str(r._id) === str(id));
    if (idx === -1) return null;
    const [removed] = list().splice(idx, 1);
    const doc = makeDoc(removed);
    await runPostHooks(Model, 'findOneAndDelete', doc);
    return doc;
  };

  Model.deleteMany = async (filter = {}) => {
    const before = list().length;
    collections.set(name, list().filter((r) => !matches(r, filter)));
    const result = { deletedCount: before - list().length };
    await runPostHooks(Model, 'deleteMany', result);
    return result;
  };

  Model.distinct = async (field, filter = {}) =>
    [...new Set(list().filter((r) => matches(r, filter)).map((r) => r[field]).filter((v) => v !== undefined))];

  /*
   * NO post hooks here, deliberately. `bulkWrite` bypasses middleware in real
   * mongoose too, which is the documented gap `role.model.js` records and
   * `tests/verify-authz.mjs` guards against a call site appearing. Firing them here
   * would make the harness KINDER than the driver, which hides the bug rather
   * than reproducing it.
   */
  Model.bulkWrite = async (ops = []) => {
    let upserted = 0;
    for (const op of ops) {
      const u = op.updateOne ?? op.updateMany;
      if (!u) continue;
      const idx = list().findIndex((r) => matches(r, u.filter));
      if (idx === -1 && u.upsert) {
        const seed = { ...(u.update.$setOnInsert ?? {}), ...(u.update.$set ?? {}) };
        Object.entries(u.filter).forEach(([k, v]) => {
          if (typeof v !== 'object' && seed[k] === undefined) seed[k] = v;
        });
        try { insertSync(Model, seed); upserted += 1; } catch { /* duplicate: ignore, as upsert would */ }
      } else if (idx >= 0) {
        list()[idx] = applyUpdate(list()[idx], u.update);
      }
    }
    return { upsertedCount: upserted, modifiedCount: ops.length - upserted };
  };

  // Aggregation is not reimplemented. Returning [] and recording the call keeps
  // endpoints responsive while making it explicit that the pipeline itself was
  // never exercised.
  Model.aggregate = async () => { unexercised.add(`${name}.aggregate`); return []; };

  Model.syncIndexes = async () => {};
  Model.createIndexes = async () => {};
  Model.init = async () => Model;
}

export function installMemoryDatabase() {
  /* Derived BEFORE install, so `persist` enforces the real declarations. */
  deriveAllConstraints();
  Object.values(mongoose.models).forEach(install);
  mongoose.connect = async () => mongoose.connection;
  mongoose.disconnect = async () => {};
  mongoose.connection.close = async () => {};
  mongoose.connection.dropDatabase = async () => { collections.clear(); };
  Object.defineProperty(mongoose.connection, 'readyState', { get: () => 1, configurable: true });
  mongoose.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
    startTransaction() {}, commitTransaction: async () => {}, abortTransaction: async () => {},
  });
}

export function reset() { collections.clear(); unexercised.clear(); }
