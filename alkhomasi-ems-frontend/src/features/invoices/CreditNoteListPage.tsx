import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BadgeCheck, Ban, Download, FileDown, Landmark, Printer, Search } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { StateView } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import { invoicesService } from '../../services/invoices.service';
import type { CreditNote, CreditNoteStatus } from '../../types/invoices';
import { TextDialog } from '../projects/ProjectDialogs';
import { useCreditNotes, useInvoiceMutation, usePdfDownload } from './useInvoicesData';
import { AmountWords, CREDIT_NOTE_STATUS_LABEL, InvoiceAmount, creditNoteStatusVariant, openDocument } from './invoiceFormat';

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' },
  ...(Object.keys(CREDIT_NOTE_STATUS_LABEL) as CreditNoteStatus[]).map((s) => ({ value: s, label: CREDIT_NOTE_STATUS_LABEL[s] }))];

/** Credit notes: the only correction to an issued invoice, approved and issued by a second member of finance. */
export const CreditNoteListPage: React.FC = () => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<CreditNoteStatus | ''>('');
  const [search, setSearch] = useState('');
  const [cancelling, setCancelling] = useState<CreditNote | null>(null);
  const notes = useCreditNotes({ status: status || undefined, search: search.trim() || undefined });
  const approve = useInvoiceMutation((id: string) => invoicesService.approveCreditNote(id), { success: 'Credit note approved', failure: 'Could not approve the credit note' });
  const issue = useInvoiceMutation((id: string) => invoicesService.issueCreditNote(id), { success: (n) => `Credit note ${n.number} issued`, failure: 'Could not issue the credit note' });
  const cancel = useInvoiceMutation(({ id, reason }: { id: string; reason: string }) => invoicesService.cancelCreditNote(id, reason),
    { success: 'Credit note cancelled', failure: 'Could not cancel the credit note' });
  const print = async (id: string, download: boolean) => {
    const d = await invoicesService.creditNoteDocument(id);
    openDocument(d.html, d.fileName, download);
  };
  const pdf = usePdfDownload();
  const rows = notes.data ?? [];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Billing' }, { label: 'Credit Notes' }]} />
      <div className="border-b pb-4">
        <h1 className="text-2xl font-black tracking-tight text-foreground">Credit Notes</h1>
        <p className="text-xs text-muted-foreground mt-1">Raised from an issued invoice. A full credit note cancels the invoice and frees what it billed; GST is reversed in proportion.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 border rounded-xl bg-card shadow-2xs">
        <Input aria-label="Search credit notes" placeholder="Number, invoice or client..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search className="h-4 w-4" />} />
        <Select aria-label="Status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.target.value as CreditNoteStatus | '')} />
      </div>
      <StateView isLoading={notes.isLoading} isError={notes.isError} isEmpty={rows.length === 0} emptyTitle="No credit notes"
        emptyMessage="No credit note has been raised." onRetry={() => { void notes.refetch(); }}>
        <div className="space-y-3">
          {rows.map((n) => (
            <div key={n.id} className="p-4 rounded-2xl border bg-card space-y-2" data-testid="credit-note-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-foreground"><span className="font-mono">{n.number ?? 'Not issued'}</span> · {n.type} credit against{' '}
                    <button type="button" className="underline font-mono" onClick={() => navigate(`/billing/invoices/${n.invoiceId}`)}>{n.invoiceNumber}</button></p>
                  <p className="text-xs text-muted-foreground">{n.clientName} · {n.projectCode}{n.creditNoteDate ? ` · ${formatDate(n.creditNoteDate)}` : ''} · raised by {n.created?.by}</p>
                  <p className="text-xs">{n.reason}</p>
                </div>
                <div className="text-right">
                  <InvoiceAmount amount={n.totals.total} currency={n.currency} className="font-black text-base" />
                  <div className="text-[10px] text-muted-foreground">
                    Taxable <InvoiceAmount amount={n.totals.taxable} currency={n.currency} />
                    {n.taxRegime === 'IntraState' && <> · CGST <InvoiceAmount amount={n.totals.cgst} currency={n.currency} /> · SGST <InvoiceAmount amount={n.totals.sgst} currency={n.currency} /></>}
                    {n.taxRegime === 'InterState' && <> · IGST <InvoiceAmount amount={n.totals.igst} currency={n.currency} /></>}
                  </div>
                  <AmountWords words={n.amountInWords} currency={n.currency} className="block text-[10px] text-muted-foreground italic" />
                  <Badge variant={creditNoteStatusVariant(n.status)} className="mt-1">{CREDIT_NOTE_STATUS_LABEL[n.status]}</Badge>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {n.can.approve && <Button size="sm" className="gap-1.5" onClick={() => approve.mutate(n.id)}><BadgeCheck className="h-4 w-4" /> Approve</Button>}
                {n.can.issue && <Button size="sm" className="gap-1.5" onClick={() => issue.mutate(n.id)}><Landmark className="h-4 w-4" /> Issue credit note</Button>}
                {n.can.cancel && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setCancelling(n)}><Ban className="h-4 w-4" /> Cancel</Button>}
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void print(n.id, false); }}><Printer className="h-4 w-4" /> Print</Button>
                <Button size="sm" variant="outline" className="gap-1.5" isLoading={pdf.isPending && pdf.variables?.key === n.id}
                  onClick={() => pdf.mutate({ key: n.id, fetchFile: () => invoicesService.creditNotePdf(n.id) })}><FileDown className="h-4 w-4" /> Download PDF</Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void print(n.id, true); }}><Download className="h-4 w-4" /> Download HTML</Button>
              </div>
            </div>
          ))}
        </div>
      </StateView>
      <TextDialog isOpen={Boolean(cancelling)} title="Cancel this credit note" description="It has not been issued; the invoice is unchanged." confirmLabel="Cancel credit note" destructive
        onClose={() => setCancelling(null)} onConfirm={(reason) => cancel.mutateAsync({ id: (cancelling as CreditNote).id, reason })} />
    </div>
  );
};

export default CreditNoteListPage;
