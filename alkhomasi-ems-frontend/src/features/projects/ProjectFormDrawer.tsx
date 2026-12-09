import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Drawer } from '../../components/ui/Drawer';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { EXPORT_CURRENCIES, SAC_PATTERN } from '../../config/billingReference';
import { queryKeys } from '../../lib/queryKeys';
import { departmentService } from '../../services/department.service';
import { projectsService } from '../../services/projects.service';
import type { BillingModel, Project, ProjectInput } from '../../types/projects';
import { useClientOptions, useManagerOptions, useProjectMutation } from './useProjectsData';
import { BILLING_MODEL_LABEL } from './projectFormat';

const textareaClass = 'w-full min-h-[70px] rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

interface FormState {
  name: string;
  clientId: string;
  description: string;
  billingModel: BillingModel | '';
  currency: string;
  startDate: string;
  endDate: string;
  projectManagerId: string;
  departmentId: string;
  sacCode: string;
  contractValue: string;
  retainerAmount: string;
  retainerDay: string;
  plannedHours: string;
  notes: string;
  defaultRates: { designation: string; hourlyRate: string }[];
}

/* Every field starts empty for a new project: nothing is assumed for the user. */
function initialState(project: Project | null, selfId: string): FormState {
  if (!project) {
    return {
      name: '', clientId: '', description: '', billingModel: '', currency: '', startDate: '', endDate: '',
      projectManagerId: selfId, departmentId: '', sacCode: '', contractValue: '', retainerAmount: '', retainerDay: '',
      plannedHours: '', notes: '', defaultRates: [],
    };
  }
  return {
    name: project.name, clientId: project.clientId, description: project.description, billingModel: project.billingModel,
    currency: project.currency, startDate: project.startDate, endDate: project.endDate ?? '',
    projectManagerId: project.projectManagerId, departmentId: project.departmentId ?? '', sacCode: project.sacCode ?? '',
    contractValue: project.contractValue != null ? String(project.contractValue) : '',
    retainerAmount: project.retainer ? String(project.retainer.monthlyAmount) : '',
    retainerDay: project.retainer ? String(project.retainer.billingDay) : '',
    plannedHours: project.plannedHours != null ? String(project.plannedHours) : '',
    notes: project.notes, defaultRates: (project.defaultRates ?? []).map((r) => ({ designation: r.designation, hourlyRate: String(r.hourlyRate) })),
  };
}

const num = (v: string) => (v.trim() === '' ? null : Number(v));

interface Props {
  isOpen: boolean;
  project: Project | null;
  onClose: () => void;
  onSaved?: (project: Project) => void;
}

/** Create or edit a project. The server validates every rule; this form only collects the values. */
export const ProjectFormDrawer: React.FC<Props> = ({ isOpen, project, onClose, onSaved }) => {
  const { currentUser, hasPermission } = useAuth();
  const manageAll = hasPermission(PERMISSIONS.PROJECTS_MANAGE_ALL);
  const selfId = String(currentUser?.id ?? '');
  const [form, setForm] = useState<FormState>(() => initialState(project, manageAll ? '' : selfId));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const clients = useClientOptions(isOpen);
  const managers = useManagerOptions(isOpen);
  const departments = useQuery({ queryKey: queryKeys.departments.list({ picker: true }), queryFn: () => departmentService.getDepartments(), enabled: isOpen });

  // An inactive client of an existing project stays selectable for that project only.
  const clientChoices = useMemo(() => {
    const list = (clients.data ?? []).map((c) => ({ value: c.id, label: `${c.name} (${c.type})` }));
    if (project && !list.some((c) => c.value === project.clientId)) list.unshift({ value: project.clientId, label: `${project.clientName} (inactive)` });
    return list;
  }, [clients.data, project]);
  const client = (clients.data ?? []).find((c) => c.id === form.clientId);
  const clientType = client?.type ?? project?.clientType ?? null;
  const managerChoices = (managers.data ?? [])
    .filter((m) => manageAll || m.id === selfId || m.id === project?.projectManagerId)
    .map((m) => ({ value: m.id, label: `${m.name} (${m.employeeCode}) — ${m.role}` }));

  const save = useProjectMutation(
    (input: ProjectInput) => (project ? projectsService.updateProject(project.id, input) : projectsService.createProject(input)),
    { success: (p) => (project ? 'Project updated' : `Project ${p.code} created as a draft`), failure: project ? 'Could not update the project' : 'Could not create the project' },
  );

  const sacProblem = form.sacCode.trim() && !SAC_PATTERN.test(form.sacCode.trim()) ? 'SAC is 6 digits starting with 99 (e.g. 998314).' : undefined;
  const missing = [
    !form.name.trim() && 'name', !form.clientId && 'client', !form.billingModel && 'billing model', !form.startDate && 'start date',
    !form.projectManagerId && 'project manager',
    form.billingModel === 'FixedPrice' && !form.contractValue && 'contract value',
    form.billingModel === 'Retainer' && (!form.retainerAmount || !form.retainerDay) && 'retainer amount and billing day',
  ].filter(Boolean) as string[];

  const submit = async () => {
    const currency = clientType === 'Export' ? (form.currency || client?.currency || null) : null;
    const input: ProjectInput = {
      name: form.name.trim(), clientId: form.clientId, description: form.description.trim(),
      billingModel: form.billingModel as BillingModel, currency,
      startDate: form.startDate, endDate: form.endDate || null, projectManagerId: form.projectManagerId,
      departmentId: form.departmentId || null, sacCode: form.sacCode.trim() || null,
      contractValue: form.billingModel === 'FixedPrice' ? num(form.contractValue) : null,
      retainer: form.billingModel === 'Retainer' && form.retainerAmount && form.retainerDay
        ? { monthlyAmount: Number(form.retainerAmount), billingDay: Number(form.retainerDay) } : null,
      defaultRates: form.billingModel === 'TimeAndMaterials'
        ? form.defaultRates.filter((r) => r.designation.trim() && r.hourlyRate).map((r) => ({ designation: r.designation.trim(), hourlyRate: Number(r.hourlyRate) }))
        : [],
      plannedHours: num(form.plannedHours), notes: form.notes.trim(),
    };
    const saved = await save.mutateAsync(input);
    onSaved?.(saved);
    onClose();
  };

  const currencyLabel = clientType === 'Export' ? (form.currency || client?.currency || 'the client\'s currency') : 'INR';

  return (
    <Drawer isOpen={isOpen} onClose={onClose} width="xl" title={project ? `Edit ${project.code}` : 'New Project'}
      description={project ? 'Change the project terms. Status changes are made from the project page.' : 'A new project starts as a Draft.'}
      footer={(
        <div className="flex items-center justify-between gap-2 w-full">
          <p className="text-[11px] text-muted-foreground">{missing.length ? `Still needed: ${missing.join(', ')}.` : 'Ready to save.'}</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={missing.length > 0 || Boolean(sacProblem)} isLoading={save.isPending} onClick={() => { submit().catch(() => {}); }}>
              {project ? 'Save changes' : 'Create project'}
            </Button>
          </div>
        </div>
      )}>
      <div className="space-y-4">
        <Input label="Project name" value={form.name} maxLength={160} onChange={(e) => set('name', e.target.value)} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Client" value={form.clientId} placeholder={clients.isLoading ? 'Loading clients…' : 'Choose a client'} options={clientChoices}
            onChange={(e) => { set('clientId', e.target.value); set('currency', ''); }} />
          <Select label="Billing model" value={form.billingModel} placeholder="Choose a billing model"
            options={(Object.keys(BILLING_MODEL_LABEL) as BillingModel[]).map((m) => ({ value: m, label: BILLING_MODEL_LABEL[m] }))}
            disabled={Boolean(project && project.status !== 'Draft')}
            onChange={(e) => set('billingModel', e.target.value as BillingModel)} />
        </div>
        {clients.isError && <p className="text-xs text-destructive">The client list could not be loaded.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {clientType === 'Export' ? (
            <Select label="Billing currency" value={form.currency || client?.currency || ''} placeholder="Choose a currency"
              options={EXPORT_CURRENCIES.map((c) => ({ value: c, label: c }))}
              disabled={Boolean(project && project.status !== 'Draft')}
              onChange={(e) => set('currency', e.target.value)} />
          ) : (
            <Input label="Billing currency" value={clientType ? 'INR (₹) — domestic client' : 'Follows the client'} disabled readOnly />
          )}
          <Input label="SAC code (for invoices)" value={form.sacCode} maxLength={6} inputMode="numeric" placeholder="e.g. 998314"
            error={sacProblem} helperText="Optional now; invoicing needs it." onChange={(e) => set('sacCode', e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Start date" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          <Input label="End date (optional)" type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set('endDate', e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Project manager" value={form.projectManagerId} placeholder={managers.isLoading ? 'Loading…' : 'Choose a project manager'}
            options={managerChoices} disabled={!manageAll} onChange={(e) => set('projectManagerId', e.target.value)} />
          <Select label="Department (optional)" value={form.departmentId}
            options={[{ value: '', label: 'No department' }, ...((departments.data ?? []).map((d) => ({ value: d.id, label: d.name })))]}
            onChange={(e) => set('departmentId', e.target.value)} />
        </div>
        {!manageAll && <p className="text-[11px] text-muted-foreground">You manage the projects you create. An administrator can assign another project manager.</p>}

        {form.billingModel === 'FixedPrice' && (
          <Input label={`Contract value (${currencyLabel})`} type="number" min={0.01} step="0.01" value={form.contractValue}
            onChange={(e) => set('contractValue', e.target.value)} helperText="Milestones are amounts or percentages of this value." />
        )}
        {form.billingModel === 'Retainer' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label={`Monthly amount (${currencyLabel})`} type="number" min={0.01} step="0.01" value={form.retainerAmount} onChange={(e) => set('retainerAmount', e.target.value)} />
            <Input label="Billing day of month (1–28)" type="number" min={1} max={28} value={form.retainerDay} onChange={(e) => set('retainerDay', e.target.value)} />
          </div>
        )}
        {form.billingModel === 'TimeAndMaterials' && (
          <div className="space-y-2 p-3 rounded-xl border bg-muted/30">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider">Default hourly rates by designation (optional)</span>
              <Button size="sm" variant="outline" className="gap-1" onClick={() => set('defaultRates', [...form.defaultRates, { designation: '', hourlyRate: '' }])}>
                <Plus className="h-3.5 w-3.5" /> Add rate
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">Used when an assignment has no rate of its own. Rates are per hour in {currencyLabel}.</p>
            {form.defaultRates.map((r, i) => (
              <div key={i} className="flex gap-2 items-end">
                <Input label="Designation" value={r.designation} onChange={(e) => set('defaultRates', form.defaultRates.map((x, j) => (j === i ? { ...x, designation: e.target.value } : x)))} />
                <Input label="Hourly rate" type="number" min={0.01} step="0.01" value={r.hourlyRate} onChange={(e) => set('defaultRates', form.defaultRates.map((x, j) => (j === i ? { ...x, hourlyRate: e.target.value } : x)))} />
                <Button aria-label="Remove rate" variant="ghost" size="sm" onClick={() => set('defaultRates', form.defaultRates.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-destructive" /></Button>
              </div>
            ))}
          </div>
        )}
        <Input label="Planned hours (optional)" type="number" min={1} value={form.plannedHours} onChange={(e) => set('plannedHours', e.target.value)}
          helperText="Burn is shown against this only when it is set." />
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="project-description">Description</label>
        <textarea id="project-description" className={textareaClass} value={form.description} maxLength={4000} onChange={(e) => set('description', e.target.value)} />
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="project-notes">Notes</label>
        <textarea id="project-notes" className={textareaClass} value={form.notes} maxLength={4000} onChange={(e) => set('notes', e.target.value)} />
      </div>
    </Drawer>
  );
};

export default ProjectFormDrawer;
