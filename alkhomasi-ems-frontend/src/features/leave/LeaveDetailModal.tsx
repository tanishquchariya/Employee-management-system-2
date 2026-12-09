import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  MessageSquare,
  Paperclip,
  UserCheck,
  AlertCircle,
  Send,
  Ban,
  ShieldCheck,
  Phone,
  AlertTriangle,
} from 'lucide-react';

import { LeaveApprovalStep, LeaveRequest } from '../../types/leave';
import { leaveService, LeaveService } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { Dialog } from '../../components/ui/Dialog';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { formatDate } from '../../lib/utils';
import { APP_LOCALE, APP_TIME_ZONE, todayKey } from '../../config/locale';
import { formatDays } from '../../utils/attendanceFormat';
import { leaveStatusBadge, backDatedBadge, yearSplitText } from './leaveStatus';

interface LeaveDetailModalProps {
  request: LeaveRequest | null;
  isOpen: boolean;
  onClose: () => void;
}

/** An ISO timestamp as an IST date and time; anything else is shown as given. */
function formatInstant(value?: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(APP_LOCALE, {
    timeZone: APP_TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

type StepState = LeaveApprovalStep['status'] | 'Not Recorded';

const stepTone = (status: StepState) =>
  status === 'Approved' ? 'bg-emerald-500/10 border-emerald-500/30'
    : status === 'Rejected' ? 'bg-destructive/10 border-destructive/30'
      : status === 'Pending' ? 'bg-amber-500/10 border-amber-500/30'
        : 'bg-muted/30 border-border';

const stepBadge = (status: StepState) =>
  status === 'Approved' ? <Badge variant="success">Approved</Badge>
    : status === 'Rejected' ? <Badge variant="destructive">Rejected</Badge>
      : status === 'Not Required' ? <Badge variant="outline">Not required</Badge>
        : status === 'Not Recorded' ? <Badge variant="outline">Not recorded</Badge>
          : <Badge variant="warning">Waiting</Badge>;

export const LeaveDetailModal: React.FC<LeaveDetailModalProps> = ({
  request,
  isOpen,
  onClose,
}) => {
  const queryClient = useQueryClient();
  const { currentUser, hasPermission } = useAuth();
  const { addToast } = useToast();

  const [commentText, setCommentText] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  // Form state resets per request because the parent keys this component by request id.

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
  };

  const decideMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: ({ action, note }: { action: 'Approve' | 'Reject'; note?: string }) => leaveService.decide(request!, action, note),
    onSuccess: (updated, { action }) => {
      invalidate();
      addToast(
        action === 'Approve'
          ? `${updated.employeeName}'s leave ${updated.status === 'Fully Approved' ? 'approved' : 'approved at the manager stage — now with HR'}`
          : `${updated.employeeName}'s leave rejected`,
        action === 'Approve' ? 'success' : 'warning'
      );
      onClose();
    },
    onError: (err: Error) => addToast(err.message || 'The decision could not be recorded', 'error'),
  });

  const cancelMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: () => leaveService.cancelLeaveRequest(request!.id),
    onSuccess: () => {
      invalidate();
      addToast('Leave request withdrawn; any days held for it are back in the balance', 'info');
      setConfirmCancel(false);
      onClose();
    },
    onError: (err: Error) => {
      setConfirmCancel(false);
      addToast(err.message || 'The request could not be withdrawn', 'error');
    },
  });

  const commentMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: () => leaveService.addLeaveComment(request!.id, commentText),
    onSuccess: () => {
      setCommentText('');
      queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });
      addToast('Comment posted', 'success');
    },
    onError: (err: Error) => addToast(err.message || 'The comment could not be posted', 'error'),
  });

  if (!request) return null;

  const today = todayKey();
  const isOwnRequest = request.employeeId === currentUser?.employeeId;
  const canApproveOrg = hasPermission(PERMISSIONS.LEAVE_APPROVE);
  const canApproveDept = hasPermission(PERMISSIONS.LEAVE_APPROVE_DEPT);
  const stage = LeaveService.stageFor(request);
  // The server is the authority (assigned manager, department, two-person rule); this only hides what it would refuse outright.
  const canDecide = !isOwnRequest && (
    (request.status === 'Pending' && (canApproveOrg || (canApproveDept && (!request.employeeManagerId || request.employeeManagerId === currentUser?.employeeId))))
    || (request.status === 'Manager Approved' && canApproveOrg)
  );
  // Mirrors the server: anything not finalised, or approved leave that has not started yet.
  const canCancel = (isOwnRequest || canApproveOrg)
    && (['Pending', 'Manager Approved'].includes(request.status)
      || (request.status === 'Fully Approved' && request.startDate > today));

  const typeLabel = request.leaveTypeName || request.leaveType;
  const finalised = ['Fully Approved', 'Rejected', 'Cancelled'].includes(request.status);
  // A step still "Pending" on a finished request was never recorded (older records); it is not waiting on anyone.
  const stepState = (step: LeaveApprovalStep): StepState =>
    step.status === 'Pending' && finalised ? 'Not Recorded' : step.status;
  // The HR step is shown once it means something: decided, not required, or actually next (two-level policy).
  const hr = request.hrApproval;
  const showHr = Boolean(hr) && (hr.status !== 'Pending' || request.status === 'Manager Approved');
  const steps: LeaveApprovalStep[] = [request.managerApproval, ...(showHr ? [hr] : [])].filter(Boolean) as LeaveApprovalStep[];

  const submitRejection = () => {
    if (rejectionReason.trim().length < 3) {
      setReasonError('Give the reason, so the employee knows why.');
      return;
    }
    decideMutation.mutate({ action: 'Reject', note: rejectionReason });
  };

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={onClose}
        title="Leave Application Details"
        description={`Applied on ${formatDate(request.appliedDate)}`}
        maxWidth="2xl"
      >
        <div className="space-y-5 py-2 text-xs">
          <div className="p-4 rounded-xl border bg-card/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar employeeId={request.employeeId} hasPhoto={request.hasPhoto} name={request.employeeName} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-foreground">{request.employeeName}</h3>
                  {request.employeeCode && (
                    <span className="text-[11px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{request.employeeCode}</span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{request.departmentName || '—'}</p>
              </div>
            </div>
            <div className="flex flex-col sm:items-end gap-1">
              <span className="inline-flex flex-wrap items-center gap-1">{leaveStatusBadge(request.status)}{backDatedBadge(request)}</span>
              <span className="text-[11px] font-bold text-primary">{typeLabel}</span>
            </div>
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 border rounded-lg bg-muted/30">
              <dt className="text-[10px] font-bold uppercase text-muted-foreground">From</dt>
              <dd className="text-sm font-black text-foreground mt-0.5">{formatDate(request.startDate)}</dd>
            </div>
            <div className="p-3 border rounded-lg bg-muted/30">
              <dt className="text-[10px] font-bold uppercase text-muted-foreground">To</dt>
              <dd className="text-sm font-black text-foreground mt-0.5">{formatDate(request.endDate)}</dd>
            </div>
            <div className="p-3 border rounded-lg bg-muted/30">
              <dt className="text-[10px] font-bold uppercase text-muted-foreground">Working days</dt>
              <dd className="text-sm font-black text-foreground mt-0.5">
                {formatDays(request.totalDays)}
                {request.halfDay && request.halfDay !== 'None' && (
                  <span className="text-[10px] font-normal text-muted-foreground block">{request.halfDay}</span>
                )}
              </dd>
            </div>
            <div className="p-3 border rounded-lg bg-muted/30">
              <dt className="text-[10px] font-bold uppercase text-muted-foreground">Handover to</dt>
              <dd className="text-xs font-bold text-foreground mt-0.5 truncate">{request.delegateEmployeeName || 'None'}</dd>
            </div>
          </dl>

          {(request.backDated || yearSplitText(request.yearSplit)) && (
            <div className="space-y-2">
              {request.backDated && (
                <div role="note" className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-bold">Back-dated request</p>
                    <p>
                      Starts {formatDate(request.startDate)}, before it was applied for on {formatDate(request.appliedDate)}.{' '}
                      {request.noticeRule ? `${request.noticeRule}, which this request did not give.` : 'This leave type needs no advance notice.'}
                    </p>
                  </div>
                </div>
              )}
              {yearSplitText(request.yearSplit) && (
                <p className="p-3 rounded-lg border bg-muted/30 text-muted-foreground">
                  Spans two leave years, charged to each year's balance: <strong className="text-foreground">{yearSplitText(request.yearSplit)}</strong>.
                </p>
              )}
            </div>
          )}

          <div className="space-y-2 p-3.5 border rounded-xl bg-card">
            <span className="text-[11px] font-bold uppercase text-muted-foreground tracking-wider block">Reason</span>
            <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap break-words">{request.reason}</p>

            {(request.emergencyContact || request.documentName) && (
              <div className="mt-3 pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                {request.emergencyContact && (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Phone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span>Emergency contact: <strong className="text-foreground">{request.emergencyContact}</strong></span>
                  </div>
                )}
                {request.documentName && (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Paperclip className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span>Document named: <strong className="text-foreground">{request.documentName}</strong> (no file stored)</span>
                  </div>
                )}
              </div>
            )}
            {request.status === 'Rejected' && request.rejectionReason && (
              <p className="mt-3 pt-3 border-t text-[11px] text-destructive">Rejected: {request.rejectionReason}</p>
            )}
            {request.status === 'Cancelled' && (
              <p className="mt-3 pt-3 border-t text-[11px] text-muted-foreground">
                Withdrawn{request.cancelledBy ? ` by ${request.cancelledBy}` : ''}{request.cancelledAt ? ` on ${formatInstant(request.cancelledAt)}` : ''}.
              </p>
            )}
          </div>

          <div className="space-y-3 p-4 border rounded-xl bg-card">
            <h4 className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" /> Approval
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {steps.map((step) => (
                <div key={step.role} className={`p-3 border rounded-lg space-y-1.5 ${stepTone(stepState(step))}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs">{step.role === 'Manager' ? 'Manager decision' : 'HR decision'}</span>
                    {stepBadge(stepState(step))}
                  </div>
                  {step.status === 'Not Required' ? (
                    <p className="text-[11px] text-muted-foreground">Single-level approval: the manager’s decision is final.</p>
                  ) : (
                    <>
                      <p className="text-[11px] text-muted-foreground">
                        By: <strong className="text-foreground">{step.approverName || (stepState(step) === 'Pending' ? 'Not decided yet' : '—')}</strong>
                      </p>
                      {(step.decidedAt || step.updatedAt) && step.status !== 'Pending' && (
                        <p className="text-[11px] text-muted-foreground">On: {formatInstant(step.decidedAt || step.updatedAt)}</p>
                      )}
                      {step.comments && (
                        <p className="text-[11px] italic text-muted-foreground bg-background/50 p-2 rounded break-words">“{step.comments}”</p>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3 p-4 border rounded-xl bg-card">
            <h4 className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" /> Comments ({request.comments?.length || 0})
            </h4>

            <ul className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
              {(!request.comments || request.comments.length === 0) ? (
                <li className="text-xs text-muted-foreground italic py-2">No comments yet.</li>
              ) : (
                request.comments.map((c) => (
                  <li key={c.id} className="p-2.5 border rounded-lg bg-muted/20 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={c.userName} size="sm" />
                        <span className="font-bold text-foreground truncate">{c.userName}</span>
                        {c.userRole && <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{c.userRole}</span>}
                      </div>
                      <span className="text-[10px] text-muted-foreground">{formatInstant(c.createdAt)}</span>
                    </div>
                    <p className="text-xs text-foreground pl-7 whitespace-pre-wrap break-words">{c.comment}</p>
                  </li>
                ))
              )}
            </ul>

            <form
              className="flex items-center gap-2 pt-2 border-t"
              onSubmit={(e) => {
                e.preventDefault();
                if (commentText.trim() && !commentMutation.isPending) commentMutation.mutate();
              }}
            >
              <label htmlFor="leave-comment" className="sr-only">Add a comment</label>
              <input
                id="leave-comment"
                type="text"
                value={commentText}
                maxLength={1000}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Add a comment…"
                className="flex-1 min-w-0 rounded-md border border-input bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button type="submit" size="sm" disabled={!commentText.trim() || commentMutation.isPending} isLoading={commentMutation.isPending} className="gap-1 shrink-0">
                <Send className="h-3.5 w-3.5" /> Post
              </Button>
            </form>
          </div>

          {rejecting && (
            <div className="p-3.5 border border-destructive/40 bg-destructive/10 rounded-xl space-y-3">
              <label htmlFor="leave-reject-reason" className="font-bold text-xs text-destructive flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4" aria-hidden="true" /> Reason for rejecting
              </label>
              <textarea
                id="leave-reject-reason"
                rows={2}
                maxLength={1000}
                value={rejectionReason}
                onChange={(e) => { setRejectionReason(e.target.value); setReasonError(''); }}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={reasonError ? 'leave-reject-reason-error' : undefined}
                className="w-full rounded-md border border-input bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {reasonError && <p id="leave-reject-reason-error" className="text-xs text-destructive font-medium">{reasonError}</p>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setRejecting(false)}>Back</Button>
                <Button size="sm" variant="destructive" isLoading={decideMutation.isPending} disabled={decideMutation.isPending} onClick={submitRejection}>
                  Confirm Rejection
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t">
            <div>
              {canCancel && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive gap-1"
                  onClick={() => setConfirmCancel(true)}
                >
                  <Ban className="h-3.5 w-3.5" /> Cancel Request
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
              {canDecide && !rejecting && (
                <>
                  <Button size="sm" variant="destructive" onClick={() => setRejecting(true)}>Reject</Button>
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                    isLoading={decideMutation.isPending}
                    disabled={decideMutation.isPending}
                    onClick={() => decideMutation.mutate({ action: 'Approve' })}
                  >
                    <UserCheck className="h-3.5 w-3.5" /> Approve{stage === 'HR' ? ' (HR)' : ''}
                  </Button>
                </>
              )}
              {isOwnRequest && ['Pending', 'Manager Approved'].includes(request.status) && (
                <span className="text-[11px] text-muted-foreground">Your request is decided by your manager.</span>
              )}
            </div>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        isOpen={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        onConfirm={() => cancelMutation.mutate()}
        isLoading={cancelMutation.isPending}
        variant="warning"
        title="Withdraw this leave request?"
        description={`${typeLabel}, ${formatDate(request.startDate)}${request.endDate !== request.startDate ? ` to ${formatDate(request.endDate)}` : ''} (${formatDays(request.totalDays)}). This cannot be undone; apply again if you still need the leave.`}
        confirmText="Withdraw Request"
        cancelText="Keep It"
      />
    </>
  );
};
