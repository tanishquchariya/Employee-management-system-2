import React, { useMemo, useState } from 'react';
import { formatBudgetAmount } from '../../utils/departmentBudget';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Printer,
  Calendar,
  Users,
  Building2,
  IndianRupee,
  Award,
  Search,
  Clock,
  FileSpreadsheet,
  Download,
  Bookmark,
  ShieldCheck,
  LayoutDashboard,
  Lock,
  RefreshCw,
} from 'lucide-react';


import { departmentService } from '../../services/department.service';
import { queryKeys } from '../../lib/queryKeys';
import { recordReportExport } from '../../utils/reportEngine';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ReportType, SavedReportTemplate, DepartmentReportSummary } from '../../types/reports';
import { checkReportAccess } from '../../utils/reportEngine';
import { exportToExcel, exportToPDF, exportToCSV } from '../../utils/exportUtils';
import { formatCurrency } from '../../lib/utils';

import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';


import { ExecutiveOverviewDashboard } from './ExecutiveOverviewDashboard';
import { SavedReportsTab } from './SavedReportsTab';
import { ScheduledReportsTab } from './ScheduledReportsTab';
import { ReportAuditLogTab } from './ReportAuditLogTab';
import { ReportCharts } from './ReportCharts';
import { useReportsData } from './useReportsData';
import { useDebouncedValue } from '../../components/hooks/useDebouncedValue';
import {
  DEFAULT_REPORT_DATE_RANGE,
  getReportDateRanges,
  isReportDateRangeId,
  resolveReportDateRange,
  type ReportDateRangeId,
} from './reportDateRanges';

export const ReportsPage: React.FC = () => {
  const { currentUser } = useAuth();
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState<'overview' | 'reports' | 'saved' | 'scheduled' | 'audit'>('reports');
  const [selectedReportType, setSelectedReportType] = useState<ReportType>('attendance');
  const [selectedDepartment, setSelectedDepartment] = useState('All');
  const [dateRange, setDateRange] = useState<ReportDateRangeId>(DEFAULT_REPORT_DATE_RANGE);
  const [searchQuery, setSearchQuery] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  // Check role authorization
  const access = checkReportAccess(selectedReportType, currentUser?.role);

  // Fetch departments list
  const { data: departments = [] } = useQuery({
    queryKey: queryKeys.departments.lists(),
    queryFn: () => departmentService.getDepartments(),
  });

  // Period options are derived from today (app timezone), not hard-coded.
  const dateRangeOptions = useMemo(() => getReportDateRanges(), []);
  const appliedRange = useMemo(() => resolveReportDateRange(dateRange), [dateRange]);
  const periodLabel = appliedRange.label;

  // Sources are fetched once; period, department and (debounced) search are
  // applied in memory, so typing no longer re-downloads every dataset.
  const debouncedSearch = useDebouncedValue(searchQuery, 300);
  const {
    data: reportBundle,
    isLoading,
    isError,
    error,
    refetch,
  } = useReportsData({
    range: appliedRange,
    departmentId: selectedDepartment,
    searchQuery: debouncedSearch,
  });

  // Handle applying saved template
  const handleApplyTemplate = (template: SavedReportTemplate) => {
    setSelectedReportType(template.reportType);
    setSelectedDepartment(template.departmentId || 'All');
    // Older templates stored a free-text period; those fall back to All time.
    setDateRange(isReportDateRangeId(template.dateRange) ? template.dateRange : 'all');
    setSearchQuery(template.searchQuery || '');
    setActiveTab('reports');

    addToast({
      title: 'Preset Applied',
      message: `Loaded saved template "${template.name}".`,
      type: 'success',
    });
  };

  // Export handlers with non-blocking state and audit logging
  const handleExportExcel = async () => {
    if (!reportBundle || !access.allowed) return;
    setIsExporting(true);

    try {
      let rows: Record<string, unknown>[] = [];
      switch (selectedReportType) {
        case 'attendance':
          rows = reportBundle.attendance.detailedRows;
          break;
        case 'payroll':
          rows = reportBundle.payroll.detailedRows;
          break;
        case 'leave':
          rows = reportBundle.leave.detailedRows;
          break;
        case 'employee':
          rows = reportBundle.employee.detailedRows;
          break;
        case 'department':
          rows = reportBundle.department.departmentsList;
          break;
        case 'performance':
          rows = reportBundle.performance.detailedRows;
          break;
      }

      /*
       * Recorded BEFORE the file is built. An export leaves the system's
       * access control the moment it lands, and a row written afterwards
       * would be missing for exactly the exports that failed halfway.
       */
      const recordedExcel = await recordReportExport({
        reportType: selectedReportType,
        format: 'Excel',
        filterSummary: `Department: ${selectedDepartment} | Period: ${periodLabel}${searchQuery.trim() ? ` | Search: ${searchQuery.trim().slice(0, 80)}` : ''}`,
      });

      exportToExcel(`${selectedReportType.toUpperCase()}_REPORT`, rows, `HRMS_${selectedReportType}`);


      addToast({
        title: 'Excel Export Completed',
        message: recordedExcel
          ? `${selectedReportType.toUpperCase()} dataset downloaded successfully.`
          : `${selectedReportType.toUpperCase()} dataset downloaded. The export could not be `
            + 'written to the audit trail.',
        type: recordedExcel ? 'success' : 'warning',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportCSV = async () => {
    if (!reportBundle || !access.allowed) return;
    setIsExporting(true);

    try {
      let rows: Record<string, unknown>[] = [];
      switch (selectedReportType) {
        case 'attendance':
          rows = reportBundle.attendance.detailedRows;
          break;
        case 'payroll':
          rows = reportBundle.payroll.detailedRows;
          break;
        case 'leave':
          rows = reportBundle.leave.detailedRows;
          break;
        case 'employee':
          rows = reportBundle.employee.detailedRows;
          break;
        case 'department':
          rows = reportBundle.department.departmentsList;
          break;
        case 'performance':
          rows = reportBundle.performance.detailedRows;
          break;
      }

      /*
       * Recorded BEFORE the file is built. An export leaves the system's
       * access control the moment it lands, and a row written afterwards
       * would be missing for exactly the exports that failed halfway.
       */
      const recordedCSV = await recordReportExport({
        reportType: selectedReportType,
        format: 'CSV',
        filterSummary: `Department: ${selectedDepartment} | Period: ${periodLabel}${searchQuery.trim() ? ` | Search: ${searchQuery.trim().slice(0, 80)}` : ''}`,
      });

      exportToCSV(`${selectedReportType.toUpperCase()}_DATA`, rows, `HRMS_${selectedReportType}_CSV`);


      addToast({
        title: 'CSV Data Exported',
        message: recordedCSV
          ? `Raw dataset exported for ${selectedReportType.toUpperCase()}.`
          : `Raw dataset exported for ${selectedReportType.toUpperCase()}. The export could `
            + 'not be written to the audit trail.',
        type: recordedCSV ? 'success' : 'warning',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPDF = async () => {
    if (!reportBundle || !access.allowed) return;
    setIsExporting(true);

    try {
      let title = '';
      let summary: { label: string; value: string }[] = [];
      let columns: { key: string; label: string }[] = [];
      let rows: Record<string, unknown>[] = [];

      const filterStr = `Department: ${selectedDepartment} | Period: ${periodLabel}`;

      if (selectedReportType === 'attendance') {
        const att = reportBundle.attendance;
        title = 'Attendance & Time Logs Audit Report';
        summary = [
          { label: 'Avg Attendance Rate', value: `${att.avgAttendanceRate}%` },
          { label: 'Total Late Arrivals', value: `${att.totalLateArrivals}` },
          { label: 'Overtime Hours', value: `${att.totalOvertimeHours} hrs` },
        ];
        columns = [
          { key: 'employeeName', label: 'Employee Name' },
          { key: 'department', label: 'Department' },
          { key: 'totalDays', label: 'Total Days' },
          { key: 'presentDays', label: 'Present' },
          { key: 'absentDays', label: 'Absent' },
          { key: 'leaveDays', label: 'On Leave' },
          { key: 'lateCount', label: 'Late Count' },
          { key: 'attendanceRate', label: 'Rate (%)' },
        ];
        rows = att.detailedRows;
      } else if (selectedReportType === 'payroll') {
        const pay = reportBundle.payroll;
        title = 'Payroll & Compensation Expenditure Report';
        summary = [
          { label: 'Gross Salary', value: formatCurrency(pay.totalGrossSalary) },
          { label: 'Net Pay Total', value: formatCurrency(pay.totalNetSalary) },
          { label: 'Tax Deductions', value: formatCurrency(pay.totalTaxDeductions) },
        ];
        columns = [
          { key: 'employeeName', label: 'Employee' },
          { key: 'department', label: 'Department' },
          { key: 'cycle', label: 'Cycle' },
          { key: 'baseSalary', label: 'Basic (₹)' },
          { key: 'allowances', label: 'Allowances (₹)' },
          { key: 'bonus', label: 'Bonus & Overtime (₹)' },
          { key: 'tax', label: 'Income Tax TDS (₹)' },
          { key: 'deductions', label: 'Total Deductions (₹)' },
          { key: 'netPay', label: 'Net Pay (₹)' },
          { key: 'status', label: 'Status' },
        ];
        rows = pay.detailedRows;
      } else if (selectedReportType === 'leave') {
        const lve = reportBundle.leave;
        title = 'Leave Requests & Utilization Report';
        summary = [
          { label: 'Total Requests', value: `${lve.totalLeaveRequests}` },
          { label: 'Approved Requests', value: `${lve.approvedCount}` },
          { label: 'Approved Days Off', value: `${lve.totalDaysTaken} Days` },
        ];
        columns = [
          { key: 'employeeName', label: 'Employee' },
          { key: 'department', label: 'Department' },
          { key: 'leaveType', label: 'Leave Type' },
          { key: 'startDate', label: 'Start Date' },
          { key: 'endDate', label: 'End Date' },
          { key: 'totalDays', label: 'Total Days' },
          { key: 'status', label: 'Status' },
        ];
        rows = lve.detailedRows;
      } else if (selectedReportType === 'employee') {
        const emp = reportBundle.employee;
        title = 'Headcount & Workforce Report';
        summary = [
          { label: 'Total Headcount', value: `${emp.totalHeadcount}` },
          { label: 'Active Staff', value: `${emp.activeCount}` },
          ...emp.statusBreakdown
            .filter((s) => s.status !== 'Active')
            .map((s) => ({ label: s.status, value: `${s.count}` })),
          { label: 'On Probation', value: `${emp.onProbationCount}` },
          ...emp.allocationBreakdown.map((a) => ({ label: `Allocation: ${a.allocation}`, value: `${a.count}` })),
        ];
        columns = [
          { key: 'fullName', label: 'Full Name' },
          { key: 'department', label: 'Department' },
          { key: 'designation', label: 'Designation' },
          { key: 'employmentType', label: 'Type' },
          { key: 'joinDate', label: 'Join Date' },
          { key: 'status', label: 'Status' },
        ];
        rows = emp.detailedRows;
      } else if (selectedReportType === 'department') {
        const dept = reportBundle.department;
        title = dept.budgetsVisible ? 'Department Division & Budget Allocation Report' : 'Department Division Report';
        summary = [
          { label: 'Total Divisions', value: `${dept.totalDepartments}` },
          ...(dept.budgetsVisible
            ? [{ label: 'Total Monthly Budget', value: dept.totalMonthlyBudget === null ? '—' : formatCurrency(dept.totalMonthlyBudget) }]
            : []),
          { label: 'Avg Employees/Dept', value: `${dept.avgEmployeesPerDept}` },
        ];
        columns = [
          { key: 'name', label: 'Department Name' },
          { key: 'code', label: 'Code' },
          { key: 'headCount', label: 'Headcount' },
          { key: 'managerName', label: 'Manager' },
          ...(dept.budgetsVisible ? [{ key: 'monthlyBudget', label: 'Monthly Budget (₹)' }] : []),
          { key: 'attendanceRate', label: 'Attendance %' },
        ];
        // A missing budget exports as such, never as 0.
        rows = dept.departmentsList.map((r) => ({
          ...r,
          monthlyBudget: !r.budgetVisible ? '—' : r.monthlyBudget ?? 'Not set',
        }));
      } else if (selectedReportType === 'performance') {
        const perf = reportBundle.performance;
        title = 'Performance Appraisals & Rating Report';
        summary = [
          { label: 'Total Reviews', value: `${perf.totalReviews}` },
          { label: 'Avg Company Score', value: `${perf.avgCompanyRating} / 5.0` },
          { label: 'Completion Rate', value: `${perf.completionRate}%` },
        ];
        columns = [
          { key: 'employeeName', label: 'Employee' },
          { key: 'department', label: 'Department' },
          { key: 'reviewer', label: 'Reviewer' },
          { key: 'cycle', label: 'Cycle' },
          { key: 'rating', label: 'Rating Score' },
          { key: 'status', label: 'Status' },
        ];
        rows = perf.detailedRows;
      }

      /*
       * Recorded BEFORE the file is built. An export leaves the system's
       * access control the moment it lands, and a row written afterwards
       * would be missing for exactly the exports that failed halfway.
       */
      const recordedPDF = await recordReportExport({
        reportType: selectedReportType,
        format: 'PDF',
        filterSummary: `Department: ${selectedDepartment} | Period: ${periodLabel}${searchQuery.trim() ? ` | Search: ${searchQuery.trim().slice(0, 80)}` : ''}`,
      });

      exportToPDF(title, filterStr, summary, columns, rows);


      /*
       * Worded as what happens: `exportToPDF` opens a print window and calls
       * `print()` on it. Nothing is generated on the server and no file is
       * written — the browser's print dialog decides whether a PDF exists.
       *
       * This toast read "PDF Document Generated" beside a
       * `reportsService.logReportActivity(...)` call that recorded nothing,
       * which is how the honest-controls guard passed it: a no-op function
       * call looked like a server mechanism.
       */
      addToast({
        title: 'Print preview opened',
        message: recordedPDF
          ? "Use your browser's print dialog to save it as a PDF."
          : "Use your browser's print dialog to save it as a PDF. The export could not be "
            + 'written to the audit trail.',
        type: recordedPDF ? 'info' : 'warning',
      });
    } finally {
      setIsExporting(false);
    }
  };

  /*
   * The records table for the selected domain. Rows and columns are built
   * together so each domain's columns are checked against its own row type.
   */
  const reportTable = <T extends object>(data: T[], columns: ColumnDef<T>[]) => (
    <EnterpriseDataTable
      data={data}
      columns={columns}
      defaultPageSize={10}
      emptyState={{
        title: 'No Records Found',
        description: `No ${selectedReportType} records found matching active filter scope.`,
      }}
    />
  );

  const renderReportTable = () => {
    if (!reportBundle) return reportTable<object>([], []);

    switch (selectedReportType) {
      case 'attendance':
        return reportTable(reportBundle.attendance.detailedRows, [
          { id: 'employeeName', header: 'Employee Name', accessorKey: 'employeeName' },
          { id: 'department', header: 'Department', accessorKey: 'department' },
          { id: 'totalDays', header: 'Total Working Days', accessorKey: 'totalDays' },
          { id: 'presentDays', header: 'Present Days', accessorKey: 'presentDays' },
          { id: 'absentDays', header: 'Absent Days', accessorKey: 'absentDays' },
          { id: 'leaveDays', header: 'Leave Days', accessorKey: 'leaveDays' },
          { id: 'lateCount', header: 'Late Count', accessorKey: 'lateCount' },
          { id: 'overtimeHours', header: 'Overtime (hrs)', accessorKey: 'overtimeHours' },
          {
            id: 'attendanceRate',
            header: 'Punctuality Rate',
            accessorKey: 'attendanceRate',
            cell: ({ row }) => (
              <Badge variant={row.attendanceRate >= 95 ? 'success' : 'warning'} className="text-[10px]">
                {row.attendanceRate}%
              </Badge>
            ),
          },
        ]);
      case 'payroll':
        return reportTable(reportBundle.payroll.detailedRows, [
          { id: 'employeeName', header: 'Employee Name', accessorKey: 'employeeName' },
          { id: 'department', header: 'Department', accessorKey: 'department' },
          { id: 'cycle', header: 'Cycle', accessorKey: 'cycle' },
          { id: 'designation', header: 'Designation', accessorKey: 'designation', defaultVisible: false },
          { id: 'baseSalary', header: 'Basic', accessorKey: 'baseSalary', align: 'right', cell: ({ row }) => formatCurrency(row.baseSalary) },
          { id: 'allowances', header: 'Allowances', accessorKey: 'allowances', align: 'right', cell: ({ row }) => formatCurrency(row.allowances) },
          { id: 'bonus', header: 'Bonus & Overtime', accessorKey: 'bonus', align: 'right', cell: ({ row }) => formatCurrency(row.bonus) },
          { id: 'tax', header: 'Income Tax (TDS)', accessorKey: 'tax', align: 'right', cell: ({ row }) => formatCurrency(row.tax) },
          { id: 'deductions', header: 'Total Deductions', accessorKey: 'deductions', align: 'right', cell: ({ row }) => formatCurrency(row.deductions) },
          { id: 'netPay', header: 'Net Pay', accessorKey: 'netPay', align: 'right', cell: ({ row }) => <strong className="text-primary">{formatCurrency(row.netPay)}</strong> },
          {
            id: 'status',
            header: 'Status',
            accessorKey: 'status',
            // Paid only for a paid payslip: every status used to show as a green "success" badge.
            cell: ({ row }) => (
              <Badge variant={row.status === 'Paid' ? 'success' : row.status === 'On Hold' ? 'destructive' : 'secondary'} className="text-[10px]">
                {row.status}
              </Badge>
            ),
          },
        ]);
      case 'leave':
        return reportTable(reportBundle.leave.detailedRows, [
          { id: 'employeeName', header: 'Employee Name', accessorKey: 'employeeName' },
          { id: 'department', header: 'Department', accessorKey: 'department' },
          { id: 'leaveType', header: 'Leave Classification', accessorKey: 'leaveType' },
          { id: 'startDate', header: 'Start Date', accessorKey: 'startDate' },
          { id: 'endDate', header: 'End Date', accessorKey: 'endDate' },
          { id: 'totalDays', header: 'Duration (Days)', accessorKey: 'totalDays' },
          {
            id: 'status',
            header: 'Status',
            accessorKey: 'status',
            cell: ({ row }) => (
              <Badge variant={row.status.includes('Approved') ? 'success' : 'secondary'} className="text-[10px]">
                {row.status}
              </Badge>
            ),
          },
        ]);
      case 'employee':
        return reportTable(reportBundle.employee.detailedRows, [
          { id: 'fullName', header: 'Employee Name', accessorKey: 'fullName' },
          { id: 'department', header: 'Department', accessorKey: 'department' },
          { id: 'designation', header: 'Designation', accessorKey: 'designation' },
          { id: 'employmentType', header: 'Type', accessorKey: 'employmentType' },
          { id: 'joinDate', header: 'Join Date', accessorKey: 'joinDate' },
          { id: 'location', header: 'Work Location', accessorKey: 'location' },
          {
            id: 'status',
            header: 'Status',
            accessorKey: 'status',
            cell: ({ row }) => (
              <Badge variant={row.status === 'Active' ? 'success' : 'outline'} className="text-[10px]">
                {row.status}
              </Badge>
            ),
          },
        ]);
      case 'department':
        return reportTable(reportBundle.department.departmentsList, [
          { id: 'name', header: 'Department Name', accessorKey: 'name' },
          { id: 'code', header: 'Code', accessorKey: 'code' },
          { id: 'managerName', header: 'Department Manager', accessorKey: 'managerName' },
          { id: 'headCount', header: 'Staff Count', accessorKey: 'headCount' },
          ...(reportBundle?.department.budgetsVisible
            ? [{
              id: 'monthlyBudget', header: 'Monthly Budget', accessorKey: 'monthlyBudget',
              cell: ({ row }) => (!row.budgetVisible ? '—' : formatBudgetAmount(row.monthlyBudget)),
            }] satisfies ColumnDef<DepartmentReportSummary['departmentsList'][number]>[]
            : []),
          { id: 'attendanceRate', header: 'Attendance Rate', accessorKey: 'attendanceRate', cell: ({ row }) => `${row.attendanceRate}%` },
        ]);
      case 'performance':
        return reportTable(reportBundle.performance.detailedRows, [
          { id: 'employeeName', header: 'Employee Name', accessorKey: 'employeeName' },
          { id: 'department', header: 'Department', accessorKey: 'department' },
          { id: 'reviewer', header: 'Appraiser', accessorKey: 'reviewer' },
          { id: 'cycle', header: 'Review Cycle', accessorKey: 'cycle' },
          {
            id: 'rating',
            header: 'Rating Score',
            accessorKey: 'rating',
            cell: ({ row }) => (
              <Badge variant="default" className="text-[10px] font-bold">
                {row.rating} / 5.0
              </Badge>
            ),
          },
          {
            id: 'status',
            header: 'Status',
            accessorKey: 'status',
            cell: ({ row }) => <Badge variant="success" className="text-[10px]">{row.status}</Badge>,
          },
        ]);
      default:
        return reportTable<object>([], []);
    }
  };


  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Enterprise Reporting Platform' }]} />

      {/* Primary Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
              <BarChart3 className="h-6 w-6 text-primary" />
              Enterprise Reporting Platform
            </h1>
            <Badge variant="outline" className="text-[10px] font-bold gap-1 bg-primary/5">
              <ShieldCheck className="h-3 w-3 text-primary" /> Role: {currentUser?.role || 'Guest'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Permission-aware business intelligence, interactive analytics, automated schedules, and audit export capabilities.
          </p>
        </div>

        {/* Action Toolbar */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Button
            onClick={handleExportExcel}
            disabled={isExporting || !access.allowed}
            variant="outline"
            size="sm"
            className="gap-1.5 text-xs"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Excel
          </Button>

          <Button
            onClick={handleExportCSV}
            disabled={isExporting || !access.allowed}
            variant="outline"
            size="sm"
            className="gap-1.5 text-xs"
          >
            <Download className="h-4 w-4 text-blue-600 dark:text-blue-400" /> CSV
          </Button>

          <Button
            onClick={handleExportPDF}
            disabled={isExporting || !access.allowed}
            size="sm"
            className="gap-1.5 text-xs"
          >
            <Printer className="h-4 w-4" /> Export PDF
          </Button>
        </div>
      </div>

      {/* Main Feature Tabs */}
      <div className="flex items-center gap-1.5 border-b overflow-x-auto pb-1">
        {([
          { id: 'reports', label: 'Domain Analytics', icon: BarChart3 },
          { id: 'overview', label: 'Executive Dashboard', icon: LayoutDashboard },
          { id: 'saved', label: 'Saved Templates', icon: Bookmark },
          { id: 'scheduled', label: 'Automated Schedules', icon: Clock },
          { id: 'audit', label: 'Audit Trail', icon: ShieldCheck },
        ] as const).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-lg transition-all shrink-0 ${
                isActive
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENTS */}

      {/* TAB 1: EXECUTIVE DASHBOARD */}
      {activeTab === 'overview' && reportBundle && (
        <ExecutiveOverviewDashboard
          bundle={reportBundle}
          onSelectReportType={(type) => {
            setSelectedReportType(type);
            setActiveTab('reports');
          }}
        />
      )}

      {/* TAB 2: DOMAIN ANALYTICS & REPORTS */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          {/* Domain Category Switcher */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { id: 'attendance', label: 'Attendance', icon: Calendar, color: 'text-emerald-500' },
              { id: 'payroll', label: 'Payroll', icon: IndianRupee, color: 'text-primary' },
              { id: 'leave', label: 'Leave', icon: Clock, color: 'text-amber-500' },
              { id: 'employee', label: 'Workforce', icon: Users, color: 'text-purple-500' },
              { id: 'department', label: 'Departments', icon: Building2, color: 'text-cyan-500' },
              { id: 'performance', label: 'Performance', icon: Award, color: 'text-pink-500' },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = selectedReportType === item.id;
              return (
                <Card
                  key={item.id}
                  // Keyboard and screen-reader reachable, like the button it acts as.
                  role="button"
                  tabIndex={0}
                  aria-pressed={isActive}
                  aria-label={`${item.label} report`}
                  onClick={() => setSelectedReportType(item.id as ReportType)}
                  onKeyDown={(e: React.KeyboardEvent) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedReportType(item.id as ReportType); }
                  }}
                  className={`cursor-pointer transition-all ${
                    isActive
                      ? 'border-primary bg-primary/5 shadow-xs ring-1 ring-primary/20'
                      : 'hover:border-muted-foreground/30'
                  }`}
                >
                  <CardContent className="p-3.5 flex flex-col items-center text-center justify-center space-y-1.5">
                    <div
                      className={`p-2 rounded-xl ${
                        isActive ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <p className="text-xs font-extrabold text-foreground">{item.label}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Authorization Check Warning Banner */}
          {!access.allowed && (
            <Card className="border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-400 p-4">
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-rose-500 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold">Access Restriction Notice</h4>
                  <p className="text-xs mt-0.5">{access.restrictionReason}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Contact your HR Director or Administrator if you require elevated permission to access organization-wide sensitive financial data.
                  </p>
                </div>
              </div>
            </Card>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-card p-3 border rounded-xl shadow-2xs">
            <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by staff name or role..."
                  aria-label="Search the report by staff name, role or department"
                  className="pl-9 h-9 text-xs"
                />
              </div>

              <div className="w-full sm:w-48">
                <Select
                  aria-label="Department"
                  value={selectedDepartment}
                  onChange={(e) => setSelectedDepartment(e.target.value)}
                  options={[
                    { value: 'All', label: 'All Departments' },
                    ...departments.map((d) => ({ value: d.name, label: d.name })),
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <select
                value={dateRange}
                onChange={(e) => setDateRange(e.target.value as ReportDateRangeId)}
                className="h-9 px-3 rounded-lg border border-input bg-background text-xs font-semibold"
                aria-label="Report period"
              >
                {dateRangeOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>

              <Button
                onClick={() => refetch()}
                variant="ghost"
                size="sm"
                className="h-9 w-9 p-0"
                aria-label="Refresh report data"
                title="Refresh report data"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Main Content Area */}
          <StateView isLoading={isLoading} isError={isError} error={error} onRetry={refetch}>
            {reportBundle && access.allowed && (
              <div className="space-y-6">
                {/* Visual Analytics Charts */}
                <ReportCharts reportType={selectedReportType} bundle={reportBundle} />

                {/* Enterprise Data Table */}
                <Card className="shadow-2xs border overflow-hidden">
                  <CardHeader className="p-4 border-b">
                    <CardTitle className="text-sm font-extrabold uppercase">
                      Detailed {selectedReportType} Records Dataset
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {selectedDepartment === 'All' ? 'All departments' : selectedDepartment}, {periodLabel}{searchQuery.trim() ? `, matching “${searchQuery.trim()}”` : ''}.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    {renderReportTable()}


                  </CardContent>
                </Card>
              </div>
            )}
          </StateView>
        </div>
      )}

      {/* TAB 3: SAVED TEMPLATES */}
      {activeTab === 'saved' && (
        <SavedReportsTab
          currentReportType={selectedReportType}
          currentDepartment={selectedDepartment}
          currentDateRange={dateRange}
          currentSearchQuery={searchQuery}
          onApplyTemplate={handleApplyTemplate}
          userRole={currentUser?.role || 'Guest'}
        />
      )}

      {/* TAB 4: AUTOMATED SCHEDULED REPORTS */}
      {activeTab === 'scheduled' && (
        <ScheduledReportsTab
          userRole={currentUser?.role || 'Guest'}
          userName={currentUser?.name || 'System User'}
        />
      )}

      {/* TAB 5: REPORT AUDIT LOGS */}
      {activeTab === 'audit' && <ReportAuditLogTab />}
    </div>
  );
};
