import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { useToast } from '../../context/ToastContext';
import { queryKeys } from '../../lib/queryKeys';
import { departmentService } from '../../services/department.service';
import { traineeService, type ConvertTraineeInput } from '../../services/trainee.service';
import { todayKey } from '../../config/locale';

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const TYPES: ConvertTraineeInput['employmentType'][] = ['Full-Time', 'Part-Time', 'Contract', 'Intern'];

type Form = { designation: string; departmentId: string; employmentType: string; baseSalary: string; joinDate: string; pan: string; ifsc: string; lastName: string };
const blank = (): Form => ({ designation: '', departmentId: '', employmentType: '', baseSalary: '', joinDate: todayKey(), pan: '', ifsc: '', lastName: '' });

/** Problems in the form, keyed by field; the API applies the same rules. */
export function convertProblems(f: Form, singleName: boolean): Record<string, string> {
  const p: Record<string, string> = {};
  if (!f.designation.trim()) p.designation = 'Designation is required.';
  if (!f.departmentId) p.departmentId = 'Choose a department.';
  if (!f.employmentType) p.employmentType = 'Choose an employment type.';
  if (f.baseSalary.trim() === '' || Number.isNaN(Number(f.baseSalary)) || Number(f.baseSalary) < 0) p.baseSalary = 'Enter the annual base salary in rupees.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.joinDate)) p.joinDate = 'Join date is required.';
  if (!PAN.test(f.pan.trim().toUpperCase())) p.pan = 'PAN is required (5 letters, 4 digits, a letter).';
  if (!IFSC.test(f.ifsc.trim().toUpperCase())) p.ifsc = 'IFSC is required (e.g. SBIN0001234).';
  if (singleName && !f.lastName.trim()) p.lastName = 'Only one name is on record; enter the surname.';
  return p;
}

/**
 * Onboards a trainee as an employee (POST /trainees/:id/convert). The trainee's
 * name, email, phone and Aadhaar (last 4) carry over; everything a new hire
 * needs beyond that is entered here, never defaulted.
 */
export const ConvertTraineeDialog: React.FC<{ trainee: { id: string; fullName: string } | null; onClose: () => void }> = ({ trainee, onClose }) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [forId, setForId] = useState<string | null>(null);
  if ((trainee?.id ?? null) !== forId) {
    setForId(trainee?.id ?? null);
    setForm(blank());
    setErrors({});
  }

  const { data: departments = [], isError: departmentsFailed } = useQuery({
    queryKey: queryKeys.departments.list({}),
    queryFn: () => departmentService.getDepartments(),
    enabled: Boolean(trainee),
  });
  const singleName = Boolean(trainee) && trainee!.fullName.trim().split(/\s+/).length < 2;

  const mutation = useMutation({
    mutationFn: () => traineeService.convertTrainee(trainee!.id, {
      designation: form.designation.trim(),
      departmentId: form.departmentId,
      employmentType: form.employmentType as ConvertTraineeInput['employmentType'],
      baseSalary: Number(form.baseSalary),
      joinDate: form.joinDate,
      pan: form.pan.trim().toUpperCase(),
      ifsc: form.ifsc.trim().toUpperCase(),
      ...(form.lastName.trim() ? { lastName: form.lastName.trim() } : {}),
    }),
    onSuccess: ({ employeeCode }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.trainees.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      toast.success('Trainee onboarded', `${trainee!.fullName} is now employee ${employeeCode}.`);
      onClose();
    },
    onError: (err: Error & { fieldErrors?: Record<string, string> }) => {
      const fields = Object.fromEntries(Object.entries(err.fieldErrors ?? {}).map(([k, v]) => [k.replace(/^body\./, ''), v]));
      if (Object.keys(fields).length) setErrors(fields);
      toast.error('Not converted', err.message || 'The server refused the conversion.');
    },
  });

  const set = (field: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const submit = () => {
    const problems = convertProblems(form, singleName);
    setErrors(problems);
    if (!Object.keys(problems).length) mutation.mutate();
  };

  return (
    <Dialog
      isOpen={Boolean(trainee)}
      onClose={onClose}
      title={trainee ? `Convert ${trainee.fullName} to an employee` : 'Convert to employee'}
      description="Name, email, phone and Aadhaar (last 4) carry over from the trainee record. Fields marked * are required."
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button variant="outline" size="sm" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button size="sm" onClick={submit} disabled={mutation.isPending}>{mutation.isPending ? 'Converting…' : 'Create employee record'}</Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {singleName && <Input id="cv-last" label="Surname *" value={form.lastName} onChange={set('lastName')} error={errors.lastName} />}
        <Input id="cv-designation" label="Designation *" value={form.designation} onChange={set('designation')} error={errors.designation} placeholder="e.g. Associate Software Engineer" />
        <Select id="cv-department" label="Department *" value={form.departmentId} onChange={set('departmentId')} error={errors.departmentId ?? (departmentsFailed ? 'Departments could not be loaded. Close and try again.' : undefined)}
          placeholder="Select a department…" options={departments.map((d) => ({ value: d.id, label: d.name }))} />
        <Select id="cv-type" label="Employment type *" value={form.employmentType} onChange={set('employmentType')} error={errors.employmentType}
          placeholder="Select…" options={TYPES.map((t) => ({ value: t, label: t }))} />
        <Input id="cv-salary" label="Base salary (₹ / year) *" type="number" min={0} value={form.baseSalary} onChange={set('baseSalary')} error={errors.baseSalary} />
        <Input id="cv-join" label="Join date *" type="date" value={form.joinDate} onChange={set('joinDate')} error={errors.joinDate} />
        <Input id="cv-pan" label="PAN *" value={form.pan} onChange={set('pan')} error={errors.pan} placeholder="ABCDE1234F" />
        <Input id="cv-ifsc" label="IFSC *" value={form.ifsc} onChange={set('ifsc')} error={errors.ifsc} placeholder="SBIN0001234" />
      </div>
    </Dialog>
  );
};
