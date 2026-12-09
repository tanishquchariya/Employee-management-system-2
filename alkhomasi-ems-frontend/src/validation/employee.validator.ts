import { z } from 'zod';

export const employeeSchema = z.object({
  firstName: z.string().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().min(2, 'Last name must be at least 2 characters'),
  email: z.string().email('Please enter a valid email address'),
  phone: z.string().min(5, 'Valid contact phone number is required'),
  departmentId: z.string().min(1, 'Department selection is required'),
  designation: z.string().min(2, 'Designation / job title is required'),
  employmentType: z.enum(['Full-Time', 'Part-Time', 'Contract', 'Intern']),
  status: z.enum(['Active', 'On Leave', 'Notice Period', 'Separated']),
  dateOfJoining: z.string().min(1, 'Date of joining is required'),
  salary: z.coerce.number().min(0, 'Salary cannot be negative'),
  managerName: z.string().optional(),
  location: z.string().optional(),
  dateOfBirth: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),
  emergencyContactRelation: z.string().optional(),
  skills: z.string().optional(),
  notes: z.string().optional(),
});

export type EmployeeInput = z.infer<typeof employeeSchema>;
