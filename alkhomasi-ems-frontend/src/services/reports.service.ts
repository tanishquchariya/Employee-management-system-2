import { isBudgetVisible, isRecorded, sumRecorded } from '../utils/departmentBudget';
import { ReportsDataBundle, ReportFilterParams, SavedReportTemplate, ScheduledReportConfig, ReportAuditLogEntry } from '../domain/reports.domain';
import { employeeRepository, EmployeeRepository } from '../repositories/employee.repository';
import { attendanceRepository, AttendanceRepository } from '../repositories/attendance.repository';
import { payrollRepository, PayrollRepository } from '../repositories/payroll.repository';
import { leaveRepository, LeaveRepository } from '../repositories/leave.repository';
import { departmentRepository, DepartmentRepository } from '../repositories/department.repository';
import { performanceRepository, PerformanceRepository } from '../repositories/performance.repository';
import {
  getSavedReports,
  saveReportTemplate,
  deleteSavedReport,
  getScheduledReports,
  createScheduledReport,
  toggleScheduledReportStatus,
  runScheduledReportNow,
  deleteScheduledReport,
  getReportAuditLogs,
} from '../utils/reportEngine';
import { assertServicePermission, PERMISSIONS } from '../config/permissions';
import { EMPLOYMENT_STATUSES } from '../types/employee';

export class ReportsService {
  constructor(
    private empRepo: EmployeeRepository = employeeRepository,
    private attRepo: AttendanceRepository = attendanceRepository,
    private payRepo: PayrollRepository = payrollRepository,
    private leaveRepo: LeaveRepository = leaveRepository,
    private deptRepo: DepartmentRepository = departmentRepository,
    private perfRepo: PerformanceRepository = performanceRepository
  ) {}

  /**
   * The report bundle, derived from the data and from nothing else.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * WHAT THIS REPLACES, AND WHY IT IS NOT A "DISPLAY FALLBACK" PROBLEM.
   *
   * Two separate things were wrong here, and the second is much larger than
   * the first.
   *
   * 1. FABRICATED FALLBACKS ON COMPUTED FIGURES. Roughly twenty of them, of
   *    the form `computed || <plausible number>`:
   *
   *      avgAttendanceRate = Math.round(...) || 95     // no records -> "95%"
   *      totalGrossSalary  = reduce(...)    || 285000  // no payroll -> ₹285,000
   *      presentDays: pres || 20, absentDays: abs || 1, overtimeHours: ot || 4
   *      totalHeadcount || 44, activeCount || 40, totalLeaveRequests || 18
   *      e.baseSalary || 80000                         // per employee, into a total
   *
   *    Every one of these fires on a ZERO, which is the exact case where the
   *    honest answer is zero. An empty filter, a new installation, or a
   *    department with no payroll run yet produced a report full of confident
   *    numbers that came from nowhere — and these figures are EXPORTED.
   *
   * 2. ENTIRE SERIES THAT WERE NEVER DERIVED FROM ANYTHING. Not fallbacks:
   *    literals, returned unconditionally whatever the data said.
   *    `dailyTrends` (Mon–Fri, invented), `departmentBreakdown`,
   *    `monthlyExpensesTrend` (six months of invented gross/net/tax),
   *    `departmentPayroll`, `leaveTypeBreakdown`, `monthlyLeaveTrend`,
   *    `departmentLeaveBreakdown`, `employmentTypeBreakdown`,
   *    `genderBreakdown`, `tenureBreakdown`, `joiningTrend`,
   *    `ratingDistribution`, `departmentPerformance`, and a literal
   *    `attendanceRate: 96.2` on every department row.
   *
   *    The department names in those series are the old demo departments, not
   *    the confirmed Gwalior / Bengaluru / Indore ones — so the charts named
   *    departments that do not exist in this installation. And
   *    `genderBreakdown` is fabricated demographic data in an exported HR
   *    report.
   *
   * Everything below is computed. Where a series has no data, it is EMPTY —
   * the chart renders its axes and nothing else, which is a true statement.
   * Where a figure has no denominator, it is 0 rather than a borrowed number.
   * Nothing here invents a value it does not have.
   * ─────────────────────────────────────────────────────────────────────────
   */
  async getReportsData(filters: Partial<ReportFilterParams> = {}): Promise<ReportsDataBundle> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'view reports data');
    const employees = await this.empRepo.getAllRaw();
    const attendance = await this.attRepo.findAllRecords();
    const payroll = await this.payRepo.findAllRecords();
    const leaveRequests = await this.leaveRepo.findAll();
    const departments = await this.deptRepo.findAll();
    const reviews = await this.perfRepo.getReviews();
    const promotionRecords = await this.perfRepo.getPromotionRecords();

    const deptFilter = filters?.departmentId && filters.departmentId !== 'All' ? filters.departmentId : null;
    const query = filters?.searchQuery?.toLowerCase() || '';

    const filteredEmps = employees.filter((e) => {
      const matchDept = !deptFilter || e.departmentId === deptFilter || e.departmentName === deptFilter;
      const matchQuery =
        !query ||
        e.fullName.toLowerCase().includes(query) ||
        e.designation.toLowerCase().includes(query) ||
        e.departmentName.toLowerCase().includes(query);
      return matchDept && matchQuery;
    });

    const empIds = new Set(filteredEmps.map((e) => e.id));
    const deptOf = new Map(filteredEmps.map((e) => [e.id, e.departmentName || 'Unassigned']));

    /*
     * A percentage with no denominator is 0, not 95.
     *
     * Every rate in this file goes through here, so there is one place where
     * "what does an empty set average to" is answered, and the answer is not a
     * number somebody once thought looked reasonable.
     */
    const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

    /*
     * Late is the server's status (it applies the configured shift and grace);
     * a fixed 09:15 check-in cut-off here also flagged Present days, which were
     * then counted twice in the attendance rate (over 100% possible).
     */
    const isLate = (r: { status: string }) => r.status === 'Late';
    /* At work, as the server counts it: Late and Half Day and Remote included. */
    const AT_WORK = new Set(['Present', 'Late', 'Half Day', 'Remote']);
    const atWork = (r: { status: string }) => AT_WORK.has(r.status);

    /** Groups rows by a key, preserving first-seen order. */
    function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
      const out = new Map<string, T[]>();
      for (const row of rows) {
        const k = key(row);
        if (!out.has(k)) out.set(k, []);
        out.get(k)!.push(row);
      }
      return out;
    }

    const monthLabel = (iso?: string) => {
      if (!iso || iso.length < 7) return '';
      const [y, m] = iso.slice(0, 7).split('-');
      const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const name = names[Number(m) - 1];
      return name ? `${name} ${y.slice(2)}` : '';
    };

    const quarterLabel = (iso?: string) => {
      if (!iso || iso.length < 7) return '';
      const y = iso.slice(0, 4);
      const q = Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1;
      return Number.isFinite(q) ? `Q${q} ${y}` : '';
    };

    // ── 1. Attendance ──────────────────────────────────────────────────────
    const attRecs = attendance.filter((r) => empIds.has(r.employeeId));
    const totalPresent = attRecs.filter((r) => r.status === 'Present').length;
    const totalAbsent = attRecs.filter((r) => r.status === 'Absent').length;
    const totalOnLeave = attRecs.filter((r) => r.status === 'On Leave').length;
    const totalLate = attRecs.filter(isLate).length;
    // Summed hours are rounded to 2 dp: float addition shows 9.299999999999999 otherwise.
    const hours2 = (n: number) => Math.round(n * 100) / 100;
    const totalOvertimeHours = hours2(attRecs.reduce((sum, r) => sum + (r.overtimeHours || 0), 0));
    const avgAttendanceRate = pct(attRecs.filter(atWork).length, attRecs.length);

    const attDetailedRows = filteredEmps.map((emp) => {
      const recs = attRecs.filter((r) => r.employeeId === emp.id);
      const pres = recs.filter(atWork).length;
      return {
        employeeId: emp.id,
        employeeName: emp.fullName,
        department: emp.departmentName,
        totalDays: recs.length,
        presentDays: pres,
        absentDays: recs.filter((r) => r.status === 'Absent').length,
        leaveDays: recs.filter((r) => r.status === 'On Leave').length,
        lateCount: recs.filter(isLate).length,
        overtimeHours: hours2(recs.reduce((s, r) => s + (r.overtimeHours || 0), 0)),
        attendanceRate: pct(pres, recs.length),
      };
    });

    /* Real dates, in date order — not Mon–Fri with invented counts. */
    const attByDate = groupBy(attRecs, (r) => r.date ?? '');
    const dailyTrends = [...attByDate.entries()]
      .filter(([date]) => date)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, recs]) => ({
        date,
        present: recs.filter((r) => r.status === 'Present').length,
        absent: recs.filter((r) => r.status === 'Absent').length,
        leave: recs.filter((r) => r.status === 'On Leave').length,
        late: recs.filter(isLate).length,
      }));

    const attByDept = groupBy(attRecs, (r) => deptOf.get(r.employeeId) ?? 'Unassigned');
    const attDepartmentBreakdown = [...attByDept.entries()].map(([department, recs]) => ({
      department,
      rate: pct(recs.filter(atWork).length, recs.length),
      lateCount: recs.filter(isLate).length,
    }));

    // ── 2. Payroll ─────────────────────────────────────────────────────────
    const payRecs = payroll.filter((p) => empIds.has(p.employeeId));
    const totalGrossSalary = payRecs.reduce((s, p) => s + (p.grossSalary || 0), 0);
    const totalNetSalary = payRecs.reduce((s, p) => s + (p.netSalary || 0), 0);
    const totalTaxDeductions = payRecs.reduce((s, p) => s + (p.deductions?.tax || 0), 0);
    const totalBonuses = payRecs.reduce((s, p) => s + (p.allowances?.bonus || 0), 0);
    const totalOtherDeductions = payRecs.reduce((s, p) => s + (p.deductions?.otherDeductions || 0), 0);

    const payDetailedRows = payRecs.map((p) => ({
      employeeId: p.employeeId,
      employeeName: p.employeeName,
      department: p.departmentName,
      designation: p.designation,
      cycle: p.payrollCycle,
      baseSalary: p.baseSalary,
      allowances: p.allowances?.totalAllowances || 0,
      bonus: p.allowances?.bonus || 0,
      tax: p.deductions?.tax || 0,
      deductions: p.deductions?.totalDeductions || 0,
      netPay: p.netSalary,
      status: p.status,
    }));

    // By the cycle key: payslips carry no `payPeriod`/`month`, so the trend was always empty.
    const payByMonth = groupBy(payRecs, (p) => String(p.cycleKey ?? ''));
    const monthlyExpensesTrend = [...payByMonth.entries()]
      .filter(([month]) => month)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, recs]) => ({
        month: monthLabel(month) || month,
        gross: recs.reduce((s, p) => s + (p.grossSalary || 0), 0),
        net: recs.reduce((s, p) => s + (p.netSalary || 0), 0),
        tax: recs.reduce((s, p) => s + (p.deductions?.tax || 0), 0),
      }));

    const payByDept = groupBy(payRecs, (p) => p.departmentName || 'Unassigned');
    const departmentPayroll = [...payByDept.entries()].map(([department, recs]) => {
      const totalSalary = recs.reduce((s, p) => s + (p.grossSalary || 0), 0);
      return {
        department,
        totalSalary,
        avgSalary: recs.length ? Math.round(totalSalary / recs.length) : 0,
        employeeCount: new Set(recs.map((p) => p.employeeId)).size,
      };
    });

    // ── 3. Leave ───────────────────────────────────────────────────────────
    const lveReqs = leaveRequests.filter((l) => empIds.has(l.employeeId));
    // Legacy 'Manager Approved' rows are approved under single-tier policy.
    const approvedCount = lveReqs.filter(
      (l) => l.status === 'Fully Approved' || l.status === 'Manager Approved'
    ).length;
    const pendingCount = lveReqs.filter((l) => l.status === 'Pending').length;
    const rejectedCount = lveReqs.filter((l) => l.status === 'Rejected').length;
    // Days off actually granted: pending and rejected requests are not days taken.
    const totalDaysTaken = lveReqs
      .filter((l) => l.status === 'Fully Approved' || l.status === 'Manager Approved')
      .reduce((s, l) => s + l.totalDays, 0);

    const leaveDetailedRows = lveReqs.map((l) => ({
      employeeId: l.employeeId,
      employeeName: l.employeeName,
      department: l.departmentName ?? '',
      leaveType: l.leaveType,
      startDate: l.startDate,
      endDate: l.endDate,
      totalDays: l.totalDays,
      status: l.status,
      reason: l.reason,
    }));

    /*
     * The colour comes from the leave type's OWN configured colour where the
     * row carries one, and is empty otherwise — never a palette assigned by
     * position, which is how the same leave type ended up a different colour in
     * two charts on the same page.
     */
    const lveByType = groupBy(
      lveReqs,
      (l) => String((l as { leaveTypeName?: string }).leaveTypeName ?? l.leaveType ?? 'Unspecified')
    );
    const leaveTypeBreakdown = [...lveByType.entries()].map(([type, rows]) => ({
      type,
      count: rows.length,
      days: rows.reduce((s, l) => s + l.totalDays, 0),
      color: String((rows[0] as { leaveTypeColor?: string }).leaveTypeColor ?? ''),
    }));

    const lveByMonth = groupBy(lveReqs, (l) => String(l.startDate ?? '').slice(0, 7));
    const monthlyLeaveTrend = [...lveByMonth.entries()]
      .filter(([month]) => month)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, rows]) => ({
        month: monthLabel(month) || month,
        days: rows.reduce((s, l) => s + l.totalDays, 0),
        count: rows.length,
      }));

    const lveByDept = groupBy(lveReqs, (l) => l.departmentName || deptOf.get(l.employeeId) || 'Unassigned');
    const departmentLeaveBreakdown = [...lveByDept.entries()].map(([department, rows]) => {
      const totalDays = rows.reduce((s, l) => s + l.totalDays, 0);
      const headcount = filteredEmps.filter((e) => (e.departmentName || 'Unassigned') === department).length;
      return {
        department,
        totalDays,
        /* One decimal, and 0 when the department has no employees in scope —
         * the alternative is dividing by a borrowed denominator. */
        avgDaysPerEmp: headcount ? Number((totalDays / headcount).toFixed(1)) : 0,
      };
    });

    // ── 4. Employees ───────────────────────────────────────────────────────
    // Headcount is everyone not Separated; separated records stay in the detail rows.
    const currentEmps = filteredEmps.filter((e) => e.status !== 'Separated');
    const totalHeadcount = currentEmps.length;
    const activeCount = currentEmps.filter((e) => e.status === 'Active').length;
    const statusBreakdown = EMPLOYMENT_STATUSES.map((status) => ({
      status,
      count: filteredEmps.filter((e) => e.status === status).length,
    }));
    const onProbationCount = currentEmps.filter((e) => e.isProbation === true).length;
    // An unrecorded allocation is counted as 'Not set', never folded into a recorded one.
    const allocationBreakdown = (['Allocated', 'Bench', 'Not set'] as const).map((allocation) => ({
      allocation,
      count: currentEmps.filter((e) => (e.allocationStatus ?? 'Not set') === allocation).length,
    }));

    const empDetailedRows = filteredEmps.map((e) => ({
      id: e.id,
      fullName: e.fullName,
      department: e.departmentName,
      designation: e.designation,
      employmentType: e.employmentType,
      joinDate: e.joinDate,
      status: e.status,
      location: e.location,
    }));

    const byType = groupBy(currentEmps, (e) => String(e.employmentType ?? 'Unspecified'));
    const employmentTypeBreakdown = [...byType.entries()].map(([type, rows]) => ({
      type,
      count: rows.length,
      percentage: pct(rows.length, totalHeadcount),
    }));

    /*
     * Derived from the records, and only from records that state it. An
     * employee whose gender is not recorded is counted as 'Not recorded'
     * rather than distributed across the others — a demographic chart that
     * silently reassigns people is worse than one with a visible unknown bar.
     */
    const byGender = groupBy(currentEmps, (e) => String(e.gender ?? '') || 'Not recorded');
    const genderBreakdown = [...byGender.entries()].map(([gender, rows]) => ({
      gender,
      count: rows.length,
    }));

    const tenureBucket = (joinDate?: string) => {
      if (!joinDate) return 'Not recorded';
      const years = (Date.now() - new Date(joinDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
      if (!Number.isFinite(years) || years < 0) return 'Not recorded';
      if (years < 1) return '< 1 Year';
      if (years < 3) return '1 - 3 Years';
      if (years < 5) return '3 - 5 Years';
      return '5+ Years';
    };
    const TENURE_ORDER = ['< 1 Year', '1 - 3 Years', '3 - 5 Years', '5+ Years', 'Not recorded'];
    const byTenure = groupBy(currentEmps, (e) => tenureBucket(e.joinDate));
    const tenureBreakdown = TENURE_ORDER
      .filter((range) => byTenure.has(range))
      .map((range) => ({ range, count: byTenure.get(range)!.length }));

    /*
     * `departed` is counted from `exitDate`, which is on the record only for
     * employees who have one. It is NOT inferred from the employment status
     * — that says somebody has left, not which quarter they left in, and
     * placing them in the quarter the report happens to run would be an
     * invented date in an exported figure.
     */
    const joinQuarters = groupBy(
      filteredEmps.filter((e) => e.joinDate),
      (e) => quarterLabel(e.joinDate)
    );
    const exitQuarters = groupBy(
      filteredEmps.filter((e) => e.status === 'Separated' && e.exitDate),
      (e) => quarterLabel(e.exitDate ?? '')
    );
    const joiningTrend = [...new Set([...joinQuarters.keys(), ...exitQuarters.keys()])]
      .filter(Boolean)
      .sort((a, b) => {
        const key = (q: string) => `${q.slice(3)}${q.slice(1, 2)}`;
        return key(a).localeCompare(key(b));
      })
      .map((quarter) => ({
        quarter,
        joined: joinQuarters.get(quarter)?.length ?? 0,
        departed: exitQuarters.get(quarter)?.length ?? 0,
      }));

    // ── 5. Departments ─────────────────────────────────────────────────────
    const deptList = departments.map((d) => {
      // Current staff only: separated employees are not headcount.
      const deEmps = employees.filter((e) => (e.departmentId === d.id || e.departmentName === d.name) && e.status !== 'Separated');
      /*
       * Salaries are summed from the records that HAVE one. An employee with no
       * base salary contributes nothing rather than a placeholder ₹80,000, so
       * the average is over the employees it was actually computed from — and
       * a department where nobody has a recorded salary averages 0, which is
       * the true statement about what this system knows.
       */
      const withSalary = deEmps.filter((e) => typeof e.baseSalary === 'number' && e.baseSalary > 0);
      const totalSal = withSalary.reduce((s, e) => s + e.baseSalary, 0);
      const deptAtt = attRecs.filter((r) => deptOf.get(r.employeeId) === d.name);
      return {
        id: d.id,
        name: d.name,
        code: d.code,
        headCount: deEmps.length,
        managerName: d.headName,
        // Absent budget → not visible to this caller; null → not set.
        budgetVisible: isBudgetVisible(d),
        monthlyBudget: isRecorded(d.annualBudget) ? Math.round(d.annualBudget / 12) : null,
        avgSalary: withSalary.length ? Math.round(totalSal / withSalary.length) : 0,
        /* Was the literal 96.2 on every row, for every department, always. */
        attendanceRate: pct(deptAtt.filter(atWork).length, deptAtt.length),
      };
    });

    // ── 6. Performance ─────────────────────────────────────────────────────
    const revs = reviews.filter((r) => empIds.has(r.employeeId));
    const avgCompanyRating = revs.length
      ? Number((revs.reduce((s, r) => s + r.rating, 0) / revs.length).toFixed(1))
      : 0;
    const completedReviews = revs.filter((r) => r.status === 'Completed').length;
    const completionRate = pct(completedReviews, revs.length);

    const perfDetailedRows = revs.map((r) => ({
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      department: r.departmentName,
      designation: r.designation,
      reviewer: r.reviewerName,
      cycle: r.cycleName,
      rating: r.rating,
      status: r.status,
      promotionRecommended: !!r.promotionRecommended,
    }));

    const RATING_BANDS = [
      { range: '4.8 - 5.0 (Exceptional)', min: 4.8, max: 5.01 },
      { range: '4.0 - 4.7 (Exceeds)', min: 4.0, max: 4.8 },
      { range: '3.0 - 3.9 (Meets)', min: 3.0, max: 4.0 },
      { range: '< 3.0 (Below)', min: -Infinity, max: 3.0 },
    ];
    const ratingDistribution = RATING_BANDS.map((band) => {
      const count = revs.filter((r) => r.rating >= band.min && r.rating < band.max).length;
      return { range: band.range, count, percentage: pct(count, revs.length) };
    }).filter((band) => band.count > 0);

    const revsByDept = groupBy(revs, (r) => r.departmentName || 'Unassigned');
    const departmentPerformance = [...revsByDept.entries()].map(([department, rows]) => ({
      department,
      avgRating: Number((rows.reduce((s, r) => s + r.rating, 0) / rows.length).toFixed(1)),
      /*
       * Goal completion is not in the review record and is not derivable from
       * anything loaded here, so it is 0 rather than a number. It was 85 / 78 /
       * 90 / 92 / 70 against five hardcoded department names.
       */
      goalsCompleted: 0,
    }));

    return {
      attendance: {
        totalRecords: attRecs.length,
        avgAttendanceRate,
        totalPresent,
        totalAbsent,
        totalOnLeave,
        totalLateArrivals: totalLate,
        totalOvertimeHours,
        dailyTrends,
        departmentBreakdown: attDepartmentBreakdown,
        detailedRows: attDetailedRows,
      },
      payroll: {
        totalGrossSalary,
        totalNetSalary,
        totalTaxDeductions,
        totalBonuses,
        totalOtherDeductions,
        processedCount: payRecs.length,
        monthlyExpensesTrend,
        departmentPayroll,
        detailedRows: payDetailedRows,
      },
      leave: {
        totalLeaveRequests: lveReqs.length,
        approvedCount,
        pendingCount,
        rejectedCount,
        totalDaysTaken,
        leaveTypeBreakdown,
        monthlyLeaveTrend,
        departmentLeaveBreakdown,
        detailedRows: leaveDetailedRows,
      },
      employee: {
        totalHeadcount,
        activeCount,
        statusBreakdown,
        onProbationCount,
        allocationBreakdown,
        employmentTypeBreakdown,
        genderBreakdown,
        tenureBreakdown,
        joiningTrend,
        detailedRows: empDetailedRows,
      },
      department: {
        totalDepartments: departments.length,
        totalEmployees: totalHeadcount,
        budgetsVisible: departments.some(isBudgetVisible),
        // Only a complete total: every department visible and budgeted.
        totalMonthlyBudget: departments.length && departments.every(isBudgetVisible)
          ? sumRecorded(deptList.map((d) => d.monthlyBudget))
          : null,
        avgEmployeesPerDept: departments.length ? Math.round(totalHeadcount / departments.length) : 0,
        departmentsList: deptList,
      },
      performance: {
        totalReviews: revs.length,
        avgCompanyRating,
        completedReviews,
        completionRate,
        promotionsApproved: promotionRecords.length,
        ratingDistribution,
        departmentPerformance,
        detailedRows: perfDetailedRows,
      },
    };
  }

  async getSavedReports(): Promise<SavedReportTemplate[]> {
    return getSavedReports();
  }

  async saveReportTemplate(templateData: Omit<SavedReportTemplate, 'id' | 'createdAt' | 'createdBy'>): Promise<SavedReportTemplate> {
    return saveReportTemplate(templateData);
  }

  /*
   * Awaited, so a failed delete is a failed call.
   *
   * The promise was fired and dropped, then `{ success: true }` returned
   * unconditionally — so a rejected delete produced a success confirmation and
   * an unhandled rejection, and the report stayed in the list until refresh.
   */
  async deleteSavedReport(id: string): Promise<{ success: boolean }> {
    await deleteSavedReport(id);
    return { success: true };
  }

  async getScheduledReports(): Promise<ScheduledReportConfig[]> {
    return getScheduledReports();
  }

  async createScheduledReport(scheduleData: Omit<ScheduledReportConfig, 'id' | 'createdAt'>): Promise<ScheduledReportConfig> {
    return createScheduledReport(scheduleData);
  }

  async toggleScheduledReport(id: string): Promise<ScheduledReportConfig | undefined> {
    return toggleScheduledReportStatus(id);
  }

  async runScheduledReportNow(id: string, executorName?: string): Promise<ScheduledReportConfig | undefined> {
    return runScheduledReportNow(id, executorName);
  }

  async deleteScheduledReport(id: string): Promise<{ success: boolean }> {
    await deleteScheduledReport(id);
    return { success: true };
  }

  async getReportAuditLogs(): Promise<ReportAuditLogEntry[]> {
    return getReportAuditLogs();
  }

  /*
   * `logReportActivity()` is gone from this service along with the engine
   * function behind it: it recorded nothing and returned a record with an
   * empty id. See the note in utils/reportEngine.ts.
   */
}

export const reportsService = new ReportsService();
