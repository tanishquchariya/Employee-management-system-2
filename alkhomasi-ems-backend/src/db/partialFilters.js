/**
 * What MongoDB will actually accept in a `partialFilterExpression`.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 *
 * `PayrollRun` declared a partial unique index with `$ne: ''`. MongoDB rewrites
 * `$ne` into `$not { $eq }`, which is not permitted in a partial filter, so
 * `createIndex` failed and the index was never created. The declaration read
 * perfectly well; the constraint simply did not exist. Nothing noticed until
 * the first fresh install against a real server, because every check that
 * looked at it compared the declaration against a fixture built from the same
 * declaration — which can only ever agree with itself.
 *
 * So the operator set is written down HERE, from MongoDB's documented rules,
 * and every declared filter is checked against it. The list is the source; the
 * schemas are the thing being judged. Deriving the list from the schemas would
 * reproduce the original mistake exactly.
 *
 * This runs BEFORE any index is built, and it throws. A filter MongoDB will
 * reject is a constraint that will not exist, and a seed that carries on past
 * that produces a database which looks correct and enforces nothing.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * Permitted on every supported server version.
 * https://www.mongodb.com/docs/manual/core/index-partial/
 */
export const PARTIAL_FILTER_OPERATORS = Object.freeze([
  '$eq', '$exists', '$gt', '$gte', '$lt', '$lte', '$type', '$and',
]);

/**
 * Permitted from MongoDB 6.0 only. NOT enabled by default: a filter using one
 * of these is accepted on Atlas today and rejected on a 5.0 instance, and the
 * failure mode is a silently missing constraint. Opting in is a deliberate
 * statement that every deployment target is 6.0 or later.
 */
export const PARTIAL_FILTER_OPERATORS_60 = Object.freeze(['$or', '$in']);

/**
 * Every operator appearing anywhere in a filter that is NOT permitted.
 *
 * The walk is recursive and structural rather than a pattern match: operators
 * nest (`{ $and: [ { a: { $ne: 1 } } ] }`), and the one that broke this
 * codebase was two levels down.
 *
 * A bare value (`{ status: 'running' }`) is an implicit `$eq` and is fine.
 */
export function unsupportedPartialFilterOperators(filter, { allowMongo60 = false } = {}) {
  const permitted = new Set(
    allowMongo60 ? [...PARTIAL_FILTER_OPERATORS, ...PARTIAL_FILTER_OPERATORS_60] : PARTIAL_FILTER_OPERATORS
  );
  const found = new Set();

  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object' || node instanceof Date || node instanceof RegExp) return;
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith('$') && !permitted.has(key)) found.add(key);
      walk(value);
    }
  };

  walk(filter);
  return [...found].sort();
}

/**
 * Throws unless every declared `partialFilterExpression` is one MongoDB accepts.
 *
 * Takes the registered models rather than a list of files, for the same reason
 * `buildAndVerifyIndexes` does: a model added later must be covered without
 * anyone remembering to add it, and a hand-written list would be checked
 * against itself.
 */
export function assertPartialFiltersSupported(models, { allowMongo60 = false } = {}) {
  const entries = Object.entries(models ?? {});
  if (!entries.length) {
    throw new Error('No mongoose models are registered; partial filters cannot be checked.');
  }

  const problems = [];
  let checked = 0;

  for (const [name, Model] of entries) {
    for (const [spec, options = {}] of Model.schema?.indexes?.() ?? []) {
      const filter = options.partialFilterExpression;
      if (!filter) continue;
      checked += 1;
      const bad = unsupportedPartialFilterOperators(filter, { allowMongo60 });
      if (!bad.length) continue;
      const fields = Object.keys(spec ?? {}).join('+');
      problems.push(
        `${name} {${fields}} uses ${bad.join(', ')} in its partialFilterExpression. `
        + `MongoDB permits only ${PARTIAL_FILTER_OPERATORS.join(' ')}`
        + `${allowMongo60 ? ` ${PARTIAL_FILTER_OPERATORS_60.join(' ')}` : ''}, `
        + 'so createIndex would fail and the constraint would not exist.'
      );
    }
  }

  if (problems.length) {
    throw new Error(`Unsupported partialFilterExpression:\n  - ${problems.join('\n  - ')}`);
  }

  return { models: entries.length, filtersChecked: checked };
}

export default { PARTIAL_FILTER_OPERATORS, PARTIAL_FILTER_OPERATORS_60, unsupportedPartialFilterOperators, assertPartialFiltersSupported };
