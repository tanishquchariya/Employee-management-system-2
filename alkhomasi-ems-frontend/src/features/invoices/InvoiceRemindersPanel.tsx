import React, { useState } from 'react';
import { AlertTriangle, BellOff, BellRing, CalendarClock, Pause, Play, Send } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { DataLoadError } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import { APP_LOCALE, APP_TIME_ZONE, toDateKey } from '../../config/locale';
import { invoicesService } from '../../services/invoices.service';
import { useToast } from '../../context/ToastContext';
import type { Invoice, ReminderRow, ReminderStatus } from '../../types/invoices';
import { TextDialog } from '../projects/ProjectDialogs';
import { useInvoiceReminders } from './useInvoicesData';

const STEP_LABEL = (step: string) => {
  const [kind, rest] = [step.split('-')[0], step.split('-').slice(1).join('-')];
  if (kind === 'before') return `${rest} days before due`;
  if (kind === 'overdue') return `${rest} day${rest === '1' ? '' : 's'} overdue`;
  if (kind === 'repeat') return `Repeat, ${rest} days overdue`;
  if (kind === 'manual') return 'Sent now (manual)';
  return step;
};

const statusVariant = (s: ReminderStatus) => ({ Sent: 'success', Failed: 'destructive', Skipped: 'warning', Claimed: 'info' } as const)[s];
const STATUS_LABEL: Record<ReminderStatus, string> = { Sent: 'Sent', Failed: 'Failed', Skipped: 'Skipped', Claimed: 'Sending' };

/** An instant as DD/MM/YYYY hh:mm in IST. */
const istDateTime = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat(APP_LOCALE, { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: APP_TIME_ZONE }).format(d);
  return `${formatDate(toDateKey(d))} ${time}`;
};

/** Reminders for one issued invoice: what is next (or why nothing is), the history, and finance's controls. */
export const InvoiceRemindersPanel: React.FC<{ invoice: Invoice }> = ({ invoice }) => {
  const reminders = useInvoiceReminders(invoice.id);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<null | 'pause' | 'resume'>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const r = reminders.data;
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['invoices'] }); };

  const control = async (action: 'pause' | 'resume', reason: string) => {
    try {
      if (action === 'pause') await invoicesService.pauseReminders(invoice.id, reason);
      else await invoicesService.resumeReminders(invoice.id, reason);
      toast.success(action === 'pause' ? 'Payment reminders paused' : 'Payment reminders resumed');
    } catch (e) {
      toast.error(action === 'pause' ? 'Could not pause reminders' : 'Could not resume reminders', (e as Error).message);
      throw e;
    } finally {
      refresh();
    }
  };
  const sendNow = async () => {
    setSending(true);
    setSendError(null);
    try {
      const row = await invoicesService.sendReminderNow(invoice.id);
      toast.success(`Reminder sent to ${row.recipients.to.join(', ')}`);
    } catch (e) {
      setSendError((e as Error).message);
      toast.error('The reminder was not sent', (e as Error).message);
    } finally {
      setSending(false);
      refresh();
    }
  };

  if (reminders.isError) return <DataLoadError what="The payment reminders" onRetry={() => { void reminders.refetch(); }} />;
  if (!r) return <p className="text-xs text-muted-foreground">Loading reminders…</p>;

  return (
    <div className="space-y-4 text-xs" data-testid="reminders-panel">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="p-4 rounded-2xl border bg-card space-y-1.5 lg:col-span-2" data-testid="reminder-next">
          {r.pause.paused ? (
            <>
              <p className="font-bold text-sm flex items-center gap-1.5 text-amber-800 dark:text-amber-300"><Pause className="h-4 w-4" /> Reminders paused</p>
              <p>{r.pause.reason}</p>
              <p className="text-muted-foreground">Paused by {r.pause.by} on {istDateTime(r.pause.at)}</p>
            </>
          ) : r.stop ? (
            <>
              <p className="font-bold text-sm flex items-center gap-1.5"><BellOff className="h-4 w-4" /> No reminder scheduled</p>
              <p>{r.stop.reason}</p>
            </>
          ) : r.next ? (
            <>
              <p className="font-bold text-sm flex items-center gap-1.5"><CalendarClock className="h-4 w-4 text-primary" /> Next reminder: {formatDate(r.next.date)} · {STEP_LABEL(r.next.step)}</p>
              <p className="text-muted-foreground">Sent from {r.sendTimeIST} IST{r.next.catchUp ? '; a missed step, so only this latest one goes out' : ''}.</p>
            </>
          ) : (
            <p className="font-bold text-sm flex items-center gap-1.5"><BellOff className="h-4 w-4" /> No further reminder in the schedule.</p>
          )}
          {r.recipients.problem && (
            <p className="text-destructive flex items-center gap-1.5" data-testid="reminder-no-contact"><AlertTriangle className="h-3.5 w-3.5" /> {r.recipients.problem.reason}; reminders are skipped until it is added to the client.</p>
          )}
          {!r.recipients.problem && (
            <p className="text-muted-foreground">To {r.recipients.to.join(', ')}{r.recipients.cc.length ? ` · CC ${r.recipients.cc.join(', ')}` : ''}</p>
          )}
          {r.recipients.notes.map((n) => <p key={n} className="text-muted-foreground">{n}</p>)}
          {r.pause.resumedBy && !r.pause.paused && <p className="text-muted-foreground">Last resumed by {r.pause.resumedBy} on {istDateTime(r.pause.resumedAt ?? null)}: {r.pause.resumeReason}</p>}
        </div>
        <div className="p-4 rounded-2xl border bg-card space-y-2">
          <p className="font-bold text-sm flex items-center gap-1.5"><BellRing className="h-4 w-4" /> Delivery</p>
          <p>Email: {r.delivery.mail.configured ? 'configured' : <span className="text-destructive">not configured — {r.delivery.mail.reasons.join(' ')}</span>}</p>
          <p className="text-muted-foreground">The invoice PDF is attached to every reminder.</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {r.can.pause && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog('pause')}><Pause className="h-4 w-4" /> Pause reminders</Button>}
            {r.can.resume && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog('resume')}><Play className="h-4 w-4" /> Resume reminders</Button>}
            <Button size="sm" className="gap-1.5" disabled={!r.can.sendNow} isLoading={sending} onClick={() => { void sendNow(); }}
              title={r.can.sendNowBlockedReason ?? undefined}><Send className="h-4 w-4" /> Send reminder now</Button>
          </div>
          {r.can.sendNowBlockedReason && <p className="text-muted-foreground" data-testid="send-now-blocked">{r.can.sendNowBlockedReason}</p>}
          {sendError && <p role="alert" className="text-destructive" data-testid="send-now-error">{sendError}</p>}
        </div>
      </div>

      <div className="rounded-2xl border bg-card overflow-x-auto">
        <table className="w-full" data-testid="reminder-history">
          <thead><tr className="text-left text-muted-foreground border-b">
            <th className="p-2">Step</th><th className="p-2">Scheduled for</th><th className="p-2">Status</th><th className="p-2">When</th>
            <th className="p-2">Recipients</th><th className="p-2">Reason</th><th className="p-2">Triggered by</th></tr></thead>
          <tbody>
            {r.history.length === 0 && <tr><td colSpan={7} className="p-3 text-muted-foreground">No reminder has been attempted yet.</td></tr>}
            {r.history.map((h: ReminderRow) => (
              <tr key={h.id} className="border-b border-border/50" data-testid="reminder-row">
                <td className="p-2 font-bold">{STEP_LABEL(h.step)}</td>
                <td className="p-2">{formatDate(h.scheduledFor)}</td>
                <td className="p-2"><Badge variant={statusVariant(h.status)}>{STATUS_LABEL[h.status]}</Badge></td>
                <td className="p-2 whitespace-nowrap">{istDateTime(h.sentAt ?? h.finishedAt)}</td>
                <td className="p-2">{h.recipients.to.length ? <>{h.recipients.to.join(', ')}{h.recipients.cc.length ? <span className="text-muted-foreground"> · CC {h.recipients.cc.join(', ')}</span> : null}</> : '—'}</td>
                <td className="p-2">{h.reason || (h.messageId ? `Accepted by the mail server (${h.messageId})` : '—')}</td>
                <td className="p-2">{h.triggeredBy === 'user' ? h.requestedBy ?? 'A user' : 'Schedule'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TextDialog isOpen={dialog === 'pause'} title="Pause payment reminders" description="No scheduled reminder goes out until they are resumed. Say why (e.g. disputed, payment promised)."
        confirmLabel="Pause reminders" onClose={() => setDialog(null)} onConfirm={(reason) => control('pause', reason)} />
      <TextDialog isOpen={dialog === 'resume'} title="Resume payment reminders" description="The schedule continues from today; a missed step is not sent in a burst."
        confirmLabel="Resume reminders" onClose={() => setDialog(null)} onConfirm={(reason) => control('resume', reason)} />
    </div>
  );
};

export default InvoiceRemindersPanel;
