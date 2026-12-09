import { z } from 'zod';

export const salaryStructureSchema = z.object({
  employeeId: z.string().min(1, 'Employee is required'),
  baseSalary: z.coerce.number().min(0, 'Base salary cannot be negative'),
  hra: z.coerce.number().min(0, 'HRA cannot be negative'),
  specialAllowance: z.coerce.number().min(0, 'Allowance cannot be negative'),
  pfDeduction: z.coerce.number().min(0, 'PF cannot be negative'),
  taxDeduction: z.coerce.number().min(0, 'Tax cannot be negative'),
  effectiveDate: z.string().min(1, 'Effective date is required'),
});

export type SalaryStructureInput = z.infer<typeof salaryStructureSchema>;
