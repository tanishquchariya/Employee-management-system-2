/**
 * A mutating mongoose stand-in, for the FE-2 step-1 tests.
 *
 *
 * NO SCHEMA MIDDLEWARE RUNS HERE. Stated, not assumed: the models this serves
 * register none that matter to what it tests, and it holds plain rows rather
 * than documents. `tests/helpers/memory-db.mjs` is the harness that patches the real models,
 * and it runs both `execPre` and `execPost` — it ran only the first for two
 * phases, which silently disabled the permission cache's whole invalidation
 * mechanism under test. If a test here ever comes to depend on a hook, this
 * comment is the thing that was wrong.
 * ─────────────────────────────────────────────────────────────────────────
 * WHY NOT `stub-fixture-db.mjs`.
 *
 * That one's `create` and `updateOne` return a shape and change nothing — which
 * is correct for the payroll differential test, where both implementations read
 * the same fixed rows. It is useless here: the whole question is whether a
 * refresh REVOKES a session, and a store where `updateOne` is a no-op answers
 * "no" to everything.
 *
 * So this one persists. It supports only what the auth service issues —
 * `create`, `findOne`, `findById`, `updateOne`, `countDocuments` — over an
 * in-memory array, with equality and `$set` and nothing else.
 *
 * WHAT A PASS HERE PROVES, AND WHAT IT DOES NOT. It exercises the real
 * `auth.service.js` and `auth.controller.js` against a store that behaves like
 * a database for the three operations they use. It does not prove anything
 * about MongoDB, about index behaviour, or about concurrency. The claim under
 * test is branch selection — which token is read, and what happens when the
 * hash does not match — and that claim lives entirely in the application code.
 * ─────────────────────────────────────────────────────────────────────────
 */
const stores = new Map();

/*
 * EMPTIES each registered store; it used to `stores.clear()`.
 *
 * Clearing the map deletes the KEYS as well as the rows, so any model that had
 * been registered by an import but not re-seeded afterwards came back as
 * `undefined` — and the first query against it threw "Cannot read properties of
 * undefined (reading 'find')" rather than returning no rows.
 *
 * Nothing reached that until `authService.login` began resolving the caller's
 * permissions, which queries `Role` — a model the FE-2 suite registers through
 * an import chain and never seeds, because it has no reason to. An empty
 * collection is the correct answer there: `getPermissionsForRole` falls through
 * to the defaults, exactly as it does on a fresh database.
 */
export function resetStores() {
  for (const key of stores.keys()) stores.set(key, []);
}
export function rowsOf(model) { return stores.get(model) ?? []; }
export function seed(model, rows) { stores.set(model, rows.map((r) => ({ ...r }))); }

let nextId = 1;

const get = (doc, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc);

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([field, cond]) => {
    const value = get(doc, field);
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      return Object.entries(cond).every(([op, operand]) => {
        switch (op) {
          case '$gt': return value instanceof Date && operand instanceof Date ? value > operand : String(value) > String(operand);
          case '$ne': return String(value) !== String(operand);
          case '$in': return operand.map(String).includes(String(value));
          default: return false;
        }
      });
    }
    if (cond === null) return value === null || value === undefined;
    return String(value) === String(cond);
  });
}

export class Schema {
  constructor(definition, options) {
    this.obj = definition;
    this.options = options;
    this.paths = Object.fromEntries(Object.keys(definition || {}).map((k) => [k, {}]));
    this.methods = {};
    this.statics = {};
  }
  plugin() { return this; }
  /*
   * Index declarations are RECORDED, not discarded.
   *
   * `index()` was `return this`, and there was no `indexes()` at all — so every
   * offline check of an index declaration had to re-derive it by parsing the
   * model source, and the one that mattered (`partialFilterExpression`) was
   * replaced with a placeholder because parsing a nested object literal out of
   * source text is unreliable. A filter MongoDB rejects therefore could not be
   * caught without a database, and was not, for as long as it existed.
   *
   * `indexes()` mirrors mongoose: explicit `.index()` calls plus the implicit
   * single-field index for any path declared `unique: true`.
   */
  index(spec, options = {}) {
    (this._declaredIndexes ??= []).push([spec, options]);
    return this;
  }
  indexes() {
    const fromPaths = Object.entries(this.obj ?? {})
      .filter(([, def]) => def && typeof def === 'object' && !Array.isArray(def) && def.unique === true)
      .map(([field]) => [{ [field]: 1 }, { unique: true }]);
    return [...fromPaths, ...(this._declaredIndexes ?? [])];
  }
  pre() { return this; }
  post() { return this; }
  set() { return this; }
  method() { return this; }
  static() { return this; }
  virtual() { return { get: () => this, set: () => this }; }
}
Schema.Types = { ObjectId: 'ObjectId', Mixed: 'Mixed' };

function attach(row, schema) {
  const doc = { ...row };
  for (const [name, fn] of Object.entries(schema?.methods ?? {})) doc[name] = fn.bind(doc);
  doc.toObject = () => ({ ...row });
  doc.toJSON = () => ({ ...row });
  doc.save = async () => {
    const list = stores.get(doc.__model) ?? [];
    const at = list.findIndex((r) => String(r._id) === String(doc._id));
    if (at !== -1) list[at] = { ...list[at], ...doc };
    return doc;
  };
  return doc;
}

export const models = {};

export function model(name, schema) {
  if (!stores.has(name)) stores.set(name, []);
  const Model = {
    modelName: name,
    schema,
    async create(doc) {
      const row = { _id: `id-${nextId++}`, ...doc, __model: name };
      stores.get(name).push(row);
      return attach(row, schema);
    },
    findOne(filter) {
      /* A thenable builder rather than a bare promise, because the real code
       * does `User.findOne({ email }).select('+password')`. Returning a promise
       * would make the sign-in throw on `.select`, and the test would then have
       * to build the session row by hand — which is exactly the fixture-built-
       * from-one-side problem these tests exist to avoid. */
      const run = async () => {
        const row = stores.get(name).find((r) => matches(r, filter));
        return row ? attach(row, schema) : null;
      };
      const builder = {
        select: () => builder,
        populate: () => builder,
        sort: () => builder,
        lean: async () => { const doc = await run(); return doc ? doc.toObject() : null; },
        then: (resolve, reject) => run().then(resolve, reject),
      };
      return builder;
    },
    async findById(id) {
      const row = stores.get(name).find((r) => String(r._id) === String(id));
      return row ? attach(row, schema) : null;
    },
    async updateOne(filter, update) {
      const row = stores.get(name).find((r) => matches(r, filter));
      if (!row) return { acknowledged: true, modifiedCount: 0 };
      Object.assign(row, update?.$set ?? {});
      for (const [field, by] of Object.entries(update?.$inc ?? {})) row[field] = (row[field] ?? 0) + by;
      return { acknowledged: true, modifiedCount: 1 };
    },
    async updateMany(filter, update) {
      let n = 0;
      for (const row of stores.get(name)) {
        if (!matches(row, filter)) continue;
        Object.assign(row, update?.$set ?? {});
        n += 1;
      }
      return { acknowledged: true, modifiedCount: n };
    },
    /* The atomic refresh claim and the sign-in attempt counter. Returns the
     * row AFTER the update (`new: true`), or null when nothing matched and no
     * upsert was asked for — which is how a lost race is observed. */
    findOneAndUpdate(filter, update, options = {}) {
      const run = async () => {
        let row = stores.get(name).find((r) => matches(r, filter));
        if (!row) {
          if (!options.upsert) return null;
          row = { _id: `id-${nextId++}`, ...filter, __model: name };
          stores.get(name).push(row);
        }
        Object.assign(row, update?.$set ?? {});
        for (const [field, by] of Object.entries(update?.$inc ?? {})) row[field] = (row[field] ?? 0) + by;
        return attach(row, schema);
      };
      const builder = {
        lean: async () => { const doc = await run(); return doc ? doc.toObject() : null; },
        then: (resolve, reject) => run().then(resolve, reject),
      };
      return builder;
    },
    async deleteOne(filter) {
      const list = stores.get(name);
      const at = list.findIndex((r) => matches(r, filter));
      if (at !== -1) list.splice(at, 1);
      return { acknowledged: true, deletedCount: at === -1 ? 0 : 1 };
    },
    async deleteMany(filter = {}) {
      const kept = stores.get(name).filter((r) => !matches(r, filter));
      const deletedCount = stores.get(name).length - kept.length;
      stores.set(name, kept);
      return { acknowledged: true, deletedCount };
    },
    async countDocuments(filter = {}) {
      return stores.get(name).filter((r) => matches(r, filter)).length;
    },
    find(filter = {}) {
      const rows = stores.get(name).filter((r) => matches(r, filter));
      const builder = {
        sort: () => builder,
        limit: () => builder,
        select: () => builder,
        lean: async () => rows.map((r) => ({ ...r })),
        then: (resolve, reject) => Promise.resolve(rows.map((r) => attach(r, schema))).then(resolve, reject),
      };
      return builder;
    },
  };
  models[name] = Model;
  return Model;
}

export const connection = { readyState: 0, models };
export const Types = { ObjectId: String };
export default { Schema, model, models, connection, Types };
