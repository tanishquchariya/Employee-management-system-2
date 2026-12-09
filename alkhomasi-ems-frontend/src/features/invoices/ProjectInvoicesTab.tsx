import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FilePlus2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { DataLoadError } from '../../components/common/StateView';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import type { Project } from '../../types/projects';
import { useInvoices, useUnbilled } from './useInvoicesData';
import { InvoiceAmount, InvoiceStatusBadge, invoiceRef } from './invoiceFormat';

/** Unbilled work in one line, by billing model. */
export const UnbilledSummary: React.FC<{ project: Project }> = ({ project }) => {
  const unbilled = useUnbilled(project.id);
  const u = unbilled.data;
  if (unbilled.isError) return <DataLoadError what="Unbilled work" onRetry={() => { void unbilled.refetch(); }} />;
  if (!u) return <p className="text-xs text-muted-foreground">Loading unbilled work…</p>;
  return (
    <div className="p-4 rounded-2xl border bg-card text-xs space-y-1" data-testid="unbilled-summary">
      <p className="font-bold text-sm">Unbilled</p>
      {u.hours && (
        <>
          <p><strong>{u.hours.totalHours} h</strong> approved and not invoiced
            {u.hours.totalValue !== null ? <> · value <InvoiceAmount amount={u.hours.totalValue} currency={u.currency} className="font-bold" /></> : ' · value unknown until every rate is set'}
            {u.hours.firstDate && <> · {formatDate(u.hours.firstDate)} – {formatDate(u.hours.lastDate as string)}</>}</p>
          {u.hours.missingRates.length > 0 && <p className="text-destructive">No billing rate: {u.hours.missingRates.map((m) => `${m.employeeName} (${m.hours} h)`).join(', ')}</p>}
          {u.hours.pendingApprovalHours > 0 && <p className="text-muted-foreground">{u.hours.pendingApprovalHours} h awaiting approval are not billable yet.</p>}
        </>
      )}
      {u.milestones && (
        <p>{u.milestones.length} completed milestone(s) not invoiced
          {u.milestonesValue !== null && u.milestonesValue !== undefined && u.milestones.length > 0 && <> · <InvoiceAmount amount={u.milestonesValue} currency={u.currency} className="font-bold" /></>}</p>
      )}
      {u.retainerPeriods && (
        <p>{u.retainerPeriods.filter((r) => !r.invoiced).length} retainer month(s) due and not invoiced
          {u.retainerPeriods.some((r) => !r.invoiced) && <> ({u.retainerPeriods.filter((r) => !r.invoiced).map((r) => r.period).join(', ')})</>}</p>
      )}
    </div>
  );
};

/** The project's invoices and what is still unbilled. */
export const ProjectInvoicesTab: React.FC<{ project: Project }> = ({ project }) => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canDraft = hasPermission(PERMISSIONS.INVOICES_DRAFT) && (hasPermission(PERMISSIONS.INVOICES_VIEW) || project.canManage) && project.status !== 'Draft';
  const invoices = useInvoices({ projectId: project.id });
  const rows = invoices.data?.rows ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="flex-1"><UnbilledSummary project={project} /></div>
        {canDraft && (
          <Button size="sm" className="gap-1.5" onClick={() => navigate(`/billing/invoices/new?projectId=${project.id}`)}><FilePlus2 className="h-4 w-4" /> New invoice</Button>
        )}
      </div>
      <DataLoadError show={invoices.isError} what="The project's invoices" onRetry={() => { void invoices.refetch(); }} />
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Invoice</th><th className="p-2">Date</th><th className="p-2 text-right">Total</th>
            <th className="p-2 text-right">Balance due</th><th className="p-2">Status</th></tr></thead>
          <tbody>
            {invoices.isLoading && <tr><td colSpan={5} className="p-3 text-muted-foreground">Loading…</td></tr>}
            {!invoices.isLoading && rows.length === 0 && <tr><td colSpan={5} className="p-3 text-muted-foreground">No invoice yet.</td></tr>}
            {rows.map((i) => (
              <tr key={i.id} className="border-b border-border/50 cursor-pointer hover:bg-muted/40" onClick={() => navigate(`/billing/invoices/${i.id}`)} data-testid="project-invoice-row">
                <td className="p-2 font-mono font-bold">{invoiceRef(i)}</td>
                <td className="p-2">{i.invoiceDate ? formatDate(i.invoiceDate) : 'Not issued'}</td>
                <td className="p-2 text-right">{i.totals.total === null ? <span className="text-muted-foreground">Tax not confirmed</span> : <InvoiceAmount amount={i.totals.total} currency={i.currency} />}</td>
                <td className="p-2 text-right">{i.balanceDue === null ? '—' : <InvoiceAmount amount={i.balanceDue} currency={i.currency} />}</td>
                <td className="p-2"><InvoiceStatusBadge invoice={i} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
