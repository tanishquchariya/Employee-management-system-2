import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { ReportsService } from '../../services/reports.service';
import { employeeRepository, EmployeeRepository } from '../../repositories/employee.repository';
import { attendanceRepository, AttendanceRepository } from '../../repositories/attendance.repository';
import { payrollRepository, PayrollRepository } from '../../repositories/payroll.repository';
import { leaveRepository, LeaveRepository } from '../../repositories/leave.repository';
import { departmentRepository, DepartmentRepository } from '../../repositories/department.repository';
import { performanceRepository, PerformanceRepository } from '../../repositories/performance.repository';
import type { ReportsDataBundle } from '../../types/reports';
import { PERMISSIONS, holdsAnyServicePermission } from '../../config/permissions';
import {
  dateInRange,
  monthKeyInRange,
  spanOverlapsRange,
  type ReportDateRange,
} from './reportDateRanges';

/**
 * Report data: the source collections are fetched ONCE (not per keystroke or
 * per filter), then the period, department and search are applied in memory
 * and the bundle is aggregated by the same ReportsService logic, fed with the
 * already-fetched, period-filtered rows.
 *
 * Period filtering by date field: attendance `date`, payroll `cycleKey`
 * month, leave `startDate`–`endDate` overlap, reviews `reviewDate`,
 * promotions `effectiveDate`. Employees and departments are a current
 * snapshot and are not period-filtered.
 */

/*
 * reports.view does not imply every source: a Department Manager has no
 * payroll read. A source the server refuses (403) is empty here, and that
 * domain's own access check keeps it off screen, instead of one refusal
 * failing the whole page.
 */
async function permitted<T>(anyOf: string[], load: () => Promise<T[]>): Promise<T[]> {
  // Not asked at all when the role cannot read it (the same keys the API route checks).
  if (!holdsAnyServicePermission(anyOf)) return [];
  try {
    return await load();
  } catch (error) {
    if ((error as { status?: number })?.status === 403) return [];
    throw error;
  }
}

async function fetchReportSources() {
  const [employees, payroll, leave, departments, reviews, promotions] = await Promise.all([
    employeeRepository.getAllRaw(),
    permitted([PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN], () => payrollRepository.findAllRecords()),
    permitted([PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY], () => leaveRepository.findAll()),
    departmentRepository.findAll(),
    permitted([PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_VIEW_OWN, PERMISSIONS.PERFORMANCE_MANAGE_DEPT], () => performanceRepository.getReviews()),
    permitted([PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE], () => performanceRepository.getPromotionRecords()),
  ]);
  return { employees, payroll, leave, departments, reviews, promotions };
}

/** Attendance is the high-volume source, so only the selected period is loaded. */
function fetchAttendanceFor(range: ReportDateRange) {
  return permitted([PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_CLOCK], () => attendanceRepository.findAllRecords({
    from: range.from ?? undefined,
    to: range.to ?? undefined,
  }));
}

type ReportSources = Awaited<ReturnType<typeof fetchReportSources>> & {
  attendance: Awaited<ReturnType<typeof fetchAttendanceFor>>;
};

function buildBundle(
  src: ReportSources,
  range: ReportDateRange,
  departmentId: string,
  searchQuery: string
): Promise<ReportsDataBundle> {
  const service = new ReportsService(
    { getAllRaw: async () => src.employees } as unknown as EmployeeRepository,
    { findAllRecords: async () => src.attendance.filter((r) => dateInRange(r.date, range)) } as unknown as AttendanceRepository,
    { findAllRecords: async () => src.payroll.filter((p) => monthKeyInRange(p.cycleKey, range)) } as unknown as PayrollRepository,
    { findAll: async () => src.leave.filter((l) => spanOverlapsRange(l.startDate, l.endDate, range)) } as unknown as LeaveRepository,
    { findAll: async () => src.departments } as unknown as DepartmentRepository,
    {
      getReviews: async () => src.reviews.filter((r) => dateInRange(r.reviewDate, range)),
      getPromotionRecords: async () => src.promotions.filter((p) => dateInRange(p.effectiveDate, range)),
    } as unknown as PerformanceRepository
  );
  return service.getReportsData({ departmentId, searchQuery });
}

export function useReportsData(params: {
  range: ReportDateRange;
  departmentId: string;
  searchQuery: string;
}) {
  const { range, departmentId, searchQuery } = params;

  const sources = useQuery({
    queryKey: [...queryKeys.reports.all, 'sources'],
    queryFn: fetchReportSources,
    placeholderData: keepPreviousData,
  });

  const attendance = useQuery({
    queryKey: [...queryKeys.reports.all, 'attendance', range.from, range.to],
    queryFn: () => fetchAttendanceFor(range),
    placeholderData: keepPreviousData,
  });
  // The previous period's attendance may still be showing while the new one loads.
  const attendanceReady = !!attendance.data && !attendance.isPlaceholderData;

  const bundle = useQuery({
    queryKey: [
      ...queryKeys.reports.all,
      'bundle',
      sources.dataUpdatedAt,
      attendance.dataUpdatedAt,
      range.id,
      range.from,
      range.to,
      departmentId,
      searchQuery,
    ],
    queryFn: () => buildBundle({ ...sources.data!, attendance: attendance.data! }, range, departmentId, searchQuery),
    enabled: !!sources.data && attendanceReady,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });

  return {
    data: bundle.data,
    isLoading: sources.isLoading || attendance.isLoading || (bundle.isLoading && !bundle.data),
    isError: sources.isError || attendance.isError || bundle.isError,
    error: (sources.error ?? attendance.error ?? bundle.error) as Error | null,
    refetch: () => {
      void sources.refetch();
      void attendance.refetch();
    },
  };
}
