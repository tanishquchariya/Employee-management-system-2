import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  XCircle,
  Clock,
  FileCheck2,
  Calendar,
  Info,
} from 'lucide-react';

import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { AttendanceCorrectionRequest, OvertimeRequest } from '../../types/attendance';
import { Card, CardContent, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { Tabs } from '../../components/ui/Tabs';
import { StateView } from '../../components/common/StateView';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { DecisionDialog } from './DecisionDialog';
import { formatClock, formatHours } from '../../utils/attendanceFormat';

type Pending =
  | { kind: 'overtime'; request: OvertimeRequest; status: 'Approved' | 'Rejected' }
  | { kind: 'correction'; request: AttendanceCorrectionRequest; status: 'Approved' | 'Rejected' };

const statusBadge = (status: string) =>
  status === 'Approved' ? <Badge variant="success">Approved</Badge>
    : status === 'Rejected' ? <Badge variant="destructive">Rejected</Badge>
      : <Badge variant="warning">Pending</Badge>;

/**
 * Overtime and correction requests.
 *
 * Deciding needs `attendance.manage` (HR), and never on one's own request — the
 * server refuses both. A department-scoped viewer sees their team's pending
 * requests read-only; anyone else sees their own corrections and how they
 * were decided.
 */
export const ManagerApprovalsView: React.FC = () => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const { currentUser, hasPermission } = useAuth();
  const canDecide = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);
  const isTeamViewer = !canDecide && hasPermission(PERMISSIONS.ATTENDANCE_VIEW_DEPT);
  const selfOnly = !canDecide && !isTeamViewer;

  const [activeTab, setActiveTab] = useState<'overtime' | 'corrections'>(selfOnly ? 'corrections' : 'overtime');
  const [decision, setDecision] = useState<Pending | null>(null);

  const listStatus = selfOnly ? 'All' : 'Pending';

  const overtime = useQuery({
    queryKey: [...queryKeys.attendance.otApprovals(), listStatus],
    queryFn: () => attendanceService.getOvertimeRequests(listStatus),
  });
  const corrections = useQuery({
    queryKey: [...queryKeys.attendance.corrections(), listStatus],
    queryFn: () => attendanceService.getCorrectionRequests(listStatus),
  });

  const decisionMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: async ({ pending, comment }: { pending: Pending; comment: string }) =>
      pending.kind === 'overtime'
        ? attendanceService.decideOvertime(pending.request.id, pending.status, comment)
        : attendanceService.decideCorrection(pending.request.id, pending.status, comment),
    onSuccess: (_, { pending }) => {
      const what = pending.kind === 'overtime' ? 'Overtime claim' : 'Correction';
      addToast(
        `${what} for ${pending.request.employeeName} on ${formatDate(pending.request.date)} ${pending.status.toLowerCase()}`
          + (pending.kind === 'correction' && pending.status === 'Approved' ? ' — the attendance record was updated' : ''),
        'success'
      );
      setDecision(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    },
    onError: (err: Error) => addToast(err.message || 'The decision could not be recorded', 'error'),
  });

  const isOwn = (employeeId: string) => employeeId === currentUser?.employeeId;
  const overtimeRows = overtime.data ?? [];
  const correctionRows = corrections.data ?? [];

  const decisionButtons = (onApprove: () => void, onReject: () => void, employeeId: string, approveLabel: string) => {
    if (!canDecide) return <span className="text-[11px] text-muted-foreground">Decided by an attendance manager (HR)</span>;
    if (isOwn(employeeId)) return <span className="text-[11px] text-muted-foreground">Your own request — another manager decides</span>;
    return (
      <>
        <Button size="sm" variant="outline" onClick={onReject} className="text-rose-700 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10 gap-1">
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
        <Button size="sm" onClick={onApprove} className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1">
          <CheckCircle2 className="h-3.5 w-3.5" /> {approveLabel}
        </Button>
      </>
    );
  };

  const subject = decision
    ? decision.kind === 'overtime'
      ? `${decision.request.employeeName}'s overtime claim for ${formatDate(decision.request.date)} (${formatHours(decision.request.hours)} h)`
      : `${decision.request.employeeName}'s correction for ${formatDate(decision.request.date)}: ${formatClock(decision.request.requestedCheckIn)} – ${formatClock(decision.request.requestedCheckOut)}`
    : null;

  return (
    <div className="space-y-6">
      {!canDecide && (
        <div className="p-3 rounded-lg border bg-muted/30 text-xs text-muted-foreground flex items-start gap-2">
          <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          {isTeamViewer
            ? 'Your team’s pending requests. Overtime claims and corrections are decided by HR (attendance managers).'
            : 'Your correction requests and their outcome. Request a correction from My Time Logs or the calendar.'}
        </div>
      )}

      <Tabs
        tabs={[
          ...(selfOnly ? [] : [{ id: 'overtime', label: 'Overtime', icon: <Clock className="h-4 w-4" />, badge: overtimeRows.length || undefined }]),
          { id: 'corrections', label: 'Attendance Corrections', icon: <FileCheck2 className="h-4 w-4" />, badge: (selfOnly ? undefined : correctionRows.length) || undefined },
        ]}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as 'overtime' | 'corrections')}
      />

      {activeTab === 'overtime' && !selfOnly && (
        <StateView
          isLoading={overtime.isLoading}
          isError={overtime.isError}
          isEmpty={overtimeRows.length === 0}
          emptyTitle="No pending overtime"
          emptyMessage="There are no overtime claims waiting for a decision."
          onRetry={() => overtime.refetch()}
          skeletonType="cards"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {overtimeRows.map((ot) => (
              <Card key={ot.id} className="border-amber-500/30 bg-card shadow-2xs">
                <CardHeader className="p-4 border-b flex flex-row items-center justify-between gap-3 space-y-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar employeeId={ot.employeeId} hasPhoto={ot.hasPhoto} name={ot.employeeName} size="md" />
                    <div className="min-w-0">
                      <h4 className="font-extrabold text-sm text-foreground truncate">{ot.employeeName}</h4>
                      <p className="text-[11px] text-muted-foreground truncate">{ot.departmentName || '—'} • {ot.employeeCode || '—'}</p>
                    </div>
                  </div>
                  {statusBadge(ot.status)}
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-muted/40">
                    <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {formatDate(ot.date)}
                    </span>
                    <span className="font-black text-primary font-mono text-sm">{formatHours(ot.hours)} h overtime</span>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-muted-foreground">Reason</p>
                    <p className="text-xs text-foreground mt-1 bg-background p-2.5 border rounded-md whitespace-pre-wrap break-words">{ot.reason}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
                    {decisionButtons(
                      () => setDecision({ kind: 'overtime', request: ot, status: 'Approved' }),
                      () => setDecision({ kind: 'overtime', request: ot, status: 'Rejected' }),
                      ot.employeeId,
                      'Approve',
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </StateView>
      )}

      {activeTab === 'corrections' && (
        <StateView
          isLoading={corrections.isLoading}
          isError={corrections.isError}
          isEmpty={correctionRows.length === 0}
          emptyTitle={selfOnly ? 'No correction requests' : 'No pending corrections'}
          emptyMessage={selfOnly ? 'You have not asked for any attendance corrections.' : 'There are no correction requests waiting for a decision.'}
          onRetry={() => corrections.refetch()}
          skeletonType="cards"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {correctionRows.map((corr) => (
              <Card key={corr.id} className="border-primary/30 bg-card shadow-2xs">
                <CardHeader className="p-4 border-b flex flex-row items-center justify-between gap-3 space-y-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar employeeId={corr.employeeId} hasPhoto={corr.hasPhoto} name={corr.employeeName} size="md" />
                    <div className="min-w-0">
                      <h4 className="font-extrabold text-sm text-foreground truncate">{corr.employeeName}</h4>
                      <p className="text-[11px] text-muted-foreground truncate">{corr.departmentName || '—'} • {corr.employeeCode || '—'}</p>
                    </div>
                  </div>
                  {statusBadge(corr.status)}
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  <div className="grid grid-cols-2 gap-2 text-xs p-2.5 rounded-lg bg-muted/40">
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Day</span>
                      <strong className="text-foreground">{formatDate(corr.date)}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Requested times</span>
                      <strong className="text-emerald-700 dark:text-emerald-400 font-mono">{formatClock(corr.requestedCheckIn)} – {formatClock(corr.requestedCheckOut)}</strong>
                    </div>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-muted-foreground">Reason</p>
                    <p className="text-xs text-foreground mt-1 bg-background p-2.5 border rounded-md whitespace-pre-wrap break-words">{corr.reason}</p>
                  </div>
                  {corr.status !== 'Pending' && (
                    <p className="text-[11px] text-muted-foreground">
                      {corr.status} by {corr.approverName || '—'}{corr.comment ? `: “${corr.comment}”` : ''}
                    </p>
                  )}
                  {corr.status === 'Pending' && !selfOnly && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
                      {decisionButtons(
                        () => setDecision({ kind: 'correction', request: corr, status: 'Approved' }),
                        () => setDecision({ kind: 'correction', request: corr, status: 'Rejected' }),
                        corr.employeeId,
                        'Approve Correction',
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </StateView>
      )}

      <DecisionDialog
        subject={subject}
        decision={decision?.status ?? 'Approved'}
        effect={decision?.kind === 'correction' && decision.status === 'Approved'
          ? 'The attendance record for that day is set to these times and its status, lateness and hours are recalculated.'
          : undefined}
        isLoading={decisionMutation.isPending}
        onClose={() => setDecision(null)}
        onConfirm={(comment) => decision && decisionMutation.mutate({ pending: decision, comment })}
      />
    </div>
  );
};
