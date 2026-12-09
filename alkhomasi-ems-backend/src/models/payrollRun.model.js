import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/**
 * One row per payroll generation or processing run.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * `generateCycle` had no protection against being run twice at once. Two
 * requests arriving together both read an empty `existing` set, both computed,
 * and both wrote. The per-record `findOneAndUpdate` upsert is atomic, so the
 * result was one payslip rather than two — but both runs pushed an audit entry
 * and both marked the cycle's approved adjustments as Applied. With
 * `force: true` a second run rewrites figures that the first has already
 * produced, which is money.
 *
 * A retry of the SAME request is a different problem from two different
 * requests, and both need answering:
 *
 *   - **Concurrency.** At most one run per cycle may be in flight. Enforced by
 *     a unique index on `{ cycleKey }` filtered to `status: 'running'` — a partial unique index, so completed runs do not block the
 *     next one and the database, not the application, is what refuses.
 *   - **Retries.** A client that resends the same `idempotencyKey` gets the
 *     FIRST run's stored result back rather than a second execution. That is
 *     what makes a timed-out request safe to retry.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE STALE-RUN PROBLEM, STATED RATHER THAN IGNORED
 *
 * If the process dies mid-run the row stays `running` and blocks the cycle
 * forever. `TAKEOVER_AFTER_MS` bounds that: a `running` row older than the
 * window may be taken over. The window is deliberately longer than any
 * plausible run — a takeover that fires while the first run is still working is
 * the double-run this whole mechanism exists to prevent, so the failure
 * direction is "blocked for twenty minutes", not "ran twice".
 */
const payrollRunSchema = new mongoose.Schema(
  {
    /* No plain index: the unique `{ cycleKey }` running-claim index below would
     * share its key pattern, and the idempotency index already has cycleKey as
     * its prefix for lookups. */
    cycleKey: { type: String, required: true },
    /** 'generate' or 'process' — the two operations that may not overlap. */
    operation: { type: String, required: true, enum: ['generate', 'process'] },
    /** Supplied by the client. Absent means retries are not deduplicated. */
    idempotencyKey: { type: String, default: '' },
    status: { type: String, required: true, enum: ['running', 'completed', 'failed'], default: 'running' },
    actorName: { type: String, default: 'System' },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: null },
    /** The response the first run produced, replayed to a retry verbatim. */
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    failureReason: { type: String, default: '' },
    /** Every employee the run did not pay, and why (see payroll.service EXCLUSION_CODES). */
    excluded: {
      type: [new mongoose.Schema({
        employee: { type: String, default: null },
        employeeCode: { type: String, default: '' },
        name: { type: String, default: '' },
        reasonCode: { type: String, required: true },
        reason: { type: String, required: true },
      }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true }
);

payrollRunSchema.plugin(toJSONPlugin);

/*
 * At most one RUNNING row per cycle, whatever the operation. Partial, so the
 * index constrains only what needs constraining — completed and failed rows
 * accumulate as history without blocking anything.
 *
 * Keyed on the cycle alone: it was {cycleKey, operation}, which let a generate
 * and a process run on the same cycle at once — a regenerate rewriting
 * payslips while they were being marked Paid.
 */
payrollRunSchema.index(
  { cycleKey: 1 },
  { unique: true, partialFilterExpression: { status: 'running' } }
);

/*
 * A given idempotency key may exist once per (cycle, operation). Rows with no
 * key are exempt, so a client that supplies none is not accidentally limited to
 * a single run per cycle for all time.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * `$gt: ''` RATHER THAN `$ne: ''`, AND THAT IS NOT A STYLE CHOICE.
 *
 * This index was declared with `$ne: ''` and therefore NEVER EXISTED. MongoDB
 * accepts only a fixed set of operators in a partialFilterExpression — `$eq`,
 * `$exists`, `$gt`, `$gte`, `$lt`, `$lte`, `$type`, `$and` (and `$or`/`$in`
 * from 6.0) — and rewrites `$ne` into `$not { $eq }`, which is rejected:
 *
 *     Expression not supported in partial index: $not idempotencyKey $eq ""
 *
 * `createIndex` failed, the process carried on, and the constraint this index
 * is the whole point of went unenforced for every run. It was invisible because
 * nothing executed it against a real MongoDB until the first fresh install.
 *
 * `$gt: ''` is exactly equivalent for the values this field holds: every
 * non-empty string sorts after the empty string, and `$type: 'string'` already
 * excludes everything that is not a string. `src/db/partialFilters.js` now
 * refuses at seed time on any operator outside the permitted set, so the next
 * one of these fails loudly with no database involved.
 * ─────────────────────────────────────────────────────────────────────────
 */
payrollRunSchema.index(
  { cycleKey: 1, operation: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
);

/** How long a `running` row may sit before another run may take it over. */
export const TAKEOVER_AFTER_MS = 20 * 60 * 1000;

export const PayrollRun = mongoose.model('PayrollRun', payrollRunSchema);
export default PayrollRun;
