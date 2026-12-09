/**
 * Declared indexes versus the live database.
 *
 * Production runs with `autoIndex` off, so the unique constraints the services
 * rely on ((employee, date) on attendance, (employee, cycleKey) on payroll, the
 * PayrollRun claim, invoice numbers...) exist only once `db:setup` builds them.
 *
 * `syncIndexes` never calls mongoose's `Model.syncIndexes()`, which drops
 * silently. It reports, per model:
 *   - missing    declared, not built            → created
 *   - conflict   same key, different unique/partial options
 *                                               → replaced only with dropObsolete
 *   - obsolete   built, no longer declared      → dropped only with dropObsolete
 * and, before creating a unique index, the duplicate keys that would make
 * `createIndex` fail — grouped in the database, offending ids printed. A
 * blocked index is never half-built; the command fails and names the rows.
 */
import mongoose from 'mongoose';
import { assertPartialFiltersSupported } from './partialFilters.js';

/**
 * One canonical form for an index, whether declared or read back.
 *
 * Text indexes come back as `{ _fts: 'text', _ftsx: 1 }` with the fields in
 * `weights`, so both sides are normalised to a sorted `text(a,b)` term.
 *
 * @param spec    the index key — a schema declaration, or `index.key`
 * @param weights `index.weights` when reading an index back
 */
export function keySignature(spec, weights = null) {
  const parts = [];
  const textFields = [];

  for (const [field, direction] of Object.entries(spec ?? {})) {
    if (field === '_fts' || field === '_ftsx') continue;
    if (direction === 'text') { textFields.push(field); continue; }
    parts.push(`${field}:${direction}`);
  }
  if (weights) textFields.push(...Object.keys(weights));

  if (textFields.length) parts.push(`text(${[...new Set(textFields)].sort().join(',')})`);
  return parts.join('|');
}

/*
 * Order-independent deep equality for partial filters. (A JSON.stringify
 * replacer array is a whitelist, not a sort order: it once made every filter on
 * the same top-level field compare equal.)
 */
function canonicalise(value) {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof RegExp)) {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = canonicalise(value[key]);
      return out;
    }, {});
  }
  return value;
}

export function sameFilter(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify(canonicalise(a)) === JSON.stringify(canonicalise(b));
}

/**
 * Pairs each declared index with the built index it corresponds to.
 *
 * Several indexes may share a key pattern when their options differ (F&F has a
 * plain `{employee:1}` beside the partial unique one): same key + uniqueness +
 * filter wins, then any unclaimed index with the same key (a conflict).
 * Unclaimed built indexes are returned too (obsolete).
 */
export function matchBuiltIndexes(declared = [], actual = []) {
  const pool = actual.filter((ix) => ix.name !== '_id_')
    .map((ix) => ({ ix, signature: keySignature(ix.key, ix.weights) }));
  const claimed = [];
  const sameOptions = (options, ix) => Boolean(options.unique) === Boolean(ix.unique)
    && sameFilter(options.partialFilterExpression, ix.partialFilterExpression);
  const pick = (signature, accept) => {
    const hit = pool.find((p) => !claimed.includes(p) && p.signature === signature && accept(p.ix));
    if (hit) claimed.push(hit);
    return hit?.ix ?? null;
  };
  const matches = declared.map(([spec, options = {}]) => ({ spec, options, signature: keySignature(spec), found: null }));
  matches.forEach((m) => { m.found = pick(m.signature, (ix) => sameOptions(m.options, ix)); });
  matches.forEach((m) => { if (!m.found) m.found = pick(m.signature, () => true); });
  return { matches, unclaimed: pool.filter((p) => !claimed.includes(p)) };
}

/** The built index matching one declaration (same rules as matchBuiltIndexes). */
export function findBuiltIndex(actual, spec, options = {}) {
  return matchBuiltIndexes([[spec, options]], actual).matches[0].found;
}

/** Pure comparison of declared and existing index lists for one model. */
export function compareIndexes(declared = [], existing = []) {
  const { matches, unclaimed } = matchBuiltIndexes(declared, existing);
  const plan = matches.map(({ spec, options, signature, found }) => {
    if (!found) return { status: 'missing', signature, spec, options };
    const uniqueMatches = Boolean(options.unique) === Boolean(found.unique);
    const filterMatches = sameFilter(options.partialFilterExpression, found.partialFilterExpression);
    return {
      status: uniqueMatches && filterMatches ? 'ok' : 'conflict',
      signature, spec, options, existingName: found.name,
    };
  });
  const obsolete = unclaimed.map(({ signature, ix }) => ({ status: 'obsolete', signature, existingName: ix.name }));
  return [...plan, ...obsolete];
}

/** Keys held more than once within an index's partial filter (sample of 20). */
export async function findDuplicates(Model, spec, options = {}, { sample = 20 } = {}) {
  const fields = Object.keys(spec).filter((f) => spec[f] !== 'text');
  if (!fields.length) return [];
  const groupKey = Object.fromEntries(fields.map((f) => [f.replace(/\./g, '_'), `$${f}`]));
  return Model.collection.aggregate([
    { $match: options.partialFilterExpression ?? {} },
    { $group: { _id: groupKey, count: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { count: { $gt: 1 } } },
    { $sort: { count: -1 } },
    { $limit: sample },
  ]).toArray();
}

/** Options createIndex should receive, minus mongoose-only noise. */
function createOptions(options = {}) {
  const { background, ...rest } = options;
  void background;
  return rest;
}

async function existingIndexes(Model) {
  try {
    return await Model.collection.indexes();
  } catch (error) {
    if (error?.codeName === 'NamespaceNotFound' || error?.code === 26) return [];
    throw error;
  }
}

/**
 * Reconciles every REGISTERED model (enumerated from `mongoose.models`, never
 * a list a new model could be missing from). Returns one row per declared or
 * obsolete index with its status and the action taken.
 */
export async function syncIndexes({ apply = true, dropObsolete = false, models = mongoose.models } = {}) {
  // Before anything is built: a filter MongoDB rejects is a constraint that would not exist.
  assertPartialFiltersSupported(models);

  const rows = [];
  for (const [name, Model] of Object.entries(models)) {
    const existing = await existingIndexes(Model);
    for (const item of compareIndexes(Model.schema.indexes(), existing)) {
      const row = { model: name, ...item, action: 'none', duplicates: [] };
      rows.push(row);
      if (item.status === 'ok') continue;

      if (item.status === 'obsolete') {
        if (apply && dropObsolete) {
          await Model.collection.dropIndex(item.existingName);
          row.action = 'dropped';
        } else {
          row.action = 'kept (drop with --drop-obsolete)';
        }
        continue;
      }

      if (item.options.unique) row.duplicates = await findDuplicates(Model, item.spec, item.options);
      if (row.duplicates.length) { row.action = 'blocked by duplicates'; continue; }

      if (item.status === 'conflict' && !(apply && dropObsolete)) {
        row.action = `conflicts with ${item.existingName} (replace with --drop-obsolete)`;
        continue;
      }
      if (!apply) { row.action = 'would create'; continue; }

      if (item.status === 'conflict') await Model.collection.dropIndex(item.existingName);
      await Model.collection.createIndex(item.spec, createOptions(item.options));
      row.action = item.status === 'conflict' ? 'replaced' : 'created';
    }
  }
  return rows;
}

/**
 * Reads every model's indexes back and lists each declaration that is not
 * built exactly as declared (missing, not unique, or a different filter).
 */
export async function verifyDeclaredIndexes({ models = mongoose.models } = {}) {
  const problems = [];
  let declared = 0;
  for (const [name, Model] of Object.entries(models)) {
    const declarations = Model.schema.indexes();
    declared += declarations.length;
    const actual = await existingIndexes(Model);
    for (const { options, signature, found } of matchBuiltIndexes(declarations, actual).matches) {
      if (!found) { problems.push(`${name} {${signature}} was not built`); continue; }
      if (options.unique === true && found.unique !== true) {
        problems.push(`${name} {${signature}} exists but is NOT unique — the constraint it enforces does not exist`);
      }
      if (!sameFilter(options.partialFilterExpression, found.partialFilterExpression)) {
        problems.push(`${name} {${signature}} partial filter differs — declared `
          + `${JSON.stringify(options.partialFilterExpression)}, built ${JSON.stringify(found.partialFilterExpression)}`);
      }
    }
  }
  return { declared, problems };
}

/**
 * True for a live MongoDB connection, false for the in-memory layer the
 * dependency-free suites use (which cannot introspect indexes). Read from the
 * driver rather than a flag, which would be one more thing to set wrongly.
 */
export function isRealDatabase() {
  const conn = mongoose.connection;
  return Boolean(conn && conn.readyState === 1 && conn.client && typeof conn.db?.admin === 'function');
}

export default { keySignature, sameFilter, matchBuiltIndexes, findBuiltIndex, compareIndexes, findDuplicates, syncIndexes, verifyDeclaredIndexes, isRealDatabase };
