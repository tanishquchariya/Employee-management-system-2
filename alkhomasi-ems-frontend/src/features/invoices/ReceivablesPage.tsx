import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, HandCoins } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Badge } from '../../components/ui/Badge';
import { Card, CardContent } from '../../components/ui/Card';
import { StateView } from '../../components/common/StateView';
import { chartTooltipStyle } from '../../components/ui/ChartTooltip';
import { formatDate } from '../../lib/utils';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency';
import { formatCompactINR } from '../shared/formatters';
import { useReceivables } from './useInvoicesData';
import { INVOICE_STATUS_LABEL, InvoiceAmount, ReminderFlagBadges } from './invoiceFormat';

/* Receivables are always rupees with paise, like every invoice figure. */
const inr = (v: number | null | undefined) => formatInvoiceAmount(v, 'INR');

const BUCKET_COLOURS: Record<string, string> = { '0-30': '#10b981', '31-60': '#f59e0b', '61-90': '#f97316', '90+': '#ef4444' };

/** Open invoices aged from their invoice date, in rupees (export at each invoice's recorded rate). */
export const ReceivablesPage: React.FC = () => {
  const navigate = useNavigate();
  const receivables = useReceivables();
  const r = receivables.data;
  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Billing' }, { label: 'Receivables' }]} />
      <div className="border-b pb-4">
        <h1 className="text-2xl font-black tracking-tight text-foreground">Receivables</h1>
        <p className="text-xs text-muted-foreground mt-1">Issued invoices with a balance due, aged from the invoice date{r ? ` as of ${formatDate(r.asOf)}` : ''}. Export balances are converted at the rate recorded on each invoice.</p>
      </div>
      <StateView isLoading={receivables.isLoading} isError={receivables.isError} onRetry={() => { void receivables.refetch(); }} skeletonType="dashboard"
        isEmpty={Boolean(r && r.invoices.length === 0)} emptyTitle="Nothing outstanding" emptyMessage="No issued invoice has a balance due.">
        {r && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3.5 border rounded-xl bg-card" data-testid="receivables-total">
                <span className="text-[10px] uppercase font-bold text-muted-foreground">Outstanding</span>
                <p className="text-xl font-black flex items-center gap-1.5"><HandCoins className="h-4 w-4 text-primary" /> {inr(r.totalInr)}</p>
                <span className="text-[10px] text-muted-foreground">{r.invoices.length} invoice(s)</span>
              </div>
              <div className="p-3.5 border rounded-xl bg-card" data-testid="receivables-overdue">
                <span className="text-[10px] uppercase font-bold text-muted-foreground">Overdue</span>
                <p className="text-xl font-black flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-destructive" /> {inr(r.overdueInr)}</p>
                <span className="text-[10px] text-muted-foreground">{r.overdueCount} invoice(s) past due</span>
              </div>
              {r.unconverted.length > 0 && (
                <div className="p-3.5 border rounded-xl bg-amber-500/10 col-span-2 text-xs">
                  <p className="font-bold">Not in the rupee totals</p>
                  <p>{r.unconverted.join(', ')} have no recorded exchange rate.</p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="shadow-2xs">
                <CardContent className="p-5 space-y-4">
                  <div>
                    <h4 className="font-bold text-sm text-foreground">Ageing</h4>
                    <p className="text-[11px] text-muted-foreground">Balance due by days since the invoice date</p>
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.buckets}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatCompactINR(v)} />
                        <Tooltip contentStyle={chartTooltipStyle} formatter={(value: unknown) => inr(Number(value))} />
                        <Bar dataKey="amountInr" name="Balance due" radius={[4, 4, 0, 0]} fill="#3b82f6" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
              <Card className="shadow-2xs">
                <CardContent className="p-5 space-y-3">
                  <h4 className="font-bold text-sm text-foreground">By client</h4>
                  <table className="w-full text-xs" data-testid="ageing-table">
                    <thead><tr className="text-left text-muted-foreground border-b"><th className="p-1.5">Client</th>
                      {r.buckets.map((b) => <th key={b.key} className="p-1.5 text-right">{b.label}</th>)}<th className="p-1.5 text-right">Total</th></tr></thead>
                    <tbody>
                      {r.clients.map((c) => (
                        <tr key={c.clientId} className="border-b border-border/50">
                          <td className="p-1.5 font-bold">{c.clientName}</td>
                          {r.buckets.map((b) => <td key={b.key} className="p-1.5 text-right">{c.buckets[b.key] ? inr(c.buckets[b.key]) : '—'}</td>)}
                          <td className="p-1.5 text-right font-bold whitespace-nowrap">{inr(c.totalInr)}</td>
                        </tr>
                      ))}
                      <tr className="font-black">
                        <td className="p-1.5">All clients</td>
                        {r.buckets.map((b) => (
                          <td key={b.key} className="p-1.5 text-right whitespace-nowrap">
                            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full mr-1 align-middle" style={{ backgroundColor: BUCKET_COLOURS[b.key] }} />{inr(b.amountInr)}
                          </td>))}
                        <td className="p-1.5 text-right whitespace-nowrap">{inr(r.totalInr)}</td>
                      </tr>
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </div>

            <div className="overflow-x-auto rounded-2xl border bg-card">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-muted-foreground border-b"><th className="p-2">Invoice</th><th className="p-2">Client</th><th className="p-2">Date</th><th className="p-2">Due</th>
                  <th className="p-2 text-right">Balance</th><th className="p-2 text-right">In ₹</th><th className="p-2 text-right">Age</th><th className="p-2">Status</th><th className="p-2">Reminders</th></tr></thead>
                <tbody>
                  {r.invoices.map((i) => (
                    <tr key={i.id} data-testid="receivable-row" className="border-b border-border/50 cursor-pointer hover:bg-muted/40" onClick={() => navigate(`/billing/invoices/${i.id}`)}>
                      <td className="p-2 font-mono font-bold whitespace-nowrap">
                        <a href={`/billing/invoices/${i.id}`} className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate(`/billing/invoices/${i.id}`); }}>{i.number}</a>
                      </td><td className="p-2">{i.clientName} <span className="text-muted-foreground font-mono">{i.projectCode}</span></td>
                      <td className="p-2">{formatDate(i.invoiceDate)}</td><td className="p-2">{formatDate(i.dueDate)}</td>
                      <td className="p-2 text-right whitespace-nowrap"><InvoiceAmount amount={i.balanceDue} currency={i.currency} /></td>
                      <td className="p-2 text-right whitespace-nowrap">{i.balanceInr === null ? 'No rate recorded' : inr(i.balanceInr)}</td>
                      <td className="p-2 text-right">{i.ageDays} d</td>
                      <td className="p-2"><Badge variant={i.overdue ? 'destructive' : 'outline'} className="whitespace-nowrap">{i.overdue ? `Overdue ${i.daysOverdue} d` : INVOICE_STATUS_LABEL[i.status]}</Badge></td>
                      <td className="p-2">{i.reminderFlags && (Object.values(i.reminderFlags).some(Boolean)
                        ? <ReminderFlagBadges flags={i.reminderFlags} /> : <span className="text-muted-foreground">On schedule</span>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </StateView>
    </div>
  );
};

export default ReceivablesPage;
