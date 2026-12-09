/**
 * A tiny fixture-backed mongoose, for the payroll batching differential test.
 *
 * It supports only what `collectInputs` and `collectInputsBatch` actually issue:
 * equality, `$in`, `$regex` as a prefix, `$gte`/`$lte`/`$lt` on strings, `sort`,
 * `limit`, `select` (ignored), and a `$group` with `_id: null` or `_id: '$field'`
 * summing or counting.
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
 * WHY A HOME-MADE QUERY ENGINE IS ACCEPTABLE HERE, AND ONLY HERE
 *
 * It would not be acceptable as the basis for "the batched version is correct" —
 * that would be testing my filter matching, not the code. It is acceptable
 * because the test is DIFFERENTIAL: both implementations run against this same
 * stub, so any way in which it differs from MongoDB affects them equally and
 * cancels out. What survives is the only claim being made — that batching the
 * queries did not change the answer per employee.
 *
 * The claim it cannot support, stated plainly: that either implementation
 * matches real MongoDB. `tests/verify-authz.mjs` and the in-memory layer cover that
 * once node_modules exists.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const fixtures = new Map();
export const transactionLog = [];
export function resetTransactions() { transactionLog.length = 0; }
export function setFixture(modelName, rows) { fixtures.set(modelName, rows); }
export function resetFixtures() { fixtures.clear(); }

export class Schema {
  constructor(definition, options) {
    this.obj = definition; this.options = options;
    this.paths = Object.fromEntries(Object.keys(definition || {}).map((k) => [k, {}]));
    this.hooks = []; this.postHooks = []; this.methods = {}; this.statics = {}; this.virtuals = {};
  }
  plugin() { return this; } index() { return this; }
  pre(n, a, b) { this.hooks.push({ name: n, scope: typeof a === 'function' ? null : a, fn: typeof a === 'function' ? a : b }); return this; }
  post(n, a, b) { this.postHooks.push({ name: n, scope: typeof a === 'function' ? null : a, fn: typeof a === 'function' ? a : b }); return this; }
  set() { return this; } method() { return this; } static() { return this; }
  virtual() { return { get: () => this, set: () => this }; }
}
Schema.Types = { ObjectId: 'ObjectId', Mixed: 'Mixed' };

const get = (doc, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc);

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([field, cond]) => {
    const value = get(doc, field);
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      return Object.entries(cond).every(([op, operand]) => {
        switch (op) {
          case '$in': return operand.map(String).includes(String(value));
          case '$nin': return !operand.map(String).includes(String(value));
          case '$ne': return String(value) !== String(operand);
          case '$regex': return String(value ?? '').match(new RegExp(operand)) !== null;
          case '$gte': return String(value) >= String(operand);
          case '$lte': return String(value) <= String(operand);
          case '$lt': return String(value) < String(operand);
          case '$gt': return String(value) > String(operand);
          case '$type': return value !== undefined && value !== null;
          default: return false;
        }
      });
    }
    return String(value) === String(cond);
  });
}

function builder(rows, { single = false } = {}) {
  let out = rows;
  const settle = () => (single ? (out[0] ?? null) : out);
  const api = {
    lean: () => api,
    // `.lean()` is a no-op here: fixtures are already plain objects.
    select: () => api,
    sort: (spec) => {
      const [field, dir] = Object.entries(spec ?? {})[0] ?? [];
      if (field) out = [...out].sort((a, b) => (String(get(a, field)) < String(get(b, field)) ? -1 : 1) * (dir < 0 ? -1 : 1));
      return api;
    },
    limit: (n) => { out = out.slice(0, n); return api; },
    skip: (n) => { out = out.slice(n); return api; },
    populate: () => api,
    session: () => api,
    exec: async () => settle(),
    then: (res, rej) => Promise.resolve(settle()).then(res, rej),
    catch: (fn) => Promise.resolve(settle()).catch(fn),
    finally: (fn) => Promise.resolve(settle()).finally(fn),
  };
  return api;
}

function makeModel(name) {
  const all = () => fixtures.get(name) ?? [];
  return {
    modelName: name,
    find: (filter) => builder(all().filter((d) => matches(d, filter))),
    /*
     * Returns the BUILDER, not a promise: callers do
     * `findOne(...).lean()` and `findOne(...).sort().limit()`. Resolving it
     * eagerly made `.lean` undefined — the stub has to answer the chain the
     * real driver answers, not just the awaited value.
     */
    findOne: (filter) => builder(all().filter((d) => matches(d, filter)).slice(0, 1), { single: true }),
    countDocuments: async (filter) => all().filter((d) => matches(d, filter)).length,
    aggregate: async (pipeline) => {
      let rows = all();
      for (const stage of pipeline) {
        if (stage.$match) rows = rows.filter((d) => matches(d, stage.$match));
        else if (stage.$group) {
          const spec = stage.$group;
          const keyOf = (d) => (spec._id === null ? '__all__' : String(get(d, String(spec._id).slice(1))));
          const groups = new Map();
          for (const d of rows) {
            const k = keyOf(d);
            if (!groups.has(k)) groups.set(k, { _id: spec._id === null ? null : k });
            const g = groups.get(k);
            for (const [field, acc] of Object.entries(spec)) {
              if (field === '_id') continue;
              const sum = acc.$sum;
              const add = typeof sum === 'number' ? sum : Number(get(d, String(sum).slice(1)) ?? 0);
              g[field] = (g[field] ?? 0) + add;
            }
          }
          rows = [...groups.values()];
        }
      }
      return rows;
    },
    create: async (doc) => ({ ...doc, _id: 'stub-id', toObject: () => ({ ...doc, _id: 'stub-id' }) }),
    findOneAndUpdate: async (_f, u) => ({ ...(u?.$set ?? {}), _id: 'stub-id' }),
    updateOne: async () => ({ acknowledged: true }),
    updateMany: async () => ({ acknowledged: true }),
    deleteOne: async () => ({ acknowledged: true }),
    bulkWrite: async () => ({ ok: 1 }),
    distinct: async () => [],
    estimatedDocumentCount: async () => all().length,
    schema: null,
  };
}

const registry = new Map();
/* `mongoose.models` — code that enumerates the registry rather than a
 * hand-written list needs it, and that enumeration is a property worth keeping. */
const models = {};
const mongoose = {
  Schema,
  models,
  model: (n, schema) => {
    if (!registry.has(n)) { const m = makeModel(n); m.schema = schema; registry.set(n, m); models[n] = m; }
    return registry.get(n);
  },
  Types: { ObjectId: String },
  connection: {},
  Error: { ValidationError: class {}, CastError: class {} },
  /* Counted, so a guard can assert how many transactions a chunked run opens. */
  startSession: async () => {
    transactionLog.push({ opened: true });
    return { withTransaction: async (fn) => fn(), endSession: async () => {} };
  },
};
export default mongoose;
export const model = mongoose.model;
