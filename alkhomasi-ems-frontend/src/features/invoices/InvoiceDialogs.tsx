import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { todayKey } from '../../config/locale';
import type { CreditNoteType, Invoice, ManualLineInput, PaymentInput, PaymentMode, TdsInput } from '../../types/invoices';
import { InvoiceAmount, PAYMENT_MODES } from './invoiceFormat';

const textareaClass = 'w-full min-h-[70px] rounded-xl border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const positive = (v: string) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0;

/* Every field starts empty: nothing is pre-filled with a guessed amount, date or reference. */

const ErrorLine: React.FC<{ error: string | null }> = ({ error }) => (error
  ? <p role="alert" className="text-xs text-destructive flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {error}</p>
  : null);

function useSubmit(onConfirm: () => Promise<unknown>, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try { await onConfirm(); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

const Footer: React.FC<{ onClose: () => void; busy: boolean; disabled: boolean; label: string; onSubmit: () => void; destructive?: boolean }> = ({
  onClose, busy, disabled, label, onSubmit, destructive = false,
}) => (
  <div className="flex justify-end gap-2">
    <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
    <Button size="sm" variant={destructive ? 'destructive' : 'default'} disabled={disabled} isLoading={busy} onClick={onSubmit}>{label}</Button>
  </div>
);

/** A manual line: what, SAC, quantity × rate, and why it is on the invoice. */
export const ManualLineDialog: React.FC<{ isOpen: boolean; currency: string; defaultSac: string | null; onClose: () => void; onConfirm: (l: ManualLineInput) => Promise<unknown> }> = ({
  isOpen, currency, defaultSac, onClose, onConfirm,
}) => {
  const [description, setDescription] = useState('');
  const [sacCode, setSacCode] = useState(defaultSac ?? '');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const valid = description.trim().length >= 3 && /^99\d{4}$/.test(sacCode) && positive(quantity) && unit.trim() && positive(rate) && reason.trim().length >= 3;
  const { busy, error, submit } = useSubmit(() => onConfirm({
    description: description.trim(), sacCode, quantity: Number(quantity), unit: unit.trim(), rate: Number(rate), reason: reason.trim(),
  }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="lg" title="Add a manual line" description="A line that does not come from hours, a milestone or the retainer. The reason is kept on the invoice trail.">
      <div className="space-y-3">
        <Input label="Description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Input label="SAC" value={sacCode} maxLength={6} onChange={(e) => setSacCode(e.target.value.trim())} helperText={defaultSac ? `Project SAC ${defaultSac}` : 'Six digits, 99xxxx'} />
          <Input label="Quantity" type="number" min={0.01} step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          <Input label="Unit" value={unit} maxLength={30} placeholder="hours, day, licence" onChange={(e) => setUnit(e.target.value)} />
          <Input label={`Rate (${currency})`} type="number" min={0.01} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} />
        </div>
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="manual-line-reason">Reason (required)</label>
        <textarea id="manual-line-reason" className={textareaClass} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={!valid} label="Add line" onSubmit={submit} />
      </div>
    </Dialog>
  );
};

/** A payment received against the balance, in the invoice currency. */
export const PaymentDialog: React.FC<{ isOpen: boolean; invoice: Invoice; onClose: () => void; onConfirm: (p: PaymentInput) => Promise<unknown> }> = ({
  isOpen, invoice, onClose, onConfirm,
}) => {
  const exportInvoice = invoice.kind === 'ExportInvoice';
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PaymentMode | ''>('');
  const [reference, setReference] = useState('');
  const [bankCharges, setBankCharges] = useState('');
  const [inrRealised, setInrRealised] = useState('');
  const [note, setNote] = useState('');
  const valid = isDate(date) && positive(amount) && mode !== '' && reference.trim().length >= 3;
  const { busy, error, submit } = useSubmit(() => onConfirm({
    date, amount: Number(amount), mode: mode as PaymentMode, reference: reference.trim(),
    bankCharges: exportInvoice && bankCharges.trim() ? Number(bankCharges) : null,
    inrRealised: exportInvoice && inrRealised.trim() ? Number(inrRealised) : null, note: note.trim(),
  }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="lg" title={`Record a payment — ${invoice.number}`}
      description="The amount the client paid against this invoice, in its currency.">
      <div className="space-y-3">
        <p className="text-xs">Balance due: <InvoiceAmount amount={invoice.balanceDue} currency={invoice.currency} className="font-bold" /></p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Payment date" type="date" value={date} min={invoice.invoiceDate ?? undefined} max={todayKey()} onChange={(e) => setDate(e.target.value)} />
          <Input label={`Amount (${invoice.currency})`} type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Select label="Mode" value={mode} placeholder="Choose" options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} onChange={(e) => setMode(e.target.value as PaymentMode)} />
          <Input label="Reference (UTR, cheque or transaction no.)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
          {exportInvoice && (
            <>
              <Input label={`Bank charges (${invoice.currency}, optional)`} type="number" min={0} step="0.01" value={bankCharges} onChange={(e) => setBankCharges(e.target.value)}
                helperText="Deducted by the banks from the amount above." />
              <Input label="INR realised (optional)" type="number" min={0.01} step="0.01" value={inrRealised} onChange={(e) => setInrRealised(e.target.value)}
                helperText="Rupees credited to the account, per the FIRC / bank advice." />
            </>
          )}
        </div>
        <Input label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={!valid} label="Record payment" onSubmit={submit} />
      </div>
    </Dialog>
  );
};

/** TDS the client deducted, with the section, rate and the certificate's state. */
export const TdsDialog: React.FC<{ isOpen: boolean; invoice: Invoice; onClose: () => void; onConfirm: (t: TdsInput) => Promise<unknown> }> = ({
  isOpen, invoice, onClose, onConfirm,
}) => {
  const [section, setSection] = useState('');
  const [ratePercent, setRatePercent] = useState('');
  const [amount, setAmount] = useState('');
  const [deductedOn, setDeductedOn] = useState('');
  const [certificateStatus, setCertificateStatus] = useState<'' | 'Pending' | 'Received'>('');
  const [quarter, setQuarter] = useState('');
  const valid = /^\d{3}[A-Za-z]{0,3}$/.test(section.trim()) && positive(ratePercent) && positive(amount) && isDate(deductedOn) && certificateStatus !== ''
    && (certificateStatus !== 'Received' || /^Q[1-4] \d{4}-\d{2}$/.test(quarter.trim()));
  const { busy, error, submit } = useSubmit(() => onConfirm({
    section: section.trim().toUpperCase(), ratePercent: Number(ratePercent), amount: Number(amount), deductedOn,
    certificateStatus: certificateStatus as 'Pending' | 'Received', quarter: quarter.trim() || null, note: '',
  }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="lg" title={`Record TDS — ${invoice.number}`}
      description="Tax deducted at source by the client counts towards settling the invoice; track the Form 16A certificate here.">
      <div className="space-y-3">
        <p className="text-xs">Taxable value: <InvoiceAmount amount={invoice.totals.taxable} currency={invoice.currency} className="font-bold" /> · Balance due: <InvoiceAmount amount={invoice.balanceDue} currency={invoice.currency} /></p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Section" value={section} maxLength={8} placeholder="e.g. 194J" onChange={(e) => setSection(e.target.value)} />
          <Input label="Rate (%)" type="number" min={0.01} max={100} step="0.01" value={ratePercent} onChange={(e) => setRatePercent(e.target.value)} />
          <Input label="Amount deducted (₹)" type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Input label="Deducted on" type="date" value={deductedOn} min={invoice.invoiceDate ?? undefined} max={todayKey()} onChange={(e) => setDeductedOn(e.target.value)} />
          <Select label="Certificate (Form 16A)" value={certificateStatus} placeholder="Choose" options={[{ value: 'Pending', label: 'Pending' }, { value: 'Received', label: 'Received' }]}
            onChange={(e) => setCertificateStatus(e.target.value as 'Pending' | 'Received')} />
          <Input label="Quarter" value={quarter} placeholder="e.g. Q3 2026-27" onChange={(e) => setQuarter(e.target.value)}
            helperText={certificateStatus === 'Received' ? 'Required for a received certificate.' : 'Optional until the certificate is received.'} />
        </div>
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={!valid} label="Record TDS" onSubmit={submit} />
      </div>
    </Dialog>
  );
};

/** Finance records the rate, its source and date; nothing is fetched or defaulted. */
export const ExchangeRateDialog: React.FC<{ isOpen: boolean; invoice: Invoice; onClose: () => void; onConfirm: (r: { rate: number; source: string; asOf: string }) => Promise<unknown> }> = ({
  isOpen, invoice, onClose, onConfirm,
}) => {
  const [rate, setRate] = useState('');
  const [source, setSource] = useState('');
  const [asOf, setAsOf] = useState('');
  const valid = positive(rate) && source.trim().length >= 3 && isDate(asOf);
  const { busy, error, submit } = useSubmit(() => onConfirm({ rate: Number(rate), source: source.trim(), asOf }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="md" title={`Exchange rate — ${invoice.currency} to INR`}
      description="Used for the INR equivalent printed on the export invoice and in receivables.">
      <div className="space-y-3">
        <Input label={`Rupees for 1 ${invoice.currency}`} type="number" min={0.0001} step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} />
        <Input label="Source" value={source} maxLength={200} placeholder="e.g. RBI reference rate, bank TT buying rate" onChange={(e) => setSource(e.target.value)} />
        <Input label="Rate date" type="date" value={asOf} max={todayKey()} onChange={(e) => setAsOf(e.target.value)} />
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={!valid} label="Record rate" onSubmit={submit} />
      </div>
    </Dialog>
  );
};

/** Full (cancels the invoice and releases what it billed) or partial by line and amount. */
export const CreditNoteDialog: React.FC<{
  isOpen: boolean; invoice: Invoice; onClose: () => void;
  onConfirm: (input: { type: CreditNoteType; reason: string; credits: { lineId: string; amount: number }[] }) => Promise<unknown>;
}> = ({ isOpen, invoice, onClose, onConfirm }) => {
  const [type, setType] = useState<CreditNoteType | ''>('');
  const [reason, setReason] = useState('');
  const received = (invoice.amountPaid ?? 0) + (invoice.tdsTotal ?? 0);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const credits = Object.entries(amounts).filter(([, v]) => positive(v)).map(([lineId, v]) => ({ lineId, amount: Number(v) }));
  const valid = type !== '' && reason.trim().length >= 3 && (type === 'Full' || credits.length > 0);
  const { busy, error, submit } = useSubmit(() => onConfirm({ type: type as CreditNoteType, reason: reason.trim(), credits: type === 'Partial' ? credits : [] }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="2xl" title={`Credit note against ${invoice.number}`}
      description="Issued invoices are never edited. GST is reversed in proportion; a full credit note cancels the invoice and frees its hours, milestones or retainer month. Another member of finance approves and issues it.">
      <div className="space-y-3">
        <p className="text-xs">Balance due: <InvoiceAmount amount={invoice.balanceDue} currency={invoice.currency} className="font-bold" />
          {received > 0 && <span className="text-muted-foreground"> · <InvoiceAmount amount={received} currency={invoice.currency} /> already received or deducted as TDS</span>}</p>
        <Select label="Type" value={type} placeholder="Choose" options={[
          // The server refuses a full credit note once money has been received; say so up front.
          ...(received > 0 ? [] : [{ value: 'Full', label: 'Full — cancel the invoice' }]),
          { value: 'Partial', label: 'Partial — by line and amount' },
        ]}
          onChange={(e) => setType(e.target.value as CreditNoteType)} />
        {received > 0 && <p className="text-[11px] text-muted-foreground">A full credit note is not available once payments or TDS are recorded; credit the unpaid part instead.</p>}
        {type === 'Partial' && <p className="text-[11px] text-muted-foreground">Enter the taxable value to credit per line; GST is reversed in proportion, and the credit with its GST cannot exceed the balance due.</p>}
        {type === 'Partial' && (
          <table className="w-full text-xs border rounded-xl">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Line</th><th className="p-2 text-right">Taxable value</th><th className="p-2 text-right">Already credited</th><th className="p-2 text-right">Left to credit</th><th className="p-2">Credit (taxable)</th></tr></thead>
            <tbody>
              {invoice.lines.map((l) => (
                <tr key={l.id} className="border-b border-border/50">
                  <td className="p-2">{l.description}</td>
                  <td className="p-2 text-right"><InvoiceAmount amount={l.amount} currency={invoice.currency} /></td>
                  <td className="p-2 text-right"><InvoiceAmount amount={l.credited?.taxable ?? 0} currency={invoice.currency} /></td>
                  <td className="p-2 text-right"><InvoiceAmount amount={Math.round((l.amount - (l.credited?.taxable ?? 0)) * 100) / 100} currency={invoice.currency} /></td>
                  <td className="p-2 w-36"><Input aria-label={`Credit on ${l.description}`} type="number" min={0.01} step="0.01" value={amounts[l.id] ?? ''}
                    onChange={(e) => setAmounts((a) => ({ ...a, [l.id]: e.target.value }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="credit-note-reason">Reason (required)</label>
        <textarea id="credit-note-reason" className={textareaClass} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={!valid} label="Raise credit note" onSubmit={submit} destructive={type === 'Full'} />
      </div>
    </Dialog>
  );
};

/** Email the issued invoice to the client's contact (or another address). */
export const EmailDialog: React.FC<{ isOpen: boolean; invoice: Invoice; onClose: () => void; onConfirm: (i: { to: string | null; message: string }) => Promise<unknown> }> = ({
  isOpen, invoice, onClose, onConfirm,
}) => {
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const { busy, error, submit } = useSubmit(() => onConfirm({ to: to.trim() || null, message: message.trim() }), onClose);
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="md" title={`Email ${invoice.number}`}
      description={invoice.recipient?.contactEmail ? `Goes to ${invoice.recipient.contactName} <${invoice.recipient.contactEmail}> unless you enter another address.` : 'The client has no contact email; enter one.'}>
      <div className="space-y-3">
        <Input label="To (optional)" type="email" value={to} placeholder={invoice.recipient?.contactEmail || 'name@client.com'} onChange={(e) => setTo(e.target.value)} />
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor="invoice-email-message">Message (optional)</label>
        <textarea id="invoice-email-message" className={textareaClass} value={message} maxLength={2000} onChange={(e) => setMessage(e.target.value)} />
        <ErrorLine error={error} />
        <Footer onClose={onClose} busy={busy} disabled={false} label="Send" onSubmit={submit} />
      </div>
    </Dialog>
  );
};
