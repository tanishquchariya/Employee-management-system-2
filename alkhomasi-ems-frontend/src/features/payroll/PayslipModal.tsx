import React from 'react';
import { envConfig } from '../../config/env.config';
import { Printer, Download, ShieldCheck, AlertTriangle, Clock } from 'lucide-react';
import { PayrollRecord, paymentMethodLabel } from '../../types/payroll';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { formatCurrency, formatDate } from '../../lib/utils';
import { formatAppDateTime } from '../shared/formatters';
import { getSystemSettingsSync } from '../../services/settings.service';
import { amountInWords } from '../../utils/amountInWords';
import {
  buildPayslipHtml, disbursementText, payslipDeductions, payslipEarnings, unreconciled, type PayslipLine,
} from '../../utils/payslipFormat';

interface PayslipModalProps {
  payroll: PayrollRecord | null;
  isOpen: boolean;
  onClose: () => void;
}

const Lines: React.FC<{ lines: PayslipLine[] }> = ({ lines }) => (
  <>
    {lines.map((line) => (
      <div key={line.label} className="flex justify-between gap-3">
        <span className="text-muted-foreground">{line.label}</span>
        <strong className="font-mono tabular-nums whitespace-nowrap">{formatCurrency(line.amount)}</strong>
      </div>
    ))}
  </>
);

export const PayslipModal: React.FC<PayslipModalProps> = ({ payroll, isOpen, onClose }) => {
  if (!payroll) return null;

  const sysSettings = getSystemSettingsSync();
  const org = sysSettings.organization;
  const companyTitle = org.legalName || org.companyName || envConfig.appTitle;
  const companyInitial = companyTitle.charAt(0).toUpperCase();
  // The disclosure follows what is actually unconfirmed, not the engine flag.
  const unconfirmedBlocks = payroll.calculationBreakdown?.statutoryPosture?.unconfirmedBlocks ?? [];
  // Was 'Global Operations HQ' — a fabricated address for an organisation that
  // simply has not filled its address in yet.
  const address = [org.address, org.city, org.state, org.pinCode, org.country].filter(Boolean).join(', ');

  /*
   * Print and download use a standalone payslip document with the same
   * content, not window.print() of the whole app or a .txt labelled "PDF".
   */
  const openPayslip = (download: boolean) => {
    const html = buildPayslipHtml(payroll, { title: companyTitle, pan: org.taxId, address });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    if (download) {
      const a = document.createElement('a');
      a.href = url;
      a.download = `Payslip_${payroll.employeeCode}_${payroll.cycleKey}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else {
      const w = window.open(url, '_blank');
      w?.addEventListener('load', () => w.print());
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const earnings = payslipEarnings(payroll);
  const deductionLines = payslipDeductions(payroll);
  const earningsGap = unreconciled(earnings, payroll.grossSalary);
  const deductionsGap = unreconciled(deductionLines, payroll.deductions.totalDeductions);
  const breakdown = payroll.calculationBreakdown;
  const paid = payroll.status === 'Paid';

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Salary Payslip"
      description={`Cycle: ${payroll.payrollCycle} • Statement ID: ${payroll.id}`}
      maxWidth="2xl"
    >
      <div id="printable-payslip" className="space-y-6 py-2">
        {/* Company & Employee Header Banner */}
        <div className="p-5 border rounded-xl bg-card space-y-4">
          <div className="flex flex-col sm:flex-row justify-between border-b pb-3 gap-2">
            <div>
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-lg bg-primary flex items-center justify-center text-primary-foreground font-black text-sm">
                  {companyInitial}
                </div>
                <h3 className="text-xl font-black text-foreground tracking-tight">{companyTitle}</h3>
              </div>
              {/* `taxId` holds the organisation's PAN in this India-only deployment. */}
              <p className="text-xs text-muted-foreground mt-0.5">HR &amp; Payroll {org.taxId ? `• PAN: ${org.taxId}` : ''}</p>
              <p className="text-[10px] text-muted-foreground">{address || 'Registered address not recorded'}</p>
            </div>
            <div className="sm:text-right">
              <Badge variant={paid ? 'success' : payroll.status === 'Processing' ? 'warning' : payroll.status === 'On Hold' ? 'destructive' : 'secondary'}>
                {payroll.status}
              </Badge>
              <p className="text-xs font-mono mt-1 text-muted-foreground">
                Payment date: {payroll.paymentDate ? formatDate(payroll.paymentDate) : 'Not set'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-[10px] text-muted-foreground uppercase font-bold">Employee Name</span>
              <p className="font-extrabold text-foreground">{payroll.employeeName}</p>
              <p className="text-[10px] text-muted-foreground">{payroll.employeeCode}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground uppercase font-bold">Designation</span>
              <p className="font-semibold text-foreground">{payroll.designation || 'Not recorded'}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground uppercase font-bold">Department</span>
              <p className="font-semibold text-foreground">{payroll.departmentName || 'Not recorded'}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted-foreground uppercase font-bold">Bank Account</span>
              <p className="font-mono text-foreground font-semibold">{payroll.bankAccount || 'Not recorded'}</p>
            </div>
          </div>
        </div>

        {/* Salary Breakdown Table */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="border rounded-xl p-4 bg-emerald-500/5 border-emerald-500/20 space-y-3">
            <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider border-b border-emerald-500/20 pb-1.5 flex items-center justify-between">
              <span>1. Earnings & Allowances</span>
              <span className="text-[10px] font-normal">Monthly</span>
            </h4>
            <div className="space-y-2 text-xs">
              <Lines lines={earnings} />
              {earningsGap !== 0 && (
                <p className="text-[10px] text-amber-700 dark:text-amber-300">
                  The itemised earnings differ from the stored gross by {formatCurrency(earningsGap)}.
                </p>
              )}
              <div className="flex justify-between pt-2 border-t border-emerald-500/20 font-bold text-emerald-700 dark:text-emerald-400 text-sm">
                <span>Total Gross Earnings</span>
                <span className="font-mono tabular-nums">{formatCurrency(payroll.grossSalary)}</span>
              </div>
            </div>
          </div>

          <div className="border rounded-xl p-4 bg-rose-500/5 border-rose-500/20 space-y-3 flex flex-col">
            <h4 className="text-xs font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider border-b border-rose-500/20 pb-1.5 flex items-center justify-between">
              <span>2. Deductions & Taxes</span>
              <span className="text-[10px] font-normal">Monthly</span>
            </h4>
            <div className="space-y-2 text-xs flex-1 flex flex-col">
              <Lines lines={deductionLines} />
              {deductionsGap !== 0 && (
                <p className="text-[10px] text-amber-700 dark:text-amber-300">
                  The itemised deductions differ from the stored total by {formatCurrency(deductionsGap)}.
                </p>
              )}
              <div className="mt-auto flex justify-between pt-2 border-t border-rose-500/20 font-bold text-rose-700 dark:text-rose-400 text-sm">
                <span>Total Deductions</span>
                <span className="font-mono tabular-nums">{formatCurrency(payroll.deductions.totalDeductions)}</span>
              </div>
            </div>
          </div>
        </div>

        {unconfirmedBlocks.length > 0 && (
          <div className="border rounded-xl p-4 bg-amber-500/10 border-amber-500/30 space-y-1.5">
            <h4 className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" /> Not a statutory payslip
            </h4>
            {payroll.calculationBreakdown?.statutoryPosture?.note && (
              <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80 leading-relaxed">
                {payroll.calculationBreakdown.statutoryPosture.note}
              </p>
            )}
            <p className="text-[10px] text-amber-900/70 dark:text-amber-200/70">
              Awaiting confirmation: {unconfirmedBlocks.join(', ')}
            </p>
          </div>
        )}

        {/* Net pay. Disbursement is claimed only for a Paid payslip. */}
        <div className="p-4 rounded-xl border border-primary/30 bg-primary/10 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Net Take-Home Pay
              </span>
              <p className="text-2xl font-black text-primary font-mono mt-0.5">
                {formatCurrency(payroll.netSalary)}
              </p>
            </div>
            <div className="sm:text-right text-xs text-muted-foreground">
              <p>Method: <strong className="text-foreground">{paymentMethodLabel(payroll.paymentMethod)}</strong></p>
              <p
                data-testid="payslip-disbursement"
                className={`flex items-center gap-1 sm:justify-end mt-1 font-bold ${paid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}`}
              >
                {paid ? <ShieldCheck className="h-4 w-4" /> : <Clock className="h-4 w-4" />} {disbursementText(payroll)}
              </p>
            </div>
          </div>
          <div className="border-t border-primary/20 pt-2 flex flex-col sm:flex-row justify-between gap-1 text-[11px] text-muted-foreground">
            <span><strong>Amount in Words:</strong> {amountInWords(payroll.netSalary)}</span>
            <span className="italic">Computer generated document • No physical signature required</span>
          </div>
        </div>

        {breakdown && (
          <div className="border rounded-xl p-4 bg-muted/20 space-y-3 text-xs">
            <h4 className="font-bold text-foreground uppercase tracking-wider text-[11px] border-b pb-2">
              How this payslip was calculated
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-background p-3 rounded-lg border">
              <div>
                <span className="text-[10px] text-muted-foreground uppercase font-semibold">Worked / Standard</span>
                <p className="font-bold text-foreground">{breakdown.actualWorkingDays} / {breakdown.standardWorkingDays} days</p>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground uppercase font-semibold" title="Loss of Pay: unpaid leave and unexcused absences deducted from salary">
                  Loss of Pay (LOP)
                </span>
                <p className="font-bold text-rose-600 dark:text-rose-400">{breakdown.totalLopDays} days ({formatCurrency(breakdown.lopDeductionAmount)})</p>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground uppercase font-semibold">Overtime</span>
                <p className="font-bold text-emerald-600 dark:text-emerald-400">{breakdown.overtimeHours} hours ({formatCurrency(breakdown.overtimePayAmount)})</p>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground uppercase font-semibold">Proration</span>
                <p className="font-bold text-foreground">
                  {Number.isFinite(breakdown.prorationFactor) ? `${(breakdown.prorationFactor * 100).toFixed(1)}%` : '—'}
                </p>
              </div>
            </div>

            {breakdown.appliedTaxSlabs && breakdown.appliedTaxSlabs.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[10px] font-bold text-muted-foreground uppercase" title="Tax Deducted at Source, from the annualised income under the new regime">
                  Income tax (TDS) slabs applied
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {breakdown.appliedTaxSlabs.map((slab, i) => (
                    <div key={i} className="flex justify-between items-center gap-2 bg-background px-2.5 py-1.5 rounded-lg border text-[11px]">
                      <span className="font-medium">{slab.tierName} ({slab.ratePercent}%)</span>
                      <span className="font-mono text-muted-foreground">{formatCurrency(slab.taxableAmountInSlab)} → <strong className="text-foreground">{formatCurrency(slab.taxAmount)}</strong></span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {payroll.auditTrail && payroll.auditTrail.length > 0 && (
          <div className="border rounded-xl p-3.5 bg-background space-y-2 text-xs">
            <h4 className="font-bold text-foreground uppercase tracking-wider text-[11px] border-b pb-1.5">
              Payslip history
            </h4>
            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
              {payroll.auditTrail.map((log, i) => (
                <div key={log.id ?? i} className="flex items-start justify-between text-[11px] py-1 border-b border-muted last:border-0">
                  <div>
                    <span className="font-bold text-primary mr-1.5">[{log.action}]</span>
                    <span className="text-foreground">{log.details}</span>
                  </div>
                  <div className="text-right shrink-0 ml-2 text-[10px] text-muted-foreground font-mono">
                    <p>{log.performedBy}</p>
                    <p>{formatAppDateTime(log.performedAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t">
          <Button variant="outline" size="sm" onClick={() => openPayslip(true)} className="gap-1.5">
            <Download className="h-4 w-4" /> Download payslip
          </Button>
          <Button variant="outline" size="sm" onClick={() => openPayslip(false)} className="gap-1.5">
            <Printer className="h-4 w-4" /> Print / Save as PDF
          </Button>
          <Button size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
};
