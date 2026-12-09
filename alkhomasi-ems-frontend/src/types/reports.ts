export type ReportType =
  | 'attendance'
  | 'payroll'
  | 'leave'
  | 'employee'
  | 'department'
  | 'performance';

export interface ReportFilterParams {
  reportType: ReportType;
  departmentId?: string;
  startDate?: string;
  endDate?: string;
  searchQuery?: string;
}

export interface AttendanceReportSummary {
  totalRecords: number;
  avgAttendanceRate: number; // percentage
  totalPresent: number;
  totalAbsent: number;
  totalOnLeave: number;
  totalLateArrivals: number;
  totalOvertimeHours: number;
  dailyTrends: { date: string; present: number; absent: number; leave: number; late: number }[];
  departmentBreakdown: { department: string; rate: number; lateCount: number }[];
  detailedRows: {
    employeeId: string;
    employeeName: string;
    department: string;
    totalDays: number;
    presentDays: number;
    absentDays: number;
    leaveDays: number;
    lateCount: number;
    overtimeHours: number;
    attendanceRate: number;
  }[];
}

export interface PayrollReportSummary {
  totalGrossSalary: number;
  totalNetSalary: number;
  totalTaxDeductions: number;
  totalBonuses: number;
  totalOtherDeductions: number;
  processedCount: number;
  monthlyExpensesTrend: { month: string; gross: number; net: number; tax: number }[];
  departmentPayroll: { department: string; totalSalary: number; avgSalary: number; employeeCount: number }[];
  detailedRows: {
    employeeId: string;
    employeeName: string;
    department: string;
    designation: string;
    /** Payroll cycle label, e.g. "September 2026". */
    cycle: string;
    baseSalary: number;
    allowances: number;
    bonus: number;
    tax: number;
    deductions: number;
    netPay: number;
    status: string;
  }[];
}

export interface LeaveReportSummary {
  totalLeaveRequests: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  totalDaysTaken: number;
  leaveTypeBreakdown: { type: string; count: number; days: number; color: string }[];
  monthlyLeaveTrend: { month: string; days: number; count: number }[];
  departmentLeaveBreakdown: { department: string; totalDays: number; avgDaysPerEmp: number }[];
  detailedRows: {
    employeeId: string;
    employeeName: string;
    department: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    totalDays: number;
    status: string;
    reason: string;
  }[];
}

export interface EmployeeReportSummary {
  totalHeadcount: number;
  activeCount: number;
  /** Every employment status, Separated included, for the filtered set. */
  statusBreakdown: { status: string; count: number }[];
  onProbationCount: number;
  allocationBreakdown: { allocation: 'Allocated' | 'Bench' | 'Not set'; count: number }[];
  employmentTypeBreakdown: { type: string; count: number; percentage: number }[];
  genderBreakdown: { gender: string; count: number }[];
  tenureBreakdown: { range: string; count: number }[];
  joiningTrend: { quarter: string; joined: number; departed: number }[];
  detailedRows: {
    id: string;
    fullName: string;
    department: string;
    designation: string;
    employmentType: string;
    joinDate: string;
    status: string;
    location: string;
  }[];
}

export interface DepartmentReportSummary {
  totalDepartments: number;
  totalEmployees: number;
  /** False when the caller may see no department's budget. */
  budgetsVisible: boolean;
  /** Null unless every department's budget is visible and set. */
  totalMonthlyBudget: number | null;
  avgEmployeesPerDept: number;
  departmentsList: {
    id: string;
    name: string;
    code: string;
    headCount: number;
    managerName: string;
    budgetVisible: boolean;
    monthlyBudget: number | null;
    avgSalary: number;
    attendanceRate: number;
  }[];
}

export interface PerformanceReportSummary {
  totalReviews: number;
  avgCompanyRating: number;
  completedReviews: number;
  completionRate: number;
  promotionsApproved: number;
  ratingDistribution: { range: string; count: number; percentage: number }[];
  departmentPerformance: { department: string; avgRating: number; goalsCompleted: number }[];
  detailedRows: {
    employeeId: string;
    employeeName: string;
    department: string;
    designation: string;
    reviewer: string;
    cycle: string;
    rating: number;
    status: string;
    promotionRecommended: boolean;
  }[];
}

export interface ReportsDataBundle {
  attendance: AttendanceReportSummary;
  payroll: PayrollReportSummary;
  leave: LeaveReportSummary;
  employee: EmployeeReportSummary;
  department: DepartmentReportSummary;
  performance: PerformanceReportSummary;
}

export interface ReportRoleAccess {
  reportType: ReportType;
  allowed: boolean;
  restrictionReason?: string;
  maskedFields?: string[];
}

export interface SavedReportTemplate {
  id: string;
  name: string;
  description: string;
  reportType: ReportType;
  departmentId: string;
  dateRange: string;
  searchQuery?: string;
  /** The author's name, as recorded by the server. */
  createdBy: string;
  /** The author's user id; only they (or a Super Admin) can delete it. */
  createdById?: string;
  isShared?: boolean;
  createdAt: string;
  lastLoadedAt?: string;
}

export interface ScheduledReportConfig {
  id: string;
  name: string;
  reportType: ReportType;
  frequency: 'Daily' | 'Weekly' | 'Monthly' | 'Quarterly';
  format: 'XLSX' | 'CSV';
  recipientEmails: string[];
  departmentId: string;
  status: 'Active' | 'Paused';
  lastRun?: string;
  nextRun: string;
  createdBy: string;
  createdAt: string;
}

export interface ReportAuditLogEntry {
  id: string;
  /*
   * One member per event the reports module actually records, plus OTHER.
   *
   * VIEW, EXPORT_PDF, EXPORT_EXCEL and EXPORT_CSV were members that nothing
   * could ever produce: no route records a report view, and report files are
   * built in the browser with no server call to audit. Keeping them meant a
   * filter with four options that matched nothing and a `?? 'VIEW'` fallback
   * that relabelled unmapped events as views. The map that produces these is
   * `REPORT_AUDIT_ACTIONS` in utils/reportEngine.ts.
   */
  action:
    | 'SAVE_TEMPLATE'
    | 'DELETE_TEMPLATE'
    | 'SCHEDULE_CREATED'
    | 'SCHEDULE_TOGGLED'
    | 'SCHEDULE_DELETED'
    | 'SCHEDULE_RUN'
    | 'SCHEDULE_SENT'
    | 'SCHEDULE_FAILED'
    | 'EXPORT_REQUESTED'
    | 'OTHER';
  /** The stored action verb, shown when `action` is OTHER. */
  rawAction: string;
  userId: string;
  userName: string;
  userRole: string;
  filterSummary: string;
  timestamp: string;
  status: 'Success' | 'Denied' | 'Failed';
}

