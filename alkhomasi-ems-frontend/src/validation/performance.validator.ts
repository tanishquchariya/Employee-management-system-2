import { z } from 'zod';

export const goalSchema = z.object({
  title: z.string().min(3, 'Goal title must be at least 3 characters'),
  description: z.string().min(5, 'Description must be at least 5 characters'),
  category: z.enum(['OKR', 'Individual KPI', 'Professional Development', 'Team Goal']),
  startDate: z.string().min(1, 'Start date is required'),
  targetDate: z.string().min(1, 'Target date is required'),
  weightage: z.coerce.number().min(1).max(100),
  keyResults: z.array(z.string()).optional(),
});

export type GoalInput = z.infer<typeof goalSchema>;
