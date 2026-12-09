import { z } from 'zod';

export const leaveRequestSchema = z.object({
  employeeId: z.string().min(1, 'Employee selection is required'),
  leaveType: z.enum(['Casual Leave', 'Sick Leave', 'Paid Leave', 'Maternity Leave', 'Paternity Leave', 'Unpaid Leave']),
  startDate: z.string().min(1, 'Start date is required'),
  endDate: z.string().min(1, 'End date is required'),
  halfDay: z.enum(['None', 'First Half', 'Second Half']).optional(),
  reason: z.string().min(5, 'Reason must be at least 5 characters'),
  documentName: z.string().optional(),
});

export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;
