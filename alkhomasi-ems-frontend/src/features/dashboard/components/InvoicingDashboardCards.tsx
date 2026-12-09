import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ReceiptIndianRupee, Timer } from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { useInvoicingSummary } from '../../invoices/useInvoicesData';
import { InvoiceAmount } from '../../invoices/invoiceFormat';

/*
 * Currency precision: these cards show billing figures, which follow the
 * billing rule (always with paise, as on invoices, the invoice list and
 * receivables) via InvoiceAmount. Payroll, budget and other dashboard figures
 * keep formatCurrency (paise only when there are any).
 */

/** Finance: what is outstanding and overdue, and what waits for approval or issue. */
export const FinanceInvoicingCard: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const allowed = hasPermission(PERMISSIONS.INVOICES_VIEW);
  const summary = useInvoicingSummary(allowed);
  if (!allowed) return null;
  const f = summary.data?.finance;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border ${f?.overdueCount ? 'border-destructive/40 bg-destructive/5' : 'bg-card'}`} data-testid="finance-invoicing-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ReceiptIndianRupee className="h-4 w-4 text-primary" />
        <strong>Receivables</strong>
        {summary.isError && <span className="text-xs text-destructive">could not be loaded</span>}
        {f && (
          <>
            <Badge variant="outline"><InvoiceAmount amount={f.outstandingInr} currency="INR" />&nbsp;outstanding</Badge>
            <Badge variant={f.overdueCount ? 'destructive' : 'success'}>{f.overdueCount} overdue</Badge>
            <Badge variant={f.pendingApprovalCount + f.awaitingIssueCount ? 'warning' : 'outline'}>{f.pendingApprovalCount} to approve · {f.awaitingIssueCount} to issue</Badge>
            {f.unconvertedCount > 0 && <Badge variant="warning">{f.unconvertedCount} export balance(s) without a rate</Badge>}
          </>
        )}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => navigate('/billing/receivables')}>Receivables</Button>
        <Button size="sm" onClick={() => navigate('/billing/invoices')}>Invoices</Button>
      </div>
    </div>
  );
};

/** A project manager's unbilled work on their own projects. */
export const UnbilledWorkCard: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const allowed = hasPermission(PERMISSIONS.INVOICES_DRAFT) && hasPermission(PERMISSIONS.INVOICES_VIEW_OWN) && !hasPermission(PERMISSIONS.INVOICES_VIEW);
  const summary = useInvoicingSummary(allowed);
  if (!allowed) return null;
  const pm = summary.data?.projectManager;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border bg-card" data-testid="pm-unbilled-card">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Timer className="h-4 w-4 text-primary" />
        <strong>Unbilled on your projects</strong>
        {summary.isError && <span className="text-xs text-destructive">could not be loaded</span>}
        {pm && (
          <>
            <Badge variant="outline">{pm.unbilledHours} h approved, not invoiced</Badge>
            {pm.unbilledValue.map((v) => <Badge key={v.currency} variant="secondary"><InvoiceAmount amount={v.value} currency={v.currency} /></Badge>)}
            {pm.completedMilestones > 0 && <Badge variant="outline">{pm.completedMilestones} milestone(s)</Badge>}
            {pm.retainerMonths > 0 && <Badge variant="outline">{pm.retainerMonths} retainer month(s)</Badge>}
            {pm.missingRateHours > 0 && <Badge variant="destructive">{pm.missingRateHours} h without a rate</Badge>}
            {pm.draftCount > 0 && <Badge variant="warning">{pm.draftCount} draft(s)</Badge>}
          </>
        )}
      </div>
      <Button size="sm" onClick={() => navigate('/billing/invoices/new')}>New invoice</Button>
    </div>
  );
};
