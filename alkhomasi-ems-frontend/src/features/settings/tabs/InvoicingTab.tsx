import React, { useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, ReceiptIndianRupee, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { DataLoadError } from '../../../components/common/StateView';
import { InvoicingSettings } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { formatDate } from '../../../lib/utils';
import { useInvoicingConfig } from '../../invoices/useInvoicesData';
import { parseDayList } from '../../../utils/dayList';

interface InvoicingTabProps {
  data: InvoicingSettings;
  onSave: (data: InvoicingSettings) => Promise<void>;
}

/** Number prefixes, the export LUT, the remittance account and the payment-reminder schedule; GST sign-off status is shown, not edited. */
export const InvoicingTab: React.FC<InvoicingTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<InvoicingSettings>(data);
  const [isSaving, setIsSaving] = useState(false);
  const config = useInvoicingConfig();
  const set = <K extends keyof InvoicingSettings>(key: K, value: InvoicingSettings[K]) => setForm((f) => ({ ...f, [key]: value }));
  const [beforeText, setBeforeText] = useState((data.reminderBeforeDueDays ?? []).join(', '));
  const [overdueText, setOverdueText] = useState((data.reminderOverdueDays ?? []).join(', '));
  const before = parseDayList(beforeText, { min: 1, max: 30, maxItems: 3 });
  const overdue = parseDayList(overdueText, { min: 1, max: 365, maxItems: 10 });
  const repeatError = !Number.isInteger(form.reminderRepeatEveryDays) || form.reminderRepeatEveryDays < 0 || form.reminderRepeatEveryDays > 90
    || (form.reminderRepeatEveryDays > 0 && form.reminderRepeatEveryDays < 5) ? 'Every 5 to 90 days, or 0 for no repeats.' : undefined;
  const stopError = !Number.isInteger(form.reminderStopAfterDays) || form.reminderStopAfterDays < 1 || form.reminderStopAfterDays > 365
    ? 'Between 1 and 365 days overdue.'
    : overdue.days && overdue.days.some((d) => d > form.reminderStopAfterDays) ? 'An overdue reminder falls after this day.' : undefined;
  const financeError = form.financeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.financeEmail) ? 'Enter a valid email address.' : undefined;
  const reminderErrors = [before.error, overdue.error, repeatError, stopError, financeError].filter(Boolean);
  const delivery = config.data?.reminders?.delivery;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reminderErrors.length) {
      addToast({ title: 'Check the reminder schedule', message: reminderErrors.join(' '), type: 'error' });
      return;
    }
    try {
      setIsSaving(true);
      // The form starts from the saved settings; only the parsed day lists are added here.
      const saved: InvoicingSettings = { ...form, financeEmail: form.financeEmail.trim(), reminderBeforeDueDays: before.days ?? [], reminderOverdueDays: overdue.days ?? [] };
      await onSave(saved);
      void config.refetch();
      addToast({ title: 'Invoicing settings saved', message: 'Draft invoices pick these up on their next recompute; issued invoices keep what they printed.', type: 'success' });
    } catch (err: unknown) {
      addToast({ title: 'Error', message: (err as Error)?.message || 'Failed to save the invoicing settings.', type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const gst = config.data?.gst;
  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <ReceiptIndianRupee className="h-4 w-4 text-primary" /> Invoicing
            </CardTitle>
            <CardDescription>
              Number series, the Letter of Undertaking for exports and the bank account printed for remittance. Invoices refuse to issue while any of these is missing.
            </CardDescription>
          </div>
          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Invoicing'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-6 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Invoice prefix" value={form.invoicePrefix} maxLength={12} onChange={(e) => set('invoicePrefix', e.target.value.toUpperCase())}
              helperText={`Numbers read ${form.invoicePrefix || '?'}/26-27/0001 and restart each financial year (at most 16 characters).`} />
            <Input label="Credit note prefix" value={form.creditNotePrefix} maxLength={12} onChange={(e) => set('creditNotePrefix', e.target.value.toUpperCase())}
              helperText={`Numbers read ${form.creditNotePrefix || '?'}/26-27/0001.`} />
          </div>
          <fieldset className="space-y-3">
            <legend className="text-xs font-semibold uppercase tracking-wider">Letter of Undertaking (export without IGST)</legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input label="LUT ARN" value={form.lutArn} placeholder="Not set" maxLength={30} onChange={(e) => set('lutArn', e.target.value.toUpperCase().trim())} />
              <Input label="Valid from" type="date" value={form.lutValidFrom} onChange={(e) => set('lutValidFrom', e.target.value)} />
              <Input label="Valid to" type="date" value={form.lutValidTo} min={form.lutValidFrom || undefined} onChange={(e) => set('lutValidTo', e.target.value)} />
            </div>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="text-xs font-semibold uppercase tracking-wider">Remittance bank account (printed on every invoice)</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Input label="Account name" value={form.bankAccountName} placeholder="Not set" onChange={(e) => set('bankAccountName', e.target.value)} />
              <Input label="Bank" value={form.bankName} placeholder="Not set" onChange={(e) => set('bankName', e.target.value)} />
              <Input label="Branch (optional)" value={form.bankBranch} onChange={(e) => set('bankBranch', e.target.value)} />
              <Input label="Account number" value={form.bankAccountNumber} placeholder="Not set" inputMode="numeric" onChange={(e) => set('bankAccountNumber', e.target.value.trim())} />
              <Input label="IFSC" value={form.bankIfsc} placeholder="Not set" maxLength={11} onChange={(e) => set('bankIfsc', e.target.value.toUpperCase().trim())} />
              <Input label="SWIFT / BIC (export invoices)" value={form.bankSwift} placeholder="Not set" maxLength={11} onChange={(e) => set('bankSwift', e.target.value.toUpperCase().trim())} />
            </div>
          </fieldset>
          <Input label="Footer note (optional)" value={form.invoiceFooterNote} maxLength={1000} onChange={(e) => set('invoiceFooterNote', e.target.value)} />
        </CardContent>
      </Card>

      <Card className="border-border shadow-xs" data-testid="reminder-settings">
        <CardHeader>
          <CardTitle className="text-base font-extrabold flex items-center gap-2">
            <BellRing className="h-4 w-4 text-primary" /> Payment reminders
            {delivery && (delivery.available ? <Badge variant="success">Delivering</Badge> : <Badge variant="warning">Not delivering</Badge>)}
          </CardTitle>
          <CardDescription>
            Emails to the client&apos;s billing contact for issued invoices with a balance due, with the invoice PDF attached, copied to the project manager and the finance mailbox. Days are IST calendar days.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Input label="Finance mailbox" type="email" value={form.financeEmail} placeholder="Not set" error={financeError}
              helperText="Copied on every reminder and named as the contact for queries." onChange={(e) => set('financeEmail', e.target.value.trim())} />
            <Input label="Courtesy reminder (days before due)" value={beforeText} error={before.error ?? undefined} placeholder="e.g. 3"
              helperText="Comma-separated; empty for none." onChange={(e) => setBeforeText(e.target.value)} />
            <Input label="Overdue reminders (days after due)" value={overdueText} error={overdue.error ?? undefined} placeholder="e.g. 1, 7, 15, 30"
              helperText="Comma-separated, at most 10." onChange={(e) => setOverdueText(e.target.value)} />
            <Input label="Then repeat every (days)" type="number" min={0} max={90} value={String(form.reminderRepeatEveryDays)} error={repeatError}
              helperText="0 for no repeats." onChange={(e) => set('reminderRepeatEveryDays', e.target.value === '' ? Number.NaN : Number(e.target.value))} />
            <Input label="Stop after (days overdue)" type="number" min={1} max={365} value={String(form.reminderStopAfterDays)} error={stopError}
              onChange={(e) => set('reminderStopAfterDays', e.target.value === '' ? Number.NaN : Number(e.target.value))} />
            <Input label="Send time (IST)" type="time" value={form.reminderSendTimeIST} onChange={(e) => set('reminderSendTimeIST', e.target.value)} />
          </div>
          <DataLoadError show={config.isError} what="The reminder delivery status" onRetry={() => { void config.refetch(); }} />
          {delivery && (
            <div className={`p-3 rounded-xl border ${delivery.available ? 'bg-card' : 'border-amber-500/40 bg-amber-500/10'}`} data-testid="reminder-delivery-status">
              <p className="font-bold">{delivery.mail.configured ? 'Email (SMTP) is configured.' : 'Email is not configured: reminders are recorded as failed until it is.'}</p>
              <p>Worker: {delivery.workerOnline ? `online${delivery.lastHeartbeatAt ? ` (last check-in ${formatDate(delivery.lastHeartbeatAt)})` : ''}` : 'not running or not reachable'}</p>
              {delivery.reasons.length > 0 && <ul className="list-disc pl-5">{delivery.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
              {delivery.warnings.map((w) => <p key={w} className="text-muted-foreground">{w}</p>)}
            </div>
          )}
          {config.data?.reminders?.problems.map((p) => <p key={p.message} className="text-amber-700 dark:text-amber-400">{p.message}</p>)}
        </CardContent>
      </Card>

      <Card className="border-border shadow-xs" data-testid="gst-status">
        <CardHeader>
          <CardTitle className="text-base font-extrabold flex items-center gap-2">
            GST rates {gst && (gst.confirmed ? <Badge variant="success">Signed off</Badge> : <Badge variant="warning">Not signed off</Badge>)}
          </CardTitle>
          <CardDescription>
            Rates are statutory and signed off by finance on the server (config/gst.india.js or the GST sign-off script), never edited here. Until then drafts show &quot;rate not confirmed&quot; and domestic invoices cannot be issued.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <DataLoadError show={config.isError} what="The GST status" onRetry={() => { void config.refetch(); }} />
          {gst && (
            <>
              <p className="text-muted-foreground">{gst.confirmed
                ? <><CheckCircle2 className="inline h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Signed off{gst.signedOffBy ? ` by ${gst.signedOffBy}` : ''}{gst.signedOffAt ? ` on ${formatDate(gst.signedOffAt)}` : ''} — {gst.source}</>
                : <><AlertTriangle className="inline h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> {gst.source}</>}</p>
              <table className="w-full">
                <thead><tr className="text-left text-muted-foreground border-b"><th className="p-1.5">SAC</th><th className="p-1.5">Service</th><th className="p-1.5 text-right">GST rate</th></tr></thead>
                <tbody>
                  {gst.rates.map((r) => (
                    <tr key={r.sacCode} className="border-b border-border/50"><td className="p-1.5 font-mono">{r.sacCode}</td><td className="p-1.5">{r.description}</td>
                      <td className="p-1.5 text-right">{r.ratePercent === null ? <span className="text-amber-700 dark:text-amber-400">Not set</span> : `${r.ratePercent}%`}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {config.data && config.data.supplier.problems.length > 0 && (
            <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10">
              <p className="font-bold">Supplier details still missing</p>
              <ul className="list-disc pl-5">{config.data.supplier.problems.map((p) => <li key={p.message}>{p.message}</li>)}</ul>
            </div>
          )}
          <p className="text-muted-foreground">E-invoicing (IRN): {config.data?.eInvoicing.configured ? 'connected' : 'not connected — invoices are recorded as not applicable.'}</p>
        </CardContent>
      </Card>
    </form>
  );
};
