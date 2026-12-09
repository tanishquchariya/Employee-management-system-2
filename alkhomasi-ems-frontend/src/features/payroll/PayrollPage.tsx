import React, { useMemo, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  CheckCircle2,
  Play,
  Building,
  PlusCircle,
  Percent,
  BarChart3,
  History,
} from 'lucide-react';

import { payrollService } from '../../services/payroll.service';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PayrollExclusionsPanel } from './PayrollExclusionsPanel';
import { formatPayrollCycleLabel, currentPayrollCycleKey, shiftCycleKey } from '../../config/locale';
import { MonthlyPayrollTab } from './tabs/MonthlyPayrollTab';
import { SalaryStructuresTab } from './tabs/SalaryStructuresTab';
import { AdjustmentsTab } from './tabs/AdjustmentsTab';
import { TaxSlabsTab } from './tabs/TaxSlabsTab';
import { SalaryHistoryTab } from './tabs/SalaryHistoryTab';
import { PayrollAnalyticsTab } from './tabs/PayrollAnalyticsTab';

type PayrollTab = 'payroll' | 'structures' | 'bonuses' | 'tax' | 'history' | 'analytics';

const tabClass = (active: boolean) =>
  `pb-3 px-3 border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-t ${
    active
      ? 'border-primary text-primary font-bold'
      : 'border-transparent text-muted-foreground hover:text-foreground'
  }`;

/*
 * Layout, tab switching, the cycle selection and the header batch actions.
 * Each tab owns its own queries, so only the visible tab fetches.
 */
export const PayrollPage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();

  const [activeTab, setActiveTab] = useState<PayrollTab>('payroll');
  /*
   * Cycle state is the KEY ('2026-09'), not the display label: the payroll
   * endpoints validate ^\d{4}-\d{2}$ and reject a label.
   */
  const [cycleFilter, setCycleFilter] = useState<string>(() => currentPayrollCycleKey());
  const [confirming, setConfirming] = useState<'generate' | 'process' | null>(null);

  const canManagePayroll = hasPermission(PERMISSIONS.PAYROLL_MANAGE);
  const canViewGlobalPayroll = hasPermission(PERMISSIONS.PAYROLL_VIEW);

  // The cycle the header actions act on: the selected one, or this month for "All".
  const currentCycleKey = cycleFilter !== 'All' ? cycleFilter : currentPayrollCycleKey();
  const currentCycleLabel = formatPayrollCycleLabel(currentCycleKey);

  /* The trailing twelve months in IST, ending with the current one. */
  const cycleOptions = useMemo(() => {
    const thisCycle = currentPayrollCycleKey();
    const months = Array.from({ length: 12 }, (_, i) => {
      const key = shiftCycleKey(thisCycle, -i);
      return { value: key, label: formatPayrollCycleLabel(key) };
    });
    return [...months, { value: 'All', label: 'All Cycles' }];
  }, []);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
  };

  const generateMutation = useMutation({
    mutationFn: (cycle: string) => payrollService.generatePayrollCycle(cycle),
    // Feedback on both outcomes: a silent run is indistinguishable from a failed one.
    onSuccess: (result) => {
      const excluded = result.excluded?.length ?? 0;
      const excludedNote = excluded ? ` ${excluded} employee(s) were left out — see the list for each reason.` : '';
      if (result.generatedCount > 0) {
        toast.success('Payroll cycle generated',
          `Generated ${result.generatedCount} payslip(s) for ${result.cycleLabel ?? result.cycle}.${excludedNote}`);
      } else {
        toast.info('Nothing to generate',
          `No payslips were generated for ${result.cycleLabel ?? result.cycle}.${excludedNote || ' They may already exist, or be locked.'}`);
      }
    },
    onError: (error: Error) => toast.error('Payroll was not run', error.message),
    onSettled: () => { setConfirming(null); invalidate(); },
  });

  const approveBatchMutation = useMutation({
    mutationFn: (cycle: string) => payrollService.approveBatchPayroll(cycle),
    onSuccess: (result) => {
      const excluded = result.excluded?.length ?? 0;
      toast.success('Batch disbursed',
        `${result.processedCount} payslip(s) for ${result.cycleLabel ?? result.cycle} marked Paid and locked.`
          + (excluded ? ` ${excluded} were left unpaid — see the list for each reason.` : ''));
    },
    onError: (error: Error) => toast.error('Batch was not disbursed', error.message),
    onSettled: () => { setConfirming(null); invalidate(); },
  });

  const tabs: { id: PayrollTab; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'payroll', label: 'Monthly Payroll', icon: <FileSpreadsheet className="h-4 w-4" />, show: true },
    { id: 'structures', label: 'Salary Structures', icon: <Building className="h-4 w-4" />, show: canViewGlobalPayroll },
    { id: 'bonuses', label: 'Bonuses & Deductions', icon: <PlusCircle className="h-4 w-4" />, show: canViewGlobalPayroll },
    { id: 'tax', label: 'Tax (TDS) & Slabs', icon: <Percent className="h-4 w-4" />, show: canViewGlobalPayroll },
    { id: 'history', label: 'Salary History & Appraisals', icon: <History className="h-4 w-4" />, show: canViewGlobalPayroll },
    { id: 'analytics', label: 'Charts & Statistics', icon: <BarChart3 className="h-4 w-4" />, show: canViewGlobalPayroll },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Payroll Management' }]} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">
            {canViewGlobalPayroll ? 'Payroll & Compensation Engine' : 'My Payslips'}
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            {canViewGlobalPayroll
              ? 'Monthly salary processing, CTC structure management, bonuses, tax withholdings, and payslips.'
              : 'Your monthly payslips. Open one to see the breakdown, print it or save it as PDF.'}
          </p>
        </div>

        {canManagePayroll && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirming('process')}
              isLoading={approveBatchMutation.isPending}
              disabled={cycleFilter === 'All' || generateMutation.isPending}
              title={cycleFilter === 'All' ? 'Choose a single cycle to disburse' : undefined}
              className="gap-1.5 shrink-0 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
            >
              <CheckCircle2 className="h-4 w-4" /> Disburse Batch
            </Button>
            <Button
              size="sm"
              onClick={() => setConfirming('generate')}
              isLoading={generateMutation.isPending}
              disabled={approveBatchMutation.isPending}
              className="gap-1.5 shrink-0"
            >
              <Play className="h-4 w-4" /> Run Payroll Cycle
            </Button>
          </div>
        )}
      </div>

      {/* Primary Navigation Tabs */}
      <div role="tablist" aria-label="Payroll sections" className="flex border-b border-border space-x-2 overflow-x-auto text-xs font-semibold">
        {tabs.filter((t) => t.show).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={tabClass(activeTab === t.id)}
            onClick={() => setActiveTab(t.id)}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'payroll' && (
        <div className="space-y-6">
          {canViewGlobalPayroll && (
            <PayrollExclusionsPanel cycle={currentCycleKey} error={generateMutation.error ?? approveBatchMutation.error} />
          )}
          <MonthlyPayrollTab
            cycleFilter={cycleFilter}
            onCycleChange={setCycleFilter}
            cycleOptions={cycleOptions}
            canManagePayroll={canManagePayroll}
            canViewGlobalPayroll={canViewGlobalPayroll}
          />
        </div>
      )}

      {activeTab === 'structures' && (
        <SalaryStructuresTab canManagePayroll={canManagePayroll} canViewGlobalPayroll={canViewGlobalPayroll} />
      )}

      {activeTab === 'bonuses' && (
        <AdjustmentsTab
          cycleFilter={cycleFilter}
          canManagePayroll={canManagePayroll}
          canViewGlobalPayroll={canViewGlobalPayroll}
        />
      )}

      {activeTab === 'tax' && <TaxSlabsTab canViewGlobalPayroll={canViewGlobalPayroll} />}

      {activeTab === 'history' && <SalaryHistoryTab canViewGlobalPayroll={canViewGlobalPayroll} />}

      {activeTab === 'analytics' && <PayrollAnalyticsTab canViewGlobalPayroll={canViewGlobalPayroll} />}

      <ConfirmDialog
        isOpen={confirming === 'generate'}
        onClose={() => { if (!generateMutation.isPending) setConfirming(null); }}
        onConfirm={() => generateMutation.mutate(currentCycleKey)}
        isLoading={generateMutation.isPending}
        title={`Run payroll for ${currentCycleLabel}?`}
        description="Payslips are computed for every eligible employee who does not have one yet. Existing, paid and locked payslips are left unchanged, and everyone left out is listed with the reason."
        confirmText="Run payroll"
        variant="primary"
      />
      <ConfirmDialog
        isOpen={confirming === 'process'}
        onClose={() => { if (!approveBatchMutation.isPending) setConfirming(null); }}
        onConfirm={() => approveBatchMutation.mutate(cycleFilter)}
        isLoading={approveBatchMutation.isPending}
        title={`Disburse ${currentCycleLabel}?`}
        description="Every payslip in this cycle that can move to Paid is marked Paid and locked. A locked payslip cannot be recalculated or changed afterwards. On Hold payslips are left as they are."
        confirmText="Mark Paid and lock"
        variant="danger"
      />
    </div>
  );
};
