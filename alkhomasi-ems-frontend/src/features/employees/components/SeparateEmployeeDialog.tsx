import React, { useState } from 'react';
import { UserX } from 'lucide-react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import type { Employee, SeparationReason } from '../../../types/employee';
import { SEPARATION_REASONS } from '../../../types/employee';
import { employmentStateProblems } from '../../../utils/employmentState';
import type { SeparationDetails } from '../../../repositories/employee.repository';

interface SeparateEmployeeDialogProps {
  employee: Employee | null;
  onClose: () => void;
  onConfirm: (details: SeparationDetails) => void;
  isPending?: boolean;
}

/**
 * Separating an employee needs a reason and the last working day (and the
 * resignation date for a resignation). Nothing is pre-filled: an employee
 * already serving notice offers their recorded dates, everyone else starts blank.
 */
export const SeparateEmployeeDialog: React.FC<SeparateEmployeeDialogProps> = ({ employee, onClose, onConfirm, isPending }) => {
  const [reason, setReason] = useState<SeparationReason | ''>('');
  const [exitDate, setExitDate] = useState('');
  const [resignationDate, setResignationDate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [forId, setForId] = useState<string | null>(null);

  if ((employee?.id ?? null) !== forId) {
    setForId(employee?.id ?? null);
    setReason('');
    setExitDate(employee?.exitDate ?? '');
    setResignationDate(employee?.resignationDate ?? '');
    setErrors({});
  }

  const submit = () => {
    const details: SeparationDetails = {
      separationReason: reason || undefined,
      exitDate: exitDate || undefined,
      resignationDate: resignationDate || undefined,
    };
    const problems = employmentStateProblems({ status: 'Separated', joinDate: employee?.joinDate, ...details });
    setErrors(problems);
    if (Object.keys(problems).length) return;
    onConfirm(details);
  };

  return (
    <Dialog
      isOpen={!!employee}
      onClose={onClose}
      title="Separate Employee?"
      description={`${employee?.fullName ?? ''} will be marked Separated. Their login is deactivated and their history is kept. A rehire is a new record.`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" size="sm" onClick={submit} disabled={isPending} className="gap-1.5">
            <UserX className="h-4 w-4" />
            {isPending ? 'Separating…' : 'Confirm Separation'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Select
          label="Separation reason *"
          value={reason}
          placeholder="Select…"
          onChange={(e) => setReason(e.target.value as SeparationReason)}
          error={errors.separationReason}
          options={SEPARATION_REASONS.map((r) => ({ value: r, label: r }))}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Last working day *" type="date" value={exitDate} onChange={(e) => setExitDate(e.target.value)} error={errors.exitDate} />
          <Input
            label={reason === 'Resigned' ? 'Resignation date *' : 'Resignation date'}
            type="date"
            value={resignationDate}
            onChange={(e) => setResignationDate(e.target.value)}
            error={errors.resignationDate}
          />
        </div>
        <p className="text-[11px] text-muted-foreground">
          Regular payroll stops at the last working day; the exit month is settled through Full &amp; Final.
        </p>
      </div>
    </Dialog>
  );
};
