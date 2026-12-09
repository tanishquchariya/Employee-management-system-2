import { z } from 'zod';

export const departmentSchema = z.object({
  name: z.string().min(2, 'Department name must be at least 2 characters'),
  code: z.string().min(2, 'Code must be at least 2 characters').max(10, 'Code max 10 chars'),
  description: z.string().min(5, 'Description must be at least 5 characters'),
  headName: z.string().min(2, 'Department head name is required'),
  headEmail: z.string().email('Please enter a valid head email address'),
  headTitle: z.string().optional(),
  // Blank means "not set" (null), never 0.
  annualBudget: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0, 'Budget cannot be negative').nullable()),
  spentBudget: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0, 'Spent budget cannot be negative').nullable()),
  location: z.string().min(2, 'Location is required'),
  status: z.enum(['Active', 'Inactive']),
  missionStatement: z.string().optional(),
});

export type DepartmentInput = z.infer<typeof departmentSchema>;
