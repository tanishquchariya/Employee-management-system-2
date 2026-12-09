/**
 * A QUERY-COUNTING mongoose, for measuring how many round trips a code path
 * makes. Not a database.
 *
 * Every model method records `{ model, op, filter }` and returns an EMPTY
 * result. That is deliberate: a stub that invented rows would be measuring my
 * fixture, and a stub that returned plausible data could make the code under
 * test take a branch it would not take in production. Returning nothing means
 * the only thing this can get wrong is the count, and the count is the claim.
 *
 * Its limit, stated because it matters: a code path whose number of queries
 * DEPENDS on the rows returned cannot be measured this way. `collectInputs`
 * does not — it issues a fixed set of queries per employee — so the count is
 * exact. `generateCycle`'s write path does (the engine refuses without a salary
 * structure, which this stub cannot supply), so the writes are counted
 * structurally instead and that is said plainly in the report.
 */
export const queryLog = [];
export function resetQueryLog() { queryLog.length = 0; }
export function countsByModel() {
  const out = {};
  for (const { model, op } of queryLog) {
    out[model] ??= {};
    out[model][op] = (out[model][op] ?? 0) + 1;
  }
  return out;
}

const EMPTY_ARRAY_OPS = new Set(['find', 'aggregate', 'distinct']);
const ZERO_OPS = new Set(['countDocuments', 'estimatedDocumentCount']);

export class Schema {
  constructor(definition, options) {
    this.obj = definition;
    this.options = options;
    this.paths = Object.fromEntries(Object.keys(definition || {}).map((k) => [k, {}]));
    this.hooks = [];
    this.postHooks = [];
    this.methods = {};
    this.statics = {};
    this.virtuals = {};
  }
  plugin() { return this; }
  index() { return this; }
  pre(name, a, b) { this.hooks.push({ name, scope: typeof a === 'function' ? null : a, fn: typeof a === 'function' ? a : b }); return this; }
  post(name, a, b) { this.postHooks.push({ name, scope: typeof a === 'function' ? null : a, fn: typeof a === 'function' ? a : b }); return this; }
  set() { return this; }
  method() { return this; }
  static() { return this; }
  virtual() { return { get: () => this, set: () => this }; }
}
Schema.Types = { ObjectId: 'ObjectId', Mixed: 'Mixed' };

/** A thenable that also answers every chainable mongoose query builder method. */
function chainable(value) {
  const builder = {
    lean: () => builder,
    select: () => builder,
    sort: () => builder,
    limit: () => builder,
    skip: () => builder,
    populate: () => builder,
    session: () => builder,
    exec: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    catch: (fn) => Promise.resolve(value).catch(fn),
    finally: (fn) => Promise.resolve(value).finally(fn),
  };
  return builder;
}

function makeModel(name) {
  const record = (op, filter) => { queryLog.push({ model: name, op, filter }); };
  const handler = {
    get(_target, prop) {
      if (prop === 'modelName') return name;
      if (prop === 'schema') return _target.schema;
      if (typeof prop !== 'string') return undefined;
      return (...args) => {
        record(prop, args[0]);
        if (EMPTY_ARRAY_OPS.has(prop)) return chainable([]);
        if (ZERO_OPS.has(prop)) return chainable(0);
        if (prop === 'bulkWrite') return chainable({ ok: 1, nUpserted: 0, nModified: 0 });
        /*
         * `create` returns a minimal document rather than null: the settings
         * service creates the singleton when `findOne` misses and immediately
         * calls `.toObject()` on it. Returning null there crashed the harness
         * on a path that has nothing to do with what is being counted.
         */
        if (prop === 'create' || prop === 'findOneAndUpdate' || prop === 'insertMany') {
          const doc = args[0] ?? {};
          return chainable({ ...doc, _id: 'stub-id', toObject: () => ({ ...doc, _id: 'stub-id' }) });
        }
        return chainable(null);
      };
    },
  };
  return new Proxy({ schema: null }, handler);
}

const registry = new Map();
const mongoose = {
  Schema,
  model: (modelName, schema) => {
    if (!registry.has(modelName)) {
      const m = makeModel(modelName);
      registry.set(modelName, m);
      Object.defineProperty(m, 'schema', { value: schema, configurable: true });
    }
    return registry.get(modelName);
  },
  Types: { ObjectId: String },
  connection: {},
  Error: { ValidationError: class {}, CastError: class {} },
  startSession: async () => ({
    withTransaction: async (fn) => { queryLog.push({ model: '(session)', op: 'transaction' }); return fn(); },
    endSession: async () => {},
  }),
};
export default mongoose;
export const model = mongoose.model;
