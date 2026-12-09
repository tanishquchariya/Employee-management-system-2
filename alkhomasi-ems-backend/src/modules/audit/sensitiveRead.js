import * as audit from './audit.service.js';
import { isSensitiveKey } from '../../utils/auditRedaction.js';

/**
 * Logging for READS of sensitive data.
 *
 * §"sensitive reads only" on record. A trail that records every write and no
 * read cannot answer the question an HR data audit actually asks — who looked
 * at whose salary — and that question has no other source, because a read
 * leaves no trace in the data itself.
 *
 * Two properties are structural rather than a matter of call-site discipline:
 *
 * 1. THIS FUNCTION CANNOT RECORD A VALUE. There is no parameter that takes
 *    one. `fields` is a list of field NAMES, and names that are not recognised
 *    sensitive keys — or that are not plain identifiers — are dropped rather
 *    than passed through. So `['baseSalary']` is recorded and
 *    `['baseSalary=1450000']` is not, whatever a caller intends.
 *
 *    Field names are not data about anyone: they come from a fixed vocabulary
 *    of eleven employee fields plus five organisation ones. The VALUES are what
 *    the redaction decision was about, and none can reach here.
 *
 * 2. THE FIELD LIST COMES FROM `sensitiveFields.js`, via `isSensitiveKey` —
 *    the same definition that drives response stripping, the employee write
 *    guard and audit redaction. This is the fourth consumer, and it reads the
 *    list rather than restating it, so a field added there is covered here
 *    without anyone remembering to come back.
 */

/** Plain identifiers only: 'baseSalary', 'emergencyContact.phone'. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;

/**
 * Keeps only the names that are genuinely sensitive field names.
 *
 * Both tests matter, and the example matters too because the obvious one is
 * wrong. `isSensitiveKey('baseSalary = 1450000')` is FALSE — the exact lists
 * miss it and no fragment survives flattening — so that case never needed the
 * identifier rule. The cases that DO are the ones where a whole fragment
 * survives: `isSensitiveKey` returns true for `'accountNumber: 50123456789012'`,
 * `'ifsc HDFC0001234'` and `'aadhaar 4321'`, because flattening strips the
 * punctuation and leaves the fragment intact. Without FIELD_NAME those three
 * would be recorded as field names with the value attached.
 *
 * Measured, and reverse-tested in verify-audit-record.mjs: each of the three is
 * asserted to pass `isSensitiveKey` on its own, so the identifier rule cannot
 * be shown to be redundant.
 */
export function sensitiveFieldNames(fields = []) {
  if (!Array.isArray(fields)) return [];
  return [...new Set(
    fields
      .map((field) => String(field))
      .filter((field) => FIELD_NAME.test(field))
      .filter((field) => isSensitiveKey(field))
  )].sort();
}

/*
 * Coalescing, and why it applies to exactly one surface.
 *
 * Reading the audit trail is itself a sensitive read, so it writes a row — and
 * that row is then visible in the next read. Left per-request, the trail fills
 * with records of itself: the audit screen issues a list request plus a filters
 * request per view today and a stats request once Phase 3 lands, and paging
 * through the history multiplies that again.
 *
 * Three deliberate choices:
 *   - only the LIST read logs. `/filters` and `/stats` return vocabularies and
 *     counts, not records, so reading them is not reading anyone's data. That
 *     removes most of the amplification without suppressing anything.
 *   - the remaining repeats are coalesced into one row per actor per window.
 *     The row records an ACCESS, not a request.
 *   - the window is short (15 minutes), so sustained access still leaves a
 *     trail of its own rather than one row for an afternoon.
 *
 * This is the opposite of the decision taken for authorisation denials, which
 * are deliberately NOT coalesced. A denial is exceptional and each one is
 * signal; a list read repeats mechanically through pagination and refetching
 * and the repetition is not. Stating both together so the inconsistency is a
 * decision rather than an oversight.
 *
 * Best-effort and in-process: the map is per Node process, so two instances
 * behind a load balancer would each write their own first row per window. That
 * over-records rather than under-records, which is the right way for an audit
 * control to fail.
 */
const COALESCE_WINDOW_MS = 15 * 60 * 1000;
const lastRecorded = new Map();

/** Exposed for the guard suite, and to reset state between tests. */
export function resetCoalesceState() {
  lastRecorded.clear();
}

function withinWindow(key, windowMs) {
  if (!key || !windowMs) return false;
  const previous = lastRecorded.get(key);
  const now = Date.now();
  if (previous !== undefined && now - previous < windowMs) return true;
  lastRecorded.set(key, now);

  // Bounded: the map is keyed by actor, and an actor's entry is rewritten
  // rather than appended. Stale entries are dropped opportunistically so a
  // long-running process does not retain every user who ever read the trail.
  if (lastRecorded.size > 5000) {
    for (const [existing, at] of lastRecorded) {
      if (now - at >= windowMs) lastRecorded.delete(existing);
    }
  }
  return false;
}

/**
 * Records that a caller read sensitive fields from a record.
 *
 * @param fields       field NAMES; filtered through sensitiveFieldNames
 * @param subjectName  whose record, for a readable row
 * @param ownRecord    true when the actor is reading their own data
 * @param coalesceKey  when set, at most one row per key per window
 */
export async function recordSensitiveRead(req, {
  action,
  module,
  page = '',
  entityType = '',
  entityId = '',
  subjectName = '',
  fields = [],
  ownRecord = false,
  coalesceKey = null,
  coalesceWindowMs = COALESCE_WINDOW_MS,
  description = null,
}) {
  const names = sensitiveFieldNames(fields);
  if (!names.length && !description) return;

  if (withinWindow(coalesceKey, coalesceWindowMs)) return;

  await audit.record(req, {
    action,
    module,
    page,
    entityType,
    entityId: entityId ? String(entityId) : '',
    description: description ?? (
      ownRecord
        ? `Viewed own ${names.join(', ')}.`
        : `Viewed ${names.join(', ')} for ${subjectName || 'an employee record'}.`
    ),
    /*
     * Reading your own salary is routine; reading someone else's is the event
     * an HR data audit is looking for. Derived from the actor and the subject
     * rather than from the route, so a self-service endpoint and an
     * administrative one are judged the same way.
     */
    severity: ownRecord ? 'info' : 'warning',
  });
}

export default { recordSensitiveRead, sensitiveFieldNames, resetCoalesceState };
