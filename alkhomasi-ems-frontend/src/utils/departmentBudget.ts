import { formatCurrency } from '../lib/utils';

/**
 * Department budget fields as the API sends them.
 *
 * The server omits budget fields entirely for callers not entitled to them,
 * and sends `null` for a budget that has not been set. So: key absent → hide
 * budget UI; null → "Not set"; a number (including 0) → the figure.
 */
export interface BudgetFields {
  annualBudget?: number | null;
  spentBudget?: number | null;
}

/** Whether the caller was given this department's budget at all. */
export function isBudgetVisible(dept: BudgetFields | null | undefined): boolean {
  return Boolean(dept) && Object.prototype.hasOwnProperty.call(dept, 'annualBudget');
}

/** Whether a figure was actually recorded (null/undefined/NaN are not). */
export function isRecorded(amount: number | null | undefined): amount is number {
  return typeof amount === 'number' && Number.isFinite(amount);
}

/** Money, or "Not set" for an unrecorded figure — never ₹0 for missing. */
export function formatBudgetAmount(amount: number | null | undefined): string {
  return isRecorded(amount) ? formatCurrency(amount) : 'Not set';
}

/** Whole-percent utilisation, or null when either figure is missing or the budget is 0. */
export function budgetUtilisation(annualBudget: number | null | undefined, spentBudget: number | null | undefined): number | null {
  if (!isRecorded(annualBudget) || !isRecorded(spentBudget) || annualBudget <= 0) return null;
  return Math.round((spentBudget / annualBudget) * 100);
}

/** Sum of recorded figures; null when none is recorded or any is missing (a partial total misleads). */
export function sumRecorded(amounts: (number | null | undefined)[]): number | null {
  if (!amounts.length || !amounts.every(isRecorded)) return null;
  return (amounts as number[]).reduce((acc, n) => acc + n, 0);
}
