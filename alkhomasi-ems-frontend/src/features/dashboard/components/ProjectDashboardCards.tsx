import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, FolderKanban, Timer } from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { formatDate } from '../../../lib/utils';
import { useProjectSummary, useTimesheetStatus } from '../../projects/useProjectsData';

/** This week's timesheet: hours recorded and where each project line stands. Rendered only for timesheet holders. */
export const TimesheetWeekCard: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const allowed = hasPermission(PERMISSIONS.TIMESHEETS_SUBMIT);
  const status = useTimesheetStatus(allowed);
  if (!allowed) return null;
  const s = status.data;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border bg-card" data-testid="timesheet-week-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Timer className="h-4 w-4 text-primary" />
        <strong>This week&apos;s timesheet</strong>
        {status.isError && <span className="text-xs text-destructive">could not be loaded</span>}
        {s && (
          <>
            <span className="text-xs text-muted-foreground">{formatDate(s.weekStart)} – {formatDate(s.weekEnd)}</span>
            {s.assignedProjects === 0
              ? <Badge variant="outline">No project assignments this week</Badge>
              : (
                <>
                  <Badge variant="outline">{s.totalHours} h recorded</Badge>
                  {s.lines.length === 0 && <Badge variant="warning">Nothing recorded yet</Badge>}
                  {(['Draft', 'Submitted', 'Approved', 'Rejected'] as const).filter((k) => s.counts[k] > 0).map((k) => (
                    <Badge key={k} variant={k === 'Approved' ? 'success' : k === 'Rejected' ? 'destructive' : k === 'Submitted' ? 'warning' : 'secondary'}>
                      {s.counts[k]} {k.toLowerCase()}
                    </Badge>
                  ))}
                </>
              )}
          </>
        )}
      </div>
      <Button size="sm" variant="outline" onClick={() => navigate('/projects/timesheets')}>Open timesheet</Button>
    </div>
  );
};

/** For project managers: hours waiting for their decision and the projects they run. */
export const ProjectManagerCard: React.FC = () => {
  const navigate = useNavigate();
  const { hasAnyPermission } = useAuth();
  const allowed = hasAnyPermission([PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.TIMESHEETS_APPROVE]);
  const summary = useProjectSummary(allowed);
  if (!allowed) return null;
  const s = summary.data;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border ${s?.pendingApprovals ? 'border-amber-500/40 bg-amber-500/5' : 'bg-card'}`} data-testid="pm-dashboard-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <FolderKanban className="h-4 w-4 text-primary" />
        <strong>Your projects</strong>
        {summary.isError && <span className="text-xs text-destructive">could not be loaded</span>}
        {s && (
          <>
            <Badge variant="success">{s.managedActive ?? 0} active</Badge>
            <Badge variant={s.pendingApprovals ? 'warning' : 'outline'}><ClipboardCheck className="h-3 w-3 mr-1" />{s.pendingApprovals ?? 0} timesheet line(s) awaiting approval</Badge>
          </>
        )}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => navigate('/projects')}>Projects</Button>
        <Button size="sm" onClick={() => navigate('/projects/approvals')}>Review hours</Button>
      </div>
    </div>
  );
};
