export * from '../types/department';
import type { Department } from '../types/department';

/**
 * Department analytics, as returned by `/departments/:id/analytics`.
 *
 * Every figure is aggregated server-side. Budget fields are absent for callers
 * not entitled to budgets, and null where no budget is set — render "Not set",
 * never a substituted number.
 */
export interface DepartmentAnalytics {
  departmentId: string;
  departmentName: string;
  department: Department | null;
  employeeCount: number;
  totalSalary?: number;
  avgSalary?: number;
  avgPerformanceRating: number;
  kpiProgress: number;
  totalBudget?: number | null;
  totalSpent?: number | null;
  budgetUtilizationPct?: number | null;
  budgetByCategory?: { category: string; allocated: number; spent: number }[];
  headcountByDesignation: { designation: string; count: number }[];
  monthlyHeadcountHistory: { month: string; count: number }[];
  monthlyBudgetHistory?: { month: string; allocated: number; spent: number }[];
  performanceDistribution: { ratingRange: string; count: number }[];
}
