export interface BudgetCategory {
  category: string;
  allocated: number;
  spent: number;
}

export interface DepartmentKPI {
  id: string;
  title: string;
  target: string;
  progress: number; // 0 - 100
  status: 'On Track' | 'At Risk' | 'Behind' | 'Completed';
  ownerName?: string;
}

export interface DepartmentOKR {
  id: string;
  objective: string;
  keyResults: { id: string; title: string; current: number; target: number; unit: string }[];
  progress: number;
  quarter: string;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  description: string;
  headId?: string;
  headName: string;
  headEmail: string;
  headAvatar?: string;
  headTitle?: string;
  headPhone?: string;
  employeeCount: number;
  // Absent: caller may not see budgets. null: budget not set.
  annualBudget?: number | null;
  spentBudget?: number | null;
  location: string;
  createdDate: string;
  status: 'Active' | 'Inactive';
  missionStatement?: string;
  kpiProgress: number; // 0-100
  okrsCount?: number;
  activeProjectsCount?: number;
  tags?: string[];
  budgetBreakdown?: BudgetCategory[];
  monthlyHeadcountHistory?: { month: string; count: number }[];
  monthlyBudgetHistory?: { month: string; allocated: number; spent: number }[];
  kpis?: DepartmentKPI[];
  okrs?: DepartmentOKR[];
}

export interface DepartmentAnalytics {
  departmentId: string;
  departmentName: string;
  totalBudget?: number | null;
  totalSpent?: number | null;
  budgetUtilizationPct?: number | null;
  employeeCount: number;
  avgPerformanceRating: number;
  kpiProgress: number;
  budgetByCategory?: BudgetCategory[];
  headcountByDesignation: { designation: string; count: number }[];
  monthlyHeadcountHistory: { month: string; count: number }[];
  monthlyBudgetHistory?: { month: string; allocated: number; spent: number }[];
  performanceDistribution: { ratingRange: string; count: number }[];
}

export interface DepartmentReport {
  id: string;
  departmentId: string;
  departmentName: string;
  generatedAt: string;
  generatedBy: string;
  type: 'Overview' | 'Budget' | 'Headcount' | 'Performance';
  summary: {
    totalEmployees: number;
    totalBudget: number;
    spentBudget: number;
    kpiScore: number;
    avgSalary: number;
  };
}

