import React, { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { todayKey } from '../../config/locale';
import { formatDate } from '../../lib/utils';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import type { Assignment, AssignmentInput, Milestone, MilestoneInput, Project } from '../../types/projects';

const textareaClass = 'w-full min-h-[80px] rounded-xl border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

interface TextDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  label?: string;
  required?: boolean;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: (text: string) => Promise<unknown>;
}

/** A confirm step that records a reason or comment; who and when are recorded by the server. */
export const TextDialog: React.FC<TextDialogProps> = ({
  isOpen, title, description, confirmLabel, label, required = true, destructive = false, onClose, onConfirm,
}) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const tooShort = required && text.trim().length < 3;
  const id = React.useId();
  const submit = async () => {
    setBusy(true);
    try { await onConfirm(text.trim()); setText(''); onClose(); } catch { /* the caller reports the error */ } finally { setBusy(false); }
  };
  return (
    <Dialog isOpen={isOpen} onClose={onClose} title={title} description={description} maxWidth="md">
      <div className="space-y-3">
        <label className="block text-xs font-semibold uppercase tracking-wider" htmlFor={id}>{label ?? (required ? 'Reason (required)' : 'Comment (optional)')}</label>
        <textarea id={id} className={textareaClass} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
        {required && tooShort && <p className="text-[11px] text-muted-foreground">At least 3 characters.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" variant={destructive ? 'destructive' : 'default'} disabled={tooShort} isLoading={busy} onClick={submit}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
};

interface AssignmentDialogProps {
  isOpen: boolean;
  project: Project;
  assignment: Assignment | null;
  onClose: () => void;
  onConfirm: (input: AssignmentInput) => Promise<unknown>;
}

/**
 * Add or change a team member. Dates start empty (or as stored); the server
 * checks dates, the 100% ceiling across projects and the billing rate.
 */
export const AssignmentDialog: React.FC<AssignmentDialogProps> = ({ isOpen, project, assignment, onClose, onConfirm }) => {
  const employees = useEmployeeOptions({ status: 'All' }, { enabled: isOpen && !assignment });
  const [employeeId, setEmployeeId] = useState(assignment?.employeeId ?? '');
  const [role, setRole] = useState(assignment?.role ?? '');
  const [percent, setPercent] = useState(assignment ? String(assignment.allocationPercent) : '');
  const [startDate, setStartDate] = useState(assignment?.startDate ?? '');
  const [endDate, setEndDate] = useState(assignment?.endDate ?? '');
  const [billable, setBillable] = useState<'' | 'yes' | 'no'>(assignment ? (assignment.billable ? 'yes' : 'no') : '');
  const [rate, setRate] = useState(assignment?.billingRate != null ? String(assignment.billingRate) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tm = project.billingModel === 'TimeAndMaterials';
  const designation = useMemo(() => (employees.data ?? []).find((e) => e.id === employeeId)?.designation ?? assignment?.designation ?? '',
    [employees.data, employeeId, assignment]);
  const fallback = (project.defaultRates ?? []).find((r) => r.designation.toLowerCase() === designation.toLowerCase());

  const pct = Number(percent);
  const valid = (assignment || employeeId) && role.trim().length >= 2 && Number.isInteger(pct) && pct >= 1 && pct <= 100
    && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && billable !== '' && (!endDate || endDate >= startDate);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm({
        ...(assignment ? {} : { employeeId }),
        role: role.trim(), allocationPercent: pct, startDate, endDate: endDate || null,
        billable: billable === 'yes', billingRate: tm && billable === 'yes' && rate ? Number(rate) : null,
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="lg" title={assignment ? `Change ${assignment.employeeName}'s assignment` : `Assign to ${project.code}`}
      description={`Within the project dates (${formatDate(project.startDate)}${project.endDate ? ` to ${formatDate(project.endDate)}` : ', open-ended'}). An employee can be allocated at most 100% across overlapping projects.`}>
      <div className="space-y-3">
        {!assignment && (
          <Select label="Employee" value={employeeId} placeholder={employees.isLoading ? 'Loading employees…' : 'Choose an employee'}
            options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.employeeCode ?? ''}) — ${e.designation ?? ''}` }))}
            onChange={(e) => setEmployeeId(e.target.value)} />
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Role on the project" value={role} maxLength={120} onChange={(e) => setRole(e.target.value)} />
          <Input label="Allocation (%)" type="number" min={1} max={100} step={1} value={percent} onChange={(e) => setPercent(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Start date" type="date" value={startDate} min={project.startDate} max={project.endDate ?? undefined} onChange={(e) => setStartDate(e.target.value)} />
          <Input label="End date (optional)" type="date" value={endDate} min={startDate || project.startDate} max={project.endDate ?? undefined}
            helperText="Leave empty to run until the project ends." onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Billable" value={billable} placeholder="Choose" options={[{ value: 'yes', label: 'Billable' }, { value: 'no', label: 'Non-billable' }]}
            onChange={(e) => setBillable(e.target.value as 'yes' | 'no')} />
          {tm && billable === 'yes' && (
            <Input label={`Hourly rate (${project.currency})`} type="number" min={0.01} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)}
              helperText={fallback ? `Leave empty to use the project rate for ${fallback.designation} (${fallback.hourlyRate}).` : 'Required: the project has no default rate for this designation.'} />
          )}
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {error}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" disabled={!valid} isLoading={busy} onClick={submit}>{assignment ? 'Save assignment' : 'Assign'}</Button>
        </div>
      </div>
    </Dialog>
  );
};

interface MilestoneDialogProps {
  isOpen: boolean;
  project: Project;
  milestone: Milestone | null;
  onClose: () => void;
  onConfirm: (input: MilestoneInput) => Promise<unknown>;
}

/** A milestone is an amount or a percentage of the contract value — one, never both. */
export const MilestoneDialog: React.FC<MilestoneDialogProps> = ({ isOpen, project, milestone, onClose, onConfirm }) => {
  const [name, setName] = useState(milestone?.name ?? '');
  const [description, setDescription] = useState(milestone?.description ?? '');
  const [dueDate, setDueDate] = useState(milestone?.dueDate ?? '');
  const [basis, setBasis] = useState<'' | 'amount' | 'percentage'>(milestone ? (milestone.amount != null ? 'amount' : 'percentage') : '');
  const [value, setValue] = useState(milestone ? String(milestone.amount ?? milestone.percentage ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(value);
  const valid = name.trim().length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && basis !== '' && value !== '' && n > 0 && (basis === 'amount' || n <= 100);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ name: name.trim(), description: description.trim(), dueDate, amount: basis === 'amount' ? n : null, percentage: basis === 'percentage' ? n : null });
      onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="md" title={milestone ? 'Edit milestone' : 'Add milestone'}
      description="Milestones together may not exceed the contract value (or 100%).">
      <div className="space-y-3">
        <Input label="Name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
        <Input label="Description (optional)" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
        <Input label="Due date" type="date" min={project.startDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Billed as" value={basis} placeholder="Choose" onChange={(e) => setBasis(e.target.value as 'amount' | 'percentage')}
            options={[{ value: 'amount', label: `Amount (${project.currency})` }, { value: 'percentage', label: '% of contract value' }]} />
          <Input label={basis === 'percentage' ? 'Percentage' : 'Amount'} type="number" min={0.01} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} disabled={basis === ''} />
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" disabled={!valid} isLoading={busy} onClick={submit}>{milestone ? 'Save' : 'Add milestone'}</Button>
        </div>
      </div>
    </Dialog>
  );
};

interface CompleteDialogProps {
  isOpen: boolean;
  milestone: Milestone | null;
  minDate: string;
  onClose: () => void;
  onConfirm: (completedOn: string) => Promise<unknown>;
}

/** Completion needs the date it happened; it starts empty rather than assumed to be today. */
export const CompleteMilestoneDialog: React.FC<CompleteDialogProps> = ({ isOpen, milestone, minDate, onClose, onConfirm }) => {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= todayKey() && date >= minDate;
  return (
    <Dialog isOpen={isOpen} onClose={onClose} maxWidth="md" title={`Complete "${milestone?.name ?? ''}"`} description="Record the date the milestone was delivered. It becomes billable by invoicing.">
      <div className="space-y-3">
        <Input label="Completed on" type="date" min={minDate} max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Back</Button>
          <Button size="sm" disabled={!valid} isLoading={busy} onClick={async () => {
            setBusy(true);
            try { await onConfirm(date); setDate(''); onClose(); } catch { /* reported by the caller */ } finally { setBusy(false); }
          }}>Mark completed</Button>
        </div>
      </div>
    </Dialog>
  );
};
