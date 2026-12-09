import { Badge } from '../../components/ui/Badge';
import type { LeaveRequest, LeaveStatus, LeaveYearSplit } from '../../types/leave';
import { formatDays } from '../../utils/attendanceFormat';

/** One wording for leave statuses everywhere they appear. */
export function leaveStatusBadge(status: LeaveStatus | string) {
  switch (status) {
    case 'Fully Approved':
      return <Badge variant="success">Approved</Badge>;
    // Manager-approved under a two-level policy: waiting for HR.
    case 'Manager Approved':
      return <Badge variant="info">Manager approved — awaiting HR</Badge>;
    case 'Pending':
      return <Badge variant="warning">Pending</Badge>;
    case 'Rejected':
      return <Badge variant="destructive">Rejected</Badge>;
    case 'Cancelled':
      return <Badge variant="outline">Withdrawn</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

/** What a back-dated request skipped, in one sentence. */
export function backDatedText(request: Pick<LeaveRequest, 'noticeRule'>): string {
  return request.noticeRule
    ? `Applied after the leave started. ${request.noticeRule}.`
    : 'Applied after the leave started. This leave type needs no advance notice.';
}

/** "Back-dated" flag for approvers and the employee; the rule it skipped is in the tooltip and accessible name. */
export function backDatedBadge(request: Pick<LeaveRequest, 'backDated' | 'noticeRule'>) {
  if (!request.backDated) return null;
  const text = backDatedText(request);
  return (
    <Badge variant="warning" title={text} aria-label={`Back-dated. ${text}`} data-testid="leave-back-dated">
      Back-dated
    </Badge>
  );
}

/** "2 days in 2026, 3 days in 2027" — null when the request falls in one leave year. */
export function yearSplitText(split: LeaveYearSplit[] | undefined | null): string | null {
  if (!split || split.length < 2) return null;
  return split.map((entry) => `${formatDays(entry.days)} in ${entry.year}`).join(', ');
}
