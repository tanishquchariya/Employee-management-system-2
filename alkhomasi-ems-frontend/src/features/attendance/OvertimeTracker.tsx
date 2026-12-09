import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  PlusCircle,
  CheckCircle2,
  XCircle,
  Clock4,
  Calendar,
  Filter,
} from 'lucide-react';

import { todayKey } from '../../config/locale';
import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { OvertimeRequest } from '../../types/attendance';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { EnterpriseDataTable, ColumnDef, BulkAction } from '../../components/ui/EnterpriseDataTable';
import { DataLoadError } from '../../components/common/StateView';
import { DecisionDialog } from './DecisionDialog';
import { formatHours, sumHours } from '../../utils/attendanceFormat';

type Decision = { request: OvertimeRequest; status: 'Approved' | 'Rejected' };

export const OvertimeTracker: React.FC = () => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const { currentUser, hasPermission } = useAuth();
  const canDecide = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);
  const canClaim = hasPermission(PERMISSIONS.ATTENDANCE_CLOCK);

  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [isApplyModalOpen, setIsApplyModalOpen] = useState<boolean>(false);
  const [decision, setDecision] = useState<Decision | null>(null);

  const [otDate, setOtDate] = useState<string>(todayKey());
  const [otHours, setOtHours] = useState<string>('');
  const [otReason, setOtReason] = useState<string>('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const {
    data: overtimeRequests = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: queryKeys.attendance.overtimeRequests(statusFilter),
    queryFn: () => attendanceService.getOvertimeRequests(statusFilter),
  });

  const submitMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: () => attendanceService.submitOvertimeRequest({ date: otDate, hours: Number(otHours), reason: otReason.trim() }),
    onSuccess: (created) => {
      addToast(`Overtime claim for ${formatDate(created.date)} (${formatHours(created.hours)} h) sent for approval`, 'success');
      setIsApplyModalOpen(false);
      setOtReason('');
      setOtHours('');
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    },
    onError: (err: Error & { fieldErrors?: Record<string, string> }) => {
      if (err.fieldErrors) setFormErrors(err.fieldErrors);
      addToast(err.message || 'The overtime claim could not be submitted', 'error');
    },
  });

  const decisionMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: ({ id, status, comment }: { id: string; status: 'Approved' | 'Rejected'; comment?: string }) =>
      attendanceService.decideOvertime(id, status, comment),
    onSuccess: (updated, vars) => {
      addToast(`${updated.employeeName}'s overtime for ${formatDate(updated.date)} ${vars.status.toLowerCase()}`, 'success');
      setDecision(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    },
    onError: (err: Error) => addToast(err.message || 'The decision could not be recorded', 'error'),
  });

  const handleApplyOvertime = () => {
    const next: Record<string, string> = {};
    const hours = Number(otHours);
    if (!otDate) next.date = 'Choose the day the overtime was worked.';
    if (!otHours || !Number.isFinite(hours)) next.hours = 'Enter the overtime hours.';
    else if (hours < 0.5) next.hours = 'At least half an hour.';
    else if (hours > 12) next.hours = 'A single claim cannot exceed 12 hours.';
    if (otReason.trim().length < 5) next.reason = 'Explain the work in at least 5 characters.';
    setFormErrors(next);
    if (Object.keys(next).length === 0) submitMutation.mutate();
  };

  const isOwn = (r: OvertimeRequest) => r.employeeId === currentUser?.employeeId;

  const approvedHours = sumHours(overtimeRequests.filter((r) => r.status === 'Approved').map((r) => r.hours));
  const pending = overtimeRequests.filter((r) => r.status === 'Pending');
  const pendingHours = sumHours(pending.map((r) => r.hours));

  const columns = useMemo<ColumnDef<OvertimeRequest>[]>(() => [
    {
      id: 'employee',
      header: 'Employee',
      accessorKey: 'employeeName',
      sortable: true,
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
      sortable: true,
      filterable: true,
      cell: ({ value }) => <span>{value || '—'}</span>,
    },
    {
      id: 'date',
      header: 'OT Date',
      accessorKey: 'date',
      sortable: true,
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 font-medium text-foreground whitespace-nowrap">
          <Calendar className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          {formatDate(row.date)}
        </div>
      ),
    },
    {
      id: 'hours',
      header: 'Hours',
      accessorKey: 'hours',
      sortable: true,
      align: 'right',
      cell: ({ row }) => <span className="font-black text-primary text-sm whitespace-nowrap">{formatHours(row.hours)} h</span>,
    },
    {
      id: 'rate',
      header: 'Rate',
      accessorKey: 'rateMultiplier',
      sortable: true,
      cell: ({ row }) => (
        typeof row.rateMultiplier === 'number'
          ? <Badge variant="outline" className="bg-card font-mono" title="Overtime pay multiplier recorded on the claim">{row.rateMultiplier}×</Badge>
          : <span className="text-muted-foreground">—</span>
      ),
    },
    {
      id: 'reason',
      header: 'Reason',
      accessorKey: 'reason',
      cell: ({ row }) => (
        <p className="text-muted-foreground max-w-xs truncate text-xs" title={row.reason}>{row.reason}</p>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessorKey: 'status',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: [
        { label: 'Approved', value: 'Approved' },
        { label: 'Pending', value: 'Pending' },
        { label: 'Rejected', value: 'Rejected' },
      ],
      cell: ({ row }) => (
        row.status === 'Approved' ? <Badge variant="success">Approved</Badge>
          : row.status === 'Pending' ? <Badge variant="warning">Pending</Badge>
            : <Badge variant="destructive">Rejected</Badge>
      ),
    },
    {
      id: 'actions',
      header: 'Decision',
      sortable: false,
      hideable: false,
      align: 'right',
      cell: ({ row }) => {
        if (row.status !== 'Pending') {
          return <span className="text-[11px] text-muted-foreground">{row.approverName ? `By ${row.approverName}` : '—'}</span>;
        }
        if (!canDecide) return <span className="text-[11px] text-muted-foreground">Awaiting an attendance manager</span>;
        if (isOwn(row)) return <span className="text-[11px] text-muted-foreground">Your own claim — another manager decides</span>;
        return (
          <div className="flex items-center justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDecision({ request: row, status: 'Approved' })}
              className="h-8 px-2.5 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 gap-1"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDecision({ request: row, status: 'Rejected' })}
              className="h-8 px-2.5 text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 gap-1"
            >
              <XCircle className="h-3.5 w-3.5" /> Reject
            </Button>
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [canDecide, currentUser?.employeeId]);

  /** Approves the selected pending claims one by one and reports what happened. */
  const bulkApprove = async (rows: OvertimeRequest[]) => {
    const eligible = rows.filter((r) => r.status === 'Pending' && !isOwn(r));
    if (eligible.length === 0) {
      addToast('None of the selected claims can be approved by you (only others’ pending claims).', 'warning');
      return;
    }
    let ok = 0;
    const failed: string[] = [];
    for (const r of eligible) {
      try {
        await attendanceService.decideOvertime(r.id, 'Approved');
        ok += 1;
      } catch (err) {
        failed.push(`${r.employeeName}: ${(err as Error).message}`);
      }
    }
    queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    addToast(
      failed.length ? `${ok} approved, ${failed.length} not: ${failed.join('; ')}` : `${ok} overtime claim(s) approved`,
      failed.length ? 'warning' : 'success'
    );
  };

  const bulkActions: BulkAction<OvertimeRequest>[] = canDecide
    ? [{
      id: 'bulk-approve',
      label: 'Approve Selected',
      icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
      onClick: (selectedRows) => { void bulkApprove(selectedRows); },
    }]
    : [];

  const decisionSubject = decision
    ? `${decision.request.employeeName}'s overtime claim for ${formatDate(decision.request.date)} (${formatHours(decision.request.hours)} h)`
    : null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-primary font-bold uppercase">Approved Hours</p>
              <p className="text-2xl font-black text-primary mt-1">{isLoading ? '—' : <>{formatHours(approvedHours)} <span className="text-sm font-normal">h</span></>}</p>
            </div>
            <div className="p-2.5 bg-primary/20 text-primary rounded-xl" aria-hidden="true"><Clock className="h-5 w-5" /></div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-amber-800 dark:text-amber-400 font-bold uppercase">Pending Approval</p>
              <p className="text-2xl font-black text-amber-800 dark:text-amber-400 mt-1">
                {isLoading ? '—' : <>{pending.length} <span className="text-sm font-normal">({formatHours(pendingHours)} h)</span></>}
              </p>
            </div>
            <div className="p-2.5 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-xl" aria-hidden="true"><Clock4 className="h-5 w-5" /></div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-bold uppercase">Claims Listed</p>
              <p className="text-2xl font-black text-foreground mt-1">{isLoading ? '—' : overtimeRequests.length}</p>
            </div>
            <div className="p-2.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-xl" aria-hidden="true"><CheckCircle2 className="h-5 w-5" /></div>
          </CardContent>
        </Card>
      </div>

      <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row items-center justify-between gap-4 shadow-2xs">
        <div className="flex items-center gap-3">
          <Filter className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Select
            aria-label="Status"
            className="w-44"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: 'All', label: 'All Statuses' },
              { value: 'Pending', label: 'Pending' },
              { value: 'Approved', label: 'Approved' },
              { value: 'Rejected', label: 'Rejected' },
            ]}
          />
        </div>

        {canClaim && (
          <Button onClick={() => { setFormErrors({}); setIsApplyModalOpen(true); }} className="gap-2">
            <PlusCircle className="h-4 w-4" /> Claim Overtime
          </Button>
        )}
      </div>

      {isError ? (
        <DataLoadError show what="Overtime claims" onRetry={() => { void refetch(); }} />
      ) : (
        <EnterpriseDataTable
          data={overtimeRequests}
          columns={columns}
          loading={isLoading}
          selectable={canDecide}
          bulkActions={bulkActions}
          title={canDecide ? 'Overtime Claims' : 'Overtime Claims You Can See'}
          description={canDecide ? 'Review and decide extra hours claimed by employees' : 'Claims are decided by an attendance manager'}
          searchPlaceholder="Search by employee, department or reason..."
          exportFileName="overtime_records"
          exportTitle="Overtime Claims Report"
          emptyState={{
            title: 'No overtime claims',
            description: statusFilter === 'All' ? 'No overtime has been claimed yet.' : `No ${statusFilter.toLowerCase()} claims.`,
            ...(canClaim ? { actionLabel: 'Claim Overtime', onAction: () => setIsApplyModalOpen(true) } : {}),
          }}
        />
      )}

      {isApplyModalOpen && (
        <Dialog
          isOpen={isApplyModalOpen}
          onClose={() => setIsApplyModalOpen(false)}
          title="Claim Overtime"
          description="Claims go to an attendance manager for approval before payroll uses them."
          footer={
            <>
              <Button variant="ghost" onClick={() => setIsApplyModalOpen(false)}>Cancel</Button>
              <Button onClick={handleApplyOvertime} isLoading={submitMutation.isPending} disabled={submitMutation.isPending}>
                Submit Claim
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                id="ot-date"
                label="Date worked"
                type="date"
                value={otDate}
                onChange={(e) => setOtDate(e.target.value)}
                error={formErrors.date}
              />
              <Input
                id="ot-hours"
                label="Overtime hours"
                type="number"
                inputMode="decimal"
                step="0.5"
                min="0.5"
                max="12"
                placeholder="e.g. 1.5"
                value={otHours}
                onChange={(e) => setOtHours(e.target.value)}
                error={formErrors.hours}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ot-reason" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">Work done</label>
              <textarea
                id="ot-reason"
                value={otReason}
                onChange={(e) => setOtReason(e.target.value)}
                maxLength={500}
                aria-invalid={Boolean(formErrors.reason)}
                aria-describedby={formErrors.reason ? 'ot-reason-error' : undefined}
                placeholder="Project, release or deliverable that needed the extra hours"
                rows={3}
                className="w-full p-2.5 rounded-md border border-input bg-background text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {formErrors.reason && <p id="ot-reason-error" className="text-xs text-destructive font-medium">{formErrors.reason}</p>}
            </div>
          </div>
        </Dialog>
      )}

      <DecisionDialog
        subject={decisionSubject}
        decision={decision?.status ?? 'Approved'}
        effect={decision?.status === 'Approved' ? 'Approved hours are paid in the payroll cycle of the overtime date.' : undefined}
        isLoading={decisionMutation.isPending}
        onClose={() => setDecision(null)}
        onConfirm={(comment) => decision && decisionMutation.mutate({ id: decision.request.id, status: decision.status, comment })}
      />
    </div>
  );
};
