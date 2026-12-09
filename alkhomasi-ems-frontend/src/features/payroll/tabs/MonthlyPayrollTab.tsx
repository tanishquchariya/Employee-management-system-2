import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, RefreshCw, Lock, FileSpreadsheet } from 'lucide-react';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { payrollService } from '../../../services/payroll.service';
import { queryKeys } from '../../../lib/queryKeys';
import { PayrollRecord, PayrollStatus } from '../../../types/payroll';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent } from '../../../components/ui/Card';
import { Select } from '../../../components/ui/Select';
import { Input } from '../../../components/ui/Input';
import { Avatar } from '../../../components/ui/Avatar';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { EmptyState } from '../../../components/ui/EmptyState';
import { StateView } from '../../../components/common/StateView';
import { EnterpriseDataTable, ColumnDef } from '../../../components/ui/EnterpriseDataTable';
import { formatCurrency } from '../../../lib/utils';
import { nextPayrollStatuses } from '../../../utils/payrollStatus';
import { PayslipModal } from '../PayslipModal';

interface MonthlyPayrollTabProps {
  /** Selected cycle KEY ('2026-09') or 'All'; owned by the page header. */
  cycleFilter: string;
  onCycleChange: (cycle: string) => void;
  cycleOptions: { value: string; label: string }[];
  canManagePayroll: boolean;
  canViewGlobalPayroll: boolean;
}

const getStatusBadge = (st: PayrollStatus) => {
  switch (st) {
    case 'Paid':
      return <Badge variant="success">Paid</Badge>;
    case 'Processing':
      return <Badge variant="warning">Processing</Badge>;
    case 'Pending':
      return <Badge variant="secondary">Pending</Badge>;
    case 'On Hold':
      return <Badge variant="destructive">On Hold</Badge>;
    default:
      return <Badge variant="outline">{st}</Badge>;
  }
};

const money = 'font-mono tabular-nums whitespace-nowrap';

export const MonthlyPayrollTab: React.FC<MonthlyPayrollTabProps> = ({
  cycleFilter,
  onCycleChange,
  cycleOptions,
  canManagePayroll,
  canViewGlobalPayroll,
}) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { currentUser } = useAuth();
  const listenErrorToggle = useErrorModeVersion();

  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedPayroll, setSelectedPayroll] = useState<PayrollRecord | null>(null);
  const [confirmPaid, setConfirmPaid] = useState<PayrollRecord | null>(null);

  /*
   * A failed fetch must not read as "no payroll records": `isError` is
   * surfaced so a 500 or an expired session is not shown as an empty cycle.
   */
  const {
    data: payrollRecords = [],
    isLoading: isPayrollLoading,
    isError: isPayrollError,
    refetch: refetchPayroll,
  } = useQuery({
    queryKey: queryKeys.payroll.records({ cycleFilter, listenErrorToggle }),
    queryFn: () => payrollService.getPayrollRecords(cycleFilter),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
  };

  /* Not optimistic: a status change on a payslip is shown once the server has accepted it. */
  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: PayrollStatus; name: string }) =>
      payrollService.updatePayrollStatus(id, status),
    onSuccess: (_record, { status, name }) => {
      toast.success('Payslip updated', status === 'Paid'
        ? `${name}'s payslip is marked Paid and locked.`
        : `${name}'s payslip is now ${status}.`);
    },
    onError: (error: Error, { name }) => toast.error(`${name}'s payslip was not changed`, error.message),
    onSettled: () => { setConfirmPaid(null); invalidate(); },
  });

  const recalculateMutation = useMutation({
    mutationFn: ({ id }: { id: string; name: string }) => payrollService.recalculatePayrollRecord(id),
    onSuccess: (record, { name }) => {
      toast.success('Payslip recalculated', `${name}: net pay is now ${formatCurrency(record?.netSalary ?? NaN)}.`);
    },
    onError: (error: Error, { name }) => toast.error(`${name}'s payslip was not recalculated`, error.message),
    onSettled: invalidate,
  });

  const filteredRecords = payrollRecords.filter((r) => {
    // The server already scopes payroll.view_own to the caller's employee;
    // this matches on that employee id, never on a (non-unique) name.
    if (!canViewGlobalPayroll && r.employeeId !== currentUser?.employeeId) return false;

    const term = searchTerm.trim().toLowerCase();
    const matchesCycle = cycleFilter === 'All' || r.cycleKey === cycleFilter;
    const matchesStatus = statusFilter === 'All' || r.status === statusFilter;
    const matchesSearch = !term
      || r.employeeName.toLowerCase().includes(term)
      || r.employeeCode.toLowerCase().includes(term)
      || r.departmentName.toLowerCase().includes(term);
    return matchesCycle && matchesStatus && matchesSearch;
  });

  const totalGross = filteredRecords.reduce((acc, r) => acc + r.grossSalary, 0);
  const totalNet = filteredRecords.reduce((acc, r) => acc + r.netSalary, 0);
  // No payslips is not a ₹0 payroll: show a dash rather than a zero total.
  const total = (value: number) => (filteredRecords.length ? formatCurrency(value) : '—');
  const totalDeductions = filteredRecords.reduce((acc, r) => acc + r.deductions.totalDeductions, 0);

  type TableRow = (typeof filteredRecords)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
    {
      id: 'employeeName',
      header: 'Employee',
      accessorKey: 'employeeName',
      sortable: true,
      minWidth: '200px',
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <Avatar employeeId={row.employeeId} hasPhoto={row.hasPhoto} name={row.employeeName} size="md" />
          <div className="min-w-0">
            <p className="font-bold text-sm text-foreground whitespace-nowrap">{row.employeeName}</p>
            <p className="text-[10px] text-muted-foreground">{row.employeeCode}{row.designation ? ` • ${row.designation}` : ''}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'payrollCycle',
      header: 'Cycle',
      accessorKey: 'payrollCycle',
      sortable: true,
      sortFn: (a, b, dir) => (dir === 'asc' ? 1 : -1) * a.cycleKey.localeCompare(b.cycleKey),
      cell: ({ value }) => <span className="font-semibold text-foreground whitespace-nowrap">{value}</span>,
    },
    {
      id: 'baseSalary',
      header: 'Basic',
      accessorKey: 'baseSalary',
      sortable: true,
      align: 'right',
      cell: ({ value }) => <span className={`${money} text-foreground font-medium`}>{formatCurrency(value)}</span>,
    },
    {
      id: 'allowances',
      header: 'Allowances',
      accessorFn: (r) => r.allowances.totalAllowances,
      sortable: true,
      align: 'right',
      cell: ({ row }) => <span className={`${money} text-emerald-700 dark:text-emerald-400`}>+{formatCurrency(row.allowances.totalAllowances)}</span>,
    },
    {
      id: 'deductions',
      header: 'Deductions',
      accessorFn: (r) => r.deductions.totalDeductions,
      sortable: true,
      align: 'right',
      cell: ({ row }) => <span className={`${money} text-rose-700 dark:text-rose-400`}>-{formatCurrency(row.deductions.totalDeductions)}</span>,
    },
    {
      id: 'netSalary',
      header: 'Net Pay',
      accessorKey: 'netSalary',
      sortable: true,
      align: 'right',
      cell: ({ value }) => (
        <span className={`${money} font-extrabold text-emerald-700 dark:text-emerald-400 text-sm`}>{formatCurrency(value)}</span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessorKey: 'status',
      sortable: true,
      cell: ({ row, value }) => (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          {getStatusBadge(value as PayrollStatus)}
          {row.isLocked && (
            <Badge variant="outline" className="text-[10px] gap-1 py-0 text-muted-foreground border-muted" title="Paid payslips are locked and cannot change">
              <Lock className="h-3 w-3 text-amber-500" /> Locked
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      sortable: false,
      hideable: false,
      cell: ({ row }) => {
        const editable = canManagePayroll && !row.isLocked && row.status !== 'Paid';
        const moves = editable ? nextPayrollStatuses(row.status) : [];
        const busyRow = (updateStatusMutation.isPending && updateStatusMutation.variables?.id === row.id)
          || (recalculateMutation.isPending && recalculateMutation.variables?.id === row.id);
        return (
          <div className="flex items-center justify-end gap-1">
            {editable && (
              <Button
                aria-label={`Recalculate ${row.employeeName}'s payslip`}
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-primary p-1.5"
                onClick={() => recalculateMutation.mutate({ id: row.id, name: row.employeeName })}
                isLoading={recalculateMutation.isPending && recalculateMutation.variables?.id === row.id}
                disabled={busyRow}
                title="Recalculate with the current rules"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            )}
            {moves.length > 0 && (
              <div className="w-28 shrink-0">
                <Select
                  aria-label={`Change status of ${row.employeeName}'s payslip`}
                  className="h-8 text-[11px] px-2"
                  value=""
                  disabled={busyRow}
                  onChange={(e) => {
                    const status = e.target.value as PayrollStatus;
                    // Paid locks the payslip, so it is confirmed first.
                    if (status === 'Paid') setConfirmPaid(row);
                    else if (status) updateStatusMutation.mutate({ id: row.id, status, name: row.employeeName });
                  }}
                  placeholder="Status…"
                  options={moves.map((s) => ({ value: s, label: s === 'On Hold' ? 'Put on hold' : s === 'Paid' ? 'Mark Paid…' : s }))}
                />
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 text-xs"
              aria-label={`Open ${row.employeeName}'s payslip for ${row.payrollCycle}`}
              onClick={() => setSelectedPayroll(row)}
            >
              <Eye className="h-3.5 w-3.5" /> Payslip
            </Button>
          </div>
        );
      },
    },
  ];

  const showEmpty = !isPayrollLoading && !isPayrollError && filteredRecords.length === 0;

  return (
    <>
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="border-primary/30">
            <CardContent className="p-5 space-y-1">
              <span className="text-xs font-bold uppercase text-muted-foreground">Total Gross Payroll</span>
              <h3 className="text-2xl font-black text-foreground font-mono tabular-nums">{total(totalGross)}</h3>
              <p className="text-[10px] text-muted-foreground">Basic + allowances before deductions</p>
            </CardContent>
          </Card>

          <Card className="border-emerald-500/30">
            <CardContent className="p-5 space-y-1">
              {/* Sums every record shown, paid or not, so it is net pay, not money already disbursed. */}
              <span className="text-xs font-bold uppercase text-muted-foreground">Total Net Pay</span>
              <h3 className="text-2xl font-black text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                {total(totalNet)}
              </h3>
              <p className="text-[10px] text-muted-foreground">Net pay for the payslips shown, paid or not</p>
            </CardContent>
          </Card>

          <Card className="border-rose-500/30">
            <CardContent className="p-5 space-y-1">
              <span className="text-xs font-bold uppercase text-muted-foreground">Total Deductions</span>
              <h3 className="text-2xl font-black text-rose-700 dark:text-rose-400 font-mono tabular-nums">
                {total(totalDeductions)}
              </h3>
              <p className="text-[10px] text-muted-foreground" title="TDS: Tax Deducted at Source. EPF: Employees' Provident Fund. ESI: Employees' State Insurance.">
                TDS, EPF, ESI, professional tax and other deductions
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Filter Bar */}
        <div className="p-4 border rounded-xl bg-card flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full lg:w-auto">
            <div className="w-full sm:w-64">
              <Input
                aria-label="Search payslips"
                placeholder={canViewGlobalPayroll ? 'Search employee, code or department…' : 'Search…'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <label className="flex items-center gap-2 w-full sm:w-auto text-xs font-bold text-muted-foreground whitespace-nowrap">
              Cycle:
              <Select
                aria-label="Cycle"
                className="w-full sm:w-40 h-9"
                value={cycleFilter}
                onChange={(e) => onCycleChange(e.target.value)}
                options={cycleOptions}
              />
            </label>

            <label className="flex items-center gap-2 w-full sm:w-auto text-xs font-bold text-muted-foreground whitespace-nowrap">
              Status:
              <Select
                aria-label="Status"
                className="w-full sm:w-36 h-9"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { value: 'All', label: 'All Statuses' },
                  { value: 'Paid', label: 'Paid' },
                  { value: 'Processing', label: 'Processing' },
                  { value: 'Pending', label: 'Pending' },
                  { value: 'On Hold', label: 'On Hold' },
                ]}
              />
            </label>
          </div>

          <span className="text-xs text-muted-foreground font-mono shrink-0" aria-live="polite">
            Showing <strong>{filteredRecords.length}</strong> of {payrollRecords.length} payslip(s)
          </span>
        </div>

        <StateView
          isError={isPayrollError}
          onRetry={() => { void refetchPayroll(); }}
          errorMessage="Payroll records could not be loaded. This is not an empty cycle — the request failed."
        >
          {showEmpty ? (
            <EmptyState
              icon={FileSpreadsheet}
              title={payrollRecords.length ? 'No payslips match these filters' : 'No payslips for this cycle'}
              description={payrollRecords.length
                ? 'Clear the search or choose another status.'
                : canManagePayroll
                  ? 'Run the payroll cycle to compute payslips, or choose another cycle.'
                  : 'Payslips appear here once payroll has been run for the cycle. Choose another cycle to see earlier ones.'}
              actionLabel={payrollRecords.length ? 'Clear filters' : undefined}
              onAction={payrollRecords.length ? () => { setSearchTerm(''); setStatusFilter('All'); } : undefined}
            />
          ) : (
            <EnterpriseDataTable
              data={filteredRecords}
              // One cycle selected: its name is in the filter, so the column is dropped for room.
              columns={cycleFilter === 'All' ? tableColumns : tableColumns.filter((c) => c.id !== 'payrollCycle')}
              loading={isPayrollLoading}
              searchable={false}
              exportFileName={`payroll_register_${cycleFilter}`}
              exportTitle="Payroll Register"
            />
          )}
        </StateView>
      </div>

      <PayslipModal
        payroll={selectedPayroll}
        isOpen={!!selectedPayroll}
        onClose={() => setSelectedPayroll(null)}
      />
      <ConfirmDialog
        isOpen={!!confirmPaid}
        onClose={() => { if (!updateStatusMutation.isPending) setConfirmPaid(null); }}
        onConfirm={() => {
          if (confirmPaid) updateStatusMutation.mutate({ id: confirmPaid.id, status: 'Paid', name: confirmPaid.employeeName });
        }}
        isLoading={updateStatusMutation.isPending}
        title="Mark this payslip Paid?"
        description={confirmPaid
          ? `${confirmPaid.employeeName}'s ${confirmPaid.payrollCycle} payslip (net ${formatCurrency(confirmPaid.netSalary)}) will be locked. A locked payslip cannot be recalculated or changed.`
          : ''}
        confirmText="Mark Paid and lock"
        variant="danger"
      />
    </>
  );
};
