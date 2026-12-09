import {
  SENSITIVE_EMPLOYEE_FIELDS,
  SENSITIVE_PAYROLL_FIELDS,
  SENSITIVE_ORG_FIELDS,
  NEVER_AUDIT_KEY_FRAGMENTS,
} from '../config/sensitiveFields.js';

/**
 * Every exact-match list, composed once.
 *
 * Three purpose-named lists rather than one, because consumers 1 and 2 —
 * response stripping and the employee write guard — are employee-scoped and
 * must not start refusing payroll or organisation fields they have no business
 * knowing about. Only the audit consumers compose all three, here.
 */
const EXACT_MATCH_LISTS = Object.freeze([
  SENSITIVE_EMPLOYEE_FIELDS,
  SENSITIVE_PAYROLL_FIELDS,
  SENSITIVE_ORG_FIELDS,
]);

/**
 * Redaction for audit rows.
 *
 * Kept in its own dependency-free module rather than inside
 * `modules/audit/audit.service.js`, which imports mongoose and winston: this
 * is the control the guard suite has to exercise, and a guard that can only
 * run with a database attached is a guard that does not run. `tests/verify-audit.mjs`
 * imports these exact functions, so what is tested is what ships.
 */

/**
 * True when a field name must never have its VALUE recorded.
 *
 * Two matching rules, because one is not enough:
 *   - exact membership of SENSITIVE_EMPLOYEE_FIELDS, the same list that
 *     governs response stripping and the employee write guard, so the three
 *     consumers cannot drift apart;
 *   - substring match on NEVER_AUDIT_KEY_FRAGMENTS after stripping
 *     punctuation, so `newPassword`, `password_confirmation`, `refreshToken`
 *     and `account_number` are all caught without every caller's naming style
 *     having to be enumerated in advance.
 */
export function isSensitiveKey(key) {
  const name = String(key);

  // Settings diffs use dotted keys ('organization.gstin'), so the last segment
  // is tested against the exact lists as well as the whole key. Without this a
  // prefixed field would slip past exact matching and only the fragment rules
  // would apply — which is precisely the rules `tan` cannot use.
  const segment = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;

  for (const candidate of [name, segment]) {
    if (EXACT_MATCH_LISTS.some((list) => list.includes(candidate))) return true;
  }

  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return NEVER_AUDIT_KEY_FRAGMENTS.some((fragment) => flat.includes(fragment.replace(/[^a-z0-9]/g, '')));
}

/**
 * The two shapes a `changes` entry may take, settled here so there is exactly
 * one of each.
 *
 * A change viewer has to render whatever is in this field, and the collection
 * was on its way to four shapes: `{from,to}` from `diff`, `{field: value}` from
 * a raw request body, `{granted,revoked}` from RBAC, and `{changed,redacted}`
 * from redaction. The first three were normalised to `{from,to}`. The fourth
 * is not a mistake and cannot be normalised away — the whole point of
 * redaction is that there is no `from` and no `to` to show — so it is the
 * second and last shape, with `withheld` saying WHY rather than leaving the
 * reader to assume.
 *
 * `binary` exists for a value whose CONTENT is not a thing an audit row can
 * usefully hold — file bytes, an inlined image. Withholding it is not a privacy
 * decision and should not read as one. It has no caller at present: the avatar
 * route that used it no longer stores the image on the record at all, and logs
 * the object key instead, which is a reference and can be shown in full. The
 * shape is kept because the next binary field will want it and because
 * inventing a second withholding vocabulary later is the worse outcome.
 */
export const WITHHELD = Object.freeze({
  sensitive: Object.freeze({ changed: true, withheld: 'sensitive' }),
  binary: Object.freeze({ changed: true, withheld: 'binary' }),
});

/**
 * Strips sensitive values from a before/after diff, keeping the FACT of the
 * change.
 *
 * `audit.diff(before, after, Object.keys(req.body))` diffed whatever the
 * request body contained, so an HR user editing bank details wrote
 * `accountNumber: { from: '…', to: '…' }` and `baseSalary` in plaintext into
 * the audit collection — which has no field-level access control, is read by a
 * broader audience than the employee record itself, and is copied into backups
 * and CSV exports. The audit trail was the least-protected copy of the most
 * sensitive data in the system.
 *
 * What an audit answers is "who changed which field, and when". `{ changed:
 * true }` answers that completely. The value adds nothing an auditor needs and
 * everything an attacker wants.
 */
export function redactChanges(changes) {
  if (!changes || typeof changes !== 'object') return changes;

  const redacted = {};
  for (const [key, value] of Object.entries(changes)) {
    redacted[key] = isSensitiveKey(key) ? WITHHELD.sensitive : value;
  }
  return redacted;
}

export default { isSensitiveKey, redactChanges, WITHHELD };
