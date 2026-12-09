import { z } from 'zod';

export const overtimeRequestSchema = z.object({
  employeeId: z.string().min(1, 'Employee selection is required'),
  date: z.string().min(1, 'Overtime date is required'),
  hours: z.coerce.number().min(0.5, 'Minimum 0.5 hours').max(12, 'Maximum 12 hours'),
  reason: z.string().min(5, 'Reason must be at least 5 characters'),
});

export const attendanceCorrectionSchema = z.object({
  attendanceId: z.string().min(1, 'Attendance record is required'),
  date: z.string().min(1, 'Date is required'),
  requestedCheckIn: z.string().min(1, 'Check-in time is required'),
  requestedCheckOut: z.string().min(1, 'Check-out time is required'),
  reason: z.string().min(5, 'Reason must be at least 5 characters'),
});

export type OvertimeRequestInput = z.infer<typeof overtimeRequestSchema>;
export type AttendanceCorrectionInput = z.infer<typeof attendanceCorrectionSchema>;
