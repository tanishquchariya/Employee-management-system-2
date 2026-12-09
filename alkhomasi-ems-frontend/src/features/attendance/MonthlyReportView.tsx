import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Search,
  Building2,
  Calendar as CalendarIcon,
  Clock,
  TrendingUp,
} from 'lucide-react';

import { departmentService } from '../../services/department.service';
import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { todayKey } from '../../config/locale';
import { Card, CardContent } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { StateView } from '../../components/common/StateView';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatHours, sumHours } from '../../utils/attendanceFormat';

import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { MonthlyAttendanceReport } from '../../types/attendance';

export const MonthlyReportView: React.FC = () => {
  const { hasPermission } = useAuth();
  const orgWide = hasPermission(PERMISSIONS.ATTENDANCE_VIEW) || hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);

  const [departmentFilter, setDepartmentFilter] = useState<string>('All');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => todayKey().slice(0, 7));
  const [searchTerm, setSearchTerm] = useState<string>('');

  const { data: departments = [] } = useQuery({
    queryKey: queryKeys.departments.all,
    queryFn: () => departmentService.getDepartments(),
    enabled: orgWide,
  });
  const monthValid = /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth);
  const currentMonth = todayKey().slice(0, 7);

  const {
    data: reports = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.attendance.monthlyReport(selectedMonth, departmentFilter),
    queryFn: () => attendanceService.getMonthlyAttendanceReport(selectedMonth, departmentFilter),
    enabled: monthValid,
  });

  const filteredReports = reports.filter((r) =>
    r.employeeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
    r.employeeCode.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalEmployeesCount = filteredReports.length;
  const avgAttendancePct = totalEmployeesCount > 0
    ? Math.round(filteredReports.reduce((acc, r) => acc + r.attendancePercentage, 0) / totalEmployeesCount)
    : 0;
  const totalOvertimeHoursSum = sumHours(filteredReports.map((r) => r.totalOvertimeHours));

  const columns: ColumnDef<MonthlyAttendanceReport>[] = [
    {
      id: 'employee',
      header: 'Employee',
      accessorKey: 'employeeName',
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <Avatar employeeId={row.employeeId} hasPhoto={row.hasPhoto} name={row.employeeName} size="md" />
          <div>
            <p className="font-bold text-sm text-foreground">{row.employeeName}</p>
            <p className="text-[10px] text-muted-foreground">{row.employeeCode}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'department',
      header: 'Department',
      accessorKey: 'departmentName',
      cell: ({ row }) => <span className="font-medium text-foreground">{row.departmentName || '—'}</span>,
    },
    {
      id: 'workingDays',
      header: 'Working Days',
      accessorKey: 'totalWorkingDays',
      align: 'center',
      cell: ({ row }) => (
        <span className="font-bold text-foreground" title="Working days so far in the month (inside the employment period) / working days in the month">
          {row.elapsedWorkingDays ?? row.totalWorkingDays}
          {row.elapsedWorkingDays !== undefined && row.elapsedWorkingDays !== row.totalWorkingDays && (
            <span className="text-muted-foreground font-normal"> / {row.totalWorkingDays}</span>
          )}
        </span>
      ),
    },
    {
      id: 'present',
      header: 'Present',
      accessorKey: 'presentDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-emerald-600 dark:text-emerald-400">{row.presentDays}</span>,
    },
    {
      id: 'late',
      header: 'Late',
      accessorKey: 'lateDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-amber-600 dark:text-amber-400">{row.lateDays}</span>,
    },
    {
      id: 'halfDays',
      header: 'Half Day',
      accessorKey: 'halfDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-orange-700 dark:text-orange-400">{row.halfDays ?? '—'}</span>,
    },
    {
      id: 'remote',
      header: 'Remote',
      accessorKey: 'remoteDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-sky-600 dark:text-sky-400">{row.remoteDays}</span>,
    },
    {
      id: 'leave',
      header: 'Leave',
      accessorKey: 'leaveDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-purple-600 dark:text-purple-400">{row.leaveDays}</span>,
    },
    {
      id: 'absent',
      header: 'Absent',
      accessorKey: 'absentDays',
      align: 'center',
      cell: ({ row }) => <span className="font-bold text-rose-600 dark:text-rose-400">{row.absentDays}</span>,
    },
    {
      id: 'workHours',
      header: 'Work Hours',
      accessorKey: 'totalWorkHours',
      align: 'right',
      cell: ({ row }) => <span className="font-mono font-bold text-foreground whitespace-nowrap">{formatHours(row.totalWorkHours)} h</span>,
    },
    {
      id: 'otHours',
      header: 'OT Hours',
      accessorKey: 'totalOvertimeHours',
      align: 'right',
      cell: ({ row }) => <span className="font-mono font-bold text-primary whitespace-nowrap">{formatHours(row.totalOvertimeHours)} h</span>,
    },
    {
      id: 'attendancePct',
      header: 'Attendance %',
      accessorKey: 'attendancePercentage',
      align: 'right',
      cell: ({ row }) => (
        <Badge
          variant={
            row.attendancePercentage >= 95
              ? 'success'
              : row.attendancePercentage >= 85
              ? 'warning'
              : 'destructive'
          }
          className="font-black text-xs"
        >
          {row.attendancePercentage}%
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Banner Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase" title="Days attended out of working days so far, averaged across the people listed">Average Attendance Rate</p>
              <h3 className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{avgAttendancePct}%</h3>
            </div>
            <div className="p-2.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl">
              <TrendingUp className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase">Reported Staff Count</p>
              <h3 className="text-2xl font-black text-foreground mt-1">{totalEmployeesCount}</h3>
            </div>
            <div className="p-2.5 bg-primary/10 text-primary rounded-xl">
              <Building2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase">Cumulative Overtime</p>
              <h3 className="text-2xl font-black text-sky-700 dark:text-sky-400 mt-1">{formatHours(totalOvertimeHoursSum)} <span className="text-sm font-normal">h</span></h3>
            </div>
            <div className="p-2.5 bg-sky-500/10 text-sky-600 dark:text-sky-400 rounded-xl">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Control & Export Toolbar */}
      <div className="p-4 border rounded-xl bg-card flex flex-col md:flex-row items-center justify-between gap-4 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="relative w-full sm:w-60">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search employee"
              className="pl-9"
              placeholder="Search employee..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          {orgWide && (
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Select
                aria-label="Department"
                className="w-44"
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                options={[
                  { value: 'All', label: 'All Departments' },
                  ...departments.map((d) => ({ value: d.name, label: d.name })),
                ]}
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Month"
              type="month"
              value={selectedMonth}
              max={currentMonth}
              onChange={(e) => setSelectedMonth(e.target.value || currentMonth)}
              className="w-40 font-mono"
            />
          </div>
        </div>

      </div>

      {/* Monthly Report Aggregation Table */}
      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filteredReports.length === 0}
        emptyTitle="No Report Data"
        emptyMessage="No employee records found for the selected month and department filter."
        onRetry={() => refetch()}
        skeletonType="table"
      >
        <EnterpriseDataTable
          title="Monthly Attendance Register"
          description={selectedMonth === currentMonth
            ? 'This month so far: absence counts only working days up to today. Leave is in working days.'
            : 'Leave is counted in working days; half-day leave counts as 0.5.'}
          data={filteredReports}
          columns={columns}
          searchable={false}
          exportFileName={`Monthly_Attendance_Report_${selectedMonth}`}
          exportTitle={`Monthly Attendance Summary (${selectedMonth})`}
        />
      </StateView>
    </div>
  );
};
