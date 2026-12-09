import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Briefcase, CalendarRange, Clock, LayoutGrid, List, Plus, Search, UserRound, Users } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { EnterpriseDataTable, type ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import type { BillingModel, Project, ProjectStatus } from '../../types/projects';
import { useProjects } from './useProjectsData';
import { ProjectFormDrawer } from './ProjectFormDrawer';
import {
  BILLING_MODEL_LABEL, PROJECT_STATUS_LABEL, projectStatusVariant, Money, dateOrDash,
} from './projectFormat';

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' },
  ...(['Draft', 'Active', 'OnHold', 'Completed', 'Cancelled'] as ProjectStatus[]).map((s) => ({ value: s, label: PROJECT_STATUS_LABEL[s] }))];
const MODEL_OPTIONS = [{ value: '', label: 'All billing models' },
  ...(Object.keys(BILLING_MODEL_LABEL) as BillingModel[]).map((m) => ({ value: m, label: BILLING_MODEL_LABEL[m] }))];

/** Contract terms in one line, or what is missing. */
const termsOf = (p: Project) => {
  if (!p.showsFinancials) return null;
  if (p.billingModel === 'FixedPrice') return <>Contract <Money amount={p.contractValue} currency={p.currency} /></>;
  if (p.billingModel === 'Retainer') return p.retainer
    ? <><Money amount={p.retainer.monthlyAmount} currency={p.currency} /> / month</>
    : <>Retainer terms not set</>;
  return <>Hourly rates per team member</>;
};

/** Projects: cards or a table, with status, billing model, client and manager filters. */
export const ProjectListPage: React.FC = () => {
  const navigate = useNavigate();
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission([PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL]);
  const [status, setStatus] = useState<ProjectStatus | ''>('');
  const [billingModel, setBillingModel] = useState<BillingModel | ''>('');
  const [clientId, setClientId] = useState('');
  const [managerId, setManagerId] = useState('');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [creating, setCreating] = useState(false);

  const all = useProjects({});
  const projects = useMemo(() => (all.data ?? []).filter((p) =>
    (!status || p.status === status) && (!billingModel || p.billingModel === billingModel)
    && (!clientId || p.clientId === clientId) && (!managerId || p.projectManagerId === managerId)
    && (!search.trim() || `${p.code} ${p.name} ${p.clientName}`.toLowerCase().includes(search.trim().toLowerCase()))),
  [all.data, status, billingModel, clientId, managerId, search]);

  const clientOptions = useMemo(() => [{ value: '', label: 'All clients' },
    ...[...new Map((all.data ?? []).map((p) => [p.clientId, p.clientName])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))], [all.data]);
  const managerOptions = useMemo(() => [{ value: '', label: 'All project managers' },
    ...[...new Map((all.data ?? []).map((p) => [p.projectManagerId, p.projectManagerName])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))], [all.data]);

  const count = (s: ProjectStatus) => (all.data ?? []).filter((p) => p.status === s).length;
  const onActive = (all.data ?? []).filter((p) => p.status === 'Active').reduce((n, p) => n + p.teamSize, 0);

  const columns: ColumnDef<Project>[] = [
    { id: 'code', header: 'Code', accessorKey: 'code', sortable: true, cell: ({ value }) => <Badge variant="outline" className="text-[10px] font-mono">{value}</Badge> },
    { id: 'name', header: 'Project', accessorKey: 'name', sortable: true, cell: ({ row }) => (
      <div><p className="font-bold text-foreground">{row.name}</p><p className="text-[10px] text-muted-foreground">{row.clientName}</p></div>) },
    { id: 'billingModel', header: 'Billing', accessorKey: 'billingModel', sortable: true, cell: ({ row }) => BILLING_MODEL_LABEL[row.billingModel] },
    { id: 'projectManagerName', header: 'Project Manager', accessorKey: 'projectManagerName', sortable: true },
    { id: 'startDate', header: 'Dates', accessorKey: 'startDate', sortable: true, cell: ({ row }) => `${dateOrDash(row.startDate)} – ${dateOrDash(row.endDate, 'Open-ended')}` },
    { id: 'teamSize', header: 'Team', accessorKey: 'teamSize', align: 'center', sortable: true },
    { id: 'status', header: 'Status', accessorKey: 'status', sortable: true, cell: ({ row }) => <Badge variant={projectStatusVariant(row.status)} className="whitespace-nowrap">{PROJECT_STATUS_LABEL[row.status]}</Badge> },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Projects' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Projects &amp; Client Delivery</h1>
          <p className="text-xs text-muted-foreground mt-1">Client projects, their teams, milestones and logged hours.</p>
        </div>
        {canCreate && (
          <Button className="gap-1.5" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New Project</Button>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Active', value: count('Active'), sub: 'Projects in delivery', icon: <Briefcase className="h-4 w-4 text-primary" /> },
          { label: 'Drafts', value: count('Draft'), sub: 'Not yet started', icon: <CalendarRange className="h-4 w-4 text-sky-600 dark:text-sky-400" /> },
          { label: 'On Hold', value: count('OnHold'), sub: 'Paused by decision', icon: <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" /> },
          { label: 'On Active Projects', value: onActive, sub: 'Current assignments', icon: <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> },
        ].map((k) => (
          <div key={k.label} className="p-3.5 border rounded-xl bg-card shadow-2xs">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">{k.label}</span>
            <p className="text-xl font-black text-foreground mt-1 flex items-center gap-1.5">{k.icon} {all.data ? k.value : '—'}</p>
            <span className="text-[10px] text-muted-foreground">{k.sub}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 p-4 border rounded-xl bg-card shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1">
          <Input aria-label="Search projects" placeholder="Search code, name or client..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search className="h-4 w-4" />} />
          <Select aria-label="Status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.target.value as ProjectStatus | '')} />
          <Select aria-label="Billing model" value={billingModel} options={MODEL_OPTIONS} onChange={(e) => setBillingModel(e.target.value as BillingModel | '')} />
          <Select aria-label="Client" value={clientId} options={clientOptions} onChange={(e) => setClientId(e.target.value)} />
          <Select aria-label="Project manager" value={managerId} options={managerOptions} onChange={(e) => setManagerId(e.target.value)} />
        </div>
        <div className="flex items-center gap-1 p-1 bg-muted/60 rounded-lg text-xs font-medium self-end">
          {(['grid', 'table'] as const).map((mode) => (
            <button key={mode} type="button" onClick={() => setView(mode)}
              className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${view === mode ? 'bg-background text-foreground font-bold shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}>
              {mode === 'grid' ? <><LayoutGrid className="h-3.5 w-3.5" /> Cards</> : <><List className="h-3.5 w-3.5" /> Table</>}
            </button>
          ))}
        </div>
      </div>

      <StateView
        isLoading={all.isLoading}
        isError={all.isError}
        errorMessage={all.error instanceof Error ? all.error.message : undefined}
        isEmpty={projects.length === 0}
        emptyTitle="No Projects Found"
        emptyMessage={(all.data ?? []).length ? 'No project matches these filters.' : 'There are no projects you can see yet.'}
        onRetry={() => { void all.refetch(); }}
        skeletonType="cards"
      >
        {view === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {projects.map((p) => (
              <Card key={p.id} data-testid="project-card" role="link" tabIndex={0}
                onClick={() => navigate(`/projects/${p.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/projects/${p.id}`); }}
                className="hover:shadow-md transition-all border cursor-pointer">
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-3 bg-primary/10 rounded-2xl text-primary shrink-0"><Briefcase className="h-5 w-5" /></div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-extrabold text-base text-foreground line-clamp-2 break-words" title={p.name}>{p.name}</h3>
                        </div>
                        <p className="text-xs text-muted-foreground truncate" title={`${p.code} · ${p.clientName}`}><span className="font-mono">{p.code}</span> · {p.clientName}</p>
                      </div>
                    </div>
                    <Badge variant={projectStatusVariant(p.status)} className="whitespace-nowrap shrink-0">{PROJECT_STATUS_LABEL[p.status]}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="secondary" className="text-[10px]">{BILLING_MODEL_LABEL[p.billingModel]}</Badge>
                    {p.canManage && <Badge variant="default" className="text-[10px]">You manage</Badge>}
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2 text-xs border-t">
                    <div>
                      <span className="text-[10px] text-muted-foreground uppercase font-bold flex items-center gap-1"><UserRound className="h-3 w-3" /> Project Manager</span>
                      <p className="font-bold text-foreground truncate">{p.projectManagerName || '—'}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground uppercase font-bold flex items-center gap-1"><Users className="h-3 w-3" /> Team today</span>
                      <p className="font-bold text-foreground">{p.teamSize}</p>
                    </div>
                    <div className="col-span-2">
                      <span className="text-[10px] text-muted-foreground uppercase font-bold">Dates</span>
                      <p className="text-foreground">{dateOrDash(p.startDate)} – {dateOrDash(p.endDate, 'Open-ended')}</p>
                    </div>
                    {termsOf(p) && <p className="col-span-2 text-[11px] text-muted-foreground">{termsOf(p)}</p>}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <EnterpriseDataTable data={projects} columns={columns} getRowId={(r) => r.id} onRowClick={(r: Project) => navigate(`/projects/${r.id}`)} />
        )}
      </StateView>

      {creating && <ProjectFormDrawer isOpen project={null} onClose={() => setCreating(false)} onSaved={(p) => navigate(`/projects/${p.id}`)} />}
    </div>
  );
};

export default ProjectListPage;
