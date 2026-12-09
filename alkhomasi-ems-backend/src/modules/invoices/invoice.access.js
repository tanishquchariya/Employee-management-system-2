/**
 * Who may see and act on which invoice. Derived from permissions only:
 *
 *   invoices.view            every invoice and credit note
 *   invoices.view_own        those of projects the caller currently manages
 *   invoices.draft           draft on any project (with view) or own projects (with view_own)
 *   invoices.approve         approve / issue / exchange rate — never on one's own draft
 *   invoices.record_payment  payments and TDS
 *   invoices.manage_reminders  pause / resume payment reminders, send one now
 *   credit_notes.issue       raise credit notes (approved and issued by someone else)
 */
import { Project } from '../../models/project.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

export async function invoiceAccess(user) {
  const has = (p) => userHasPermission(user, p);
  const [viewAll, viewOwn, draft, approve, recordPayment, creditNotes, manageReminders] = await Promise.all([
    has(PERMISSIONS.INVOICES_VIEW), has(PERMISSIONS.INVOICES_VIEW_OWN), has(PERMISSIONS.INVOICES_DRAFT),
    has(PERMISSIONS.INVOICES_APPROVE), has(PERMISSIONS.INVOICES_RECORD_PAYMENT), has(PERMISSIONS.CREDIT_NOTES_ISSUE),
    has(PERMISSIONS.INVOICES_MANAGE_REMINDERS),
  ]);
  return {
    viewAll, viewOwn, draft, approve, recordPayment, creditNotes, manageReminders,
    userId: String(user.id),
    employeeId: user.employeeId ? String(user.employeeId) : null,
  };
}

/** Project ids the caller may read invoices for, or null for every project. */
export async function visibleProjectIds(access) {
  if (access.viewAll) return null;
  if (!access.viewOwn || !access.employeeId) return [];
  return (await Project.find({ projectManager: access.employeeId }).select('_id').lean()).map((p) => String(p._id));
}

export async function assertCanSee(access, invoice) {
  const ids = await visibleProjectIds(access);
  if (ids === null || ids.includes(String(invoice.project?._id ?? invoice.project))) return;
  throw ApiError.forbidden('You may only view invoices of the projects you manage.');
}

/** Drafting on a project: anyone with view-all scope, otherwise only the project's manager. */
export function canDraftFor(access, project) {
  if (!access.draft) return false;
  if (access.viewAll) return true;
  return Boolean(access.viewOwn && access.employeeId && String(project.projectManager?._id ?? project.projectManager) === access.employeeId);
}

export function assertCanDraftFor(access, project) {
  if (canDraftFor(access, project)) return;
  throw ApiError.forbidden(`Only the project manager of ${project.code} or finance can draft its invoices.`);
}

/** The approver must be someone other than the person who drafted (or raised) the document. */
export function assertNotSelf(access, draftedById, what) {
  if (draftedById && draftedById === access.userId) {
    throw ApiError.forbidden(`You drafted this ${what}; another member of finance must approve and issue it.`);
  }
}

export default { invoiceAccess, visibleProjectIds, assertCanSee, canDraftFor, assertCanDraftFor, assertNotSelf };
