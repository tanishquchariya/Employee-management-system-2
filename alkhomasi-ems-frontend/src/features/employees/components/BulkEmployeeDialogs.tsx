import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { useToast } from '../../../context/ToastContext';
import { queryKeys } from '../../../lib/queryKeys';
import { employeeService } from '../../../services/employee.service';
import type { Department } from '../../../types/department';
import type { Employee, EmploymentStatus, SeparationReason } from '../../../types/employee';
import { EMPLOYMENT_STATUSES, SEPARATION_REASONS } from '../../../types/employee';
import { bulkStatusBlocker, employmentStateProblems } from '../../../utils/employmentState';
import type { SeparationDetails } from '../../../repositories/employee.repository';
import type { ApiErrorItem } from '../../../services/types/api';

/** The refusal the API client throws; bulk status lists each employee it refused. */
interface ApiFailure { message?: string; errors?: ApiErrorItem[] }

const who = (e: Pick<Employee, 'fullName' | 'employeeCode'>) => `${e.fullName} (${e.employeeCode})`;

const RefusalList: React.FC<{ refusal: ApiFailure | null }> = ({ refusal }) => {
  if (!refusal) return null;
  return (
    <div role="alert" className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 space-y-1 text-xs">
      <p className="font-bold text-destructive flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />{refusal.message ?? 'The change was refused.'}</p>
      {(refusal.errors ?? []).length > 0 && (
        <ul className="list-disc pl-5">
          {(refusal.errors ?? []).map((e, i) => (
            <li key={`${e.employee ?? e.field ?? i}-${e.message}`}>
              {e.employee || e.field ? <strong>{e.employee ?? e.field}: </strong> : null}{e.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

function useInvalidateEmployees() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.metrics() });
  };
}

interface BulkStatusDialogProps {
  /** The selected employees; the dialog is open while this is non-null. */
  employees: Employee[] | null;
  onClose: () => void;
  onDone: () => void;
}

/**
 * One status for every selected employee, all-or-nothing on the server. Only a
 * move every selected employee can make is submittable; anyone who cannot is
 * named. Separated and Notice Period need their dates (and Separated a reason),
 * one set for everyone — nothing is pre-filled.
 */
export const BulkStatusDialog: React.FC<BulkStatusDialogProps> = ({ employees, onClose, onDone }) => {
  const { addToast } = useToast();
  const invalidate = useInvalidateEmployees();
  const [target, setTarget] = useState<EmploymentStatus | ''>('');
  const [reason, setReason] = useState<SeparationReason | ''>('');
  const [exitDate, setExitDate] = useState('');
  const [resignationDate, setResignationDate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState<ApiFailure | null>(null);
  const [forKey, setForKey] = useState<string | null>(null);

  const key = employees ? employees.map((e) => e.id).join(',') : null;
  if (key !== forKey) {
    setForKey(key);
    setTarget('');
    setReason('');
    setExitDate('');
    setResignationDate('');
    setErrors({});
    setRefusal(null);
  }

  const selected = employees ?? [];
  const blockersFor = (status: EmploymentStatus) =>
    selected.map((e) => ({ e, why: bulkStatusBlocker(e, status) })).filter((b) => b.why !== null);
  const blockers = target ? blockersFor(target) : [];
  const needsDates = target === 'Separated' || target === 'Notice Period';

  const mutation = useMutation({
    mutationFn: (details: SeparationDetails) =>
      employeeService.bulkUpdateStatus(selected.map((e) => e.id), target as EmploymentStatus, details),
    onSuccess: (count) => {
      addToast({ title: 'Status updated', message: `${count} employee(s) moved to ${target}.`, type: 'success' });
      onDone();
    },
    onError: (err: ApiFailure) => setRefusal(err),
    onSettled: invalidate,
  });

  const submit = () => {
    if (!target || blockers.length) return;
    const details: SeparationDetails = needsDates
      ? {
          separationReason: target === 'Separated' ? reason || undefined : undefined,
          exitDate: exitDate || undefined,
          resignationDate: resignationDate || undefined,
        }
      : {};
    // Shared fields first, then each person's join date against the dates.
    const problems = employmentStateProblems({ status: target, ...details });
    if (!Object.keys(problems).length && needsDates) {
      const early = selected.find((e) => details.exitDate && e.joinDate && details.exitDate < e.joinDate);
      if (early) problems.exitDate = `The last working day is before ${who(early)} joined (${early.joinDate}).`;
    }
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setRefusal(null);
    mutation.mutate(details);
  };

  return (
    <Dialog
      isOpen={!!employees}
      onClose={onClose}
      title="Change status"
      description={`${selected.length} employee(s) selected. Either all of them change, or none do.`}
      maxWidth="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            variant={target === 'Separated' ? 'destructive' : 'default'}
            onClick={submit}
            disabled={!target || blockers.length > 0 || mutation.isPending}
          >
            {mutation.isPending ? 'Applying…' : target ? `Move ${selected.length} to ${target}` : 'Choose a status'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <Select
          label="New status *"
          value={target}
          placeholder="Select…"
          onChange={(e) => { setTarget(e.target.value as EmploymentStatus); setErrors({}); setRefusal(null); }}
          options={EMPLOYMENT_STATUSES.map((s) => {
            const n = blockersFor(s).length;
            return { value: s, label: n ? `${s} — not possible for ${n} of ${selected.length}` : s };
          })}
        />

        {blockers.length > 0 && (
          <div role="alert" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-1">
            <p className="font-bold">{blockers.length} selected employee(s) cannot move to {target}. Deselect them to continue:</p>
            <ul className="list-disc pl-5">
              {blockers.map(({ e, why }) => <li key={e.id}>{who(e)} — {why}</li>)}
            </ul>
          </div>
        )}

        {target === 'Separated' && (
          <>
            <Select
              label="Separation reason *"
              value={reason}
              placeholder="Select…"
              onChange={(e) => setReason(e.target.value as SeparationReason)}
              error={errors.separationReason}
              options={SEPARATION_REASONS.map((r) => ({ value: r, label: r }))}
            />
            <p className="text-[11px] text-muted-foreground">
              Separated is final: logins are deactivated and sessions revoked. Regular payroll stops at the last
              working day; the exit month is settled through Full &amp; Final.
            </p>
          </>
        )}
        {needsDates && (
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={target === 'Separated' ? 'Last working day *' : 'Expected last working day *'}
              type="date"
              value={exitDate}
              onChange={(e) => setExitDate(e.target.value)}
              error={errors.exitDate}
            />
            <Input
              label={target === 'Notice Period' || reason === 'Resigned' ? 'Resignation date *' : 'Resignation date'}
              type="date"
              value={resignationDate}
              onChange={(e) => setResignationDate(e.target.value)}
              error={errors.resignationDate}
            />
          </div>
        )}
        {target === 'Active' && selected.some((e) => e.status === 'Notice Period') && (
          <p className="text-[11px] text-muted-foreground">Returning from notice clears the resignation and exit dates.</p>
        )}

        <RefusalList refusal={refusal} />
      </div>
    </Dialog>
  );
};

interface BulkDepartmentDialogProps {
  employees: Employee[] | null;
  departments: Department[];
  onClose: () => void;
  onDone: () => void;
}

/** Moves every selected employee to one department; each move is a transfer on their timeline. */
export const BulkDepartmentDialog: React.FC<BulkDepartmentDialogProps> = ({ employees, departments, onClose, onDone }) => {
  const { addToast } = useToast();
  const invalidate = useInvalidateEmployees();
  const [departmentId, setDepartmentId] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [refusal, setRefusal] = useState<ApiFailure | null>(null);
  const [forKey, setForKey] = useState<string | null>(null);

  const key = employees ? employees.map((e) => e.id).join(',') : null;
  if (key !== forKey) {
    setForKey(key);
    setDepartmentId('');
    setError(undefined);
    setRefusal(null);
  }

  const selected = employees ?? [];
  const already = departmentId ? selected.filter((e) => e.departmentId === departmentId) : [];
  const target = departments.find((d) => d.id === departmentId);

  const mutation = useMutation({
    mutationFn: () => employeeService.bulkUpdateDepartment(selected.map((e) => e.id), departmentId),
    onSuccess: (count) => {
      addToast({ title: 'Department changed', message: `${count} employee(s) moved to ${target?.name ?? 'the department'}.`, type: 'success' });
      onDone();
    },
    onError: (err: ApiFailure) => setRefusal(err),
    onSettled: invalidate,
  });

  const submit = () => {
    if (!departmentId) { setError('Choose a department.'); return; }
    setRefusal(null);
    mutation.mutate();
  };

  return (
    <Dialog
      isOpen={!!employees}
      onClose={onClose}
      title="Change department"
      description={`${selected.length} employee(s) selected. Each move is recorded as a transfer on the employee's timeline.`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={submit} disabled={!departmentId || mutation.isPending}>
            {mutation.isPending ? 'Moving…' : 'Change department'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <Select
          label="Department *"
          value={departmentId}
          placeholder="Select…"
          onChange={(e) => { setDepartmentId(e.target.value); setError(undefined); setRefusal(null); }}
          error={error}
          options={departments.map((d) => ({ value: d.id, label: d.name }))}
        />
        {already.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Already in {target?.name}, unchanged: {already.map(who).join(', ')}.
          </p>
        )}
        <RefusalList refusal={refusal} />
      </div>
    </Dialog>
  );
};
