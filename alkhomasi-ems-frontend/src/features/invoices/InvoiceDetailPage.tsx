import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle, BadgeCheck, Ban, Download, FileDown, FileMinus, HandCoins, History, Landmark, Mail, Plus, Printer, RefreshCw, Send, Trash2, Undo2,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Tabs } from '../../components/ui/Tabs';
import { StateView, DataLoadError } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import { formatExchangeRate } from '../../utils/invoiceCurrency';
import { invoicesService } from '../../services/invoices.service';
import { queryKeys } from '../../lib/queryKeys';
import type { Invoice, InvoiceLine } from '../../types/invoices';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { TextDialog } from '../projects/ProjectDialogs';
import { useInvoice, useInvoiceMutation, usePdfDownload } from './useInvoicesData';
import {
  AmountWords, CREDIT_NOTE_STATUS_LABEL, InvoiceAmount, InvoiceStatusBadge, TAX_REGIME_LABEL, TRAIL_LABEL, creditNoteStatusVariant, invoiceRef, openDocument,
} from './invoiceFormat';
import { CreditNoteDialog, EmailDialog, ExchangeRateDialog, ManualLineDialog, PaymentDialog, TdsDialog } from './InvoiceDialogs';
import { InvoiceRemindersPanel } from './InvoiceRemindersPanel';
import { ReminderFlagBadges } from './invoiceFormat';

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="space-y-0.5">
    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">{label}</span>
    <div className="text-sm text-foreground">{children}</div>
  </div>
);

const PartyCard: React.FC<{ title: string; invoice: Invoice; which: 'supplier' | 'recipient' }> = ({ title, invoice, which }) => {
  const p = invoice[which];
  const gst = which === 'recipient' && invoice.kind === 'ExportInvoice'
    ? 'Not applicable (export)'
    : p?.gstin ?? (which === 'recipient' ? 'Unregistered (B2C)' : 'Not recorded');
  return (
    <div className="p-4 rounded-2xl border bg-card text-xs space-y-1" data-testid={`party-${which}`}>
      <p className="text-[10px] uppercase font-bold text-muted-foreground">{title}</p>
      <p className="font-bold text-sm text-foreground">{p?.legalName || p?.name || 'Not recorded'}</p>
      <p className="text-muted-foreground">{[p?.address?.line1, p?.address?.line2, p?.address?.city, p?.address?.state, p?.address?.postalCode].filter(Boolean).join(', ') || 'Address not recorded'}</p>
      <p>GSTIN: <span className="font-mono font-bold">{gst}</span></p>
      {p?.address?.stateCode && <p>State code: {p.address.stateCode}</p>}
    </div>
  );
};

const taxCell = (l: InvoiceLine, value: number | null, rate: number | null, currency: string) => {
  if (l.taxBlocked) return <span className="text-amber-700 dark:text-amber-400">Rate not confirmed</span>;
  return <><InvoiceAmount amount={value} currency={currency} />{rate !== null && <div className="text-[10px] text-muted-foreground">@ {rate}%</div>}</>;
};

const LinesTab: React.FC<{ invoice: Invoice }> = ({ invoice }) => {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<InvoiceLine | null>(null);
  const addLine = useInvoiceMutation((line: Parameters<typeof invoicesService.addLine>[1]) => invoicesService.addLine(invoice.id, line),
    { success: 'Line added', failure: 'Could not add the line' });
  const removeLine = useInvoiceMutation(({ lineId, reason }: { lineId: string; reason: string }) => invoicesService.removeLine(invoice.id, lineId, reason),
    { success: 'Line removed and its source released', failure: 'Could not remove the line' });
  const c = invoice.currency;
  const intra = invoice.taxRegime === 'IntraState';
  const exportInvoice = invoice.kind === 'ExportInvoice';
  const t = invoice.totals;
  return (
    <div className="space-y-4">
      {invoice.can.edit && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add manual line</Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-xs" data-testid="invoice-lines">
          <thead>
            <tr className="text-left text-muted-foreground border-b">
              <th className="p-2 font-bold">Description</th><th className="p-2 font-bold">SAC</th><th className="p-2 font-bold">Basis</th>
              <th className="p-2 font-bold text-right">Taxable value</th>
              {exportInvoice ? <th className="p-2 font-bold text-right">IGST</th> : intra
                ? <><th className="p-2 font-bold text-right">CGST</th><th className="p-2 font-bold text-right">SGST</th></>
                : <th className="p-2 font-bold text-right">IGST</th>}
              {invoice.can.edit && <th className="p-2" />}
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => (
              <tr key={l.id} className="border-b border-border/50" data-testid="invoice-line">
                <td className="p-2 min-w-[14rem]"><p className="font-bold text-foreground">{l.description}</p>
                  {l.manualReason && <p className="text-[10px] text-muted-foreground">Manual: {l.manualReason}</p>}</td>
                <td className="p-2 font-mono">{l.sacCode ?? <span className="text-destructive">Missing</span>}</td>
                <td className="p-2 whitespace-nowrap">{c === 'INR' ? l.basis : <span data-foreign-currency={c}>{l.basis}</span>}</td>
                <td className="p-2 text-right"><InvoiceAmount amount={l.amount} currency={c} className="font-bold" /></td>
                {exportInvoice ? <td className="p-2 text-right text-muted-foreground">Zero-rated</td> : intra
                  ? <><td className="p-2 text-right">{taxCell(l, l.cgst, l.taxRate === null ? null : l.taxRate / 2, c)}</td><td className="p-2 text-right">{taxCell(l, l.sgst, l.taxRate === null ? null : l.taxRate / 2, c)}</td></>
                  : <td className="p-2 text-right">{taxCell(l, l.igst, l.taxRate, c)}</td>}
                {invoice.can.edit && (
                  <td className="p-2 text-right">
                    <Button aria-label={`Remove ${l.description}`} variant="ghost" size="sm" onClick={() => setRemoving(l)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl border bg-card text-xs space-y-1.5" data-testid="tax-summary">
          <p className="font-bold text-sm">Tax summary</p>
          <p className="text-muted-foreground">{invoice.taxRegime ? TAX_REGIME_LABEL[invoice.taxRegime] : 'Place of supply not known'}</p>
          <div className="flex justify-between"><span>Taxable value</span><InvoiceAmount amount={t.taxable} currency={c} /></div>
          {exportInvoice ? <div className="flex justify-between"><span>IGST</span><span>Zero-rated under LUT</span></div> : intra ? (
            <>
              <div className="flex justify-between"><span>CGST</span>{t.cgst === null ? <span className="text-amber-700 dark:text-amber-400">Rate not confirmed</span> : <InvoiceAmount amount={t.cgst} currency={c} />}</div>
              <div className="flex justify-between"><span>SGST</span>{t.sgst === null ? <span className="text-amber-700 dark:text-amber-400">Rate not confirmed</span> : <InvoiceAmount amount={t.sgst} currency={c} />}</div>
            </>
          ) : <div className="flex justify-between"><span>IGST</span>{t.igst === null ? <span className="text-amber-700 dark:text-amber-400">Rate not confirmed</span> : <InvoiceAmount amount={t.igst} currency={c} />}</div>}
          {Boolean(t.roundOff) && <div className="flex justify-between"><span>Round off</span><InvoiceAmount amount={t.roundOff} currency={c} /></div>}
          <div className="flex justify-between border-t pt-1.5 text-sm font-black"><span>Invoice total</span>
            {t.total === null ? <span className="text-amber-700 dark:text-amber-400">Not known until GST is confirmed</span> : <InvoiceAmount amount={t.total} currency={c} />}</div>
          <AmountWords words={invoice.amountInWords} currency={c} className="block text-muted-foreground italic" />
        </div>
        {exportInvoice && (
          <div className="p-4 rounded-2xl border bg-card text-xs space-y-1.5">
            <p className="font-bold text-sm">Export</p>
            <p>Supply meant for export under Letter of Undertaking without payment of IGST.</p>
            <p>LUT ARN: {invoice.lut?.arn ?? (invoice.number ? 'Not recorded' : 'Taken from Settings › Invoicing at issue')}</p>
            <p>Exchange rate: {invoice.exchangeRate?.rate
              ? <>1 <span data-foreign-currency={c}>{c}</span> = {formatExchangeRate(invoice.exchangeRate.rate)} ({invoice.exchangeRate.source}, {formatDate(invoice.exchangeRate.asOf as string)})</>
              : <span className="text-amber-700 dark:text-amber-400">Not recorded — finance records it before issue</span>}</p>
            <p>INR equivalent: <InvoiceAmount amount={t.totalInr} currency="INR" className="font-bold" /></p>
          </div>
        )}
      </div>
      <ManualLineDialog key={adding ? 'open' : 'closed'} isOpen={adding} currency={c} defaultSac={invoice.lines.find((l) => l.sacCode)?.sacCode ?? null}
        onClose={() => setAdding(false)} onConfirm={(line) => addLine.mutateAsync(line)} />
      <TextDialog isOpen={Boolean(removing)} title={`Remove "${removing?.description ?? ''}"`}
        description="Its hours, milestone or retainer month are released so they can be billed again." confirmLabel="Remove line" destructive
        onClose={() => setRemoving(null)} onConfirm={(reason) => removeLine.mutateAsync({ lineId: (removing as InvoiceLine).id, reason })} />
    </div>
  );
};

const PaymentsTab: React.FC<{ invoice: Invoice }> = ({ invoice }) => {
  const c = invoice.currency;
  const { hasPermission } = useAuth();
  const canRecord = hasPermission(PERMISSIONS.INVOICES_RECORD_PAYMENT);
  const certificate = useInvoiceMutation(({ tdsId, quarter }: { tdsId: string; quarter: string }) =>
    invoicesService.updateTdsCertificate(invoice.id, tdsId, { certificateStatus: 'Received', quarter }), { success: 'Certificate marked received', failure: 'Could not update the certificate' });
  const [receiving, setReceiving] = useState<string | null>(null);
  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[['Invoice total', invoice.totals.total], ['Received', invoice.amountPaid], ['TDS', invoice.tdsTotal], ['Credited', invoice.creditedTotal]].map(([label, v]) => (
          <div key={label as string} className="p-3 rounded-xl border bg-card"><span className="text-[10px] uppercase font-bold text-muted-foreground">{label}</span>
            <p className="font-black text-base"><InvoiceAmount amount={v as number | null} currency={c} /></p></div>
        ))}
      </div>
      <div className="p-3 rounded-xl border bg-card flex flex-wrap items-center justify-between gap-2" data-testid="balance-due">
        <span className="font-bold">Balance due</span>
        <span className="text-right"><InvoiceAmount amount={invoice.balanceDue} currency={c} className="font-black text-base" />
          <AmountWords words={invoice.balanceInWords} currency={c} className="block text-muted-foreground" /></span>
      </div>
      <div className="rounded-2xl border bg-card overflow-x-auto">
        <table className="w-full">
          <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Payment date</th><th className="p-2">Mode</th><th className="p-2">Reference</th><th className="p-2 text-right">Amount</th><th className="p-2">Recorded by</th></tr></thead>
          <tbody>
            {invoice.payments.length === 0 && <tr><td colSpan={5} className="p-3 text-muted-foreground">No payment recorded.</td></tr>}
            {invoice.payments.map((p) => (
              <tr key={p.id} className="border-b border-border/50"><td className="p-2">{formatDate(p.date)}</td><td className="p-2">{p.mode}</td><td className="p-2 font-mono">{p.reference}</td>
                <td className="p-2 text-right"><InvoiceAmount amount={p.amount} currency={c} className="font-bold" />
                  {p.bankCharges !== null && <div className="text-[10px] text-muted-foreground">Bank charges <InvoiceAmount amount={p.bankCharges} currency={c} /></div>}
                  {p.inrRealised !== null && <div className="text-[10px] text-muted-foreground">Realised <InvoiceAmount amount={p.inrRealised} currency="INR" /></div>}</td>
                <td className="p-2">{p.recordedBy}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {invoice.kind === 'TaxInvoice' && (
        <div className="rounded-2xl border bg-card overflow-x-auto">
          <table className="w-full">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">TDS section</th><th className="p-2">Rate</th><th className="p-2 text-right">Amount</th><th className="p-2">Deducted on</th><th className="p-2">Certificate</th><th className="p-2" /></tr></thead>
            <tbody>
              {invoice.tds.length === 0 && <tr><td colSpan={6} className="p-3 text-muted-foreground">No TDS recorded.</td></tr>}
              {invoice.tds.map((t) => (
                <tr key={t.id} className="border-b border-border/50"><td className="p-2 font-mono">{t.section}</td><td className="p-2">{t.ratePercent}%</td>
                  <td className="p-2 text-right"><InvoiceAmount amount={t.amount} currency={c} /></td><td className="p-2">{formatDate(t.deductedOn)}</td>
                  <td className="p-2"><Badge variant={t.certificateStatus === 'Received' ? 'success' : 'warning'}>{t.certificateStatus}{t.quarter ? ` · ${t.quarter}` : ''}</Badge></td>
                  <td className="p-2 text-right">{t.certificateStatus === 'Pending' && canRecord && (
                    <Button size="sm" variant="outline" onClick={() => setReceiving(t.id)}>Mark received</Button>)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <TextDialog isOpen={Boolean(receiving)} title="TDS certificate received" description="Enter the quarter the certificate covers, e.g. Q3 2026-27."
        label="Quarter (required)" confirmLabel="Mark received" onClose={() => setReceiving(null)}
        onConfirm={(quarter) => certificate.mutateAsync({ tdsId: receiving as string, quarter })} />
    </div>
  );
};

const TrailTab: React.FC<{ invoice: Invoice }> = ({ invoice }) => (
  <ol className="space-y-2">
    {invoice.trail.map((t, i) => (
      <li key={`${t.action}-${i}`} className="p-3 rounded-xl border bg-card text-xs flex items-start gap-2">
        <History className="h-4 w-4 text-primary mt-0.5 shrink-0" />
        <div><p className="text-foreground font-bold">{TRAIL_LABEL[t.action] ?? t.action}{t.toStatus && t.fromStatus !== t.toStatus ? ` → ${t.toStatus}` : ''}</p>
          {t.note && <p className="text-muted-foreground">{t.note}</p>}
          <p className="text-muted-foreground">{t.by} · {formatDate(t.at)}</p></div>
      </li>
    ))}
  </ol>
);

const PreviewTab: React.FC<{ invoice: Invoice }> = ({ invoice }) => {
  const doc = useQuery({ queryKey: [...queryKeys.invoices.detail(invoice.id), 'document', invoice.status], queryFn: () => invoicesService.document(invoice.id) });
  if (doc.isError) return <DataLoadError what="The invoice document" onRetry={() => { void doc.refetch(); }} />;
  if (!doc.data) return <p className="text-xs text-muted-foreground">Rendering…</p>;
  return <iframe title="Invoice document" sandbox="" srcDoc={doc.data.html} className="w-full h-[900px] rounded-2xl border bg-white" />;
};

/** One invoice: lines with their basis, tax, payments and TDS, credit notes, trail and the printable document. */
export const InvoiceDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const invoice = useInvoice(id);
  const [tab, setTab] = useState('lines');
  const [dialog, setDialog] = useState<null | 'payment' | 'tds' | 'rate' | 'credit' | 'email' | 'cancel' | 'return'>(null);
  const inv = invoice.data;
  const submit = useInvoiceMutation(() => invoicesService.submit(id as string), { success: 'Submitted for approval', failure: 'Could not submit the invoice' });
  const approve = useInvoiceMutation(() => invoicesService.approve(id as string), { success: 'Invoice approved', failure: 'Could not approve the invoice' });
  const issue = useInvoiceMutation(() => invoicesService.issue(id as string), { success: (r) => `Invoice ${r.number} issued`, failure: 'The invoice cannot be issued' });
  const recompute = useInvoiceMutation(() => invoicesService.recompute(id as string), { success: 'Recomputed with the current settings', failure: 'Could not recompute' });
  const cancel = useInvoiceMutation((reason: string) => invoicesService.cancel(id as string, reason), { success: 'Draft cancelled; its sources are released', failure: 'Could not cancel the draft' });
  const back = useInvoiceMutation((reason: string) => invoicesService.returnToDraft(id as string, reason), { success: 'Returned to draft', failure: 'Could not return it to draft' });
  const pay = useInvoiceMutation((input: Parameters<typeof invoicesService.recordPayment>[1]) => invoicesService.recordPayment(id as string, input),
    { success: 'Payment recorded', failure: 'Could not record the payment' });
  const tds = useInvoiceMutation((input: Parameters<typeof invoicesService.recordTds>[1]) => invoicesService.recordTds(id as string, input),
    { success: 'TDS recorded', failure: 'Could not record the TDS' });
  const rate = useInvoiceMutation((input: { rate: number; source: string; asOf: string }) => invoicesService.setExchangeRate(id as string, input),
    { success: 'Exchange rate recorded', failure: 'Could not record the rate' });
  const credit = useInvoiceMutation((input: Parameters<typeof invoicesService.createCreditNote>[1]) => invoicesService.createCreditNote(id as string, input),
    { success: 'Credit note raised for approval', failure: 'Could not raise the credit note' });
  const email = useInvoiceMutation((input: { to: string | null; message: string }) => invoicesService.email(id as string, input),
    { success: (r) => `Invoice emailed to ${r.to}`, failure: 'The invoice was not emailed' });

  const print = async (download: boolean) => {
    const d = await invoicesService.document(id as string);
    openDocument(d.html, d.fileName, download);
  };
  const pdf = usePdfDownload();

  const tabs = [
    { id: 'lines', label: 'Invoice', badge: inv?.lines.length },
    { id: 'payments', label: 'Payments & TDS', badge: inv ? inv.payments.length + inv.tds.length : undefined },
    { id: 'credits', label: 'Credit notes', badge: inv?.creditNotes?.length },
    ...(inv?.number ? [{ id: 'reminders', label: 'Reminders' }] : []),
    { id: 'trail', label: 'Approval trail' },
    { id: 'preview', label: 'Print view' },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Billing' }, { label: 'Invoices', href: '/billing/invoices' }, { label: inv ? invoiceRef(inv) : 'Invoice' }]} />
      <StateView isLoading={invoice.isLoading} isError={invoice.isError} errorMessage={invoice.error instanceof Error ? invoice.error.message : undefined}
        onRetry={() => { void invoice.refetch(); }} skeletonType="detail">
        {inv && (
          <>
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-black tracking-tight text-foreground" data-testid="invoice-ref">{invoiceRef(inv)}</h1>
                  <InvoiceStatusBadge invoice={inv} />
                  {inv.number && inv.reminderFlags && <ReminderFlagBadges flags={inv.reminderFlags} />}
                  <Badge variant="outline">{inv.kind === 'ExportInvoice' ? 'Export invoice' : `Tax invoice · ${inv.supplyType}`}</Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {inv.recipient?.name} · <button type="button" className="underline" onClick={() => navigate(`/projects/${inv.projectId}`)}>{inv.projectCode} {inv.projectName}</button>
                  {inv.periodFrom && <> · {formatDate(inv.periodFrom)} – {formatDate(inv.periodTo as string)}</>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {inv.can.submit && <Button size="sm" className="gap-1.5" isLoading={submit.isPending} onClick={() => submit.mutate(undefined)}><Send className="h-4 w-4" /> Submit for approval</Button>}
                {inv.can.approve && <Button size="sm" className="gap-1.5" isLoading={approve.isPending} onClick={() => approve.mutate(undefined)}><BadgeCheck className="h-4 w-4" /> Approve</Button>}
                {inv.can.issue && <Button size="sm" className="gap-1.5" isLoading={issue.isPending} onClick={() => issue.mutate(undefined)}><Landmark className="h-4 w-4" /> Issue invoice</Button>}
                {inv.can.setExchangeRate && <Button size="sm" variant="outline" onClick={() => setDialog('rate')}>Record exchange rate</Button>}
                {inv.can.edit && <Button size="sm" variant="outline" className="gap-1.5" isLoading={recompute.isPending} onClick={() => recompute.mutate(undefined)}><RefreshCw className="h-4 w-4" /> Recompute</Button>}
                {inv.can.returnToDraft && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog('return')}><Undo2 className="h-4 w-4" /> Return to draft</Button>}
                {inv.can.recordPayment && <Button size="sm" className="gap-1.5" onClick={() => setDialog('payment')}><HandCoins className="h-4 w-4" /> Record payment</Button>}
                {inv.can.recordTds && <Button size="sm" variant="outline" onClick={() => setDialog('tds')}>Record TDS</Button>}
                {inv.can.creditNote && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog('credit')}><FileMinus className="h-4 w-4" /> Credit note</Button>}
                {inv.can.email && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog('email')}><Mail className="h-4 w-4" /> Email</Button>}
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void print(false); }}><Printer className="h-4 w-4" /> Print</Button>
                <Button size="sm" variant="outline" className="gap-1.5" isLoading={pdf.isPending}
                  onClick={() => pdf.mutate({ key: inv.id, fetchFile: () => invoicesService.pdf(inv.id) })}><FileDown className="h-4 w-4" /> Download PDF</Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void print(true); }}><Download className="h-4 w-4" /> Download HTML</Button>
                {inv.can.cancel && <Button size="sm" variant="destructive" className="gap-1.5" onClick={() => setDialog('cancel')}><Ban className="h-4 w-4" /> Cancel draft</Button>}
              </div>
            </div>

            {inv.issueBlockers && inv.issueBlockers.length > 0 && (
              <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-1" data-testid="issue-gate">
                <p className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />
                  Before it can be issued ({inv.issueBlockers.length})</p>
                <ul className="list-disc pl-5">{inv.issueBlockers.map((b) => <li key={`${b.field}-${b.message}`}>{b.message}</li>)}</ul>
                <p className="text-muted-foreground">GST rates are signed off by finance on the server; the LUT and bank account are entered in Settings › Invoicing.</p>
              </div>
            )}
            {inv.status === 'Cancelled' && inv.cancelReason && (
              <div className="p-3 rounded-2xl border bg-muted/40 text-xs">Cancelled: {inv.cancelReason}</div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <PartyCard title="Supplier" invoice={inv} which="supplier" />
              <PartyCard title="Bill to" invoice={inv} which="recipient" />
              <div className="p-4 rounded-2xl border bg-card grid grid-cols-2 gap-3">
                <Field label="Invoice date">{inv.invoiceDate ? formatDate(inv.invoiceDate) : 'Set at issue'}</Field>
                <Field label="Due date">{inv.dueDate ? formatDate(inv.dueDate) : `${inv.paymentTermsDays ?? '—'} days after issue`}</Field>
                <Field label="Place of supply">{inv.kind === 'ExportInvoice' ? 'Outside India' : inv.placeOfSupply?.stateCode ? `${inv.placeOfSupply.stateName} (${inv.placeOfSupply.stateCode})` : 'Not known'}</Field>
                <Field label="Currency">{inv.currency === 'INR' ? 'INR (₹)' : <span data-foreign-currency={inv.currency}>{inv.currency}</span>}</Field>
                <Field label="E-invoice">{inv.eInvoice?.irn ?? (inv.eInvoice?.status === 'NotApplicable' ? 'Not applicable' : inv.eInvoice?.status)}</Field>
                <Field label="Drafted by">{inv.drafted?.by ?? '—'}</Field>
              </div>
            </div>

            <Tabs tabs={tabs} activeTab={tab} onChange={setTab} />
            <div role="tabpanel" id={`panel-${tab}`}>
              {tab === 'lines' && <LinesTab invoice={inv} />}
              {tab === 'payments' && <PaymentsTab invoice={inv} />}
              {tab === 'credits' && (
                <div className="space-y-2 text-xs">
                  {(inv.creditNotes ?? []).length === 0 && <p className="text-muted-foreground">No credit note against this invoice.</p>}
                  {(inv.creditNotes ?? []).map((n) => (
                    <div key={n.id} className="p-3 rounded-xl border bg-card flex flex-wrap items-center justify-between gap-2" data-testid="invoice-credit-note">
                      <span><span className="font-mono font-bold">{n.number ?? 'Not issued'}</span> · {n.type} · {n.reason}</span>
                      <span className="flex items-center gap-2"><InvoiceAmount amount={n.total} currency={inv.currency} className="font-bold" />
                        <Badge variant={creditNoteStatusVariant(n.status)}>{CREDIT_NOTE_STATUS_LABEL[n.status]}</Badge>
                        <Button size="sm" variant="outline" onClick={() => navigate('/billing/credit-notes')}>Open</Button></span>
                    </div>
                  ))}
                </div>
              )}
              {tab === 'reminders' && inv.number && <InvoiceRemindersPanel invoice={inv} />}
              {tab === 'trail' && <TrailTab invoice={inv} />}
              {tab === 'preview' && <PreviewTab invoice={inv} />}
            </div>

            {dialog === 'payment' && <PaymentDialog isOpen invoice={inv} onClose={() => setDialog(null)} onConfirm={(p) => pay.mutateAsync(p)} />}
            {dialog === 'tds' && <TdsDialog isOpen invoice={inv} onClose={() => setDialog(null)} onConfirm={(t) => tds.mutateAsync(t)} />}
            {dialog === 'rate' && <ExchangeRateDialog isOpen invoice={inv} onClose={() => setDialog(null)} onConfirm={(r) => rate.mutateAsync(r)} />}
            {dialog === 'credit' && <CreditNoteDialog isOpen invoice={inv} onClose={() => setDialog(null)} onConfirm={(c) => credit.mutateAsync(c)} />}
            {dialog === 'email' && <EmailDialog isOpen invoice={inv} onClose={() => setDialog(null)} onConfirm={(e) => email.mutateAsync(e)} />}
            <TextDialog isOpen={dialog === 'cancel'} title="Cancel this draft" description="Its hours, milestones or retainer month are released. An issued invoice is never cancelled this way."
              confirmLabel="Cancel draft" destructive onClose={() => setDialog(null)} onConfirm={(reason) => cancel.mutateAsync(reason)} />
            <TextDialog isOpen={dialog === 'return'} title="Return to draft" description="The approval is withdrawn and the drafter can change the lines."
              confirmLabel="Return to draft" onClose={() => setDialog(null)} onConfirm={(reason) => back.mutateAsync(reason)} />
          </>
        )}
      </StateView>
    </div>
  );
};

export default InvoiceDetailPage;
