import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Plus,
  FileText,
  Search,
  Bell,
  Layers,
  ShieldCheck,
  Eye,
} from 'lucide-react';

import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { departmentService } from '../../services/department.service';
import { leaveService, type LeaveRequestInput } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { settingsService } from '../../services/settings.service';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { StateView, DataLoadError } from '../../components/common/StateView';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { leaveStatusBadge, backDatedBadge } from './leaveStatus';
import { Select } from '../../components/ui/Select';
import { Input } from '../../components/ui/Input';
import { Avatar } from '../../components/ui/Avatar';
import { Tabs } from '../../components/ui/Tabs';
import { ApplyLeaveDialog } from './ApplyLeaveDialog';
import { LeaveDetailModal } from './LeaveDetailModal';
import { LeaveCalendarView } from './LeaveCalendarView';
import { LeaveBalanceCards } from './LeaveBalanceCards';
import { OpeningBalanceDialog, BulkOpeningBalanceDialog } from './OpeningBalanceDialog';
import { LeaveNotificationsDrawer } from './LeaveNotificationsDrawer';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { formatDate } from '../../lib/utils';
import { formatDays } from '../../utils/attendanceFormat';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';

type TabId = 'requests' | 'approvals' | 'calendar' | 'balances';

/** Status values the request list can be filtered by (`?status=`). */
const LEAVE_STATUS_FILTERS = ['Pending', 'Manager Approved', 'Fully Approved', 'Rejected', 'Cancelled'];

export const LeaveManagementPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { currentUser, hasPermission } = useAuth();
  const { addToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canApproveOrg = hasPermission(PERMISSIONS.LEAVE_APPROVE);
  const canApproveDept = hasPermission(PERMISSIONS.LEAVE_APPROVE_DEPT);
  const isApprover = canApproveOrg || canApproveDept;

  const tabs = useMemo(() => {
    const list: { id: TabId; label: string; icon: React.ReactNode; badge?: number }[] = [
      { id: 'requests', label: isApprover ? 'Leave Applications' : 'My Leave', icon: <FileText className="h-4 w-4" /> },
    ];
    if (isApprover) list.push({ id: 'approvals', label: 'Approvals', icon: <ShieldCheck className="h-4 w-4" /> });
    list.push({ id: 'calendar', label: 'Leave Calendar', icon: <CalendarDays className="h-4 w-4" /> });
    list.push({ id: 'balances', label: 'Balances', icon: <Layers className="h-4 w-4" /> });
    return list;
  }, [isApprover]);

  const requestedTab = searchParams.get('tab') as TabId | null;
  const activeTab: TabId = tabs.some((t) => t.id === requestedTab) ? (requestedTab as TabId) : 'requests';
  const setActiveTab = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id === 'requests') next.delete('tab'); else next.set('tab', id);
    setSearchParams(next, { replace: true });
  };

  /*
   * The request filters live in the URL (?status=&type=&department=&search=),
   * like the tab, so a dashboard link can open the list already filtered and a
   * filtered view survives reload. Absent means All.
   */
  const statusFilter = LEAVE_STATUS_FILTERS.includes(searchParams.get('status') ?? '') ? (searchParams.get('status') as string) : 'All';
  const departmentFilter = searchParams.get('department') || 'All';
  const leaveTypeFilter = searchParams.get('type') || 'All';
  const searchQuery = searchParams.get('search') ?? '';
  const setFilter = (key: 'status' | 'department' | 'type' | 'search', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'All') next.delete(key); else next.set(key, value);
    setSearchParams(next, { replace: true });
  };
  const setStatusFilter = (v: string) => setFilter('status', v);
  const setDepartmentFilter = (v: string) => setFilter('department', v);
  const setLeaveTypeFilter = (v: string) => setFilter('type', v);
  const setSearchQuery = (v: string) => setFilter('search', v);
  const [balanceEmployeeId, setBalanceEmployeeId] = useState<string>('');
  const [isOpeningOpen, setIsOpeningOpen] = useState(false);
  const [isBulkOpeningOpen, setIsBulkOpeningOpen] = useState(false);

  const [isApplyDialogOpen, setIsApplyDialogOpen] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [isNotifDrawerOpen, setIsNotifDrawerOpen] = useState(false);

  const listenErrorToggle = useErrorModeVersion();

  const {
    data: leaveRequests = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.leave.requests({ listenErrorToggle }),
    queryFn: () => leaveService.getLeaveRequests(),
  });

  const { data: notifications = [] } = useQuery({
    queryKey: queryKeys.leave.notifications(),
    queryFn: () => leaveService.getLeaveNotifications(),
    enabled: !!currentUser?.id,
  });

  const { data: departmentOptions = [] } = useQuery({
    queryKey: queryKeys.departments.list(),
    queryFn: async () => {
      const departments = await departmentService.getDepartments();
      return departments.map((d) => ({ value: d.name, label: d.name }));
    },
    staleTime: 5 * 60_000,
    enabled: canApproveOrg,
  });

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
  });

  const { data: balanceEmployees = [] } = useEmployeeOptions({}, { enabled: isApprover && activeTab === 'balances' });

  const leaveTypes = settings?.leaveRules?.leaveTypes || [];
  const carryFromYear = settings?.leaveRules?.carryForwardFromYear ?? null;
  const typeName = (code: string, fallback?: string) =>
    fallback || leaveTypes.find((t) => t.code === code)?.name || code;

  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  const applyMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: (data: LeaveRequestInput) => leaveService.createLeaveRequest(data),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });
      addToast(
        created?.totalDays !== undefined
          ? `Leave request submitted (${formatDays(created.totalDays)}, ${formatDate(created.startDate)}${created.endDate !== created.startDate ? ` – ${formatDate(created.endDate)}` : ''})`
          : 'Leave request submitted',
        'success'
      );
    },
    onError: (err: Error) => {
      addToast(err.message || 'The leave request could not be submitted', 'error');
    },
  });

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leaveRequests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (departmentFilter !== 'All' && r.departmentName !== departmentFilter) return false;
      if (leaveTypeFilter !== 'All' && r.leaveType !== leaveTypeFilter) return false;
      if (!q) return true;
      return [r.employeeName, r.employeeCode, r.reason, r.leaveTypeName, r.leaveType]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [leaveRequests, statusFilter, departmentFilter, leaveTypeFilter, searchQuery]);

  /*
   * What this approver can act on: Pending requests at the manager stage, and
   * (for HR) requests a manager approved under a two-level policy. Never
   * their own — the server refuses self-approval.
   */
  const awaitingMe = useMemo(() => leaveRequests.filter((r) => {
    if (r.employeeId === currentUser?.employeeId) return false;
    // A department approver decides for their own reports, or for people with no assigned manager.
    if (r.status === 'Pending') return canApproveOrg || !r.employeeManagerId || r.employeeManagerId === currentUser?.employeeId;
    return r.status === 'Manager Approved' && canApproveOrg;
  }), [leaveRequests, currentUser?.employeeId, canApproveOrg]);

  const selectedRequest = leaveRequests.find((r) => r.id === selectedRequestId) ?? null;

  type TableRow = (typeof leaveRequests)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
    {
      id: 'employeeName',
      header: 'Employee',
      accessorKey: 'employeeName',
      sortable: true,
      cell: ({ row }) => (
        <div className="flex items-center gap-3 min-w-[160px]">
          <Avatar employeeId={row.employeeId} hasPhoto={row.hasPhoto} name={row.employeeName} size="md" />
          <div className="min-w-0">
            <p className="font-bold text-sm text-foreground truncate">{row.employeeName}</p>
            <p className="text-[11px] text-muted-foreground truncate">{row.departmentName || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'leaveType',
      header: 'Leave Type',
      accessorKey: 'leaveTypeName',
      sortable: true,
      cell: ({ row }) => (
        <div>
          <Badge variant="outline" className="font-bold whitespace-nowrap">{typeName(row.leaveType, row.leaveTypeName)}</Badge>
          {row.halfDay && row.halfDay !== 'None' && (
            <span className="block text-[10px] text-muted-foreground mt-0.5">{row.halfDay}</span>
          )}
        </div>
      ),
    },
    {
      id: 'dates',
      header: 'Dates',
      accessorKey: 'startDate',
      sortable: true,
      cell: ({ row }) => (
        <span className="text-foreground whitespace-nowrap">
          {formatDate(row.startDate)}{row.endDate !== row.startDate ? ` – ${formatDate(row.endDate)}` : ''}
        </span>
      ),
    },
    {
      id: 'totalDays',
      header: 'Days',
      accessorKey: 'totalDays',
      sortable: true,
      align: 'right',
      cell: ({ value }) => <span className="font-bold text-foreground whitespace-nowrap">{formatDays(value)}</span>,
    },
    {
      id: 'appliedDate',
      header: 'Applied',
      accessorKey: 'appliedDate',
      sortable: true,
      defaultVisible: false,
      cell: ({ value }) => <span className="text-muted-foreground whitespace-nowrap">{formatDate(value)}</span>,
    },
    {
      id: 'delegateEmployeeName',
      header: 'Handover To',
      accessorKey: 'delegateEmployeeName',
      sortable: true,
      cell: ({ value }) => <span className="text-muted-foreground">{value || '—'}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      accessorKey: 'status',
      sortable: true,
      cell: ({ row, value }) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          {leaveStatusBadge(value)}
          {backDatedBadge(row)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      sortable: false,
      hideable: false,
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setSelectedRequestId(row.id)}
          className="h-8 gap-1 text-primary hover:text-primary"
          aria-label={`Details of ${row.employeeName}'s leave from ${formatDate(row.startDate)}`}
        >
          <Eye className="h-3.5 w-3.5" /> Details
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Leave Management' }]} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Leave Management</h1>
          <p className="text-xs text-muted-foreground mt-1">
            Apply for leave, follow approvals, see who is away and check balances. Days are working days.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setIsNotifDrawerOpen(true)}
            className="relative px-2.5"
            aria-label={unreadNotifCount ? `Leave notifications, ${unreadNotifCount} unread` : 'Leave notifications'}
            title="Leave notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadNotifCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center" aria-hidden="true">
                {unreadNotifCount}
              </span>
            )}
          </Button>

          {hasPermission(PERMISSIONS.LEAVE_APPLY) && (
            <Button onClick={() => setIsApplyDialogOpen(true)} className="gap-1.5 shrink-0 text-xs">
              <Plus className="h-4 w-4" /> Apply for Leave
            </Button>
          )}
        </div>
      </div>

      <Tabs
        tabs={tabs.map((t) => (t.id === 'approvals' && awaitingMe.length ? { ...t, badge: awaitingMe.length } : t))}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'requests' && (
          <div className="space-y-4">
            <LeaveBalanceCards employeeId={currentUser?.employeeId || undefined} compact />

            <div className="p-4 border rounded-xl bg-card flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs">
              <div className="w-full md:w-72">
                <Input
                  aria-label="Search leave requests"
                  icon={<Search className="h-4 w-4" />}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search employee, type or reason..."
                />
              </div>

              <div className={`grid gap-2 w-full md:w-auto ${canApproveOrg ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-[repeat(3,10rem)]" : "grid-cols-2 md:grid-cols-[repeat(2,10rem)]"}`}>
                <Select
                  aria-label="Status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="text-xs"
                  options={[
                    { value: 'All', label: 'All Statuses' },
                    { value: 'Pending', label: 'Pending' },
                    { value: 'Manager Approved', label: 'Awaiting HR' },
                    { value: 'Fully Approved', label: 'Approved' },
                    { value: 'Rejected', label: 'Rejected' },
                    { value: 'Cancelled', label: 'Withdrawn' },
                  ]}
                />
                {canApproveOrg && (
                  <Select
                    aria-label="Department"
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className="text-xs"
                    options={[{ value: 'All', label: 'All Departments' }, ...departmentOptions]}
                  />
                )}
                <Select
                  aria-label="Leave type"
                  value={leaveTypeFilter}
                  onChange={(e) => setLeaveTypeFilter(e.target.value)}
                  className="text-xs"
                  options={[{ value: 'All', label: 'All Types' }, ...leaveTypes.map((lt) => ({ value: lt.code, label: lt.name }))]}
                />
              </div>
            </div>

            {isError ? (
              <DataLoadError show what="Leave requests" onRetry={() => { void refetch(); }} />
            ) : (
              <EnterpriseDataTable
                data={filteredRequests}
                columns={tableColumns}
                loading={isLoading}
                searchable={false}
                exportFileName="leave_requests"
                exportTitle="Leave Register"
                emptyState={{
                  title: leaveRequests.length ? 'No requests match these filters' : 'No leave requests yet',
                  description: leaveRequests.length
                    ? 'Clear a filter or the search to see more.'
                    : 'Requests you apply for appear here with their approval status.',
                  ...(leaveRequests.length === 0 && hasPermission(PERMISSIONS.LEAVE_APPLY)
                    ? { actionLabel: 'Apply for Leave', onAction: () => setIsApplyDialogOpen(true) }
                    : {}),
                }}
              />
            )}
          </div>
        )}

        {activeTab === 'approvals' && (
          <div className="space-y-4">
            <div className="p-4 border rounded-xl bg-card space-y-1">
              <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" /> Waiting for your decision
              </h2>
              <p className="text-xs text-muted-foreground">
                {canApproveOrg
                  ? 'Requests across the organisation that need a decision. Your own requests are decided by someone else.'
                  : 'Requests from people who report to you (or, without an assigned manager, your department).'}
              </p>
            </div>

            <StateView
              isLoading={isLoading}
              isError={isError}
              errorMessage={error instanceof Error ? error.message : undefined}
              isEmpty={awaitingMe.length === 0}
              emptyTitle="Nothing waiting"
              emptyMessage="There are no leave requests waiting for your decision."
              onRetry={() => refetch()}
              skeletonType="cards"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {awaitingMe.map((req) => (
                  <div key={req.id} className="p-4 border rounded-xl bg-card space-y-3 shadow-2xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar employeeId={req.employeeId} hasPhoto={req.hasPhoto} name={req.employeeName} size="md" />
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm text-foreground truncate">{req.employeeName}</h3>
                          <p className="text-[11px] text-muted-foreground truncate">{req.departmentName || '—'} • {req.employeeCode || '—'}</p>
                        </div>
                      </div>
                      {leaveStatusBadge(req.status)}
                    </div>

                    <dl className="p-2.5 rounded-lg bg-muted/40 grid grid-cols-3 gap-2 text-center text-xs">
                      <div>
                        <dt className="text-[10px] text-muted-foreground uppercase font-bold">Type</dt>
                        <dd className="font-bold text-foreground">{typeName(req.leaveType, req.leaveTypeName)}</dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-muted-foreground uppercase font-bold">Duration</dt>
                        <dd className="font-bold text-foreground">{formatDays(req.totalDays)}</dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-muted-foreground uppercase font-bold">From</dt>
                        <dd className="font-bold text-foreground text-[11px]">{formatDate(req.startDate)}</dd>
                      </div>
                    </dl>

                    {req.backDated && (
                      <p className="flex items-start gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                        {backDatedBadge(req)}
                        <span>{req.noticeRule ? `${req.noticeRule}.` : 'No advance notice applies to this type.'}</span>
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground line-clamp-2 break-words">{req.reason}</p>

                    <div className="flex items-center justify-between pt-2 border-t">
                      <span className="text-[11px] text-muted-foreground">Applied {formatDate(req.appliedDate)}</span>
                      <Button size="sm" onClick={() => setSelectedRequestId(req.id)} className="gap-1 text-xs">
                        <ShieldCheck className="h-3.5 w-3.5" /> Review
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </StateView>
          </div>
        )}

        {activeTab === 'calendar' && <LeaveCalendarView />}

        {activeTab === 'balances' && (
          <div className="space-y-4">
            {isApprover && (
              <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row sm:items-center gap-3">
                <label htmlFor="balance-employee" className="text-xs font-bold text-foreground">Balances for</label>
                <Select
                  id="balance-employee"
                  className="w-full sm:w-72"
                  value={balanceEmployeeId}
                  onChange={(e) => setBalanceEmployeeId(e.target.value)}
                  options={[
                    { value: '', label: 'Me' },
                    ...balanceEmployees
                      .filter((e) => e.id !== currentUser?.employeeId)
                      .map((e) => ({ value: e.id, label: e.employeeCode ? `${e.name} (${e.employeeCode})` : e.name })),
                  ]}
                />
                {canApproveOrg && (
                  <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    {carryFromYear == null ? (
                      <span className="text-[11px] text-muted-foreground" data-testid="carry-not-set-up">
                        Carry-forward: not set up. Set the start year in Settings › Leave Rules.
                      </span>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!balanceEmployeeId}
                          title={balanceEmployeeId ? undefined : 'Choose an employee first'}
                          onClick={() => setIsOpeningOpen(true)}
                        >
                          Record opening carry-forward
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setIsBulkOpeningOpen(true)}>
                          Upload CSV
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            <LeaveBalanceCards employeeId={balanceEmployeeId || currentUser?.employeeId || undefined} showYearPicker />
          </div>
        )}
      </div>

      <ApplyLeaveDialog
        isOpen={isApplyDialogOpen}
        onClose={() => setIsApplyDialogOpen(false)}
        onSubmit={async (data) => { await applyMutation.mutateAsync(data); }}
        isLoading={applyMutation.isPending}
      />

      {canApproveOrg && balanceEmployeeId && (
        <OpeningBalanceDialog isOpen={isOpeningOpen} onClose={() => setIsOpeningOpen(false)} employeeId={balanceEmployeeId} />
      )}
      {canApproveOrg && carryFromYear != null && (
        <BulkOpeningBalanceDialog isOpen={isBulkOpeningOpen} onClose={() => setIsBulkOpeningOpen(false)} year={carryFromYear} />
      )}

      <LeaveDetailModal
        key={selectedRequestId ?? "none"}
        request={selectedRequest}
        isOpen={Boolean(selectedRequest)}
        onClose={() => setSelectedRequestId(null)}
      />

      <LeaveNotificationsDrawer
        isOpen={isNotifDrawerOpen}
        onClose={() => setIsNotifDrawerOpen(false)}
        onOpenRequest={(id) => {
          setIsNotifDrawerOpen(false);
          if (leaveRequests.some((r) => r.id === id)) setSelectedRequestId(id);
        }}
      />
    </div>
  );
};
