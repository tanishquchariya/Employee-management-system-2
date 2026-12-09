import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Ban, CheckCircle2, Download, FileWarning, PlusCircle, Printer, RefreshCw, Send, Trash2, Undo2, Unlock, Wallet,
} from 'lucide-react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { envConfig } from '../../../config/env.config';
import { queryKeys } from '../../../lib/queryKeys';
import { formatCurrency, formatDate } from '../../../lib/utils';
import { getSystemSettingsSync } from '../../../services/settings.service';
import { fnfService } from '../../../services/fnf.service';
import type { FnfLine, FnfSettlement, FnfProblem } from '../../../types/fnf';
import type { FnfLineInput } from '../../../repositories/fnf.repository';
import {
  FNF_STATUS_LABEL, fnfStatusVariant, netSummary, splitLines, blockedReasons, availableActions, trailLabel, serviceText,
  type FnfAction,
} from '../../../utils/fnfFormat';
import { buildFnfStatementHtml } from '../../../utils/fnfStatementHtml';
import { ReasonDialog, AddLineDialog, MarkPaidDialog } from './FnfDialogs';

interface Props {
  id: string | null;
  onClose: () => void;
}

/** The refusal shape the API client throws. */
interface ApiFailure { message?: string; code?: string; errors?: FnfProblem[] }

type ReasonAction = 'waiveNotice' | 'forfeitGratuity' | 'revokeWaiver' | 'revokeForfeiture' | 'releaseHold' | 'cancel' | 'returnToDraft' | 'submit' | 'approve';

const REASON_COPY: Record<ReasonAction, { title: string; description: string; confirm: string; required: boolean; destructive?: boolean }> = {
  waiveNotice: { title: 'Waive notice recovery', description: 'The shortfall recovery becomes zero. Your name, the time and the reason are recorded.', confirm: 'Waive recovery', required: true, destructive: true },
  forfeitGratuity: { title: 'Forfeit gratuity', description: 'Only for a termination. Gratuity becomes zero; your name, the time and the reason are recorded.', confirm: 'Forfeit gratuity', required: true, destructive: true },
  revokeWaiver: { title: 'Revoke the notice waiver', description: 'Notice recovery is recomputed. The original waiver and this revocation both stay on the trail with your reason.', confirm: 'Revoke waiver', required: true },
  revokeForfeiture: { title: 'Revoke the gratuity forfeiture', description: 'Gratuity is recomputed. The original forfeiture and this revocation both stay on the trail with your reason.', confirm: 'Revoke forfeiture', required: true },
  releaseHold: { title: 'Release the hold', description: 'The settlement returns to Draft and can be prepared. The reason is recorded.', confirm: 'Release hold', required: true },
  cancel: { title: 'Cancel settlement', description: 'A cancelled settlement cannot be reopened; a new one can be created.', confirm: 'Cancel settlement', required: true, destructive: true },
  returnToDraft: { title: 'Return to draft', description: 'Amounts are recomputed and the approval steps start again.', confirm: 'Return to draft', required: true },
  submit: { title: 'Submit to finance', description: 'Amounts are frozen from now on. Finance must approve it; a different person from you.', confirm: 'Submit', required: false },
  approve: { title: 'Approve settlement', description: 'You must not be the person who prepared or submitted it.', confirm: 'Approve', required: false },
};

const LineRow: React.FC<{ line: FnfLine; onRemove?: () => void }> = ({ line, onRemove }) => (
  <tr className={`border-b border-border/50 align-top ${line.blocked ? 'bg-destructive/5' : ''}`}>
    <td className="py-1.5 pr-2 font-semibold text-foreground">{line.label}</td>
    <td className="py-1.5 pr-2 text-muted-foreground">
      {line.blocked ? (
        <span className="text-destructive">Blocked: {line.blockedReasons.map((r) => r.message).join(' ')}</span>
      ) : line.basis}
    </td>
    <td className="py-1.5 text-right font-mono whitespace-nowrap">
      {line.blocked || line.amount === null ? <Badge variant="destructive" className="text-[10px]">Blocked</Badge> : formatCurrency(line.amount)}
      {onRemove && (
        <button type="button" onClick={onRemove} className="ml-2 text-muted-foreground hover:text-destructive" aria-label={`Remove ${line.label}`}>
          <Trash2 className="h-3.5 w-3.5 inline" />
        </button>
      )}
    </td>
  </tr>
);

export const FnfStatementDialog: React.FC<Props> = ({ id, onClose }) => {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canPrepare = hasPermission(PERMISSIONS.FNF_PREPARE);
  const canApprove = hasPermission(PERMISSIONS.FNF_APPROVE);
  const [reasonAction, setReasonAction] = useState<ReasonAction | null>(null);
  const [addingLine, setAddingLine] = useState(false);
  const [paying, setPaying] = useState(false);
  const [refusal, setRefusal] = useState<ApiFailure | null>(null);

  const { data: s, isLoading, isError } = useQuery({
    queryKey: queryKeys.fnf.detail(id ?? ''),
    queryFn: () => fnfService.get(id as string),
    enabled: Boolean(id),
  });

  const run = useMutation({
    mutationFn: ({ request }: { request: () => Promise<FnfSettlement>; done: string }) => request(),
    onSuccess: (updated, { done }) => {
      setRefusal(null);
      queryClient.setQueryData(queryKeys.fnf.detail(updated.id), updated);
      toast.success(done);
    },
    onError: (error: ApiFailure) => {
      setRefusal(error);
      toast.error('The action was refused', error.message ?? 'Unknown error');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.fnf.all }),
  });
  const act = (request: () => Promise<FnfSettlement>, done: string) => run.mutateAsync({ request, done });

  if (!id) return null;

  const companyTitle = (() => {
    const org = getSystemSettingsSync().organization;
    return org.legalName || org.companyName || envConfig.appTitle;
  })();

  const openStatement = (download: boolean) => {
    if (!s) return;
    const html = buildFnfStatementHtml(s, companyTitle);
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    if (download) {
      const a = document.createElement('a');
      a.href = url;
      a.download = `FnF_${s.employeeCode}_${s.lastWorkingDay}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else {
      const w = window.open(url, '_blank');
      w?.addEventListener('load', () => w.print());
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const confirmReason = (action: ReasonAction, text: string) => {
    if (!s) return Promise.resolve();
    const map: Record<ReasonAction, [() => Promise<FnfSettlement>, string]> = {
      waiveNotice: [() => fnfService.waiveNotice(s.id, text), 'Notice recovery waived'],
      forfeitGratuity: [() => fnfService.forfeitGratuity(s.id, text), 'Gratuity forfeited'],
      revokeWaiver: [() => fnfService.revokeWaiver(s.id, text), 'Notice waiver revoked'],
      revokeForfeiture: [() => fnfService.revokeForfeiture(s.id, text), 'Gratuity forfeiture revoked'],
      releaseHold: [() => fnfService.releaseHold(s.id, text), 'Hold released'],
      cancel: [() => fnfService.cancel(s.id, text), 'Settlement cancelled'],
      returnToDraft: [() => fnfService.returnToDraft(s.id, text), 'Returned to draft'],
      submit: [() => fnfService.submit(s.id, text), 'Submitted to finance'],
      approve: [() => fnfService.approve(s.id, text), 'Settlement approved'],
    };
    const [fn, done] = map[action];
    return act(fn, done);
  };

  const actions = s ? availableActions(s.status, {
    canPrepare, canApprove, reason: s.separationReason, waived: Boolean(s.noticeWaiver), forfeited: Boolean(s.gratuityForfeiture),
  }) : [];
  const has = (a: FnfAction) => actions.includes(a);
  const lines = s?.computation?.lines ?? [];
  const { earnings, deductions } = splitLines(lines);
  const blocked = blockedReasons(lines);
  const totals = s?.computation?.totals;
  const net = netSummary(totals);
  const removable = (l: FnfLine) => (has('addLine') && l.manualLineId ? () => act(() => fnfService.removeLine(s!.id, l.manualLineId!), 'Line removed') : undefined);

  return (
    <Dialog isOpen={Boolean(id)} onClose={onClose} title="Full & Final settlement statement"
      description={s ? `${s.employeeName} (${s.employeeCode}) • last working day ${formatDate(s.lastWorkingDay)}` : 'Loading'} maxWidth="4xl">
      {isLoading && <p className="text-xs text-muted-foreground">Loading the statement…</p>}
      {isError && <p className="text-xs text-destructive">The statement could not be loaded.</p>}
      {s && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl border bg-card">
            <div><span className="text-[10px] uppercase font-bold text-muted-foreground">Status</span>
              <div className="flex items-center gap-1.5 mt-0.5">
                <Badge variant={fnfStatusVariant(s.status)}>{FNF_STATUS_LABEL[s.status]}</Badge>
                {s.overdue && <Badge variant="destructive">Overdue</Badge>}
              </div></div>
            <div><span className="text-[10px] uppercase font-bold text-muted-foreground">Separation reason</span>
              <p className="font-semibold">{s.separationReason ?? 'Not recorded'}</p></div>
            <div><span className="text-[10px] uppercase font-bold text-muted-foreground">Due date</span>
              <p className="font-semibold">{s.dueDate ? formatDate(s.dueDate) : 'Not set (rule not configured)'}</p></div>
            <div><span className="text-[10px] uppercase font-bold text-muted-foreground">Service</span>
              <p className="font-semibold">{serviceText(s.computation?.service)}</p></div>
          </div>

          {s.status === 'OnHold' && s.hold && (
            <div role="alert" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10">
              <strong>On hold:</strong> {s.hold.reason} HR must release it before it can be prepared.
            </div>
          )}

          {blocked.length > 0 && (
            <div role="alert" className="p-3 rounded-xl border border-destructive/40 bg-destructive/5 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-destructive"><FileWarning className="h-4 w-4" />
                {totals?.blockedLineCount} line(s) cannot be computed yet — totals below are provisional</div>
              <ul className="list-disc pl-5">{blocked.map((b) => <li key={`${b.field}-${b.message}`}><strong>{b.field}:</strong> {b.message}</li>)}</ul>
            </div>
          )}

          {refusal?.errors && refusal.errors.length > 0 && (
            <div role="alert" className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 space-y-1">
              <div className="font-bold text-destructive flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />{refusal.message}</div>
              <ul className="list-disc pl-5">{refusal.errors.map((e) => <li key={`${e.field}-${e.message}`}>{e.message}</li>)}</ul>
            </div>
          )}

          {(s.computation?.warnings ?? []).map((w) => (
            <p key={w} className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />{w}</p>
          ))}

          {[['Earnings', earnings], ['Deductions and recoveries', deductions]].map(([title, list]) => (
            <section key={title as string} className="border rounded-xl p-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider mb-1">{title as string}</h4>
              <table className="w-full">
                <thead><tr className="text-left text-muted-foreground border-b"><th className="py-1 font-bold">Item</th><th className="py-1 font-bold">Basis</th><th className="py-1 font-bold text-right">Amount</th></tr></thead>
                <tbody>{(list as FnfLine[]).map((l) => <LineRow key={l.key} line={l} onRemove={removable(l)} />)}</tbody>
              </table>
            </section>
          ))}

          {totals && net && (
            <div className={`p-4 rounded-xl border ${net.recoverable ? 'border-destructive/40 bg-destructive/5' : 'border-primary/30 bg-primary/10'}`}>
              <div className="flex flex-wrap justify-between gap-2">
                <span>Total earnings <strong className="font-mono">{formatCurrency(totals.totalEarnings)}</strong></span>
                <span>Total deductions <strong className="font-mono">{formatCurrency(totals.totalDeductions)}</strong></span>
              </div>
              <p className="mt-2 text-[10px] uppercase font-bold text-muted-foreground">{net.label}{totals.complete ? '' : ' (provisional)'}</p>
              <p className={`text-2xl font-black font-mono ${net.recoverable ? 'text-destructive' : 'text-primary'}`}>{formatCurrency(net.amount)}</p>
              <p className="text-[11px] text-muted-foreground"><strong>Amount in words:</strong> {net.words}</p>
              {s.status === 'Paid' && <p className="mt-1">Paid on <strong>{formatDate(s.paymentDate ?? '')}</strong>, reference <strong>{s.paymentReference}</strong></p>}
            </div>
          )}

          <section className="border rounded-xl p-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider mb-2">Approval trail</h4>
            <ol className="relative border-l border-border ml-2 space-y-2">
              {(s.trail ?? []).map((t, i) => (
                <li key={`${t.action}-${i}`} className="ml-3">
                  <span className="absolute -left-1.5 mt-1 h-3 w-3 rounded-full bg-primary/70" />
                  <p><strong>{trailLabel(t.action)}</strong>{t.toStatus && t.fromStatus !== t.toStatus ? ` → ${FNF_STATUS_LABEL[t.toStatus]}` : ''} — {t.by}, {formatDate(t.at, 'DD/MM/YYYY')}</p>
                  {t.note && <p className="text-muted-foreground">{t.note}</p>}
                </li>
              ))}
            </ol>
          </section>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
            {has('recompute') && <Button variant="outline" size="sm" className="gap-1" onClick={() => act(() => fnfService.recompute(s.id), 'Recomputed')}><RefreshCw className="h-3.5 w-3.5" />Recompute</Button>}
            {has('addLine') && <Button variant="outline" size="sm" className="gap-1" onClick={() => setAddingLine(true)}><PlusCircle className="h-3.5 w-3.5" />Add line</Button>}
            {has('waiveNotice') && <Button variant="outline" size="sm" onClick={() => setReasonAction('waiveNotice')}>Waive notice recovery</Button>}
            {has('forfeitGratuity') && <Button variant="outline" size="sm" onClick={() => setReasonAction('forfeitGratuity')}>Forfeit gratuity</Button>}
            {has('revokeWaiver') && <Button variant="outline" size="sm" className="gap-1" onClick={() => setReasonAction('revokeWaiver')}><Undo2 className="h-3.5 w-3.5" />Revoke notice waiver</Button>}
            {has('revokeForfeiture') && <Button variant="outline" size="sm" className="gap-1" onClick={() => setReasonAction('revokeForfeiture')}><Undo2 className="h-3.5 w-3.5" />Revoke gratuity forfeiture</Button>}
            {has('releaseHold') && <Button variant="outline" size="sm" className="gap-1" onClick={() => setReasonAction('releaseHold')}><Unlock className="h-3.5 w-3.5" />Release hold</Button>}
            {has('cancel') && <Button variant="outline" size="sm" className="gap-1 text-destructive" onClick={() => setReasonAction('cancel')}><Ban className="h-3.5 w-3.5" />Cancel</Button>}
            {has('returnToDraft') && <Button variant="outline" size="sm" className="gap-1" onClick={() => setReasonAction('returnToDraft')}><Undo2 className="h-3.5 w-3.5" />Return to draft</Button>}
            {has('submit') && <Button size="sm" className="gap-1" onClick={() => setReasonAction('submit')}><Send className="h-3.5 w-3.5" />Submit to finance</Button>}
            {has('approve') && <Button size="sm" className="gap-1" onClick={() => setReasonAction('approve')}><CheckCircle2 className="h-3.5 w-3.5" />Approve</Button>}
            {has('markPaid') && <Button size="sm" className="gap-1" onClick={() => setPaying(true)}><Wallet className="h-3.5 w-3.5" />Mark paid</Button>}
            <Button variant="outline" size="sm" className="gap-1" onClick={() => openStatement(true)}><Download className="h-3.5 w-3.5" />Download</Button>
            <Button variant="outline" size="sm" className="gap-1" onClick={() => openStatement(false)}><Printer className="h-3.5 w-3.5" />Print</Button>
          </div>
        </div>
      )}

      {reasonAction && (
        <ReasonDialog isOpen title={REASON_COPY[reasonAction].title} description={REASON_COPY[reasonAction].description}
          confirmLabel={REASON_COPY[reasonAction].confirm} required={REASON_COPY[reasonAction].required}
          destructive={REASON_COPY[reasonAction].destructive} onClose={() => setReasonAction(null)}
          onConfirm={(text) => confirmReason(reasonAction, text)} />
      )}
      <AddLineDialog isOpen={addingLine} onClose={() => setAddingLine(false)}
        onConfirm={(line: FnfLineInput) => act(() => fnfService.addLine(s!.id, line), 'Line added')} />
      <MarkPaidDialog isOpen={paying} onClose={() => setPaying(false)}
        onConfirm={(date, ref) => act(() => fnfService.markPaid(s!.id, date, ref), 'Marked paid')} />
    </Dialog>
  );
};
