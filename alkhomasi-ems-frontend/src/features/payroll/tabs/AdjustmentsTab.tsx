import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PlusCircle, Trash2, Check, X } from 'lucide-react';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { useEmployeeOptions } from '../../shared/useEmployeeOptions';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { useConfirm } from '../../../context/ConfirmContext';
import { payrollService } from '../../../services/payroll.service';
import { queryKeys } from '../../../lib/queryKeys';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { formatCurrency } from '../../../lib/utils';
import { formatPayrollCycleLabel } from '../../../config/locale';
import { BonusDeductionModal } from '../BonusDeductionModal';
import { DataLoadError } from '../../../components/common/StateView';

interface AdjustmentsTabProps {
  /** Selected cycle KEY or 'All'; owned by the page header. */
  cycleFilter: string;
  canManagePayroll: boolean;
  canViewGlobalPayroll: boolean;
}

/** Bonuses & deductions: entry, maker-checker approval, deletion. */
export const AdjustmentsTab: React.FC<AdjustmentsTabProps> = ({
  cycleFilter,
  canManagePayroll,
  canViewGlobalPayroll,
}) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { currentUser } = useAuth();
  const confirm = useConfirm();
  const listenErrorToggle = useErrorModeVersion();
  const [isBonusModalOpen, setIsBonusModalOpen] = useState<boolean>(false);

  const { data: bonusDeductions = [], isError, isLoading, refetch } = useQuery({
    queryKey: queryKeys.payroll.bonusDeductions({ cycleFilter, listenErrorToggle }),
    queryFn: () => payrollService.getBonusDeductions(cycleFilter),
    // Requires payroll.view.
    enabled: canViewGlobalPayroll,
  });

  // Uncapped picker list, only needed by the bonus/deduction dialog.
  const { data: employees = [] } = useEmployeeOptions({}, { enabled: canViewGlobalPayroll && isBonusModalOpen });

  // The dialog closes only once the entry is saved; a refusal keeps what was typed.
  const addBonusMutation = useMutation({
    mutationFn: (data: Parameters<typeof payrollService.addBonusDeduction>[0]) => payrollService.addBonusDeduction(data),
    onSuccess: (record) => {
      toast.success(`${record.type} recorded as Pending`,
        `${formatCurrency(record.amount)} for ${record.employeeName} (${formatPayrollCycleLabel(record.payrollCycle)}). Another payroll manager must approve it.`);
      setIsBonusModalOpen(false);
    },
    onError: (error: Error) => toast.error('The entry was not saved', error.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    },
  });

  const deleteBonusMutation = useMutation({
    mutationFn: ({ id }: { id: string; label: string }) => payrollService.deleteBonusDeduction(id),
    onSuccess: (_r, { label }) => toast.success('Entry deleted', label),
    onError: (error: Error) => toast.error('The entry was not deleted', error.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    },
  });

  // Approval is a second person's decision; the server refuses the creator.
  const decideBonusMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      payrollService.decideBonusDeduction(id, decision),
    onSuccess: (record) => toast.success(`Adjustment ${record.status.toLowerCase()}`),
    onError: (error: Error) => toast.error('Could not decide the adjustment', error.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    },
  });

  return (
    <>
      <div className="space-y-4">
        <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row justify-between items-center gap-3 text-xs">
          <div>
            <h3 className="font-bold text-sm text-foreground">Discretionary Bonuses & Custom Deductions</h3>
            <p className="text-muted-foreground text-[11px]">
              Record performance awards, spot bonuses, holiday allowances, or unpaid leave penalty deductions.
            </p>
          </div>
          {canManagePayroll && (
            <Button size="sm" onClick={() => setIsBonusModalOpen(true)} className="gap-1.5 shrink-0">
              <PlusCircle className="h-4 w-4" /> Add Bonus / Deduction
            </Button>
          )}
        </div>

        <DataLoadError show={isError} what="Bonuses and deductions" onRetry={() => { void refetch(); }} />
        <div className="border rounded-xl bg-card overflow-x-auto shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 border-b text-muted-foreground uppercase font-bold tracking-wider">
              <tr>
                <th className="p-3.5">Employee</th>
                <th className="p-3.5">Type</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Cycle</th>
                <th className="p-3.5 text-right">Amount</th>
                <th className="p-3.5">Reason</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!isLoading && !isError && bonusDeductions.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-muted-foreground">
                    No bonuses or deductions {cycleFilter === 'All' ? 'have been recorded' : `for ${formatPayrollCycleLabel(cycleFilter)}`}.
                    {canManagePayroll ? ' Use "Add Bonus / Deduction" to record one.' : ''}
                  </td>
                </tr>
              )}
              {isLoading && (
                <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Loading entries…</td></tr>
              )}
              {bonusDeductions.map((bd) => (
                <tr key={bd.id} className="hover:bg-muted/40 transition-colors">
                  <td className="p-3.5 font-bold text-foreground">{bd.employeeName}</td>
                  <td className="p-3.5">
                    <Badge variant={bd.type === 'Bonus' ? 'success' : 'destructive'}>
                      {bd.type}
                    </Badge>
                  </td>
                  <td className="p-3.5 font-medium text-foreground">{bd.category}</td>
                  <td className="p-3.5 text-muted-foreground whitespace-nowrap">{formatPayrollCycleLabel(bd.payrollCycle)}</td>
                  <td className="p-3.5 font-mono font-bold text-sm text-right tabular-nums whitespace-nowrap">
                    <span className={bd.type === 'Bonus' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                      {bd.type === 'Bonus' ? '+' : '-'}{formatCurrency(bd.amount)}
                    </span>
                  </td>
                  <td className="p-3.5 text-muted-foreground max-w-xs truncate" title={bd.reason || undefined}>{bd.reason || '—'}</td>
                  <td className="p-3.5" title={[bd.createdBy && `Entered by ${bd.createdBy}`, bd.decidedBy && `${bd.status === 'Rejected' ? 'Rejected' : 'Approved'} by ${bd.decidedBy}`].filter(Boolean).join(' · ') || undefined}>
                    <Badge
                      variant={
                        bd.status === 'Rejected' ? 'destructive' : bd.status === 'Pending' ? 'warning' : 'success'
                      }
                    >
                      {bd.status}
                    </Badge>
                  </td>
                  <td className="p-3.5 text-right whitespace-nowrap">
                    {canManagePayroll && bd.status === 'Pending' && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => decideBonusMutation.mutate({ id: bd.id, decision: 'approve' })}
                          disabled={decideBonusMutation.isPending || bd.createdBy === currentUser?.name}
                          className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-400 p-1.5"
                          title={bd.createdBy === currentUser?.name ? 'Another payroll manager must approve your entry' : 'Approve entry'}
                          aria-label={`Approve ${bd.type.toLowerCase()} for ${bd.employeeName}`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => decideBonusMutation.mutate({ id: bd.id, decision: 'reject' })}
                          disabled={decideBonusMutation.isPending || bd.createdBy === currentUser?.name}
                          className="text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-400 p-1.5"
                          title={bd.createdBy === currentUser?.name ? 'Another payroll manager must decide your entry' : 'Reject entry'}
                          aria-label={`Reject ${bd.type.toLowerCase()} for ${bd.employeeName}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                    {canManagePayroll && (
                      <Button aria-label="Delete entry"
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          // One click used to delete, approved entries included.
                          const ok = await confirm({
                            title: 'Delete this entry?',
                            message: `${bd.type} of ${formatCurrency(bd.amount)} for ${bd.employeeName} (${bd.category}) will be removed.`,
                            confirmText: 'Delete entry',
                            variant: 'danger',
                          });
                          if (ok) deleteBonusMutation.mutate({ id: bd.id, label: `${bd.type} of ${formatCurrency(bd.amount)} for ${bd.employeeName} was removed.` });
                        }}
                        className="text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-400 p-1.5"
                        title="Delete entry"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mounted only while open, so the next entry starts from an empty form. */}
      {isBonusModalOpen && <BonusDeductionModal
        isOpen={isBonusModalOpen}
        onClose={() => setIsBonusModalOpen(false)}
        employees={employees}
        onAdd={(record) => addBonusMutation.mutate(record)}
        isSubmitting={addBonusMutation.isPending}
      />}
    </>
  );
};
