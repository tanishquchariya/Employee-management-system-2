import { describe, it, expect } from 'vitest';
import { isBudgetVisible, formatBudgetAmount, budgetUtilisation, sumRecorded } from './departmentBudget';

describe('department budget display', () => {
  it('treats an absent key as not visible and null as visible-but-unset', () => {
    expect(isBudgetVisible({})).toBe(false);
    expect(isBudgetVisible({ annualBudget: null })).toBe(true);
    expect(isBudgetVisible({ annualBudget: 0 })).toBe(true);
    expect(isBudgetVisible(null)).toBe(false);
  });

  it('never renders a missing budget as ₹0', () => {
    expect(formatBudgetAmount(null)).toBe('Not set');
    expect(formatBudgetAmount(undefined)).toBe('Not set');
    expect(formatBudgetAmount(0)).not.toBe('Not set');
  });

  it('has no utilisation without both figures or with a zero budget', () => {
    expect(budgetUtilisation(null, 10)).toBeNull();
    expect(budgetUtilisation(100, null)).toBeNull();
    expect(budgetUtilisation(0, 0)).toBeNull();
    expect(budgetUtilisation(200, 50)).toBe(25);
  });

  it('does not total a partial set', () => {
    expect(sumRecorded([])).toBeNull();
    expect(sumRecorded([100, null])).toBeNull();
    expect(sumRecorded([100, 0, 50])).toBe(150);
  });
});
