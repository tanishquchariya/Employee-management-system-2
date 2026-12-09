import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import { projectsService } from '../../services/projects.service';
import type { ApprovalRow, TimesheetLineStatus } from '../../types/projects';
import { useApprovals, useProjectMutation, useProjects } from './useProjectsData';
import { TextDialog } from './ProjectDialogs';
import { dayHeader, lineStatusVariant } from './projectFormat';

const STATUS_OPTIONS: { value: TimesheetLineStatus; label: string }[] = [
  { value: 'Submitted', label: 'Awaiting approval' },
  { value: 'Approved', label: 'Approved' },
  { value: 'Rejected', label: 'Rejected' },
];

/** Hours awaiting a decision on the projects the caller manages; absences and leave on logged days are flagged. */
export const TimesheetApprovalsPage: React.FC = () => {
  const [status, setStatus] = useState<TimesheetLineStatus>('Submitted');
  const [projectId, setProjectId] = useState('');
  const [deciding, setDeciding] = useState<{ row: ApprovalRow; action: 'reject' | 'reopen' } | null>(null);
  const rows = useApprovals({ status, projectId: projectId || undefined });
  const projects = useProjects({});
  const approvable = useMemo(() => (projects.data ?? []).filter((p) => p.canApprove), [projects.data]);
  const decide = useProjectMutation(
    ({ row, action, text }: { row: ApprovalRow; action: 'approve' | 'reject' | 'reopen'; text: string }) => projectsService.decide(row, action, text),
    { success: 'Decision recorded', failure: 'Could not record the decision', invalidate: [['timesheets'], ['projects']] },
  );

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Projects', href: '/projects' }, { label: 'Timesheet Approvals' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Timesheet Approvals</h1>
          <p className="text-xs text-muted-foreground mt-1">Each project line is decided on its own. Your own hours go to an administrator, never to you.</p>
        </div>
        {status === 'Submitted' && rows.data && <Badge variant={rows.data.length ? 'warning' : 'success'}>{rows.data.length} awaiting approval</Badge>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 border rounded-xl bg-card shadow-2xs max-w-2xl">
        <Select label="Status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.target.value as TimesheetLineStatus)} />
        <Select label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}
          options={[{ value: '', label: 'All my projects' }, ...approvable.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))]} />
      </div>
      <StateView isLoading={rows.isLoading} isError={rows.isError} errorMessage={rows.error instanceof Error ? rows.error.message : undefined}
        isEmpty={(rows.data ?? []).length === 0} emptyTitle="Nothing here" emptyMessage={status === 'Submitted' ? 'No hours are waiting for your decision.' : 'No lines match.'}
        onRetry={() => { void rows.refetch(); }}>
        <div className="space-y-3">
          {(rows.data ?? []).map((r) => (
            <div key={`${r.timesheetId}-${r.lineId}`} className="p-4 rounded-2xl border bg-card space-y-2" data-testid="approval-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-foreground">{r.employeeName} <span className="font-mono text-xs text-muted-foreground">{r.employeeCode}</span></p>
                  <p className="text-xs text-muted-foreground"><span className="font-mono">{r.projectCode}</span> {r.projectName} · week of {formatDate(r.weekStart)} – {formatDate(r.weekEnd)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-black">{r.totalHours} h</span>
                  <Badge variant={lineStatusVariant(r.status)}>{r.status}</Badge>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {r.entries.map((e) => {
                  const flagged = r.warnings.filter((w) => w.date === e.date);
                  const h = dayHeader(e.date);
                  return (
                    <span key={e.date} title={flagged.map((w) => w.detail).join('; ') || undefined}
                      className={`px-2 py-1 rounded-lg border text-[11px] ${flagged.length ? 'border-amber-500/60 bg-amber-500/10 text-amber-800 dark:text-amber-300' : 'bg-muted/40'}`}>
                      {h.weekday} {h.date}: <strong>{e.hours} h</strong>{flagged.length ? ' ⚠' : ''}
                    </span>
                  );
                })}
              </div>
              {r.warnings.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />
                  Hours on {r.warnings.map((w) => `${formatDate(w.date)} (${w.detail.toLowerCase()})`).join(', ')}.</p>
              )}
              {r.decidedBy && <p className="text-[11px] text-muted-foreground">{r.status} by {r.decidedBy}{r.decidedAt ? ` on ${formatDate(r.decidedAt)}` : ''}{r.decisionComment ? `: ${r.decisionComment}` : ''}</p>}
              {r.invoicedHours > 0 && <p className="text-[11px] text-muted-foreground">{r.invoicedHours} h already invoiced; invoiced hours cannot be reopened.</p>}
              {(r.reservedHours ?? 0) > 0 && <p className="text-[11px] text-muted-foreground">{r.reservedHours} h are on a draft invoice; cancel the draft or remove its line before reopening.</p>}
              <div className="flex justify-end gap-2">
                {r.status === 'Submitted' && (
                  <>
                    <Button size="sm" variant="outline" className="gap-1" onClick={() => setDeciding({ row: r, action: 'reject' })}><X className="h-3.5 w-3.5" /> Reject</Button>
                    <Button size="sm" className="gap-1" isLoading={decide.isPending && decide.variables?.row.lineId === r.lineId} disabled={decide.isPending}
                      onClick={() => decide.mutate({ row: r, action: 'approve', text: '' })}><Check className="h-3.5 w-3.5" /> Approve</Button>
                  </>
                )}
                {r.status === 'Approved' && r.invoicedHours === 0 && !(r.reservedHours ?? 0) && (
                  <Button size="sm" variant="outline" className="gap-1" onClick={() => setDeciding({ row: r, action: 'reopen' })}><RotateCcw className="h-3.5 w-3.5" /> Reopen</Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </StateView>
      <TextDialog isOpen={Boolean(deciding)}
        title={deciding?.action === 'reject' ? `Reject ${deciding.row.employeeName}'s hours` : `Reopen ${deciding?.row.employeeName ?? ''}'s approved hours`}
        description={deciding?.action === 'reject' ? 'The employee sees your comment and can correct and resubmit.' : 'The line goes back to draft so the employee can correct it. This is recorded.'}
        label={deciding?.action === 'reject' ? 'Comment for the employee (required)' : 'Reason (required)'}
        confirmLabel={deciding?.action === 'reject' ? 'Reject' : 'Reopen'} destructive={deciding?.action === 'reject'}
        onClose={() => setDeciding(null)}
        onConfirm={(text) => decide.mutateAsync({ row: (deciding as { row: ApprovalRow }).row, action: (deciding as { action: 'reject' | 'reopen' }).action, text })} />
    </div>
  );
};

export default TimesheetApprovalsPage;
