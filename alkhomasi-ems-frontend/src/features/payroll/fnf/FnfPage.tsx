import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, FilePlus2, ShieldAlert, UserMinus } from 'lucide-react';
import { Breadcrumbs } from '../../../components/ui/Breadcrumbs';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Select } from '../../../components/ui/Select';
import { DataLoadError } from '../../../components/common/StateView';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { PERMISSIONS } from '../../../config/permissions';
import { queryKeys } from '../../../lib/queryKeys';
import { formatCurrency, formatDate } from '../../../lib/utils';
import { fnfService } from '../../../services/fnf.service';
import type { FnfListFilters, FnfStatus, SeparationReason } from '../../../types/fnf';
import { FNF_STATUS_LABEL, fnfStatusVariant, netSummary } from '../../../utils/fnfFormat';
import { FnfStatementDialog } from './FnfStatementDialog';

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' },
  ...(['Draft', 'OnHold', 'Submitted', 'Approved', 'Paid', 'Cancelled'] as FnfStatus[]).map((s) => ({ value: s, label: FNF_STATUS_LABEL[s] }))];
const REASON_OPTIONS = [{ value: '', label: 'All reasons' },
  ...(['Resigned', 'Terminated', 'Absconded', 'Retired'] as SeparationReason[]).map((r) => ({ value: r, label: r }))];

/** Full & Final settlements: list, creation for leavers, and the statement. */
export const FnfPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canPrepare = hasPermission(PERMISSIONS.FNF_PREPARE);
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<FnfListFilters>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [newEmployee, setNewEmployee] = useState('');

  const list = useQuery({ queryKey: queryKeys.fnf.list(filters), queryFn: () => fnfService.list(filters) });
  const summary = useQuery({ queryKey: queryKeys.fnf.summary(), queryFn: () => fnfService.summary() });
  const config = useQuery({ queryKey: queryKeys.fnf.config(), queryFn: () => fnfService.configStatus() });
  const eligible = useQuery({ queryKey: queryKeys.fnf.eligible(), queryFn: () => fnfService.eligible(), enabled: canPrepare });

  // Arriving from the payroll exclusions panel: open that employee's settlement, or preselect them to create one.
  const targetEmployee = params.get('employee');
  const targetSettlement = targetEmployee
    ? list.data?.find((s) => s.employeeId === targetEmployee && s.status !== 'Cancelled')
    : undefined;
  const shownId = openId ?? targetSettlement?.id ?? null;
  const chosenEmployee = newEmployee || (targetEmployee && list.data && !targetSettlement ? targetEmployee : '');
  const clearTarget = () => { if (targetEmployee) setParams({}, { replace: true }); };

  const create = useMutation({
    mutationFn: (employeeId: string) => fnfService.create(employeeId),
    onSuccess: (created) => {
      toast.success('Settlement created', created.status === 'OnHold' ? 'Created on hold: the employee absconded.' : 'Created as a draft.');
      setNewEmployee('');
      clearTarget();
      setOpenId(created.id);
    },
    onError: (error: Error) => toast.error('Could not create the settlement', error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.fnf.all }),
  });

  const eligibleOptions = useMemo(() => (eligible.data ?? []).map((e) => ({
    value: e.employeeId,
    label: `${e.employeeName} (${e.employeeCode}) — ${e.separationReason ?? e.status}, last day ${formatDate(e.exitDate)}`,
  })), [eligible.data]);

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Payroll', href: '/payroll' }, { label: 'Full & Final' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Full &amp; Final Settlement</h1>
          <p className="text-xs text-muted-foreground mt-1">
            Leavers&apos; exit-month salary, leave encashment, gratuity and recoveries. HR prepares, finance approves and pays.
          </p>
        </div>
        {summary.data && (
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">{summary.data.open} open</Badge>
            <Badge variant="default">{summary.data.awaitingApproval} awaiting approval</Badge>
            <Badge variant={summary.data.overdue ? 'destructive' : 'success'}>{summary.data.overdue} overdue</Badge>
          </div>
        )}
      </div>

      {config.data && config.data.problems.length > 0 && (
        <details className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs">
          <summary className="cursor-pointer font-bold flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 inline" /> Settlements cannot be submitted or approved yet: {config.data.problems.length} item(s) are not signed off or not set
          </summary>
          <ul className="list-disc pl-5 mt-2 space-y-0.5">
            {config.data.problems.map((p) => <li key={p.field}>{p.message}</li>)}
          </ul>
          <p className="mt-2 text-muted-foreground">Drafts still compute; the lines that depend on these are shown as blocked.</p>
        </details>
      )}

      {canPrepare && (
        <div className="p-4 rounded-2xl border bg-card space-y-2">
          <h3 className="text-sm font-black flex items-center gap-1.5"><UserMinus className="h-4 w-4 text-primary" /> Leavers awaiting a settlement</h3>
          {eligible.isError && <p className="text-xs text-destructive">The list of leavers could not be loaded.</p>}
          {eligible.data && eligible.data.length === 0 && <p className="text-xs text-muted-foreground">Every leaver already has a settlement.</p>}
          {eligibleOptions.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="flex-1">
                <Select label="Employee" value={chosenEmployee} placeholder="Choose a leaver" options={eligibleOptions} onChange={(e) => setNewEmployee(e.target.value)} />
              </div>
              <Button size="sm" className="gap-1.5" disabled={!chosenEmployee} isLoading={create.isPending} onClick={() => create.mutate(chosenEmployee)}>
                <FilePlus2 className="h-4 w-4" /> Create F&amp;F
              </Button>
            </div>
          )}
          {chosenEmployee && !eligibleOptions.some((o) => o.value === chosenEmployee) && eligible.data && (
            <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />
              That employee cannot have a settlement created now (no last working day yet, or one already exists).</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-3 items-end">
        <div className="w-44"><Select label="Status" value={filters.status ?? ''} options={STATUS_OPTIONS}
          onChange={(e) => setFilters((f) => ({ ...f, status: (e.target.value || undefined) as FnfStatus | undefined }))} /></div>
        <div className="w-44"><Select label="Reason" value={filters.reason ?? ''} options={REASON_OPTIONS}
          onChange={(e) => setFilters((f) => ({ ...f, reason: (e.target.value || undefined) as SeparationReason | undefined }))} /></div>
        <label className="flex items-center gap-1.5 text-xs font-semibold pb-2">
          <input type="checkbox" checked={Boolean(filters.overdue)} onChange={(e) => setFilters((f) => ({ ...f, overdue: e.target.checked || undefined }))} />
          Overdue only
        </label>
      </div>

      {list.isError ? (
        <DataLoadError show what="Full & Final settlements" onRetry={() => { void list.refetch(); }} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-card">
              <tr className="text-left text-muted-foreground border-b">
                <th className="p-2 font-bold">Employee</th><th className="p-2 font-bold">Reason</th><th className="p-2 font-bold">Last working day</th>
                <th className="p-2 font-bold">Due date</th><th className="p-2 font-bold">Status</th><th className="p-2 font-bold text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading && <tr><td colSpan={6} className="p-3 text-muted-foreground">Loading…</td></tr>}
              {list.data?.length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">
                  {filters.status || filters.reason || filters.overdue ? 'No settlements match these filters.' : 'No Full & Final settlements yet.'}
                  {canPrepare && !(filters.status || filters.reason || filters.overdue) ? ' Create one for a leaver above.' : ''}
                </td></tr>
              )}
              {list.data?.map((s) => {
                const net = netSummary(s.computation?.totals);
                return (
                  <tr key={s.id} className="border-b border-border/50 hover:bg-muted/40 cursor-pointer" onClick={() => setOpenId(s.id)}>
                    <td className="p-2">
                      {/* The row is clickable; this button is the keyboard and screen-reader way in. */}
                      <button type="button" className="font-bold text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded text-left"
                        onClick={(e) => { e.stopPropagation(); setOpenId(s.id); }} aria-label={`Open the Full & Final statement for ${s.employeeName}`}>
                        {s.employeeName}
                      </button>{' '}
                      <span className="font-mono text-muted-foreground">{s.employeeCode}</span>
                    </td>
                    <td className="p-2">{s.separationReason ?? 'Not recorded'}</td>
                    <td className="p-2">{formatDate(s.lastWorkingDay)}</td>
                    <td className="p-2">{s.dueDate ? formatDate(s.dueDate) : 'Not set'} {s.overdue && <Badge variant="destructive" className="ml-1 text-[10px]">Overdue</Badge>}</td>
                    <td className="p-2"><Badge variant={fnfStatusVariant(s.status)} className="text-[10px]">{FNF_STATUS_LABEL[s.status]}</Badge></td>
                    <td className="p-2 text-right font-mono whitespace-nowrap">
                      {net ? (
                        <span className={net.recoverable ? 'text-destructive' : ''} title={net.label}>
                          {net.recoverable ? 'Recover ' : ''}{formatCurrency(net.amount)}{s.computation?.totals.complete ? '' : ' (provisional)'}
                        </span>
                      ) : 'Not computed'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <FnfStatementDialog id={shownId} onClose={() => { setOpenId(null); clearTarget(); }} />
    </div>
  );
};

export default FnfPage;
