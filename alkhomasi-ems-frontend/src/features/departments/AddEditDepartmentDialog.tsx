import React, { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

import { Department } from '../../types/department';
import type { EmployeeOption } from '../shared/useEmployeeOptions';
import { employeeService } from '../../services/employee.service';
import { Dialog } from '../../components/ui/Dialog';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import {
  Form,
  FormInput,
  FormTextarea,
  FormSelect,
  FormSubmitButton,
} from '../../components/ui/form';

// A blank amount is "not set" (null) — coercing it would store an invented 0.
const optionalAmount = (schema: z.ZodNumber) =>
  z.preprocess((v) => (v === '' || v === undefined || v === null ? null : v), z.coerce.number().pipe(schema).nullable());

const departmentSchema = z.object({
  name: z.string().min(2, 'Department name must be at least 2 characters'),
  code: z.string().min(2, 'Code is required (e.g. ENG, HR)'),
  description: z.string().min(5, 'Description is required'),
  headName: z.string().min(2, 'Department head name is required'),
  headEmail: z.string().email('Valid email is required'),
  headTitle: z.string().optional(),
  annualBudget: optionalAmount(z.number().min(1000, 'Budget must be at least ₹1,000')),
  spentBudget: optionalAmount(z.number().min(0, 'Spent budget cannot be negative')),
  location: z.string().min(2, 'Location is required'),
  status: z.enum(['Active', 'Inactive']),
  missionStatement: z.string().optional(),
});

export type DepartmentFormData = z.infer<typeof departmentSchema>;

interface AddEditDepartmentDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: DepartmentFormData) => Promise<void>;
  initialData?: Department | null;
  isLoading?: boolean;
  employeesList?: EmployeeOption[];
}

export const AddEditDepartmentDialog: React.FC<AddEditDepartmentDialogProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  isLoading,
  employeesList = [],
}) => {
  const form = useForm<z.input<typeof departmentSchema>, unknown, DepartmentFormData>({
    resolver: zodResolver(departmentSchema),
    defaultValues: {
      name: '',
      code: '',
      description: '',
      headName: '',
      headEmail: '',
      headTitle: '',
      // Was 1,500,000 / 950,000 / 'San Francisco, CA' — a budget, a spend and
      // a location nobody entered, filed as fact on every new department.
      annualBudget: undefined,
      spentBudget: undefined,
      location: '',
      status: 'Active',
      missionStatement: '',
    },
  });

  const { reset, setValue } = form;

  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        reset({
          name: initialData.name,
          code: initialData.code,
          description: initialData.description,
          headName: initialData.headName,
          headEmail: initialData.headEmail,
          // Was `|| 'Department Lead'` — a job title for a person who may not
          // have one recorded.
          headTitle: initialData.headTitle || '',
          annualBudget: initialData.annualBudget ?? null,
          /*
           * The stored figure, with no fallback.
           *
           * This read `initialData.spentBudget || Math.round(initialData.annualBudget * 0.65)`.
           * A department that has spent nothing has spentBudget 0, which is
           * falsy — so the form filled in 65% of its annual budget as spend
           * and, on save, wrote that invented figure to the record. The field
           * is a required number on Department; there is nothing to default.
           */
          spentBudget: initialData.spentBudget ?? null,
          location: initialData.location,
          status: initialData.status,
          missionStatement: initialData.missionStatement || '',
        });
      } else {
        reset({
          name: '',
          code: '',
          description: '',
          headName: '',
          headEmail: '',
          headTitle: '',
          annualBudget: undefined,
          spentBudget: undefined,
          location: '',
          status: 'Active',
          missionStatement: '',
        });
      }
    }
  }, [isOpen, initialData, reset]);

  const handleSelectHead = async (empId: string) => {
    const emp = employeesList.find((e) => e.id === empId);
    if (emp) {
      setValue('headName', emp.name);
      setValue('headTitle', emp.designation ?? '');
      // The picker list is lightweight; the email comes from the full record.
      try {
        const full = await employeeService.getEmployeeById(emp.id);
        if (full?.email) setValue('headEmail', full.email);
      } catch {
        /* Email stays editable by hand if the record cannot be read. */
      }
    }
  };

  const handleFormSubmit = async (data: DepartmentFormData) => {
    await onSubmit(data);
    onClose();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={initialData ? 'Edit Department' : 'Create New Department'}
      description="Configure organizational unit details, department head, and annual budget allocation."
      maxWidth="lg"
    >
      <Form form={form} onSubmit={handleFormSubmit} className="space-y-4 py-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            name="name"
            label="Department Name"
            placeholder="e.g. Engineering"
            required
          />
          <FormInput
            name="code"
            label="Department Code"
            placeholder="e.g. ENG"
            required
          />
        </div>

        <FormTextarea
          name="description"
          label="Description"
          placeholder="Brief description of department scope..."
          rows={2}
          required
        />

        <FormInput
          name="missionStatement"
          label="Mission Statement / Strategic Goal"
          placeholder="e.g. Drive engineering excellence and infrastructure reliability..."
        />

        {/* Head Selection */}
        <div className="p-3 bg-muted/40 border rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-foreground">Department Leadership</span>
            {employeesList.length > 0 && (
              <div className="w-56">
                <Select
                  label=""
                  options={[
                    { value: '', label: '-- Select from Employees --' },
                    ...employeesList.map((emp) => ({
                      value: emp.id,
                      label: emp.designation ? `${emp.name} (${emp.designation})` : emp.name,
                    })),
                  ]}
                  onChange={(e) => { void handleSelectHead(e.target.value); }}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormInput name="headName" label="Head Full Name" required />
            <FormInput name="headEmail" label="Head Email" type="email" required />
            <FormInput
              name="headTitle"
              label="Head Title / Designation"
              placeholder="e.g. VP of Engineering"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            name="annualBudget"
            label="Annual Budget (₹)"
            type="number"
            placeholder="Leave blank if not set"
          />
          <FormInput
            name="spentBudget"
            label="Spent Budget (₹)"
            type="number"
            placeholder="Leave blank if not recorded"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput name="location" label="Location / Office Hub" required />
          <FormSelect
            name="status"
            label="Status"
            options={[
              { value: 'Active', label: 'Active' },
              { value: 'Inactive', label: 'Inactive' },
            ]}
            required
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <FormSubmitButton isLoading={isLoading}>
            {initialData ? 'Update Department' : 'Create Unit'}
          </FormSubmitButton>
        </div>
      </Form>
    </Dialog>
  );
};


