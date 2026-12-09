import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

/**
 * Who may see department budget figures.
 *
 * Budget, spend and utilisation go to callers who manage departments or see
 * compensation, plus a department's own head for that department only.
 * Everyone else gets the department without its budget fields at all.
 */

/** Stored budget fields on a department record. */
export const DEPARTMENT_BUDGET_FIELDS = ['annualBudget', 'spentBudget', 'budgetBreakdown', 'monthlyBudgetHistory'];

/** Budget-derived fields on the analytics payload. */
export const ANALYTICS_BUDGET_FIELDS = ['totalBudget', 'totalSpent', 'budgetUtilizationPct', 'budgetByCategory', 'monthlyBudgetHistory'];

/** Resolves the caller's budget entitlement once per request. */
export async function resolveBudgetAccess(user) {
  const [canManage, canSeeSalary] = await Promise.all([
    userHasPermission(user, PERMISSIONS.DEPARTMENTS_MANAGE),
    userHasPermission(user, PERMISSIONS.EMPLOYEES_VIEW_SALARY),
  ]);
  return { all: canManage || canSeeSalary, employeeId: user?.employeeId ? String(user.employeeId) : null };
}

/** The head id of a raw (populated or not) or presented department. */
function headIdOf(department) {
  const head = department?.head;
  const id = head?._id ?? head ?? department?.headId;
  return id ? String(id) : null;
}

/** Whether `access` (from resolveBudgetAccess) covers this department's budget. */
export function canSeeDepartmentBudget(access, department) {
  if (access?.all) return true;
  const headId = headIdOf(department);
  return Boolean(access?.employeeId && headId && headId === access.employeeId);
}

/** Returns a copy of `record` without the given fields. */
export function withoutFields(record, fields) {
  if (!record) return record;
  const copy = { ...record };
  fields.forEach((field) => { delete copy[field]; });
  return copy;
}

/** Utilisation as a whole percentage, or null when either figure is missing. */
export function budgetUtilisation(annualBudget, spentBudget) {
  const budget = annualBudget === null || annualBudget === undefined ? NaN : Number(annualBudget);
  const spent = spentBudget === null || spentBudget === undefined ? NaN : Number(spentBudget);
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent)) return null;
  return Math.round((spent / budget) * 100);
}

export default {
  DEPARTMENT_BUDGET_FIELDS, ANALYTICS_BUDGET_FIELDS, resolveBudgetAccess, canSeeDepartmentBudget, withoutFields, budgetUtilisation,
};
