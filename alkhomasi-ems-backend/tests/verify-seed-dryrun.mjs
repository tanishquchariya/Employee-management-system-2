/**
 * Executes the seed's real control flow end to end against in-memory stubs.
 *
 * Every Mongoose write is intercepted, the payload is run through the real
 * schema's validateSync(), and unique indexes are enforced in memory. This
 * exercises the seed's actual sequencing and computed values — not a
 * hand-written approximation — so a bug anywhere in the run surfaces here
 * rather than on the fifteenth line of console output against a live database.
 */
import mongoose from 'mongoose';
import '../src/models/index.js';

const UNIQUE = {
  Department: ['code', 'name'], Designation: ['title'], Employee: ['employeeCode', 'email'],
  User: ['email'], Shift: ['code'], Role: ['name'], AppraisalCycle: ['name'],
  TraineeBatch: ['name'], Trainee: ['email'], CertificateTemplate: ['name'],
  SystemSettings: ['key'],
};
const COMPOUND = {
  AttendanceRecord: ['employee', 'date'],
  PayrollRecord: ['employee', 'cycleKey'],
  PerformanceReview: ['employee', 'cycleName'],
  SalaryStructure: ['employee'],
};

const store = new Map();   // modelName -> array of plain docs
const problems = [];
let writes = 0;

const bucket = (name) => { if (!store.has(name)) store.set(name, []); return store.get(name); };
const keyOf = (doc, fields) => fields.map((f) => String(doc?.[f] ?? '∅')).join('|');

/** Validates a payload and enforces uniqueness the way MongoDB would. */
function accept(Model, payload, op) {
  const name = Model.modelName;
  const doc = new Model(payload);
  const err = doc.validateSync();
  if (err) {
    problems.push(`${name}.${op}: ${Object.entries(err.errors).map(([k, v]) => `${k}: ${v.message}`).join('; ')}`);
    return doc;
  }

  const plain = doc.toObject();
  const rows = bucket(name);

  for (const field of UNIQUE[name] ?? []) {
    const val = plain[field];
    if (val === undefined || val === null || val === '') {
      if (rows.some((r) => [undefined, null, ''].includes(r[field]))) {
        problems.push(`${name}.${op}: a second document leaves unique field "${field}" unset — E11000 on null.`);
      }
    } else if (rows.some((r) => String(r[field]) === String(val))) {
      problems.push(`${name}.${op}: duplicate value for unique field "${field}" = "${val}" — E11000.`);
    }
  }
  const comp = COMPOUND[name];
  if (comp && rows.some((r) => keyOf(r, comp) === keyOf(plain, comp))) {
    problems.push(`${name}.${op}: duplicate compound key (${comp.join(', ')}) — E11000.`);
  }

  rows.push(plain);
  writes++;
  return doc;
}

/** Replaces every write/read method on a model with an in-memory equivalent. */
function stub(Model) {
  const name = Model.modelName;
  const rows = () => bucket(name);
  const matches = (row, filter = {}) =>
    Object.entries(filter).every(([k, v]) => {
      if (v && typeof v === 'object' && v.$regex) return new RegExp(v.$regex).test(String(row[k] ?? ''));
      if (v && typeof v === 'object' && v.$ne !== undefined) return String(row[k]) !== String(v.$ne);
      if (v && typeof v === 'object' && v.$nin) return !v.$nin.map(String).includes(String(row[k]));
      if (v && typeof v === 'object' && v.$in) return v.$in.map(String).includes(String(row[k]));
      return String(row[k] ?? '') === String(v ?? '');
    });

  Model.create = async (payload) => {
    const list = Array.isArray(payload) ? payload : [payload];
    const made = list.map((p) => accept(Model, p, 'create'));
    return Array.isArray(payload) ? made : made[0];
  };

  Model.findOneAndUpdate = async (filter, update = {}, opts = {}) => {
    const existing = rows().find((r) => matches(r, filter));
    if (existing) {
      // $max is how the employee-code counter is raised; the rest are ignored here.
      for (const [k, v] of Object.entries(update.$max ?? {})) existing[k] = Math.max(existing[k] ?? v, v);
      return new Model(existing);
    }
    if (!opts.upsert) return null;
    const payload = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}), ...(update.$max ?? {}), ...filter };
    delete payload.$push;
    return accept(Model, payload, 'upsert');
  };

  // findOne must be thenable AND chainable (.lean(), .select(), .populate()),
  // because the seed uses both styles.
  Model.findOne = (filter) => {
    const hit = rows().find((r) => matches(r, filter));
    const asDoc = () => {
      if (!hit) return null;
      const doc = new Model(hit);
      doc.save = async () => doc;
      return doc;
    };
    const chain = {
      lean: async () => hit ?? null,
      select: () => chain,
      sort: () => chain,
      populate: () => chain,
      then: (res, rej) => Promise.resolve(asDoc()).then(res, rej),
      catch: (rej) => Promise.resolve(asDoc()).catch(rej),
    };
    return chain;
  };

  Model.findById = (id) => {
    const hit = rows().find((r) => String(r._id) === String(id));
    const asDoc = () => {
      if (!hit) return null;
      const doc = new Model(hit);
      doc.save = async () => doc;
      return doc;
    };
    const chain = {
      lean: async () => hit ?? null,
      select: () => chain,
      sort: () => chain,
      populate: () => chain,
      then: (res, rej) => Promise.resolve(asDoc()).then(res, rej),
      catch: (rej) => Promise.resolve(asDoc()).catch(rej),
    };
    return chain;
  };

  Model.find = (filter) => {
    const list = rows().filter((r) => matches(r, filter));
    const chain = {
      select: () => chain, sort: () => chain, skip: () => chain, limit: () => chain,
      populate: () => chain, lean: async () => list, then: (res) => res(list.map((r) => new Model(r))),
    };
    return chain;
  };

  Model.exists = async (filter) => { const hit = rows().find((r) => matches(r, filter)); return hit ? { _id: hit._id } : null; };
  Model.deleteMany = async () => ({ deletedCount: 0 });
  Model.countDocuments = async (filter) => rows().filter((r) => matches(r, filter)).length;
  Model.updateOne = async () => ({ modifiedCount: 1 });
  Model.updateMany = async () => ({ modifiedCount: 0 });
  Model.deleteOne = async () => ({ deletedCount: 1 });
  Model.bulkWrite = async (ops) => {
    for (const op of ops) {
      const u = op.updateOne;
      if (!u) continue;
      const exists = rows().find((r) => matches(r, u.filter));
      if (!exists && u.upsert) {
        accept(Model, { ...(u.update.$setOnInsert ?? {}), ...u.filter }, 'bulkWrite');
      }
    }
    return { upsertedCount: ops.length };
  };
  Model.aggregate = async () => [];
  Model.distinct = async () => [];
}

Object.values(mongoose.models).forEach(stub);

// ES module exports are immutable, so the connection is neutralised one level
// down: mongoose.connect/close are what connectDatabase actually calls.
mongoose.connect = async () => mongoose.connection;
mongoose.disconnect = async () => {};
mongoose.connection.close = async () => {};
mongoose.connection.dropDatabase = async () => {};
mongoose.startSession = async () => ({
  withTransaction: async (fn) => fn(),
  endSession: async () => {},
});
const realExit = process.exit.bind(process);

// The seed calls process.exit on completion. Intercept it with a real Error
// subclass so the throw is well-formed and distinguishable from a genuine fault.
class SeedFinished extends Error {
  constructor() { super('Seed reached its normal exit.'); this.name = 'SeedFinished'; }
}
process.exit = () => { throw new SeedFinished(); };

console.log('\n=== Seed dry run (real control flow, in-memory persistence) ===\n');

const { run } = await import('../src/seed/seed.js');

try {
  // The CLI's db:reset path: drop (a no-op here), db:setup, demo data, invariants.
  await run({ argv: ['--reset'] });
} catch (e) {
  if (!(e instanceof SeedFinished)) {
    problems.push(`Seed threw: ${e?.message ?? e}`);
    if (e?.stack) console.log(e.stack.split('\n').slice(0, 5).join('\n'));
  }
}
process.exit = realExit;

console.log('\n--- documents written ---');
[...store.entries()].sort().forEach(([name, rows]) => {
  if (rows.length) console.log(`  ${name.padEnd(24)} ${rows.length}`);
});
console.log(`  ${'TOTAL'.padEnd(24)} ${writes}`);

console.log('\n--- integrity problems ---');
if (!problems.length) {
  console.log('  none — every document validated and no unique index was violated.');
} else {
  [...new Set(problems)].forEach((p) => console.log(`  ✗ ${p}`));
}

const ok = problems.length === 0 && writes > 0;
console.log(`\n${'='.repeat(58)}`);
console.log(`  SEED DRY RUN: ${ok ? 'PASS' : 'FAIL'}   (${writes} writes, ${new Set(problems).size} problems)`);
console.log('='.repeat(58));
realExit(ok ? 0 : 1);
