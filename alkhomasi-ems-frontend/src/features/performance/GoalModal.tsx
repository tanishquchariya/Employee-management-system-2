import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { PerformanceGoal } from '../../types/performance';
import { EmployeeOption } from '../shared/useEmployeeOptions';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';

interface GoalModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: EmployeeOption[];
  /** False: the goal is the caller's own and no owner is chosen (the server files it for them). */
  canAssign: boolean;
  onAdd: (goal: Partial<PerformanceGoal>) => void;
  isSubmitting?: boolean;
}

const optionLabel = (e: EmployeeOption) => {
  const detail = [e.designation, e.department?.name].filter(Boolean).join(' - ');
  return detail ? `${e.name} (${detail})` : e.name;
};

export const GoalModal: React.FC<GoalModalProps> = ({
  isOpen,
  onClose,
  employees,
  canAssign,
  onAdd,
  isSubmitting = false,
}) => {
  // Empty, not employees[0]: submitting untouched would file the goal against whoever sorted first.
  const [employeeId, setEmployeeId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<PerformanceGoal['category']>('Individual');
  const [targetDate, setTargetDate] = useState('');
  const [alignment, setAlignment] = useState('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  // Fresh form on each open.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setEmployeeId(''); setTitle(''); setDescription(''); setCategory('Individual');
      setTargetDate(''); setAlignment(''); setProgress(''); setError('');
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pct = progress === '' ? undefined : Number(progress);
    const problems = [
      canAssign && !employeeId && 'choose who owns the goal',
      title.trim().length < 3 && 'a title of at least 3 characters',
      !targetDate && 'a target date',
      pct !== undefined && (!Number.isFinite(pct) || pct < 0 || pct > 100) && 'a starting progress between 0 and 100',
    ].filter(Boolean);
    if (problems.length) {
      setError(`Please add ${problems.join(', ')}.`);
      return;
    }
    setError('');
    onAdd({
      ...(canAssign ? { employeeId } : {}),
      title: title.trim(),
      description: description.trim(),
      category,
      targetDate,
      ...(pct !== undefined ? { progress: pct } : {}),
      alignment: alignment.trim(),
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={canAssign ? 'Create goal / OKR' : 'Add my goal'}
      description="A measurable outcome with a target date. 100% progress marks it completed."
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-2" noValidate>
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">{error}</p>
        )}
        {canAssign && (
          <Select
            label="Goal owner"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            options={[{ value: '', label: 'Select an employee…' }, ...employees.map((emp) => ({ value: emp.id, label: optionLabel(emp) }))]}
          />
        )}

        <Input
          label="Goal title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Migrate legacy APIs to microservices"
        />

        <div>
          <label htmlFor="goal-description" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-1">
            Description and success criteria (optional)
          </label>
          <textarea
            id="goal-description"
            value={description}
            maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-input bg-background p-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Scope"
            value={category}
            onChange={(e) => setCategory(e.target.value as PerformanceGoal['category'])}
            options={[
              { value: 'Individual', label: 'Individual goal' },
              { value: 'Departmental', label: 'Departmental OKR' },
              { value: 'Company', label: 'Company strategic goal' },
            ]}
          />
          <Input label="Target date" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="OKR alignment (optional)"
            value={alignment}
            maxLength={300}
            onChange={(e) => setAlignment(e.target.value)}
            placeholder="e.g. Product scalability drive"
          />
          <Input
            label="Starting progress (%, optional)"
            placeholder="0"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={progress}
            onChange={(e) => setProgress(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" isLoading={isSubmitting} className="gap-1">
            <Check className="h-4 w-4" /> Save goal
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
