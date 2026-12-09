import { AuditLog } from '../../models/auditLog.model.js';
import { logger } from '../../config/logger.js';
import { parseUserAgent } from '../../utils/userAgent.js';
import { isSensitiveKey, redactChanges, WITHHELD } from '../../utils/auditRedaction.js';
import { pageForModule } from '../../config/auditPages.js';

// Re-exported so `audit.redactChanges` / `audit.isSensitiveKey` keep working
// for existing callers. The implementations live in utils/auditRedaction.js,
// which imports nothing but the field list, so the guard suite can exercise
// the real functions without a database.
export { isSensitiveKey, redactChanges, WITHHELD };

/**
 * Reads the request context without relying on a spread.
 *
 * `audit.record({ ...req, user })` was used to inject an actor. That spread
 * copies only OWN enumerable properties, and Express defines `req.ip` as a
 * GETTER ON THE REQUEST PROTOTYPE — so the spread silently dropped it, and the
 * successful-login audit row recorded an empty IP address. On the single most
 * security-relevant event in the system.
 *
 * The actor is now passed explicitly in the options instead, so `req` is never
 * copied and every getter survives.
 */
function readContext(req) {
  return {
    userId: req?.user?.id ?? null,
    userName: req?.user?.name ?? 'System',
    userRole: req?.user?.role ?? '',
    employeeId: req?.user?.employeeId ? String(req.user.employeeId) : '',
    ipAddress: req?.ip ?? '',
    userAgent: req?.headers?.['user-agent'] ?? '',
    requestId: req?.id ?? '',
  };
}

/**
 * Writes an audit entry.
 *
 * Deliberately never throws: a failure to record an audit row must not roll
 * back or block the business operation that succeeded. Failures are logged so
 * the gap is still visible in operations.
 *
 * `actor` overrides the request's own user, for the two cases where they
 * differ: a login (the user is not yet on `req`) and a failed login (there may
 * be no authenticated user at all).
 */
export async function record(req, {
  action,
  module,
  page = '',
  entityType = '',
  entityId = '',
  description = '',
  severity = 'info',
  changes = null,
  status = 'Success',
  failureReason = '',
  actor = null,
}) {
  try {
    const context = readContext(req);
    const device = parseUserAgent(context.userAgent);
    // Defaulted here rather than at each of the sixty-odd call sites, for the
    // same reason redaction is: a call site added later cannot forget it, and a
    // route rename is one edit in config/auditPages.js instead of sixty.
    const screen = page || pageForModule(module);

    await AuditLog.create({
      actor: actor?.id ?? context.userId,
      actorName: actor?.name ?? context.userName,
      actorRole: actor?.role ?? context.userRole,
      actorEmployeeId: actor?.employeeId ?? context.employeeId,
      action,
      module,
      page: screen,
      entityType,
      entityId: entityId ? String(entityId) : '',
      description,
      severity,
      // Redacted here rather than at every call site: a new audit call added
      // anywhere cannot forget to do it.
      changes: redactChanges(changes),
      status,
      failureReason,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      browser: device.browser,
      operatingSystem: device.operatingSystem,
      deviceType: device.deviceType,
      requestId: context.requestId,
    });
  } catch (err) {
    logger.error('Failed to write audit log entry', { action, module, error: err.message });
  }
}

/**
 * Computes a field-level diff so audit rows record what actually changed
 * rather than dumping whole documents.
 *
 * `fields` NARROWS and can never extend: it is intersected with the keys that
 * actually exist on `before` or `after`, both of which are built by the server.
 * A request key naming something no server object carries cannot enter the row,
 * so `Object.keys(req.body)` is a safe field list here — it means "the caller
 * edited these fields", which is exactly what it should mean.
 *
 * This replaced a schema-derived allowlist (`diffableFields(Model, keys)`), and
 * the reason is worth keeping: the allowlist and the compared objects were in
 * DIFFERENT NAMESPACES. `employeeService.present()` deletes `department` and
 * `manager` and returns `departmentId` and `managerId`; the Employee schema has
 * only the former. So the intersection of the request keys with the schema
 * dropped both, and an employee's department transfer or manager reassignment
 * produced a row saying "Updated employee X" with those two changes missing
 * from the diff entirely. Measured, not reasoned: the schema-derived list
 * returned `['designation']` for a request that changed all three.
 *
 * Deriving the list from the objects being diffed makes that class of mismatch
 * impossible — there is one namespace and it is the one the comparison uses.
 *
 * Sensitive values are redacted by `record` regardless of what reaches it, so
 * the value-level control does not depend on this function at all.
 *
 * An empty or missing `fields` returns null rather than falling back to
 * `Object.keys(after)`. That old fallback looked harmless but was the original
 * defect wearing a different hat: `after` is frequently built from the request
 * body, so forgetting the third argument reproduced the behaviour the third
 * argument exists to prevent.
 */
export function diff(before = {}, after = {}, fields = []) {
  if (!Array.isArray(fields) || fields.length === 0) {
    logger.warn('audit.diff called without an explicit field list; no changes recorded');
    return null;
  }

  // The server-built namespace. Own enumerable keys only, from both sides, so
  // a field that only appears after the write still diffs.
  const serverKeys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);

  const changes = {};
  for (const key of fields.map(String)) {
    if (!serverKeys.has(key)) continue;
    const previous = before?.[key];
    const next = after?.[key];
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      changes[key] = { from: previous ?? null, to: next ?? null };
    }
  }
  return Object.keys(changes).length ? changes : null;
}

export default { record, diff, redactChanges, isSensitiveKey, WITHHELD };
