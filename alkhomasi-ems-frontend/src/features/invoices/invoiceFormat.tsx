import React from 'react';
import { Badge } from '../../components/ui/Badge';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency';
import type { CreditNoteStatus, Invoice, InvoiceStatus, PaymentMode, ReminderFlags, TaxRegime } from '../../types/invoices';

type Variant = 'default' | 'secondary' | 'destructive' | 'success' | 'warning' | 'info' | 'outline';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  Draft: 'Draft', PendingApproval: 'Awaiting approval', Approved: 'Approved', Issued: 'Issued',
  PartiallyPaid: 'Partially paid', Paid: 'Paid', Cancelled: 'Cancelled',
};
export const invoiceStatusVariant = (s: InvoiceStatus): Variant =>
  ({ Draft: 'outline', PendingApproval: 'warning', Approved: 'info', Issued: 'default', PartiallyPaid: 'warning', Paid: 'success', Cancelled: 'secondary' } as const)[s];

export const CREDIT_NOTE_STATUS_LABEL: Record<CreditNoteStatus, string> = {
  PendingApproval: 'Awaiting approval', Approved: 'Approved', Issued: 'Issued', Cancelled: 'Cancelled',
};
export const creditNoteStatusVariant = (s: CreditNoteStatus): Variant =>
  ({ PendingApproval: 'warning', Approved: 'info', Issued: 'success', Cancelled: 'secondary' } as const)[s];

export const TAX_REGIME_LABEL: Record<TaxRegime, string> = {
  IntraState: 'Intra-state (CGST + SGST)', InterState: 'Inter-state (IGST)', Export: 'Export under LUT (zero-rated)',
};

export const PAYMENT_MODES: PaymentMode[] = ['NEFT', 'RTGS', 'IMPS', 'Cheque', 'UPI', 'SWIFT', 'Other'];

export const TRAIL_LABEL: Record<string, string> = {
  draft: 'Drafted', recompute: 'Recomputed', notes: 'Notes edited', line_add: 'Line added', line_update: 'Line changed', line_remove: 'Line removed',
  exchange_rate: 'Exchange rate recorded', submit: 'Submitted for approval', return_to_draft: 'Returned to draft', approve: 'Approved',
  issue: 'Issued', cancel: 'Cancelled', payment: 'Payment recorded', tds: 'TDS recorded', tds_certificate: 'TDS certificate updated',
  credit_note: 'Credit note issued', create: 'Raised', reminders_paused: 'Payment reminders paused', reminders_resumed: 'Payment reminders resumed',
};

/** "Reminders paused", "No contact email", "Client opted out" — why an open invoice is not being chased. */
export const ReminderFlagBadges: React.FC<{ flags: ReminderFlags }> = ({ flags }) => (
  <span className="inline-flex flex-wrap gap-1" data-testid="reminder-flags">
    {flags.paused && <Badge variant="warning">Reminders paused</Badge>}
    {flags.noContactEmail && <Badge variant="destructive">No contact email</Badge>}
    {flags.clientOptedOut && <Badge variant="secondary">Client opted out of reminders</Badge>}
    {flags.clientPreferenceUnset && <Badge variant="secondary">Reminder choice not recorded</Badge>}
  </span>
);

/**
 * An invoice figure in its own currency. A foreign currency is marked as
 * such so it is never read as rupees; a missing figure is "—".
 */
export const InvoiceAmount: React.FC<{ amount: number | null | undefined; currency: string; className?: string }> = ({ amount, currency, className }) => {
  const text = formatInvoiceAmount(amount, currency);
  if (currency === 'INR' || text === '—') return <span className={className}>{text}</span>;
  return <span className={className} data-foreign-currency={currency} title={`In ${currency}`}>{text}</span>;
};

/** Words for an amount; tagged like a foreign figure when the currency is not INR. */
export const AmountWords: React.FC<{ words: string | null | undefined; currency: string; className?: string }> = ({ words, currency, className }) => {
  if (!words) return null;
  return currency === 'INR'
    ? <span className={className}>{words}</span>
    : <span className={className} data-foreign-currency={currency}>{words}</span>;
};

export const InvoiceStatusBadge: React.FC<{ invoice: Pick<Invoice, 'status' | 'overdue' | 'daysOverdue'> }> = ({ invoice }) => (
  <span className="inline-flex flex-wrap gap-1">
    <Badge variant={invoiceStatusVariant(invoice.status)} className="whitespace-nowrap">{INVOICE_STATUS_LABEL[invoice.status]}</Badge>
    {invoice.overdue && <Badge variant="destructive" className="whitespace-nowrap">Overdue {invoice.daysOverdue} d</Badge>}
  </span>
);

/** The invoice's reference: its number once issued, otherwise that it is a draft. */
export const invoiceRef = (inv: Pick<Invoice, 'number' | 'projectCode'>) => inv.number ?? `Draft · ${inv.projectCode}`;

/** Opens server-rendered HTML in a new tab to print, or saves it (the F&F statement pattern). */
export function openDocument(html: string, fileName: string, download: boolean) {
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } else {
    const w = window.open(url, '_blank');
    w?.addEventListener('load', () => w.print());
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
