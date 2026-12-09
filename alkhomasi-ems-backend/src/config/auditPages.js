/**
 * The screen an audit row's action was performed from.
 *
 * §3 asks each row to record the page the action came from. Passing that string
 * at every `audit.record` call site — there are more than sixty — is how a
 * field drifts: a frontend route rename leaves sixty stale strings behind and
 * nothing fails. So the mapping lives here once, `audit.record` applies it when
 * a call site does not override it, and `tests/verify-audit.mjs` cross-checks every
 * value against the routes declared in the frontend's `config/navigation.ts`.
 * Rename a route there and a guard fails here.
 *
 * `null` means the module has NO single screen, and a call site in that module
 * must pass `page` explicitly. 'Governance' is the case that matters: it covers
 * both the Users and the Roles screens. Splitting it into two module values
 * would read better, but the module filter is built from
 * `AuditLog.distinct('module')`, so existing rows would keep saying
 * 'Governance' while new ones said 'Users' — one concept, two vocabularies,
 * which is the defect this codebase has already paid for once on the status
 * field.
 */
export const AUDIT_MODULE_PAGES = Object.freeze({
  Employees: '/employees',
  Departments: '/departments',
  Designations: '/designations',
  Attendance: '/attendance',
  Leave: '/leave',
  Payroll: '/payroll',
  Projects: '/projects',
  Invoicing: '/billing/invoices',
  Performance: '/performance',
  Trainees: '/trainees/batches',
  Certificates: '/certificates/history',
  Reports: '/reports',
  Settings: '/settings',
  Profile: '/profile',
  Authentication: '/login',

  // No single screen — the call site must supply one.
  Governance: null,     // spans /users and /roles
  Authorization: null,  // derived from the denied request's own path
  Notifications: null,  // raised by server-side jobs, not from a screen
  Audit: '/audit-logs',
});

/** Modules that must pass `page` explicitly. */
export const MODULES_WITHOUT_A_PAGE = Object.freeze(
  Object.entries(AUDIT_MODULE_PAGES).filter(([, page]) => page === null).map(([name]) => name)
);

/**
 * The default page for a module, or '' when there is none.
 *
 * Returns '' rather than throwing: an audit row with a blank page is worth far
 * more than no audit row, and `record` is deliberately incapable of breaking
 * the operation it is recording.
 */
export function pageForModule(module) {
  return AUDIT_MODULE_PAGES[module] ?? '';
}

export default { AUDIT_MODULE_PAGES, MODULES_WITHOUT_A_PAGE, pageForModule };
