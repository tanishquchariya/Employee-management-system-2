import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Edit3, PlusCircle, Building } from 'lucide-react';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { payrollService } from '../../../services/payroll.service';
import { employeeRepository } from '../../../repositories/employee.repository';
import { queryKeys } from '../../../lib/queryKeys';
import { SalaryStructure } from '../../../types/payroll';
import { useToast } from '../../../context/ToastContext';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent } from '../../../components/ui/Card';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Skeleton } from '../../../components/ui/Skeleton';
import { EmptyState } from '../../../components/ui/EmptyState';
import { formatCurrency, formatDate } from '../../../lib/utils';
import { SalaryStructureModal, type NewStructureFor } from '../SalaryStructureModal';
import { DataLoadError } from '../../../components/common/StateView';

interface SalaryStructuresTabProps {
  canManagePayroll: boolean;
  canViewGlobalPayroll: boolean;
}

export const SalaryStructuresTab: React.FC<SalaryStructuresTabProps> = ({
  canManagePayroll,
  canViewGlobalPayroll,
}) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const listenErrorToggle = useErrorModeVersion();
  const [editingStructure, setEditingStructure] = useState<SalaryStructure | null>(null);
  const [creatingFor, setCreatingFor] = useState<NewStructureFor | null>(null);
  const [search, setSearch] = useState('');
  const [newEmployeeId, setNewEmployeeId] = useState('');

  const { data: salaryStructures = [], isError, isLoading, refetch } = useQuery({
    queryKey: queryKeys.payroll.records({ type: 'structures', listenErrorToggle }),
    queryFn: () => payrollService.getSalaryStructures(),
    // Requires payroll.view.
    enabled: canViewGlobalPayroll,
  });

  // Current staff without a structure: the run excludes them (MISSING_SALARY_STRUCTURE).
  const { data: employees = [] } = useQuery({
    queryKey: [...queryKeys.payroll.all, 'structure-candidates'],
    queryFn: () => employeeRepository.getAllRaw(),
    enabled: canManagePayroll,
  });
  const withoutStructure = useMemo(() => {
    const has = new Set(salaryStructures.map((s) => s.employeeId));
    return employees
      .filter((e) => e.status !== 'Separated' && !has.has(e.id))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [employees, salaryStructures]);

  const close = () => { setEditingStructure(null); setCreatingFor(null); };

  // The dialog stays open on a refusal (e.g. basic % not configured, or a reason missing).
  const updateStructureMutation = useMutation({
    mutationFn: ({ id, updated }: { id: string; updated: Partial<SalaryStructure>; name: string }) =>
      payrollService.updateSalaryStructure(id, updated),
    onSuccess: (_s, { name }) => {
      toast.success('Salary structure saved', `${name}'s structure is saved. It applies from the next payroll run or recalculation.`);
      setNewEmployeeId('');
      close();
    },
    onError: (error: Error) => toast.error('Salary structure was not saved', error.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.payroll.all });
    },
  });

  const term = search.trim().toLowerCase();
  const shown = term
    ? salaryStructures.filter((s) => [s.employeeName, s.employeeCode, s.departmentName, s.designation]
      .some((v) => (v ?? '').toLowerCase().includes(term)))
    : salaryStructures;

  const startCreate = () => {
    const e = withoutStructure.find((x) => x.id === newEmployeeId);
    if (!e) return;
    setCreatingFor({
      employeeId: e.id, employeeName: e.fullName, employeeCode: e.employeeCode,
      designation: e.designation, departmentName: e.departmentName,
    });
  };

  return (
    <>
      <div className="space-y-4">
        <DataLoadError show={isError} what="Salary structures" onRetry={() => { void refetch(); }} />
        <div className="p-4 border rounded-xl bg-card flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div>
            <h3 className="font-bold text-sm text-foreground">Employee Compensation & CTC Matrix</h3>
            <p className="text-muted-foreground text-[11px]">
              Annual cost-to-company (CTC), the derived basic pay and monthly allowances for each employee.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
            <div className="w-full sm:w-64">
              <Input
                aria-label="Search salary structures"
                placeholder="Search name, code or department…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            {canManagePayroll && withoutStructure.length > 0 && (
              <div className="flex gap-2">
                <div className="w-full sm:w-56">
                  <Select
                    aria-label="Employee without a salary structure"
                    className="h-9 text-xs"
                    value={newEmployeeId}
                    onChange={(e) => setNewEmployeeId(e.target.value)}
                    placeholder={`Without a structure (${withoutStructure.length})`}
                    options={withoutStructure.map((e) => ({ value: e.id, label: `${e.fullName} (${e.employeeCode})` }))}
                  />
                </div>
                <Button size="sm" className="gap-1.5 shrink-0 h-9" disabled={!newEmployeeId} onClick={startCreate}>
                  <PlusCircle className="h-4 w-4" /> Add structure
                </Button>
              </div>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-56 rounded-xl" />)}
          </div>
        ) : !isError && shown.length === 0 ? (
          <EmptyState
            icon={Building}
            title={term ? 'No structures match your search' : 'No salary structures yet'}
            description={term ? 'Try another name, code or department.' : 'Add a structure for each employee before running payroll; employees without one are left out of the run.'}
            actionLabel={term ? 'Clear search' : undefined}
            onAction={term ? () => setSearch('') : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {shown.map((struct) => (
              <Card key={struct.id} className="hover:border-primary/50 transition-all shadow-2xs">
                <CardContent className="p-5 space-y-4">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <h4 className="font-extrabold text-foreground text-sm">{struct.employeeName}</h4>
                      <p className="text-[10px] text-muted-foreground">{struct.employeeCode}{struct.designation ? ` • ${struct.designation}` : ''}</p>
                      <p className="text-[10px] font-semibold text-primary">{struct.departmentName || 'No department'}</p>
                    </div>
                    {canManagePayroll && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingStructure(struct)}
                        className="gap-1 text-xs p-1.5 h-8"
                        aria-label={`Edit ${struct.employeeName}'s salary structure`}
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </Button>
                    )}
                  </div>

                  <div className="p-3 border rounded-lg bg-muted/30 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground uppercase font-bold text-[10px]">Annual CTC</span>
                      <strong className="font-mono text-sm text-foreground">{formatCurrency(struct.annualCTC)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground text-[11px]">Monthly Basic</span>
                      <strong className="font-mono text-foreground">{formatCurrency(struct.monthlyBaseSalary)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground text-[11px]">HRA</span>
                      <strong className="font-mono text-foreground">{formatCurrency(struct.hra)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground text-[11px]">Special Allowance</span>
                      <strong className="font-mono text-foreground">{formatCurrency(struct.specialAllowance)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground text-[11px]">Dearness Allowance (DA)</span>
                      {struct.dearnessAllowance == null ? (
                        <span className="text-[11px] italic text-muted-foreground">Not recorded</span>
                      ) : (
                        <strong className="font-mono text-foreground">{formatCurrency(struct.dearnessAllowance)}</strong>
                      )}
                    </div>
                  </div>

                  {/* The legacy "tax bracket" field is not used: TDS comes from the statutory slabs. */}
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground pt-1 border-t">
                    <div>
                      <span>Effective:</span> <strong className="text-foreground">{struct.effectiveDate ? formatDate(struct.effectiveDate) : '—'}</strong>
                    </div>
                    <div>
                      <span title="Employees' Provident Fund">PF Ratio:</span>{' '}
                      {/* null means no override: PF follows the statutory basis. */}
                      <strong className="text-foreground">
                        {struct.providentFundPercent == null ? 'Statutory basis' : `${struct.providentFundPercent}%`}
                      </strong>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <SalaryStructureModal
        structure={editingStructure}
        newFor={creatingFor}
        isOpen={!!editingStructure || !!creatingFor}
        onClose={close}
        onSave={(updated) => {
          const target = editingStructure ?? creatingFor;
          if (target) {
            // The service and API key structures by employee, not by structure id.
            updateStructureMutation.mutate({ id: target.employeeId, updated, name: target.employeeName });
          }
        }}
        isSaving={updateStructureMutation.isPending}
      />
    </>
  );
};
