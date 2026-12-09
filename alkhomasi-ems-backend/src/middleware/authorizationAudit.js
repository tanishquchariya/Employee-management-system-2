import * as audit from '../modules/audit/audit.service.js';

/**
 * Records an authorisation denial.
 *
 * §3 requires denied access attempts to be auditable. Before this, a 403 left
 * no trace anywhere: a user probing endpoints their role does not cover, or
 * reaching for another department's records, produced an error response and
 * nothing else. A trail that records only what succeeded cannot show an
 * escalation attempt, which is the one thing a security trail is for.
 *
 * Kept in its own module so the permission guards (rbac.middleware) and the
 * data-scope resolver (scope.js) share one definition rather than each growing
 * their own, with their own idea of severity and their own field names.
 *
 * Volume is bounded by the global rate limiter
 * (env.security.rateLimitMax requests per window per address), so this cannot
 * be used to inflate the collection without limit. No suppression window is
 * applied, deliberately: a trail that silently drops repeated denials hides
 * exactly the pattern worth seeing.
 *
 * The path is recorded WITHOUT its query string. The route identifies the
 * attempt; query values are caller-supplied and have no place in a row read by
 * a wider audience than the data itself.
 */
/**
 * Tags an authorisation refusal with what an audit row needs.
 *
 * The reason has to travel with the error for the same reason it does on a
 * failed login: the code that knows WHY access was refused and the code that
 * holds `req` are in different places. `scope.js` refuses inside
 * `applyScopeToFilter` and `assertInScope`, both of which take a resolved scope
 * object and no request — by design, so services can call them — and the error
 * middleware has `req` by definition.
 *
 * Threading `req` into those functions was the alternative. The inventory said
 * the cross-department refusal is reachable from five service functions and
 * from neither of the two call sites that hold a request, so that route meant
 * changing five exported signatures exercised by a suite that cannot run
 * without a database. This route changes no signature at all.
 *
 * Only a 403 may carry the tag. A row is written during error handling, after
 * the operation has already failed, which is exactly right for a refusal —
 * nothing happened, and that is the record — and would be wrong for anything
 * that had partially succeeded.
 */
export function tagDenial(error, {
  failureReason,
  required = [],
  rule = 'denied',
  subject = '',
  scope = null,
  requested = null,
} = {}) {
  if (error?.statusCode !== 403) return error;
  error.auditDenial = {
    failureReason,
    required,
    rule,
    subject,
    // The resolved scope, and what was asked for against it. "Refused" is a
    // row; "refused department X while scoped to department Y" is what tells a
    // probe apart from a misconfigured client. Both are organisation structure
    // ids, not personal data.
    scope: scope ? { kind: scope.kind ?? '', departmentId: asId(scope.departmentId), employeeId: asId(scope.employeeId) } : null,
    requested: requested ? { departmentId: asId(requested.departmentId), employeeId: asId(requested.employeeId) } : null,
  };
  return error;
}

function asId(value) {
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Renders the scope comparison for a row's description.
 *
 * Only the halves that exist. A refusal with no requested department reads
 * "(scope: department)" rather than "(scope: department, requested: )".
 */
function describeScope(tag) {
  const parts = [];
  if (tag.scope?.kind) parts.push(`scope: ${tag.scope.kind}`);
  if (tag.scope?.departmentId) parts.push(`scoped to department ${tag.scope.departmentId}`);
  if (tag.scope?.employeeId) parts.push(`scoped to employee ${tag.scope.employeeId}`);
  if (tag.requested?.departmentId) parts.push(`requested department ${tag.requested.departmentId}`);
  if (tag.requested?.employeeId) parts.push(`requested employee ${tag.requested.employeeId}`);
  return parts.length ? ` (${parts.join('; ')})` : '';
}

/**
 * Records a refusal that was tagged by whoever threw it.
 *
 * Called from the error middleware, so EVERY tagged refusal is recorded in one
 * place. Before this there were two mechanisms — the RBAC guards called the
 * recorder directly and the scope module recorded nothing — which is the same
 * shape as the two audit trails and the four `changes` shapes: one concept,
 * more than one implementation, and the gap lives in whichever one nobody
 * remembers.
 *
 * An untagged error writes nothing, and that is not a gap — IT IS THE
 * DEFINITION.
 *
 * The tag is what makes a refusal an authorisation denial. There are 34
 * `ApiError.forbidden` throws in `src/`; 8 are in the authorisation layer
 * (`scope.js` and `rbac.middleware.js`) and carry a tag, and the other 26 are
 * business rules — "you cannot change your own role", "you may only delete
 * report templates you created", "a completed review cannot be reopened". Those
 * are refusals, and none is an authorisation event: they are the domain saying
 * no to an operation the caller was entitled to attempt. Recording them here
 * would fill an authorisation trail with rule violations and make the rows that
 * matter harder to find.
 *
 * So the absence of a tag on those 26 is the design working, not an omission to
 * be closed later. `tests/verify-audit.mjs` asserts the count and that none of them
 * is tagged, so the property is enforced rather than described.
 *
 * The tag must also be set AT THE POINT OF REFUSAL and nowhere else. Tagging an
 * error that was caught and rethrown somewhere further out would record a
 * denial for an operation that may have partially succeeded before failing —
 * the row would say "access refused" about something that had already happened.
 * Guarded: `tagDenial` may only be applied to a freshly constructed `ApiError`,
 * never to a variable.
 */
export async function recordDeniedError(req, error) {
  const tag = error?.auditDenial;
  if (!tag) return;

  await recordAuthorizationDenial(req, {
    required: tag.required,
    rule: tag.rule,
    failureReason: tag.failureReason,
    description: tag.subject
      ? `Role "${req?.user?.role ?? 'unknown'}" was denied access to ${tag.subject}${describeScope(tag)}.`
      : null,
  });
}

export async function recordAuthorizationDenial(req, {
  required = [],
  rule = 'denied',
  failureReason = 'PERMISSION_DENIED',
  description = null,
} = {}) {
  const path = String(req?.originalUrl || '').split('?')[0];
  const detail = required.length ? ` (${rule}: ${required.join(', ')})` : '';

  await audit.record(req, {
    action: 'auth.permission_denied',
    module: 'Authorization',
    page: path,
    entityType: 'Route',
    entityId: `${req?.method ?? '?'} ${path}`,
    description: description ?? `Role "${req?.user?.role ?? 'unknown'}" was denied access${detail}.`,
    severity: 'warning',
    status: 'Failure',
    failureReason,
  });
}

export default { recordAuthorizationDenial, recordDeniedError, tagDenial };
