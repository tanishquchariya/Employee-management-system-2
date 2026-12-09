import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Clock,
  AlertTriangle,
  Search,
  FileCheck,
  Send,
  Building2,
  Calendar,
} from 'lucide-react';

import { settingsService } from '../../services/settings.service';
import { departmentService } from '../../services/department.service';
import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { AttendanceRecord } from '../../types/attendance';
import { Card, CardContent } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { StateView } from '../../components/common/StateView';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { todayKey } from '../../config/locale';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import type { CorrectionTarget } from './CorrectionRequestDialog';
import { formatClock } from '../../utils/attendanceFormat';

interface LateEntriesViewProps {
  onRequestCorrection?: (target: CorrectionTarget) => void;
}

/** The shift window recorded on the row ("Day Shift (09:00 - 18:00)" -> "09:00 - 18:00"). */
function shiftWindow(shiftName?: string): string | null {
  if (!shiftName) return null;
  const match = shiftName.match(/\(([^)]+)\)\s*$/);
  return match ? match[1] : shiftName;
}

export const LateEntriesView: React.FC<LateEntriesViewProps> = ({ onRequestCorrection }) => {
  const { currentUser, hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);
  const orgWide = hasPermission(PERMISSIONS.ATTENDANCE_VIEW) || canManage;

  const [departmentFilter, setDepartmentFilter] = useState<string>('All');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
  });

  const { data: departments = [] } = useQuery({
    queryKey: queryKeys.departments.all,
    queryFn: () => departmentService.getDepartments(),
    enabled: orgWide,
  });

  const {
    data: lateRecords = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.attendance.lateEntries(departmentFilter),
    queryFn: () => attendanceService.getLateEntries(departmentFilter),
  });

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return lateRecords;
    return lateRecords.filter((r) =>
      (r.employeeName || '').toLowerCase().includes(q) || (r.employeeCode || '').toLowerCase().includes(q)
    );
  }, [lateRecords, searchTerm]);

  const today = todayKey();
  const lateToday = lateRecords.filter((r) => r.date === today).length;
  const withMinutes = filteredRecords.filter((r) => typeof r.lateMinutes === 'number' && r.lateMinutes > 0);
  const avgLateMinutes = withMinutes.length
    ? Math.round(withMinutes.reduce((acc, r) => acc + (r.lateMinutes as number), 0) / withMinutes.length)
    : null;

  const columns: ColumnDef<AttendanceRecord>[] = [
    {
      id: 'employee',
      header: 'Employee',
      accessorKey: 'employeeName',
      cell: ({ row }) => (
        <div className="flex items-center gap-3 min-w-[160px]">
          <Avatar employeeId={row.employeeId} hasPhoto={row.hasPhoto} name={row.employeeName} size="md" />
          <div className="min-w-0">
            <p className="font-bold text-sm text-foreground truncate">{row.employeeName}</p>
            <p className="text-[11px] text-muted-foreground">{row.employeeCode || '—'}</p>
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
      id: 'date',
      header: 'Date',
      accessorKey: 'date',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 text-foreground whitespace-nowrap">
          <Calendar className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <span>{formatDate(row.date)}</span>
        </div>
      ),
    },
    {
      id: 'scheduledShift',
      header: 'Scheduled Shift',
      accessorKey: 'shiftName',
      cell: ({ row }) => <span className="text-muted-foreground font-mono whitespace-nowrap">{shiftWindow(row.shiftName) ?? '—'}</span>,
    },
    {
      id: 'actualCheckIn',
      header: 'Actual Check-In',
      accessorKey: 'checkIn',
      cell: ({ row }) => (
        <span className="text-rose-700 dark:text-rose-400 font-extrabold font-mono whitespace-nowrap">{formatClock(row.checkIn)}</span>
      ),
    },
    {
      id: 'delayDuration',
      header: 'Late By',
      accessorKey: 'lateMinutes',
      cell: ({ row }) => (
        typeof row.lateMinutes === 'number'
          ? <Badge variant="warning" className="font-bold whitespace-nowrap">{row.lateMinutes} min</Badge>
          : <span className="text-muted-foreground">—</span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      sortable: false,
      hideable: false,
      cell: ({ row }) => {
        const isOwn = row.employeeId === currentUser?.employeeId;
        // Anyone else's correction would be filed as the caller's own by the server.
        if (!onRequestCorrection || !(isOwn || canManage)) return null;
        return (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onRequestCorrection({
              date: row.date,
              employeeId: row.employeeId,
              employeeName: row.employeeName,
              hasPhoto: row.hasPhoto,
              checkIn: row.checkIn,
              checkOut: row.checkOut,
              onBehalf: !isOwn,
            })}
            className="gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/10"
          >
            <Send className="h-3.5 w-3.5" /> Request Correction
          </Button>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-amber-800 dark:text-amber-400 font-bold uppercase">Late Today</p>
              <p className="text-2xl font-black text-amber-800 dark:text-amber-400 mt-1">{lateToday}</p>
            </div>
            <div className="p-2.5 bg-amber-500/20 text-amber-800 dark:text-amber-400 rounded-xl" aria-hidden="true">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase">Average Delay (listed)</p>
              <p className="text-2xl font-black text-foreground mt-1">
                {avgLateMinutes ?? '—'} {avgLateMinutes !== null && <span className="text-sm font-normal">min</span>}
              </p>
            </div>
            <div className="p-2.5 bg-primary/10 text-primary rounded-xl" aria-hidden="true">
              <AlertTriangle className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase" title="Minutes after shift start before an arrival counts as late">Default Grace Period</p>
              <p className="text-2xl font-black text-foreground mt-1">
                {settings?.attendanceRules?.gracePeriodMinutes ?? '—'} <span className="text-sm font-normal">min</span>
              </p>
            </div>
            <div className="p-2.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl" aria-hidden="true">
              <FileCheck className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row items-center justify-between gap-4 shadow-2xs">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Search employee"
            className="pl-9"
            placeholder="Search employee name or code..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        {orgWide && (
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Select
              aria-label="Department"
              className="w-full sm:w-48"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              options={[
                { value: 'All', label: 'All Departments' },
                ...departments.map((d) => ({ value: d.name, label: d.name })),
              ]}
            />
          </div>
        )}
      </div>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filteredRecords.length === 0}
        emptyTitle="No late arrivals"
        emptyMessage={searchTerm ? 'Nobody matching this search arrived late.' : 'Nobody was recorded late for the selected department.'}
        onRetry={() => refetch()}
        skeletonType="table"
      >
        <EnterpriseDataTable
          title="Late Arrival Register"
          description="The 200 most recent late arrivals, newest first"
          data={filteredRecords}
          columns={columns}
          searchable={false}
          exportFileName="late_entries_report"
          exportTitle="Late Entries Log"
        />
      </StateView>
    </div>
  );
};
