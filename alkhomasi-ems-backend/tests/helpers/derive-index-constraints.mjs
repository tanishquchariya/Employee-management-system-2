/**
 * Splits a model's declared indexes into what an in-memory store can enforce
 * and what it cannot.
 *
 * Its own module, importing NOTHING, for the reason `auditImmutability.js` and
 * `sensitiveFields.js` are: the pure decision can then be executed by a guard
 * with no `node_modules` and no database. `tests/helpers/memory-db.mjs` imports mongoose, so
 * anything living inside it is only testable where mongoose is installed —
 * which is exactly where the hand-written constraint tables sat, wrong and
 * unnoticed, until `PayrollRun` exposed them.
 *
 * Takes `schema.indexes()` output — `[[spec, options], ...]` — directly.
 */

/** Constraint kinds this consumer may not approximate. */
export const UNSUPPORTED_REASONS = Object.freeze({
  partial: 'partialFilterExpression is not reimplemented; enforcing it unconditionally would '
    + 'refuse rows the real system accepts',
});

export function deriveConstraints(declaredIndexes = [], modelName = '(model)') {
  const single = [];
  const compound = [];
  const unsupported = [];

  for (const entry of declaredIndexes ?? []) {
    if (!Array.isArray(entry)) continue;
    const [spec, options = {}] = entry;
    if (options?.unique !== true) continue;
    const fields = Object.keys(spec ?? {});
    if (!fields.length) continue;

    if (options.partialFilterExpression) {
      /*
       * NOT approximated. A plain unique index on `{cycleKey, operation}` would
       * refuse the SECOND RUN of a payroll cycle forever — a failure the real
       * system does not have. Recording it as unsupported is the honest option;
       * silently dropping it is what let the concurrency guard pass while
       * refusing nothing.
       */
      unsupported.push({
        model: modelName,
        fields,
        reason: UNSUPPORTED_REASONS.partial,
        filter: options.partialFilterExpression,
      });
      continue;
    }
    if (fields.length === 1) single.push(fields[0]);
    else compound.push(fields);
  }
  return { single, compound, unsupported };
}

export default { deriveConstraints, UNSUPPORTED_REASONS };
