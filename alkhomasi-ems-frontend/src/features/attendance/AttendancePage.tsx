import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  UserCheck,
  UserX,
  LogOut,
  LogIn,
  Filter,
  Calendar,
  AlertTriangle,
  Clock4,
  Users,
  FileSpreadsheet,
  CheckSquare,
  Building2,
  Coffee,
  Pause,
  Plane,
  PencilLine,
} from 'lucide-react';

import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { shiftDateKey, todayKey } from '../../config/locale';
import { departmentService } from '../../services/department.service';
import { settingsService } from '../../services/settings.service';
import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { AttendanceStatus, AttendanceRecord } from '../../types/attendance';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card, CardContent } from '../../components/ui/Card';
import { Select } from '../../components/ui/Select';
import { Avatar } from '../../components/ui/Avatar';
import { Input } from '../../components/ui/Input';
import { Tabs } from '../../components/ui/Tabs';
import { formatDate } from '../../lib/utils';
import { useToast } from '../../context/ToastContext';

// Sub-views
import { AttendanceCalendarView } from './AttendanceCalendarView';
import { LateEntriesView } from './LateEntriesView';
import { OvertimeTracker } from './OvertimeTracker';
import { ShiftManagementView } from './ShiftManagementView';
import { MonthlyReportView } from './MonthlyReportView';
import { EnterpriseDataTable, type ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { LiveClock } from '../../components/ui/LiveClock';
import { ManagerApprovalsView } from './ManagerApprovalsView';
import { CorrectionRequestDialog, type CorrectionTarget } from './CorrectionRequestDialog';
import { DataLoadError } from '../../components/common/StateView';
import { formatClock, formatHours } from '../../utils/attendanceFormat';

const getStatusBadge = (status: AttendanceStatus | string) => {
  switch (status) {
    case 'Present':
      return <Badge variant="success">Present</Badge>;
    case 'Late':
      return <Badge variant="warning">Late</Badge>;
    case 'Remote':
      return <Badge variant="info">Remote</Badge>;
    case 'On Leave':
      return <Badge variant="secondary">On Leave</Badge>;
    case 'Half Day':
      return <Badge variant="warning">Half Day</Badge>;
    case 'Absent':
      return <Badge variant="destructive">Absent</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
};

type TabId = 'logs' | 'calendar' | 'late' | 'overtime' | 'shifts' | 'monthly' | 'approvals';

export const AttendancePage: React.FC = () => {
  const queryClient = useQueryClient();
  const { currentUser, hasPermission } = useAuth();
  const { addToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canManage = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);
  const canViewAll = hasPermission(PERMISSIONS.ATTENDANCE_VIEW);
  const canViewDept = hasPermission(PERMISSIONS.ATTENDANCE_VIEW_DEPT);
  // What the server lets each role read; a tab the server would refuse is not offered.
  const canViewReports = canViewAll || canViewDept || canManage;
  const canViewLate = canViewAll || canViewDept;
  const canClock = hasPermission(PERMISSIONS.ATTENDANCE_CLOCK);

  const tabs = useMemo(() => {
    const list: { id: TabId; label: string; icon: React.ReactNode }[] = [
      { id: 'logs', label: canViewReports ? 'Daily Time Logs' : 'My Time Logs', icon: <Clock className="h-4 w-4" /> },
      { id: 'calendar', label: 'Attendance Calendar', icon: <Calendar className="h-4 w-4" /> },
    ];
    if (canViewLate) list.push({ id: 'late', label: 'Late Entries', icon: <AlertTriangle className="h-4 w-4" /> });
    list.push({ id: 'overtime', label: 'Overtime', icon: <Clock4 className="h-4 w-4" /> });
    if (canManage || canViewDept) list.push({ id: 'shifts', label: 'Shifts & Rosters', icon: <Users className="h-4 w-4" /> });
    if (canViewReports) list.push({ id: 'monthly', label: 'Monthly Report', icon: <FileSpreadsheet className="h-4 w-4" /> });
    list.push({
      id: 'approvals',
      label: canManage ? 'Approvals' : canViewDept ? 'Team Requests' : 'My Corrections',
      icon: <CheckSquare className="h-4 w-4" />,
    });
    return list;
  }, [canViewReports, canViewLate, canManage, canViewDept]);

  // The tab lives in the URL, so it survives reload and can be linked to.
  const requestedTab = searchParams.get('tab') as TabId | null;
  const activeTab: TabId = tabs.some((t) => t.id === requestedTab) ? (requestedTab as TabId) : 'logs';
  const setActiveTab = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id === 'logs') next.delete('tab'); else next.set('tab', id);
    setSearchParams(next, { replace: true });
  };

  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [departmentFilter, setDepartmentFilter] = useState<string>('All');
  // A bounded window by default: the whole history is a lot of rows to load.
  const [fromDate, setFromDate] = useState<string>(() => shiftDateKey(todayKey(), -30));
  const [toDate, setToDate] = useState<string>(() => todayKey());
  const [correctionTarget, setCorrectionTarget] = useState<CorrectionTarget | null>(null);
  const listenErrorToggle = useErrorModeVersion();

  const { data: departments = [], isError: departmentsFailed, refetch: refetchDepartments } = useQuery({
    queryKey: queryKeys.departments.all,
    queryFn: () => departmentService.getDepartments(),
    enabled: canViewAll || canManage,
  });

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
  });

  const rangeInvalid = Boolean(fromDate && toDate && toDate < fromDate);
  const {
    data: attendanceLogs = [],
    isLoading,
    isError: logsFailed,
    refetch: refetchLogs,
  } = useQuery({
    queryKey: queryKeys.attendance.records({ statusFilter, departmentFilter, fromDate, toDate, listenErrorToggle }),
    queryFn: () => attendanceService.getAttendanceRecordsInRange({ from: fromDate, to: toDate, status: statusFilter, department: departmentFilter }),
    enabled: activeTab === 'logs' && !rangeInvalid,
  });

  const today = todayKey();
  const { data: summary } = useQuery({
    queryKey: [...queryKeys.attendance.all, 'summary', today],
    queryFn: () => attendanceService.getDailySummary(today),
    enabled: canViewReports && activeTab === 'logs',
  });

  const clockMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: (action: 'checkIn' | 'checkOut') =>
      action === 'checkIn' ? attendanceService.clockIn() : attendanceService.clockOut(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
    },
    onSuccess: (record, action) => {
      addToast(
        action === 'checkIn'
          ? `Clocked in at ${formatClock(record?.checkIn)}`
          : `Clocked out at ${formatClock(record?.checkOut)} — ${formatHours(record?.workHours)} h recorded`,
        'success'
      );
    },
    onError: (err: Error) => {
      addToast(err.message || 'Your attendance could not be recorded', 'error');
    },
  });

  const breakMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: () => attendanceService.toggleBreak(),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    },
    onSuccess: ({ message }) => addToast(message || 'Break updated', 'success'),
    onError: (err: Error) => addToast(err.message || 'The break could not be recorded', 'error'),
  });

  /*
   * Today's own record comes from GET /attendance/today, which also returns a
   * night shift still open from yesterday.
   */
  const { data: todayStatus } = useQuery({
    queryKey: [...queryKeys.attendance.all, 'today', currentUser?.id],
    queryFn: () => attendanceService.getTodayStatus(),
    enabled: Boolean(currentUser?.id) && canClock,
  });
  const myTodayRecord: AttendanceRecord | undefined = todayStatus?.record
    ? { ...todayStatus.record, isOnBreak: todayStatus.isOnBreak }
    : undefined;
  const shiftComplete = Boolean(myTodayRecord?.checkIn && myTodayRecord?.checkOut);

  const logColumns = useMemo<ColumnDef<AttendanceRecord>[]>(() => [
    {
      id: 'employeeName',
      header: 'Employee',
      accessorKey: 'employeeName',
      sortable: true,
      cell: ({ row }) => (
        <div className="flex items-center gap-3 min-w-[160px]">
          <Avatar employeeId={row.employeeId} hasPhoto={row.hasPhoto} name={row.employeeName} size="md" />
          <div className="min-w-0">
            <p className="font-bold text-sm text-foreground truncate">{row.employeeName || '—'}</p>
            <p className="text-[11px] text-muted-foreground">{row.employeeCode || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'departmentName',
      header: 'Department',
      accessorKey: 'departmentName',
      sortable: true,
      cell: ({ value }) => <span className="font-medium text-foreground">{value || '—'}</span>,
    },
    {
      id: 'date',
      header: 'Date',
      accessorKey: 'date',
      sortable: true,
      cell: ({ value }) => <span className="font-mono text-muted-foreground whitespace-nowrap">{formatDate(value)}</span>,
    },
    {
      id: 'checkIn',
      header: 'Check In',
      accessorKey: 'checkIn',
      sortable: true,
      cell: ({ value }) => <span className="font-mono text-foreground whitespace-nowrap">{formatClock(value)}</span>,
    },
    {
      id: 'checkOut',
      header: 'Check Out',
      accessorKey: 'checkOut',
      sortable: true,
      cell: ({ value }) => <span className="font-mono text-foreground whitespace-nowrap">{formatClock(value)}</span>,
    },
    {
      id: 'workHours',
      header: 'Work Hours',
      accessorKey: 'workHours',
      sortable: true,
      align: 'right',
      cell: ({ row }) => (
        <span className="font-bold text-foreground whitespace-nowrap">
          {row.checkOut ? `${formatHours(row.workHours)} h` : '—'}
          {row.overtimeHours > 0 && <span className="block text-[10px] font-semibold text-primary">+{formatHours(row.overtimeHours)} h OT</span>}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessorKey: 'status',
      sortable: true,
      cell: ({ row }) => (
        <span className="inline-flex flex-col items-start gap-0.5">
          {getStatusBadge(row.status)}
          {(row.lateMinutes ?? 0) > 0 && <span className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">{row.lateMinutes} min late</span>}
        </span>
      ),
    },
    {
      id: 'location',
      header: 'Location',
      accessorKey: 'location',
      sortable: true,
      defaultVisible: false,
      cell: ({ value }) => <span className="text-muted-foreground">{value || '—'}</span>,
    },
    {
      id: 'actions',
      header: 'Actions',
      sortable: false,
      hideable: false,
      align: 'right',
      cell: ({ row }) => {
        const isOwn = row.employeeId === currentUser?.employeeId;
        // Only one's own day, or anyone's for an attendance manager — the server files anyone else's as the caller's own.
        if (!(isOwn || canManage) || row.date > todayKey()) return null;
        return (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1 text-primary"
            aria-label={`Request a correction for ${row.employeeName} on ${formatDate(row.date)}`}
            onClick={() => setCorrectionTarget({
              date: row.date,
              employeeId: row.employeeId,
              employeeName: row.employeeName,
              hasPhoto: row.hasPhoto,
              checkIn: row.checkIn,
              checkOut: row.checkOut,
              onBehalf: !isOwn,
            })}
          >
            <PencilLine className="h-3.5 w-3.5" /> Correct
          </Button>
        );
      },
    },
  ], [canManage, currentUser?.employeeId]);

  const summaryCards = summary
    ? [
      { label: 'Present Today', value: summary.present, icon: <UserCheck className="h-5 w-5" />, tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10', valueTone: 'text-foreground' },
      { label: 'Late Arrivals', value: summary.late, icon: <Clock className="h-5 w-5" />, tone: 'text-amber-600 dark:text-amber-400 bg-amber-500/10', valueTone: 'text-amber-700 dark:text-amber-400' },
      { label: 'On Leave', value: summary.onLeave, icon: <Plane className="h-5 w-5" />, tone: 'text-purple-600 dark:text-purple-400 bg-purple-500/10', valueTone: 'text-purple-700 dark:text-purple-400' },
      summary.isWorkingDay === false
        ? { label: 'Not a Working Day', value: '—', icon: <Calendar className="h-5 w-5" />, tone: 'text-muted-foreground bg-muted', valueTone: 'text-muted-foreground' }
        : { label: 'Not Clocked In', value: summary.absent, icon: <UserX className="h-5 w-5" />, tone: 'text-rose-600 dark:text-rose-400 bg-rose-500/10', valueTone: 'text-rose-700 dark:text-rose-400' },
    ]
    : [];

  return (
    <div className="space-y-6">
      <DataLoadError show={departmentsFailed} what="Departments" onRetry={() => { void refetchDepartments(); }} />
      <Breadcrumbs items={[{ label: 'Attendance & Time Tracking' }]} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">
            Attendance & Daily Time Tracking
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Clock in and out, request corrections, claim overtime and review monthly attendance. Times are IST.
          </p>
        </div>
      </div>

      {/* Personal clock banner */}
      {canClock && (
        <Card className="bg-gradient-to-r from-primary/10 via-background to-primary/5 border-primary/20 shadow-2xs">
          <CardContent className="p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar employeeId={currentUser?.employeeId} hasPhoto={currentUser?.hasPhoto} name={currentUser?.name || ''} size="xl" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-extrabold text-lg text-foreground">{currentUser?.name}</h2>
                  {currentUser?.title && <Badge variant="outline">{currentUser.title}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Today: <strong className="text-foreground">{formatDate(today)}</strong> • Time:{' '}
                  <LiveClock className="text-primary font-mono font-bold" />
                  {settings?.general?.timezone && (
                    <span className="ml-2 font-mono text-[10px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                      {settings.general.timezone}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mt-2" aria-live="polite">
                  {myTodayRecord ? (
                    <>
                      {myTodayRecord.date !== today && (
                        <Badge variant="info" className="text-[10px]">Shift from {formatDate(myTodayRecord.date)}</Badge>
                      )}
                      <span>Check in: <strong className="text-emerald-700 dark:text-emerald-400">{formatClock(myTodayRecord.checkIn)}</strong></span>
                      <span aria-hidden="true">•</span>
                      <span>Check out: <strong className="text-rose-700 dark:text-rose-400">{myTodayRecord.checkOut ? formatClock(myTodayRecord.checkOut) : 'Not yet'}</strong></span>
                      {myTodayRecord.isOnBreak && (
                        <Badge variant="warning" className="gap-1 text-[10px]">
                          <Pause className="h-3 w-3" /> On break since {formatClock(myTodayRecord.breakStartTime)}
                        </Badge>
                      )}
                      {myTodayRecord.totalBreakMinutes ? (
                        <span className="font-mono text-amber-700 dark:text-amber-400 font-bold">Breaks: {myTodayRecord.totalBreakMinutes} min</span>
                      ) : null}
                      {shiftComplete && (
                        <span className="font-semibold text-foreground">Shift complete — {formatHours(myTodayRecord.workHours)} h</span>
                      )}
                    </>
                  ) : (
                    <span>You have not clocked in today.</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => clockMutation.mutate('checkIn')}
                isLoading={clockMutation.isPending && clockMutation.variables === 'checkIn'}
                disabled={!currentUser?.id || clockMutation.isPending || !!myTodayRecord?.checkIn}
                className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
              >
                <LogIn className="h-4 w-4" /> Clock In
              </Button>

              <Button
                onClick={() => breakMutation.mutate()}
                isLoading={breakMutation.isPending}
                disabled={!currentUser?.id || breakMutation.isPending || !myTodayRecord?.checkIn || !!myTodayRecord?.checkOut}
                variant={myTodayRecord?.isOnBreak ? 'primary' : 'outline'}
                aria-pressed={Boolean(myTodayRecord?.isOnBreak)}
                className={`gap-2 ${
                  myTodayRecord?.isOnBreak
                    ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                    : 'border-amber-500/50 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10'
                }`}
              >
                <Coffee className="h-4 w-4" /> {myTodayRecord?.isOnBreak ? 'End Break' : 'Take Break'}
              </Button>

              <Button
                onClick={() => clockMutation.mutate('checkOut')}
                isLoading={clockMutation.isPending && clockMutation.variables === 'checkOut'}
                disabled={!currentUser?.id || clockMutation.isPending || !myTodayRecord?.checkIn || !!myTodayRecord?.checkOut}
                variant="outline"
                className="gap-2 border-rose-500 text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 shadow-xs"
              >
                <LogOut className="h-4 w-4" /> Clock Out
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`} className="space-y-6">
        {activeTab === 'logs' && (
          <>
            {summaryCards.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {summaryCards.map((card) => (
                  <Card key={card.label}>
                    <CardContent className="p-4 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] text-muted-foreground uppercase font-bold">{card.label}</p>
                        <p className={`text-2xl font-black mt-1 ${card.valueTone}`}>{card.value}</p>
                      </div>
                      <div className={`p-2.5 rounded-xl shrink-0 ${card.tone}`} aria-hidden="true">{card.icon}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            {/* Filter toolbar */}
            <div className="p-4 border rounded-xl bg-card flex flex-col lg:flex-row lg:items-end gap-3 shadow-2xs">
              <div className="grid grid-cols-2 gap-3 w-full lg:w-auto">
                <Input label="From" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
                <Input
                  label="To"
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => setToDate(e.target.value)}
                  error={rangeInvalid ? 'Must be on or after the From date.' : undefined}
                />
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Select
                    aria-label="Status"
                    className="w-40"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    options={[
                      { value: 'All', label: 'All Statuses' },
                      { value: 'Present', label: 'Present' },
                      { value: 'Late', label: 'Late' },
                      { value: 'Half Day', label: 'Half Day' },
                      { value: 'Remote', label: 'Remote' },
                      { value: 'On Leave', label: 'On Leave' },
                      { value: 'Absent', label: 'Absent' },
                    ]}
                  />
                </div>
                {(canViewAll || canManage) && (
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
              </div>
              {canClock && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 lg:ml-auto"
                  onClick={() => setCorrectionTarget({ date: shiftDateKey(today, -1) })}
                >
                  <PencilLine className="h-4 w-4" /> Request a Correction
                </Button>
              )}
            </div>

            {logsFailed ? (
              <DataLoadError show what="Attendance records" onRetry={() => { void refetchLogs(); }} />
            ) : (
              <EnterpriseDataTable
                data={attendanceLogs}
                columns={logColumns}
                loading={isLoading}
                exportFileName="attendance_log"
                exportTitle={`Attendance ${formatDate(fromDate)} to ${formatDate(toDate)}`}
                searchPlaceholder="Search name, code or status…"
                searchFields={['employeeName', 'employeeCode', 'departmentName', 'status']}
                emptyState={{
                  title: 'No attendance in this range',
                  description: rangeInvalid
                    ? 'The To date is before the From date.'
                    : 'Nothing was recorded between these dates for the selected filters. Widen the date range or clear a filter.',
                }}
              />
            )}
          </>
        )}

        {activeTab === 'calendar' && (
          <AttendanceCalendarView
            currentUserId={currentUser?.employeeId ?? ''}
            canPickEmployee={canViewReports}
            onRequestCorrection={canClock ? setCorrectionTarget : undefined}
          />
        )}
        {activeTab === 'late' && <LateEntriesView onRequestCorrection={setCorrectionTarget} />}
        {activeTab === 'overtime' && <OvertimeTracker />}
        {activeTab === 'shifts' && <ShiftManagementView />}
        {activeTab === 'monthly' && <MonthlyReportView />}
        {activeTab === 'approvals' && <ManagerApprovalsView />}
      </div>

      <CorrectionRequestDialog target={correctionTarget} onClose={() => setCorrectionTarget(null)} />
    </div>
  );
};
