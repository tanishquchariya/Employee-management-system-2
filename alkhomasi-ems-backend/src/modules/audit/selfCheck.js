import crypto from 'crypto';
import { AuditLog } from '../../models/auditLog.model.js';
import { logger } from '../../config/logger.js';
import * as audit from './audit.service.js';

/**
 * Boot-time proof that the audit trail actually works.
 *
 * `audit.record` deliberately never throws: a failure to write a row must not
 * roll back the business operation that succeeded. That is the right trade and
 * it has one consequence — **every defect in the write path presents as a
 * silently empty trail.** Four of them have already happened in this codebase,
 * all of the same shape: mongoose `strict: true` dropping an undeclared path
 * without an error. A trail whose failure mode is silence needs exactly one
 * loud assertion, and this is it.
 *
 * What it proves, in order:
 *
 *   1. a row can be written through the REAL `record()` path — not
 *      `AuditLog.create` directly, because the production path includes the
 *      redaction, the user-agent parse, the page defaulting and the swallowed
 *      error handling, and any of those can be what is broken;
 *   2. the row can be read back, which is the only way to detect the write
 *      that `record()` swallowed;
 *   3. **the fields came back intact.** This is the part that catches the
 *      strict-mode class: a field the service writes and the schema does not
 *      declare is dropped silently on the way in, so the row exists and is
 *      missing exactly the thing nobody noticed. Every one of the four
 *      historical bugs would have failed this check at boot.
 *
 * One row per process start. It is called once, from the bootstrap in
 * server.js, before the HTTP listener opens — never from a route, a middleware
 * or a request path. `tests/verify-audit.mjs` asserts that there is exactly one
 * caller and where it is, because "a row per boot" and "a row per request" are
 * one misplaced call apart.
 *
 * A crash loop therefore produces one row per restart. That is intentional:
 * the rows are the evidence, they are identifiable by `action`, and a process
 * restarting every few seconds is a condition an operator needs to see rather
 * than have smoothed over.
 */

/**
 * Fields that must come back with the VALUE they went in with.
 *
 * Not a presence check. An undeclared path is dropped by strict mode and reads
 * back as `undefined` — but a DECLARED path with a schema default reads back as
 * its default, so `field === undefined` misses the case where a field was
 * declared, dropped from the write for some other reason, and silently
 * defaulted. Comparing values catches both, plus any coercion on the way
 * through.
 *
 * Built per run from what was actually submitted, so the expected values cannot
 * drift from the write.
 */
const ROUND_TRIP_FIELDS = Object.freeze([
  'action', 'module', 'entityType', 'entityId', 'description', 'severity', 'status',
]);

/**
 * Fields the service DERIVES, which must be present but whose value this module
 * does not choose. `page` is defaulted from the module by `record()`;
 * `actorName` falls back to 'System' with no request.
 */
const DERIVED_FIELDS = Object.freeze(['page', 'actorName']);

let state = {
  status: 'unknown',
  checkedAt: null,
  bootId: null,
  detail: 'The audit self-check has not run yet.',
};

/** Read by the health endpoint. */
export function getAuditSelfCheckState() {
  return { ...state };
}

/** Exposed for the guard suite. */
export function resetAuditSelfCheckState() {
  state = { status: 'unknown', checkedAt: null, bootId: null, detail: 'The audit self-check has not run yet.' };
}

export async function runAuditSelfCheck() {
  const bootId = crypto.randomUUID();
  const startedAt = Date.now();

  try {
    /*
     * `req` is null: there is no request at boot. `readContext` handles that
     * (every access is optional-chained) and the row is attributed to System
     * with a blank IP, which is accurate — nobody performed this action.
     */
    const submitted = {
      action: 'audit.self_check',
      module: 'Audit',
      entityType: 'AuditLog',
      entityId: bootId,
      description: `Audit trail self-check at process start (boot ${bootId}, pid ${process.pid}).`,
      severity: 'info',
      status: 'Success',
    };

    await audit.record(null, submitted);

    // Read back through the same model. Queried by the boot id rather than by a
    // returned _id, because `record()` returns nothing — which is itself part
    // of what makes a swallowed failure invisible.
    const row = await AuditLog.findOne({ action: 'audit.self_check', entityId: bootId }).lean();

    if (!row) {
      state = {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        bootId,
        detail: 'A self-check row was written but could not be read back. The audit trail is not recording.',
      };
      logger.error(
        'AUDIT TRAIL SELF-CHECK FAILED: a row was written and could not be read back. '
        + 'Activity logging is NOT working, and audit.record swallows its own errors, so nothing else will report this. '
        + `Boot ${bootId}.`
      );
      return state;
    }

    /*
     * The strict-mode check. A field the service writes and the schema does not
     * declare is dropped on the way in with no error, so the row exists and is
     * missing the thing nobody noticed.
     */
    const mismatched = ROUND_TRIP_FIELDS
      .filter((field) => row[field] !== submitted[field])
      .map((field) => `${field} (wrote ${JSON.stringify(submitted[field])}, read ${JSON.stringify(row[field])})`);

    const absent = DERIVED_FIELDS.filter((field) => row[field] === undefined || row[field] === '');

    if (mismatched.length || absent.length) {
      const problems = [...mismatched, ...absent.map((field) => `${field} (absent)`)];
      state = {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        bootId,
        detail: `The self-check row did not round-trip: ${problems.join('; ')}. `
          + 'Mongoose strict mode drops undeclared schema paths silently — check auditLog.model.js declares every field audit.service writes.',
      };
      logger.error(
        'AUDIT TRAIL SELF-CHECK FAILED: the row persisted but did not round-trip: '
        + `${problems.join('; ')}. `
        // Says the consequence, not just the symptom. A missing field means the
        // trail is recording INCOMPLETE rows, which is the failure mode that has
        // cost this codebase four separate bugs — and an operator reading
        // "page is absent" would not conclude that logging is not working.
        + 'Activity logging is NOT working correctly: rows are being written with fields missing. '
        + 'Mongoose strict:true drops undeclared paths without error — check auditLog.model.js. '
        + `Boot ${bootId}.`
      );
      return state;
    }

    state = {
      status: 'ok',
      checkedAt: new Date().toISOString(),
      bootId,
      detail: `Wrote and read back a self-check row in ${Date.now() - startedAt}ms; `
        + `${ROUND_TRIP_FIELDS.length} fields round-tripped and ${DERIVED_FIELDS.length} derived fields present.`,
    };
    logger.info(`Audit trail self-check passed (boot ${bootId}, ${Date.now() - startedAt}ms).`);
    return state;
  } catch (err) {
    /*
     * Caught rather than thrown. The decision on record is that the health
     * check fails, not that the process refuses to boot: an audit-write problem
     * should be loudly visible without taking payroll and attendance offline
     * with it.
     */
    state = {
      status: 'failed',
      checkedAt: new Date().toISOString(),
      bootId,
      detail: `The audit self-check raised an error: ${err.message}`,
    };
    logger.error(
      `AUDIT TRAIL SELF-CHECK FAILED with an error: ${err.message}. `
      + `Activity logging is NOT working. Boot ${bootId}.`
    );
    return state;
  }
}

export default { runAuditSelfCheck, getAuditSelfCheckState, resetAuditSelfCheckState };
