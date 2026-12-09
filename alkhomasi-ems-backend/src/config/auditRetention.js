/**
 * Retention categories for the audit trail.
 *
 * A retention policy that says "keep audit logs for N days" is not a policy any
 * organisation can actually adopt. A failed sign-in and a payroll-cycle
 * approval do not have the same useful life, and the statutory minimum for
 * payroll records is not the statutory minimum for a permission denial. So the
 * policy is per category, and a category is a group of audit MODULES.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * Rule 9 applies twice here, in two directions, and both matter.
 *
 * 1. The map below must cover every module this CODE can produce. That set is
 *    `AUDIT_MODULE_PAGES` in `auditPages.js`, and `tests/verify-audit.mjs` asserts
 *    the two agree exactly — every module in exactly one category, no category
 *    naming a module that does not exist.
 *
 * 2. The map is APPLIED to the modules in the DATABASE, which is a different
 *    set. `module` is a free String on the model, not an enum, so a row written
 *    by an older build can carry a value no longer in the source. The preview
 *    therefore enumerates modules with `distinct('module')` and reports
 *    anything unmapped in an explicit `uncategorised` bucket.
 *
 * The failure mode that makes (2) non-optional: if an unmapped module silently
 * fell into a default category, a rename would move years of payroll history
 * into a 90-day bucket, and the first anyone would know of it is that the rows
 * were gone. Unmapped rows are reported and retained, never assumed.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * Age buckets for the affected-rows preview.
 *
 * One definition, two consumers: the aggregation that counts rows into them and
 * the UI that labels them. Two lists would drift and the chart would relabel
 * somebody else's numbers.
 *
 * The boundaries are the ones a retention decision actually turns on — a
 * quarter, a year, three years, seven years — not round powers of ten.
 */
export const AGE_BUCKETS = Object.freeze([
  Object.freeze({ id: 'd0_30', label: 'Up to 30 days', minDays: 0, maxDays: 30 }),
  Object.freeze({ id: 'd31_90', label: '31–90 days', minDays: 31, maxDays: 90 }),
  Object.freeze({ id: 'd91_365', label: '91 days – 1 year', minDays: 91, maxDays: 365 }),
  Object.freeze({ id: 'y1_3', label: '1–3 years', minDays: 366, maxDays: 1095 }),
  Object.freeze({ id: 'y3_7', label: '3–7 years', minDays: 1096, maxDays: 2555 }),
  Object.freeze({ id: 'y7_plus', label: 'Over 7 years', minDays: 2556, maxDays: null }),
]);

/** Where a row whose module matches no category is counted. */
export const UNCATEGORISED = 'uncategorised';

export const RETENTION_CATEGORIES = Object.freeze({
  authentication: Object.freeze({
    label: 'Sign-in activity',
    description: 'Successful and failed sign-ins, lockouts, password changes.',
    modules: Object.freeze(['Authentication']),
  }),
  authorization: Object.freeze({
    label: 'Permission denials',
    description: 'Requests refused by the permission or data-scope checks.',
    modules: Object.freeze(['Authorization']),
  }),
  governance: Object.freeze({
    label: 'Users, roles and permissions',
    description: 'Account creation, role assignment, changes to the permission matrix.',
    modules: Object.freeze(['Governance']),
  }),
  payroll: Object.freeze({
    label: 'Payroll and money',
    description: 'Cycles, payslips, salary structures, adjustments, statutory deductions, invoices, credit notes and receipts.',
    modules: Object.freeze(['Payroll', 'Invoicing']),
  }),
  peopleData: Object.freeze({
    label: 'Employee records',
    description: 'Employees, departments, designations, trainees, certificates, profiles.',
    modules: Object.freeze(['Employees', 'Departments', 'Designations', 'Trainees', 'Certificates', 'Profile']),
  }),
  workTime: Object.freeze({
    label: 'Attendance, leave, performance and projects',
    description: 'Attendance marks and regularisations, leave requests and decisions, reviews, projects, clients and timesheets.',
    modules: Object.freeze(['Attendance', 'Leave', 'Performance', 'Projects']),
  }),
  configuration: Object.freeze({
    label: 'Settings and configuration',
    description: 'System settings, rules, templates, imports and resets.',
    modules: Object.freeze(['Settings']),
  }),
  trailAccess: Object.freeze({
    label: 'Audit trail access and exports',
    description: 'Reads of the trail itself, sensitive-field reads, CSV exports, report runs.',
    modules: Object.freeze(['Audit', 'Reports']),
  }),
  /*
   * 'System' was in this list on the first draft and does not exist. No call
   * site anywhere writes `module: 'System'` — the boot self-check writes
   * 'Audit' — so the guard that compares this table against
   * AUDIT_MODULE_PAGES caught an invented module before it reached a policy
   * that decides what gets deleted. Exactly what rule 9 is for.
   */
  notifications: Object.freeze({
    label: 'Notification delivery',
    description: 'Emails and alerts raised by server-side jobs rather than from a screen.',
    modules: Object.freeze(['Notifications']),
  }),
});

export const RETENTION_CATEGORY_KEYS = Object.freeze(Object.keys(RETENTION_CATEGORIES));

/** module → category key, built once from the table above. */
const MODULE_TO_CATEGORY = Object.freeze(
  Object.entries(RETENTION_CATEGORIES).reduce((acc, [key, entry]) => {
    for (const mod of entry.modules) acc[mod] = key;
    return acc;
  }, {})
);

/**
 * The category a stored module belongs to, or UNCATEGORISED.
 *
 * Never guesses. A module this build does not know is reported as
 * uncategorised so it appears in the preview, rather than being folded into a
 * category whose period would then be applied to it.
 */
export function categoryForModule(module) {
  return MODULE_TO_CATEGORY[String(module ?? '')] ?? UNCATEGORISED;
}

/** Every module the categories claim, for the parity guard. */
export function claimedModules() {
  return Object.keys(MODULE_TO_CATEGORY);
}

export default {
  RETENTION_CATEGORIES, RETENTION_CATEGORY_KEYS, UNCATEGORISED, AGE_BUCKETS,
  categoryForModule, claimedModules,
};
