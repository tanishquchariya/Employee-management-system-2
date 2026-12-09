// Minimal mongoose stand-in: enough for a model file to define a schema,
// register hooks and expose a create() the test can capture.
export class Schema {
  constructor(definition, options) {
    this.obj = definition;
    this.options = options;
    this.paths = Object.fromEntries(Object.keys(definition || {}).map((k) => [k, {}]));
    this.hooks = [];
    this.postHooks = [];
    /*
     * `methods`, `statics` and `virtuals` exist because model files assign onto
     * them at import time (`userSchema.methods.comparePassword = ...`). Plain
     * objects, not functioning mongoose features: nothing here makes a document
     * method callable, so a harness that needed one would fail on the call
     * rather than silently invoke a stub.
     */
    this.methods = {};
    this.statics = {};
    this.virtuals = {};

    /*
     * `s.hooks.execPre` / `execPost` — the SHAPE REAL MONGOOSE DISPATCHES
     * THROUGH, and the shape `tests/helpers/memory-db.mjs` calls.
     *
     * Recording hooks in `this.hooks` / `this.postHooks` let a guard pull them
     * off the schema and invoke them by hand, which proves a hook BODY is
     * correct. It could not prove that a write reaches one, because nothing
     * offline could dispatch the way the driver does — and that is precisely
     * the gap that hid `tests/helpers/memory-db.mjs` never calling `execPost`: the hooks
     * were registered, unit-tested, and fired by nothing.
     *
     * Same signature as the real internal: `(op, thisArg, args, callback)`,
     * callback-first-error. Document and query scopes are both dispatched,
     * because `role.model.js` registers `updateOne` and `deleteOne` as
     * `{ document: true, query: true }` and a stub that dropped one of the two
     * would make a half-registered hook look complete.
     */
    const dispatch = (list) => (op, thisArg, args, callback) => {
      const matching = list.filter((h) => h.name === op);
      let i = 0;
      const step = (err) => {
        if (err) return callback(err);
        if (i >= matching.length) return callback(null);
        const { fn } = matching[i];
        i += 1;
        try {
          return fn.call(thisArg, ...(args ?? []), step);
        } catch (thrown) {
          return callback(thrown);
        }
      };
      return step(null);
    };
    this.s = { hooks: { execPre: dispatch(this.hooks), execPost: dispatch(this.postHooks) } };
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
  /*
   * Mirrors mongoose: explicit `.index()` calls PLUS the implicit single-field
   * index every path declared `unique`, `index` or `sparse` produces.
   *
   * The implicit ones matter for the count, not for the partial-filter guard —
   * a `partialFilterExpression` can only be written in an explicit `.index()`
   * call — but a stub that reported a third of the real number would make any
   * coverage figure taken from it quietly wrong. Measured against the seed's
   * own tally on a real MongoDB: 90 declared, and 90 here.
   */
  indexes() {
    const fromPaths = [];
    for (const [field, def] of Object.entries(this.obj ?? {})) {
      if (!def || typeof def !== 'object' || Array.isArray(def)) continue;
      const options = {};
      if (def.unique === true) options.unique = true;
      if (def.sparse === true) options.sparse = true;
      if (!Object.keys(options).length && def.index !== true) continue;
      fromPaths.push([{ [field]: 1 }, options]);
    }
    return [...fromPaths, ...(this._declaredIndexes ?? [])];
  }
  pre(name, a, b) {
    const fn = typeof a === 'function' ? a : b;
    const scope = typeof a === 'function' ? null : a;
    this.hooks.push({ name, scope, fn });
    return this;
  }
  /*
   * Records post hooks the same way `pre` does, so a guard can EXECUTE them.
   * This was a no-op returning `this`, which meant the permission cache's
   * invalidation hooks could only be asserted as present, never as working —
   * and "a hook is registered" is not the claim that matters.
   */
  post(name, a, b) {
    const fn = typeof a === 'function' ? a : b;
    const scope = typeof a === 'function' ? null : a;
    this.postHooks.push({ name, scope, fn });
    return this;
  }
  set() { return this; }
  method() { return this; }
  static() { return this; }
  /* Chainable no-op: model files call `.virtual('x').get(fn)` at import time. */
  virtual() { return { get: () => this, set: () => this }; }
}
Schema.Types = { ObjectId: 'ObjectId', Mixed: 'Mixed' };

export const captured = [];
export function resetCaptured() { captured.length = 0; }

function makeModel(name, schema) {
  const strictPaths = new Set(Object.keys(schema.obj || {}));
  return {
    modelName: name,
    schema,
    /*
     * NO MIDDLEWARE RUNS HERE, and that is a stated limitation rather than an
     * omission.
     *
     * This stub exists to answer one question — what does mongoose's
     * `strict: true` drop on the way in — so `create` returns the persisted
     * plain object rather than a document. Pre and post hooks are document
     * middleware and there is no document to run them against.
     *
     * The hooks are RECORDED (see `Schema.post` above) so a guard can pull
     * them off the schema and execute them; `tests/verify-permission-cache.mjs`
     * does. What no guard may assume is that a write through this stub fires
     * anything — that claim belongs to `tests/helpers/memory-db.mjs`, which patches the real
     * models and runs both `execPre` and `execPost`, and which spent two
     * phases running only the first.
     */
    async create(doc) {
      // Reproduces mongoose strict:true — undeclared paths are DROPPED.
      const persisted = {};
      for (const [k, v] of Object.entries(doc)) {
        if (strictPaths.has(k)) persisted[k] = v;
      }
      const dropped = Object.keys(doc).filter((k) => !strictPaths.has(k));
      captured.push({ submitted: doc, persisted, dropped });
      return persisted;
    },
    /*
     * Enough of a read path for the boot self-check to be exercised end to
     * end: it writes through `create` and reads back through `findOne`, and a
     * stub with no read would have made the whole check untestable.
     *
     * Matches on a flat equality filter against what `create` actually
     * persisted — so a field strict mode dropped on the way IN is genuinely
     * absent on the way out, which is the case the self-check exists to catch.
     */
    findOne(filter = {}) {
      const match = captured
        .map((entry) => entry.persisted)
        .find((doc) => Object.entries(filter).every(([k, v]) => doc[k] === v));
      return {
        lean: async () => match ?? null,
        async then(resolve) { resolve(match ?? null); },
      };
    },
  };
}

const registry = new Map();
/*
 * `models` mirrors real mongoose, and exists so a guard can enumerate every
 * REGISTERED model rather than a hand-written list — the same reason
 * `buildAndVerifyIndexes` enumerates it in production. A list written out by
 * hand is checked against itself and never notices the model added later.
 */
const models = {};
const mongoose = {
  Schema,
  model: (name, schema) => {
    if (!registry.has(name)) {
      const built = makeModel(name, schema);
      registry.set(name, built);
      models[name] = built;
    }
    return registry.get(name);
  },
  models,
  Types: { ObjectId: String },
  connection: { models },
  Error: { ValidationError: class {}, CastError: class {} },
};
export default mongoose;
export const model = mongoose.model;
export { models };
