import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Clock, Edit, Flag, History, Pencil, Plus, Trash2, UserPlus, Users,
} from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Tabs } from '../../components/ui/Tabs';
import { StateView, DataLoadError } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import { projectsService } from '../../services/projects.service';
import type { Assignment, Milestone, Project, ProjectStatus } from '../../types/projects';
import { useActivityTab, useAssignmentsTab, useProject, useProjectHours, useProjectMutation } from './useProjectsData';
import { APP_LOCALE, APP_TIME_ZONE } from '../../config/locale';
import { ProjectFormDrawer } from './ProjectFormDrawer';
import { ProjectInvoicesTab } from '../invoices/ProjectInvoicesTab';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { AssignmentDialog, CompleteMilestoneDialog, MilestoneDialog, TextDialog } from './ProjectDialogs';
import {
  BILLING_MODEL_LABEL, PROJECT_STATUS_LABEL, MILESTONE_STATUS_LABEL, Money, assignmentStateVariant, dateOrDash, hoursText,
  lineStatusVariant, milestoneStatusVariant, projectStatusVariant, GST_STATUS_LABEL,
} from './projectFormat';

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="space-y-0.5">
    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">{label}</span>
    <div className="text-sm text-foreground">{children}</div>
  </div>
);

const STATUS_ACTION: Record<ProjectStatus, { label: string; needsReason: boolean; destructive?: boolean }> = {
  Draft: { label: 'Back to draft', needsReason: false },
  Active: { label: 'Activate', needsReason: false },
  OnHold: { label: 'Put on hold', needsReason: true },
  Completed: { label: 'Mark completed', needsReason: false },
  Cancelled: { label: 'Cancel project', needsReason: true, destructive: true },
};

const Overview: React.FC<{ project: Project }> = ({ project }) => (
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
    <div className="lg:col-span-2 p-5 rounded-2xl border bg-card grid grid-cols-2 md:grid-cols-3 gap-4">
      <Field label="Client">{project.clientName}{project.clientGstStatus && <Badge variant="outline" className="ml-1.5 text-[10px]">{GST_STATUS_LABEL[project.clientGstStatus]}</Badge>}</Field>
      <Field label="Project manager">{project.projectManagerName || '—'} <span className="text-xs text-muted-foreground font-mono">{project.projectManagerCode}</span></Field>
      <Field label="Department">{project.departmentName ?? 'Not set'}</Field>
      <Field label="Billing model">{BILLING_MODEL_LABEL[project.billingModel]}</Field>
      <Field label="Currency">{project.currency === 'INR' ? 'INR (₹)' : <span data-foreign-currency={project.currency}>{project.currency}</span>}</Field>
      <Field label="SAC code">{project.sacCode ?? <span className="text-amber-700 dark:text-amber-400">Not set</span>}</Field>
      <Field label="Start date">{dateOrDash(project.startDate)}</Field>
      <Field label="End date">{dateOrDash(project.endDate, 'Open-ended')}</Field>
      <Field label="Planned hours">{project.plannedHours ?? 'Not set'}</Field>
      {project.showsFinancials && project.billingModel === 'FixedPrice' && (
        <Field label="Contract value"><Money amount={project.contractValue} currency={project.currency} className="font-bold" /></Field>
      )}
      {project.showsFinancials && project.billingModel === 'Retainer' && (
        <>
          <Field label="Monthly retainer"><Money amount={project.retainer?.monthlyAmount} currency={project.currency} className="font-bold" /></Field>
          <Field label="Billing day">{project.retainer ? `Day ${project.retainer.billingDay} of each month` : 'Not set'}</Field>
        </>
      )}
      {project.showsFinancials && project.billingModel === 'TimeAndMaterials' && (
        <Field label="Default hourly rates">
          {(project.defaultRates ?? []).length
            ? (project.defaultRates ?? []).map((r) => <div key={r.designation} className="text-xs">{r.designation}: <Money amount={r.hourlyRate} currency={project.currency} /></div>)
            : 'None — each billable assignment carries its own rate'}
        </Field>
      )}
      <div className="col-span-2 md:col-span-3"><Field label="Description">{project.description || '—'}</Field></div>
      {project.notes && <div className="col-span-2 md:col-span-3"><Field label="Notes">{project.notes}</Field></div>}
    </div>
    <div className="space-y-3">
      {project.status !== 'Active' && project.activationProblems.length > 0 && (
        <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-1">
          <p className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" /> Before it can be active</p>
          <ul className="list-disc pl-5">{project.activationProblems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {project.invoicingProblems.length > 0 && (
        <div className="p-4 rounded-2xl border bg-card text-xs space-y-1">
          <p className="font-bold flex items-center gap-1.5"><Flag className="h-4 w-4 text-primary" /> Needed for invoicing</p>
          <ul className="list-disc pl-5 text-muted-foreground">{project.invoicingProblems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      <div className="p-4 rounded-2xl border bg-card text-xs space-y-1">
        <p className="font-bold">Record</p>
        <p className="text-muted-foreground">Created by {project.createdBy} on {formatDate(project.createdAt)}</p>
      </div>
    </div>
  </div>
);

const TeamTab: React.FC<{ project: Project }> = ({ project }) => {
  const { assignments, add, update, remove } = useAssignmentsTab(project.id);
  const [editing, setEditing] = useState<Assignment | null>(null);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<Assignment | null>(null);
  const closed = ['Completed', 'Cancelled'].includes(project.status);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">Allocation is a share of each person&apos;s working time; their total across projects never exceeds 100%.</p>
        {project.canManage && !closed && (
          <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" /> Assign employee</Button>
        )}
      </div>
      <DataLoadError show={assignments.isError} what="The project team" onRetry={() => { void assignments.refetch(); }} />
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-muted-foreground border-b">
              <th className="p-2 font-bold">Employee</th><th className="p-2 font-bold">Role</th><th className="p-2 font-bold text-center">Allocation</th>
              <th className="p-2 font-bold">Dates</th><th className="p-2 font-bold">Billing</th><th className="p-2 font-bold text-right">Hours (approved / logged)</th>
              <th className="p-2 font-bold">State</th>{project.canManage && <th className="p-2" />}
            </tr>
          </thead>
          <tbody>
            {assignments.isLoading && <tr><td colSpan={8} className="p-3 text-muted-foreground">Loading…</td></tr>}
            {assignments.data?.length === 0 && <tr><td colSpan={8} className="p-3 text-muted-foreground">Nobody is assigned yet.</td></tr>}
            {assignments.data?.map((a) => (
              <tr key={a.id} className="border-b border-border/50" data-testid="assignment-row">
                <td className="p-2"><span className="font-bold text-foreground">{a.employeeName}</span> <span className="font-mono text-muted-foreground">{a.employeeCode}</span>
                  <div className="text-[10px] text-muted-foreground">{a.designation}</div></td>
                <td className="p-2">{a.role}</td>
                <td className="p-2 text-center font-bold">{a.allocationPercent}%</td>
                <td className="p-2 whitespace-nowrap">{dateOrDash(a.startDate)} – {a.endDate ? dateOrDash(a.endDate) : `${dateOrDash(a.effectiveEndDate, 'open-ended')}${a.effectiveEndDate ? ' (project end)' : ''}`}</td>
                <td className="p-2">
                  {a.billable ? 'Billable' : 'Non-billable'}
                  {project.showsFinancials && project.billingModel === 'TimeAndMaterials' && a.billable && (
                    a.rateMissing
                      ? <div className="text-destructive font-bold">Rate missing</div>
                      : <div className="text-muted-foreground"><Money amount={a.effectiveRate} currency={project.currency} />/h{a.rateSource === 'designation' ? ' (designation rate)' : ''}</div>
                  )}
                </td>
                <td className="p-2 text-right font-mono">{hoursText(a.approvedHours)} / {hoursText(a.loggedHours)}</td>
                <td className="p-2"><Badge variant={assignmentStateVariant(a.state)} className="text-[10px]">{a.state}</Badge></td>
                {project.canManage && (
                  <td className="p-2 text-right whitespace-nowrap">
                    {!closed && <Button aria-label={`Edit ${a.employeeName}'s assignment`} variant="ghost" size="sm" onClick={() => setEditing(a)}><Pencil className="h-3.5 w-3.5" /></Button>}
                    {!closed && a.loggedHours === 0 && (
                      <Button aria-label={`Remove ${a.employeeName}`} variant="ghost" size="sm" onClick={() => setEnding(a)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(adding || editing) && (
        <AssignmentDialog isOpen project={project} assignment={editing}
          onClose={() => { setAdding(false); setEditing(null); }}
          onConfirm={(input) => (editing ? update.mutateAsync({ assignmentId: editing.id, input }) : add.mutateAsync(input))} />
      )}
      <TextDialog isOpen={Boolean(ending)} title={`Remove ${ending?.employeeName ?? ''}?`} required={false} destructive
        description="Removes the assignment. Someone with logged hours cannot be removed; set an end date instead."
        label="Note (optional)" confirmLabel="Remove" onClose={() => setEnding(null)}
        onConfirm={() => remove.mutateAsync(ending as Assignment)} />
    </div>
  );
};

const MilestonesTab: React.FC<{ project: Project }> = ({ project }) => {
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [adding, setAdding] = useState(false);
  const [completing, setCompleting] = useState<Milestone | null>(null);
  const done = { success: 'Milestones updated', failure: 'Could not update the milestone' };
  const add = useProjectMutation((input: Parameters<typeof projectsService.addMilestone>[1]) => projectsService.addMilestone(project.id, input), { ...done, success: 'Milestone added' });
  const edit = useProjectMutation(({ id, input }: { id: string; input: Parameters<typeof projectsService.addMilestone>[1] }) => projectsService.updateMilestone(project.id, id, input), done);
  const status = useProjectMutation(({ id, to, on }: { id: string; to: Milestone['status']; on: string | null }) => projectsService.setMilestoneStatus(project.id, id, to, on), done);
  const remove = useProjectMutation((id: string) => projectsService.removeMilestone(project.id, id), { ...done, success: 'Milestone removed' });
  const closed = ['Completed', 'Cancelled'].includes(project.status);
  const allocated = project.milestones.reduce((s, m) => s + (m.resolvedAmount ?? 0), 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {project.showsFinancials ? (
          <p className="text-xs text-muted-foreground">
            Milestones total <Money amount={allocated} currency={project.currency} className="font-bold text-foreground" /> of the contract value <Money amount={project.contractValue} currency={project.currency} className="font-bold text-foreground" />.
          </p>
        ) : <p className="text-xs text-muted-foreground">Delivery milestones of this fixed-price project.</p>}
        {project.canManage && !closed && <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add milestone</Button>}
      </div>
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground border-b">
            <th className="p-2 font-bold">Milestone</th><th className="p-2 font-bold">Due</th>
            {project.showsFinancials && <th className="p-2 font-bold text-right">Amount</th>}
            <th className="p-2 font-bold">Status</th><th className="p-2 font-bold">Completed</th>{project.canManage && <th className="p-2" />}
          </tr></thead>
          <tbody>
            {project.milestones.length === 0 && <tr><td colSpan={6} className="p-3 text-muted-foreground">No milestones yet.</td></tr>}
            {project.milestones.map((m) => (
              <tr key={m.id} className="border-b border-border/50" data-testid="milestone-row">
                <td className="p-2"><span className="font-bold text-foreground">{m.name}</span><div className="text-[10px] text-muted-foreground">{m.description}</div></td>
                <td className="p-2">{dateOrDash(m.dueDate)}</td>
                {project.showsFinancials && (
                  <td className="p-2 text-right font-mono"><Money amount={m.resolvedAmount} currency={project.currency} />{m.percentage != null && <div className="text-[10px] text-muted-foreground">{m.percentage}% of contract</div>}</td>
                )}
                <td className="p-2"><Badge variant={milestoneStatusVariant(m.status)} className="text-[10px]">{MILESTONE_STATUS_LABEL[m.status]}</Badge></td>
                <td className="p-2">{m.completedOn ? `${formatDate(m.completedOn)}${m.completedBy ? ` by ${m.completedBy}` : ''}` : '—'}</td>
                {project.canManage && (
                  <td className="p-2 text-right whitespace-nowrap">
                    {!closed && m.status === 'Pending' && <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: m.id, to: 'InProgress', on: null })}>Start</Button>}
                    {!closed && ['Pending', 'InProgress'].includes(m.status) && <Button size="sm" variant="ghost" className="gap-1" onClick={() => setCompleting(m)}><CheckCircle2 className="h-3.5 w-3.5" /> Complete</Button>}
                    {!closed && m.status === 'Completed' && <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: m.id, to: 'InProgress', on: null })}>Reopen</Button>}
                    {!closed && ['Pending', 'InProgress'].includes(m.status) && <Button aria-label={`Edit ${m.name}`} size="sm" variant="ghost" onClick={() => setEditing(m)}><Pencil className="h-3.5 w-3.5" /></Button>}
                    {!closed && ['Pending', 'InProgress'].includes(m.status) && <Button aria-label={`Remove ${m.name}`} size="sm" variant="ghost" onClick={() => remove.mutate(m.id)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">Invoiced is set by invoicing when the milestone is billed.</p>
      {(adding || editing) && (
        <MilestoneDialog isOpen project={project} milestone={editing} onClose={() => { setAdding(false); setEditing(null); }}
          onConfirm={(input) => (editing ? edit.mutateAsync({ id: editing.id, input }) : add.mutateAsync(input))} />
      )}
      <CompleteMilestoneDialog isOpen={Boolean(completing)} milestone={completing} minDate={project.startDate} onClose={() => setCompleting(null)}
        onConfirm={(on) => status.mutateAsync({ id: (completing as Milestone).id, to: 'Completed', on })} />
    </div>
  );
};

const HoursTab: React.FC<{ project: Project }> = ({ project }) => {
  const hours = useProjectHours(project.id);
  if (hours.isError) return <DataLoadError what="Project hours" onRetry={() => { void hours.refetch(); }} />;
  if (!hours.data) return <p className="text-xs text-muted-foreground">Loading…</p>;
  const h = hours.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ['Approved', hoursText(h.totals.approved)], ['Awaiting approval', hoursText(h.totals.submitted)],
          ['Logged (not rejected)', hoursText(h.totals.logged)],
          ['Burn vs planned', h.burnPercent === null ? 'No planned hours set' : `${h.burnPercent}% of ${h.plannedHours} h`],
        ].map(([label, value]) => (
          <div key={label} className="p-3.5 border rounded-xl bg-card shadow-2xs">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">{label}</span>
            <p className="text-lg font-black text-foreground mt-1">{value}</p>
          </div>
        ))}
      </div>
      {h.burnPercent !== null && (
        <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden" aria-label="Burn">
          <div className={`h-full ${h.burnPercent > 100 ? 'bg-red-500' : h.burnPercent > 85 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, h.burnPercent)}%` }} />
        </div>
      )}
      {h.issues.length > 0 && (
        <div className="p-3 rounded-xl border border-destructive/30 bg-destructive/5 text-xs">
          {h.issues.map((i) => <p key={i} className="text-destructive flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" /> {i}</p>)}
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground border-b">
            <th className="p-2 font-bold">Person</th><th className="p-2 font-bold text-right">Approved</th><th className="p-2 font-bold text-right">Submitted</th>
            <th className="p-2 font-bold text-right">Logged</th><th className="p-2 font-bold text-right">Invoiced</th><th className="p-2 font-bold">Weeks</th>
          </tr></thead>
          <tbody>
            {h.people.length === 0 && <tr><td colSpan={6} className="p-3 text-muted-foreground">No hours recorded on this project.</td></tr>}
            {h.people.map((p) => (
              <tr key={p.employeeId} className="border-b border-border/50">
                <td className="p-2"><span className="font-bold">{p.employeeName}</span> <span className="font-mono text-muted-foreground">{p.employeeCode}</span></td>
                <td className="p-2 text-right font-mono">{hoursText(p.approved)}</td>
                <td className="p-2 text-right font-mono">{hoursText(p.submitted)}</td>
                <td className="p-2 text-right font-mono">{hoursText(p.logged)}</td>
                <td className="p-2 text-right font-mono">{hoursText(p.invoiced)}</td>
                <td className="p-2"><div className="flex flex-wrap gap-1">{p.weeks.map((w) => (
                  <Badge key={w.weekStart} variant={lineStatusVariant(w.status)} className="text-[10px]" title={`Week of ${formatDate(w.weekStart)}: ${w.status}`}>
                    {formatDate(w.weekStart).slice(0, 5)} · {w.hours}h
                  </Badge>
                ))}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const ActivityTab: React.FC<{ project: Project }> = ({ project }) => {
  const activity = useActivityTab(project.id, project.showsFinancials);
  if (!project.showsFinancials) return <p className="text-xs text-muted-foreground">The activity log is visible to the project manager and to those who can see every project.</p>;
  if (activity.isError) return <DataLoadError what="Project activity" onRetry={() => { void activity.refetch(); }} />;
  return (
    <ol className="space-y-2">
      {activity.isLoading && <li className="text-xs text-muted-foreground">Loading…</li>}
      {activity.data?.length === 0 && <li className="text-xs text-muted-foreground">No recorded activity yet.</li>}
      {activity.data?.map((a) => (
        <li key={a.id} className="p-3 rounded-xl border bg-card text-xs flex items-start gap-2">
          <History className="h-4 w-4 text-primary mt-0.5 shrink-0" />
          <div>
            <p className="text-foreground">{a.description}</p>
            <p className="text-muted-foreground">{a.actorName}{a.actorRole ? ` (${a.actorRole})` : ''} · {formatDate(a.createdAt)} {new Date(a.createdAt).toLocaleTimeString(APP_LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: APP_TIME_ZONE })}</p>
          </div>
        </li>
      ))}
    </ol>
  );
};

/** One project: overview, team, milestones (fixed price), hours and activity. */
export const ProjectDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id);
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState<ProjectStatus | null>(null);
  const changeStatus = useProjectMutation(
    ({ to, reason }: { to: ProjectStatus; reason: string }) => projectsService.changeStatus(id as string, to, reason),
    { success: (p) => `${p.code} is now ${PROJECT_STATUS_LABEL[p.status]}`, failure: 'Could not change the project status' },
  );
  const p = project.data;
  const { hasPermission } = useAuth();
  // Invoices of this project: everyone with view-all, and the project's own manager.
  const showsInvoices = Boolean(p) && (hasPermission(PERMISSIONS.INVOICES_VIEW) || (hasPermission(PERMISSIONS.INVOICES_VIEW_OWN) && Boolean(p?.canManage)));
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'team', label: 'Team', badge: p?.teamSize },
    ...(p?.billingModel === 'FixedPrice' ? [{ id: 'milestones', label: 'Milestones', badge: p.milestones.length }] : []),
    { id: 'hours', label: 'Hours' },
    ...(showsInvoices ? [{ id: 'invoices', label: 'Invoices' }] : []),
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Projects', href: '/projects' }, { label: p?.code ?? 'Project' }]} />
      <StateView isLoading={project.isLoading} isError={project.isError} errorMessage={project.error instanceof Error ? project.error.message : undefined}
        onRetry={() => { void project.refetch(); }} skeletonType="detail">
        {p && (
          <>
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-black tracking-tight text-foreground">{p.name}</h1>
                  <Badge variant="outline" className="font-mono">{p.code}</Badge>
                  <Badge variant={projectStatusVariant(p.status)}>{PROJECT_STATUS_LABEL[p.status]}</Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-3">
                  <span>{p.clientName}</span><span className="flex items-center gap-1"><Users className="h-3 w-3" /> {p.teamSize} on the team today</span>
                  <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> {BILLING_MODEL_LABEL[p.billingModel]}</span>
                </p>
              </div>
              {p.canManage && (
                <div className="flex flex-wrap gap-2">
                  {!['Completed', 'Cancelled'].includes(p.status) && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(true)}><Edit className="h-4 w-4" /> Edit</Button>}
                  {p.allowedTransitions.map((to) => (
                    <Button key={to} size="sm" variant={STATUS_ACTION[to].destructive ? 'destructive' : to === 'Active' ? 'default' : 'outline'}
                      disabled={to === 'Active' && p.activationProblems.length > 0} onClick={() => setTarget(to)}>
                      {STATUS_ACTION[to].label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <Tabs tabs={tabs} activeTab={tab} onChange={setTab} />
            <div role="tabpanel" id={`panel-${tab}`}>
              {tab === 'overview' && <Overview project={p} />}
              {tab === 'team' && <TeamTab project={p} />}
              {tab === 'milestones' && <MilestonesTab project={p} />}
              {tab === 'hours' && <HoursTab project={p} />}
              {tab === 'invoices' && showsInvoices && <ProjectInvoicesTab project={p} />}
              {tab === 'activity' && <ActivityTab project={p} />}
            </div>
            {editing && <ProjectFormDrawer isOpen project={p} onClose={() => setEditing(false)} />}
            <TextDialog isOpen={Boolean(target)} title={target ? `${STATUS_ACTION[target].label}: ${p.code}` : ''}
              description={target === 'Completed' ? 'Hours awaiting approval must be decided first.' : `The project moves from ${PROJECT_STATUS_LABEL[p.status]} to ${target ? PROJECT_STATUS_LABEL[target] : ''}.`}
              required={target ? STATUS_ACTION[target].needsReason : false} destructive={target ? STATUS_ACTION[target].destructive : false}
              confirmLabel={target ? STATUS_ACTION[target].label : 'Confirm'} onClose={() => setTarget(null)}
              onConfirm={(reason) => changeStatus.mutateAsync({ to: target as ProjectStatus, reason })} />
          </>
        )}
      </StateView>
    </div>
  );
};

export default ProjectDetailPage;
