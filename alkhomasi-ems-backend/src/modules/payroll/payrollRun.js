import { PayrollRun, TAKEOVER_AFTER_MS } from '../../models/payrollRun.model.js';
import { ApiError } from '../../utils/ApiError.js';

/**
 * The idempotency and concurrency guard for payroll runs.
 *
 * `claimRun` is the only way to start one. It either hands back a claim, or
 * refuses, or replays a completed run's result — and the decision is made by
 * the DATABASE's unique index, not by a read-then-write in application code.
 * A "check whether a run exists, then create one" sequence has a window between
 * the two in which a second request does the same thing, which is precisely the
 * race being closed.
 */

/** A run that finished and can be replayed verbatim to a retry. */
export class PayrollRunReplay extends Error {
  constructor(result) {
    super('This payroll run has already completed.');
    this.name = 'PayrollRunReplay';
    this.result = result;
  }
}

function isDuplicateKey(error) {
  return error?.code === 11000 || error?.codeName === 'DuplicateKey';
}

/**
 * Claims the right to run `operation` for `cycleKey`.
 *
 * Returns `{ runId }` on success. Throws `PayrollRunReplay` carrying the stored
 * result when this exact request already completed, and `ApiError.conflict`
 * when another run is in flight.
 */
export async function claimRun({ cycleKey, operation, idempotencyKey = '', actorName = 'System' }) {
  /*
   * An idempotent replay is checked FIRST, and deliberately before the
   * concurrency claim: a client retrying a request that already completed must
   * get its answer back, not a 409 telling them a run is in progress.
   */
  if (idempotencyKey) {
    const previous = await PayrollRun.findOne({ cycleKey, operation, idempotencyKey }).lean();
    if (previous?.status === 'completed') throw new PayrollRunReplay(previous.result);
    if (previous?.status === 'running') {
      throw ApiError.conflict(
        'This payroll run is still in progress. Wait for it to finish rather than starting it again.'
      );
    }
    /* A `failed` previous attempt may be retried — that is what a retry is for.
     * The unique index on the key would refuse a second row, so the failed row
     * is reused rather than a new one created. */
    if (previous?.status === 'failed') {
      const reclaimed = await PayrollRun.findOneAndUpdate(
        { _id: previous._id, status: 'failed' },
        { $set: { status: 'running', startedAt: new Date(), finishedAt: null, failureReason: '', actorName } },
        { new: true }
      ).lean();
      if (reclaimed) return { runId: String(reclaimed._id) };
    }
  }

  /*
   * Take over a run whose process died. The window is long on purpose: a
   * takeover that fires while the first run is still working recreates the
   * double-run this exists to prevent, so the safe failure is "blocked for
   * twenty minutes", not "ran twice".
   */
  const staleBefore = new Date(Date.now() - TAKEOVER_AFTER_MS);
  await PayrollRun.updateMany(
    { cycleKey, status: 'running', startedAt: { $lt: staleBefore } },
    { $set: { status: 'failed', finishedAt: new Date(), failureReason: 'Abandoned: no completion recorded before the takeover window elapsed.' } }
  );

  /*
   * A friendlier early refusal only; the unique index below is what actually
   * decides, since this read and the create are not atomic.
   */
  const running = await PayrollRun.findOne({ cycleKey, status: 'running' }).lean();
  if (running) throw alreadyRunning(running);

  try {
    const run = await PayrollRun.create({ cycleKey, operation, idempotencyKey, actorName, status: 'running' });
    return { runId: String(run._id) };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    /*
     * The unique partial index refused. Which of the two indexes fired decides
     * the message, so the caller is told whether to wait or whether they have
     * already had this answer.
     */
    const inFlight = await PayrollRun.findOne({ cycleKey, status: 'running' }).lean();
    if (inFlight) throw alreadyRunning(inFlight);
    const duplicate = await PayrollRun.findOne({ cycleKey, operation, idempotencyKey }).lean();
    if (duplicate?.status === 'completed') throw new PayrollRunReplay(duplicate.result);
    throw ApiError.conflict('This payroll run could not be claimed. Try again in a moment.');
  }
}

/** Generate and process share one claim per cycle, so either blocks the other. */
function alreadyRunning(run) {
  const started = run.startedAt instanceof Date ? run.startedAt.toISOString() : String(run.startedAt ?? '');
  return ApiError.conflict(
    `A payroll ${run.operation} for this cycle is already running (started ${started}). `
    + 'Wait for it to finish rather than starting another payroll operation on it.'
  );
}

/** Records a successful run and stores its result for any later retry. */
export async function completeRun(runId, result) {
  await PayrollRun.updateOne(
    { _id: runId },
    { $set: { status: 'completed', finishedAt: new Date(), result, excluded: result?.excluded ?? [] } }
  );
}

/** Releases a claim after a failure, so the cycle is not blocked. */
export async function failRun(runId, reason) {
  await PayrollRun.updateOne(
    { _id: runId },
    { $set: { status: 'failed', finishedAt: new Date(), failureReason: String(reason ?? '').slice(0, 500) } }
  );
}

export default { claimRun, completeRun, failRun, PayrollRunReplay };
