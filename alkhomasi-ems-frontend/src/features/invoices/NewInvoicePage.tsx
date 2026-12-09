import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Plus, Trash2 } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView, DataLoadError } from '../../components/common/StateView';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { todayKey } from '../../config/locale';
import { invoicesService } from '../../services/invoices.service';
import type { DraftSource, ManualLineInput } from '../../types/invoices';
import { useProjects } from '../projects/useProjectsData';
import { BILLING_MODEL_LABEL } from '../projects/projectFormat';
import { useInvoiceMutation, useUnbilled } from './useInvoicesData';
import { InvoiceAmount } from './invoiceFormat';
import { ManualLineDialog } from './InvoiceDialogs';

const SOURCE_OF: Record<string, DraftSource> = { TimeAndMaterials: 'Hours', FixedPrice: 'Milestones', Retainer: 'Retainer' };
const STEPS = ['Project', 'What to bill', 'Review'];
const monthName = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;
};

/** New invoice: choose a project, pick what to bill from its unbilled work, review, save as a draft. */
export const NewInvoicePage: React.FC = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { hasPermission } = useAuth();
  const allProjects = hasPermission(PERMISSIONS.INVOICES_VIEW);
  const projects = useProjects({});
  const [step, setStep] = useState(params.get('projectId') ? 1 : 0);
  const [projectId, setProjectId] = useState(params.get('projectId') ?? '');
  const [source, setSource] = useState<DraftSource | ''>('');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [milestoneIds, setMilestoneIds] = useState<string[]>([]);
  const [retainerPeriod, setRetainerPeriod] = useState('');
  const [manualLines, setManualLines] = useState<ManualLineInput[]>([]);
  const [addingLine, setAddingLine] = useState(false);
  const [notes, setNotes] = useState('');

  const eligible = useMemo(() => (projects.data ?? [])
    .filter((p) => p.status !== 'Draft' && (allProjects || p.canManage))
    .sort((a, b) => a.code.localeCompare(b.code)), [projects.data, allProjects]);
  const project = eligible.find((p) => p.id === projectId) ?? null;
  const unbilled = useUnbilled(project?.id, Boolean(project));
  const modelSource = project ? SOURCE_OF[project.billingModel] : null;
  const chosen = source || modelSource || '';

  const people = useMemo(() => (unbilled.data?.hours?.people ?? []), [unbilled.data]);
  const inPeriod = (d: string) => (!periodFrom || d >= periodFrom) && (!periodTo || d <= periodTo);
  const create = useInvoiceMutation(() => invoicesService.draft({
    projectId, source: chosen as DraftSource, notes: notes.trim(), manualLines,
    ...(chosen === 'Hours' ? { periodFrom, periodTo } : {}),
    ...(chosen === 'Milestones' ? { milestoneIds } : {}),
    ...(chosen === 'Retainer' ? { retainerPeriod } : {}),
  }), { success: 'Invoice drafted', failure: 'The draft could not be saved' });

  const today = todayKey();
  const periodProblem = chosen !== 'Hours' || !periodFrom || !periodTo ? null
    : periodTo < periodFrom ? 'The period cannot end before it starts.'
      : periodTo > today ? 'The billing period cannot end in the future.' : null;
  const sourceReady = chosen === 'Hours' ? Boolean(periodFrom && periodTo && !periodProblem)
    : chosen === 'Milestones' ? milestoneIds.length > 0
      : chosen === 'Retainer' ? Boolean(retainerPeriod)
        : chosen === 'Manual' ? manualLines.length > 0 : false;

  const save = async () => {
    const invoice = await create.mutateAsync(undefined);
    navigate(`/billing/invoices/${invoice.id}`);
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Billing' }, { label: 'Invoices', href: '/billing/invoices' }, { label: 'New invoice' }]} />
      <div className="border-b pb-4">
        <h1 className="text-2xl font-black tracking-tight text-foreground">New invoice</h1>
        <p className="text-xs text-muted-foreground mt-1">Drafts claim what they bill, so the same hours, milestone or month can never be on two invoices. Finance approves and issues it.</p>
      </div>
      <ol className="flex flex-wrap gap-2 text-xs" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className={`px-3 py-1.5 rounded-full border ${i === step ? 'bg-primary text-primary-foreground font-bold' : i < step ? 'bg-muted' : ''}`} aria-current={i === step ? 'step' : undefined}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <StateView isLoading={projects.isLoading} isError={projects.isError} isEmpty={eligible.length === 0} emptyTitle="No project to invoice"
          emptyMessage={allProjects ? 'There is no active, on-hold or completed project.' : 'You can draft invoices only for the projects you manage.'}
          onRetry={() => { void projects.refetch(); }} skeletonType="cards">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {eligible.map((p) => (
              <button key={p.id} type="button" onClick={() => { setProjectId(p.id); setSource(''); setStep(1); }} data-testid="invoice-project-option"
                className={`text-left p-4 rounded-2xl border bg-card hover:shadow-md transition-all ${p.id === projectId ? 'ring-2 ring-primary' : ''}`}>
                <p className="font-bold text-foreground">{p.name}</p>
                <p className="text-xs text-muted-foreground"><span className="font-mono">{p.code}</span> · {p.clientName}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <Badge variant="secondary" className="text-[10px]">{BILLING_MODEL_LABEL[p.billingModel]}</Badge>
                  <Badge variant="outline" className="text-[10px]">{p.currency === 'INR' ? 'INR' : <span data-foreign-currency={p.currency}>{p.currency}</span>}</Badge>
                  {!p.sacCode && <Badge variant="warning" className="text-[10px]">SAC not set</Badge>}
                </div>
              </button>
            ))}
          </div>
        </StateView>
      )}

      {step > 0 && !project && !projects.isLoading && (
        <div className="p-4 rounded-2xl border bg-card text-sm space-y-3" role="alert">
          <p>{projects.isError ? 'The projects could not be loaded.' : 'That project cannot be invoiced by you: it is a draft, or not one you manage.'}</p>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setProjectId(''); setStep(0); }}><ArrowLeft className="h-4 w-4" /> Choose a project</Button>
        </div>
      )}
      {step > 0 && !project && projects.isLoading && <p className="text-xs text-muted-foreground">Loading the project…</p>}

      {step === 1 && project && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl border bg-card flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><strong>{project.name}</strong> <span className="font-mono text-xs text-muted-foreground">{project.code}</span> · {project.clientName} · {BILLING_MODEL_LABEL[project.billingModel]}</span>
            <Select aria-label="Bill from" value={chosen} options={[
              { value: modelSource ?? '', label: modelSource === 'Hours' ? 'Approved hours' : modelSource === 'Milestones' ? 'Completed milestones' : 'Retainer month' },
              { value: 'Manual', label: 'Manual lines only' },
            ]} onChange={(e) => setSource(e.target.value as DraftSource)} />
          </div>
          {!project.sacCode && chosen !== 'Manual' && (
            <p role="alert" className="text-xs text-destructive flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" /> {project.code} has no SAC code. Set it on the project before invoicing its work.</p>
          )}
          <DataLoadError show={unbilled.isError} what="Unbilled work" onRetry={() => { void unbilled.refetch(); }} />
          {unbilled.isLoading && <p className="text-xs text-muted-foreground">Loading unbilled work…</p>}

          {chosen === 'Hours' && unbilled.data?.hours && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <Input label="Period from" type="date" value={periodFrom} max={today} onChange={(e) => setPeriodFrom(e.target.value)} />
                <Input label="Period to" type="date" value={periodTo} min={periodFrom || undefined} max={today} onChange={(e) => setPeriodTo(e.target.value)} error={periodProblem ?? undefined} />
                {unbilled.data.hours.firstDate && (
                  <Button variant="outline" size="sm" onClick={() => { setPeriodFrom(unbilled.data?.hours?.firstDate ?? ''); setPeriodTo(unbilled.data?.hours?.lastDate ?? ''); }}>
                    All unbilled ({formatDate(unbilled.data.hours.firstDate)} – {formatDate(unbilled.data.hours.lastDate as string)})
                  </Button>
                )}
              </div>
              <div className="overflow-x-auto rounded-2xl border bg-card">
                <table className="w-full text-xs" data-testid="unbilled-hours">
                  <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Person</th><th className="p-2">Unbilled days</th>
                    <th className="p-2 text-right">Hours</th><th className="p-2 text-right">Rate</th><th className="p-2 text-right">Value</th></tr></thead>
                  <tbody>
                    {people.length === 0 && unbilled.data.hours.missingRates.length === 0 && <tr><td colSpan={5} className="p-3 text-muted-foreground">No approved, unbilled hours.</td></tr>}
                    {people.map((p) => (
                      <tr key={`${p.employeeId}-${p.rate}`} className={`border-b border-border/50 ${periodFrom && periodTo && !(inPeriod(p.firstDate) || inPeriod(p.lastDate)) ? 'opacity-50' : ''}`}>
                        <td className="p-2"><span className="font-bold">{p.employeeName}</span> <span className="text-muted-foreground">{p.designation}</span></td>
                        <td className="p-2">{formatDate(p.firstDate)} – {formatDate(p.lastDate)}</td>
                        <td className="p-2 text-right font-mono">{p.hours} h</td>
                        <td className="p-2 text-right"><InvoiceAmount amount={p.rate} currency={project.currency} /></td>
                        <td className="p-2 text-right"><InvoiceAmount amount={p.amount} currency={project.currency} className="font-bold" /></td>
                      </tr>
                    ))}
                    {unbilled.data.hours.missingRates.map((m) => (
                      <tr key={m.employeeId} className="border-b border-border/50 text-destructive">
                        <td className="p-2 font-bold">{m.employeeName}</td><td className="p-2" colSpan={2}>{m.hours} h approved</td>
                        <td className="p-2 text-right font-bold" colSpan={2}>No billing rate — drafting will refuse until one is set</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-muted-foreground">Only approved hours inside the period are billed, each at the rate of the billable assignment that covers the day. {unbilled.data.hours.pendingApprovalHours > 0 ? `${unbilled.data.hours.pendingApprovalHours} h are still awaiting approval and are not billed.` : ''}</p>
            </div>
          )}

          {chosen === 'Milestones' && unbilled.data && (
            <div className="space-y-2">
              {(unbilled.data.milestones ?? []).length === 0 && <p className="text-xs text-muted-foreground">No completed milestone is waiting to be invoiced.</p>}
              {(unbilled.data.milestones ?? []).map((m) => (
                <label key={m.id} className="flex items-center justify-between gap-3 p-3 rounded-xl border bg-card text-sm">
                  <span className="flex items-center gap-2">
                    <input type="checkbox" checked={milestoneIds.includes(m.id)} onChange={(e) => setMilestoneIds((ids) => (e.target.checked ? [...ids, m.id] : ids.filter((x) => x !== m.id)))} />
                    <span><strong>{m.name}</strong> <span className="text-xs text-muted-foreground">completed {m.completedOn ? formatDate(m.completedOn) : '—'}{m.percentage !== null ? ` · ${m.percentage}% of contract` : ''}</span></span>
                  </span>
                  <InvoiceAmount amount={m.amount} currency={project.currency} className="font-bold" />
                </label>
              ))}
            </div>
          )}

          {chosen === 'Retainer' && unbilled.data && (
            <div className="space-y-2">
              {(unbilled.data.retainerPeriods ?? []).every((r) => r.invoiced) && (
                <p className="text-xs text-muted-foreground">No retainer month is waiting to be invoiced: each month becomes billable on the project&apos;s billing day.</p>
              )}
              <Select label="Retainer month" value={retainerPeriod} placeholder="Choose a month"
                options={(unbilled.data.retainerPeriods ?? []).filter((r) => !r.invoiced).map((r) => ({ value: r.period, label: monthName(r.period) }))}
                onChange={(e) => setRetainerPeriod(e.target.value)} />
              <p className="text-[11px] text-muted-foreground">Months already invoiced: {(unbilled.data.retainerPeriods ?? []).filter((r) => r.invoiced).map((r) => `${monthName(r.period)}${r.invoiceNumber ? ` (${r.invoiceNumber})` : ' (draft)'}`).join(', ') || 'none'}.</p>
            </div>
          )}

          <div className="p-4 rounded-2xl border bg-card space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">Manual lines {chosen === 'Manual' ? '' : '(optional)'}</p>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAddingLine(true)}><Plus className="h-4 w-4" /> Add manual line</Button>
            </div>
            {manualLines.length === 0 && <p className="text-xs text-muted-foreground">None.</p>}
            {manualLines.map((l, i) => (
              <div key={`${l.description}-${i}`} className="flex items-center justify-between text-xs border-t pt-2">
                <span><strong>{l.description}</strong> · SAC {l.sacCode} · {l.quantity} {l.unit} × <InvoiceAmount amount={l.rate} currency={project.currency} /> · {l.reason}</span>
                <Button aria-label={`Remove ${l.description}`} variant="ghost" size="sm" onClick={() => setManualLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
              </div>
            ))}
          </div>

          <div className="flex justify-between">
            <Button variant="outline" className="gap-1.5" onClick={() => setStep(0)}><ArrowLeft className="h-4 w-4" /> Project</Button>
            <Button className="gap-1.5" disabled={!sourceReady} onClick={() => setStep(2)}>Review <ArrowRight className="h-4 w-4" /></Button>
          </div>
          <ManualLineDialog key={addingLine ? 'open' : 'closed'} isOpen={addingLine} currency={project.currency} defaultSac={project.sacCode}
            onClose={() => setAddingLine(false)} onConfirm={async (line) => { setManualLines((ls) => [...ls, line]); }} />
        </div>
      )}

      {step === 2 && project && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl border bg-card text-sm space-y-2" data-testid="invoice-review">
            <p><strong>{project.name}</strong> ({project.code}) for {project.clientName}</p>
            {chosen === 'Hours' && <p>Approved hours from {formatDate(periodFrom)} to {formatDate(periodTo)}, per person at the assignment rate.</p>}
            {chosen === 'Milestones' && <p>{milestoneIds.length} completed milestone(s): {(unbilled.data?.milestones ?? []).filter((m) => milestoneIds.includes(m.id)).map((m) => m.name).join(', ')}.</p>}
            {chosen === 'Retainer' && <p>Monthly retainer for {monthName(retainerPeriod)}.</p>}
            {manualLines.length > 0 && <p>{manualLines.length} manual line(s).</p>}
            <p className="text-xs text-muted-foreground">GST is worked out on the draft from the client&apos;s place of supply; the invoice gets its number only when finance issues it.</p>
          </div>
          <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="invoice-notes">Notes printed on the invoice (optional)</label>
          <textarea id="invoice-notes" className="w-full min-h-[70px] rounded-xl border border-input bg-background px-3 py-2 text-sm" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex justify-between">
            <Button variant="outline" className="gap-1.5" onClick={() => setStep(1)}><ArrowLeft className="h-4 w-4" /> Back</Button>
            <Button className="gap-1.5" isLoading={create.isPending} onClick={() => { void save().catch(() => {}); }}><Check className="h-4 w-4" /> Save draft</Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default NewInvoicePage;
