import React from 'react';
import { useQuery } from '@tanstack/react-query';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { payrollService } from '../../../services/payroll.service';
import { queryKeys } from '../../../lib/queryKeys';
import { DataLoadError } from '../../../components/common/StateView';

interface TaxSlabsTabProps {
  canViewGlobalPayroll: boolean;
}

export const TaxSlabsTab: React.FC<TaxSlabsTabProps> = ({ canViewGlobalPayroll }) => {
  const listenErrorToggle = useErrorModeVersion();

  const { data: taxBrackets = [], isError, isLoading, refetch } = useQuery({
    queryKey: queryKeys.payroll.records({ type: 'taxBrackets', listenErrorToggle }),
    queryFn: () => payrollService.getTaxBrackets(),
    // Requires payroll.view.
    enabled: canViewGlobalPayroll,
  });

  return (
    <div className="space-y-6">
      <div className="p-4 border rounded-xl bg-card space-y-1">
        <h3 className="font-bold text-sm text-foreground">Income Tax Slabs & TDS Withholding Policy</h3>
        <p className="text-xs text-muted-foreground">
          The new-regime slabs from the dated statutory configuration (FY 2026-27). Payslip TDS (Tax Deducted at
          Source) is computed from these, not from the company tax table in Settings.
        </p>
      </div>

      <DataLoadError show={isError} what="Income-tax slabs" onRetry={() => { void refetch(); }} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border rounded-xl bg-card p-4 space-y-3 shadow-2xs">
          <h4 className="font-bold text-xs uppercase tracking-wider text-primary border-b pb-2">
            Slabs on annual taxable income
          </h4>
          <div className="space-y-2">
            {isLoading && <p className="text-xs text-muted-foreground">Loading the slabs…</p>}
            {!isLoading && !isError && taxBrackets.length === 0 && (
              <p className="text-xs text-muted-foreground">No slabs are configured.</p>
            )}
            {taxBrackets.map((tb, idx) => (
              <div key={idx} className="p-3 border rounded-lg bg-muted/30 flex justify-between items-center gap-3 text-xs">
                <p className="font-bold text-foreground">{tb.incomeRange}</p>
                <div className="text-right shrink-0">
                  <span className="font-mono text-sm font-black text-rose-700 dark:text-rose-400">
                    {tb.rate}%
                  </span>
                  <p className="text-[10px] text-muted-foreground">{tb.taxableEmployeesCount} employee(s)</p>
                </div>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground">
            Employee counts place each current employee by annual CTC less the standard deduction — an
            indication of where people fall, not their assessed tax.
          </p>
        </div>

        <div className="border rounded-xl bg-card p-4 space-y-3 shadow-2xs">
          <h4 className="font-bold text-xs uppercase tracking-wider text-emerald-700 dark:text-emerald-400 border-b pb-2">
            How TDS is applied
          </h4>
          {/* Provisions are described without figures: the figures live in the statutory configuration. */}
          <ul className="space-y-3 text-xs">
            <li className="p-3 border border-emerald-500/20 bg-emerald-500/5 rounded-lg space-y-1">
              <strong className="text-foreground font-bold">New tax regime</strong>
              <p className="text-muted-foreground text-[11px]">
                Monthly TDS is one-twelfth of the annual tax on the month&apos;s gross × 12, after the standard
                deduction, rebate, marginal relief and cess from the statutory configuration.
              </p>
            </li>
            <li className="p-3 border border-emerald-500/20 bg-emerald-500/5 rounded-lg space-y-1">
              <strong className="text-foreground font-bold">Exemptions not applied</strong>
              <p className="text-muted-foreground text-[11px]">
                House Rent Allowance (section 10(13A)) and section 80C / 80D deductions are old-regime reliefs
                and are not applied by payroll.
              </p>
            </li>
            <li className="p-3 border border-emerald-500/20 bg-emerald-500/5 rounded-lg space-y-1">
              <strong className="text-foreground font-bold">Sign-off</strong>
              <p className="text-muted-foreground text-[11px]">
                Until finance confirms the statutory blocks, payroll refuses to run rather than estimate tax.
              </p>
            </li>
          </ul>
          <p className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
            A description of what the payroll engine does, not tax advice.
          </p>
        </div>
      </div>
    </div>
  );
};
