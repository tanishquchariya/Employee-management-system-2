import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    employeeId: objectId.optional(),
    departmentId: objectId.optional(),
    cycleName: z.string().max(80).optional(),
    status: z.string().max(40).optional(),
    scope: z.enum(['own', 'team', 'all']).optional(),
  }),
};

export const reviewSchema = {
  body: z.object({
    employeeId: objectId,
    cycleName: z.string().trim().min(1, 'A review cycle name is required.').max(80),
    rating: z.coerce.number().min(0).max(5).optional().default(0),
    kpis: z.array(z.object({
      title: z.string().min(1).max(200),
      category: z.string().max(80).optional(),
      weightage: z.coerce.number().min(0).max(100).optional(),
      score: z.coerce.number().min(0).max(5).optional(),
      comment: z.string().max(1000).optional(),
      targetMetric: z.string().max(200).optional(),
      achievedMetric: z.string().max(200).optional(),
    })).max(30).optional(),
    strengths: z.array(z.string().max(300)).max(20).optional(),
    areasOfImprovement: z.array(z.string().max(300)).max(20).optional(),
    status: z.enum(['Completed', 'In Progress', 'Pending Review', 'Scheduled', 'Self Review Pending']).optional(),
    reviewDate: dateKey.optional(),
    nextReviewDate: dateKey.optional(),
    managerComments: z.string().max(4000).optional(),
    promotionRecommended: z.boolean().optional(),
  }),
};

export const updateReviewSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(reviewSchema.body).omit({ employeeId: true }),
};

export const selfReviewSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    accomplishments: z.string().trim().min(10, 'Please describe your accomplishments in at least 10 characters.').max(4000),
    challengesFaced: z.string().max(4000).optional().default(''),
    selfRating: z.coerce.number().min(1, 'Give yourself a rating between 1 and 5.').max(5),
    careerAspirations: z.string().max(4000).optional().default(''),
    status: z.enum(['Draft', 'Submitted']).optional().default('Submitted'),
  }),
};

export const goalSchema = {
  body: z.object({
    employeeId: objectId.optional(),
    title: z.string().trim().min(3, 'Goal title must be at least 3 characters.').max(200),
    description: z.string().max(2000).optional().default(''),
    category: z.enum(['Individual', 'Departmental', 'Company']).optional().default('Individual'),
    targetDate: dateKey,
    progress: z.coerce.number().min(0).max(100).optional().default(0),
    status: z.enum(['Not Started', 'In Progress', 'Completed', 'At Risk']).optional(),
    alignment: z.string().max(300).optional().default(''),
  }),
};

export const updateGoalSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(goalSchema.body).omit({ employeeId: true }).refine(
    (d) => Object.keys(d).length > 0,
    { message: 'Supply at least one field to update.' }
  ),
};

export const feedbackSchema = {
  body: z.object({
    employeeId: objectId,
    type: z.enum(['Praise', 'Constructive', 'Peer Review']).optional().default('Praise'),
    message: z.string().trim().min(3, 'Feedback must be at least 3 characters.').max(2000),
    tags: z.array(z.string().max(40)).max(10).optional(),
  }),
};

export const promotionSchema = {
  body: z.object({
    employeeId: objectId,
    newDesignation: z.string().trim().min(1, 'A new designation is required.').max(120),
    previousGrade: z.string().max(40).optional().default(''),
    newGrade: z.string().max(40).optional().default(''),
    effectiveDate: dateKey,
    justification: z.string().max(2000).optional().default(''),
    salaryImpact: z.coerce.number().min(0).max(100000000).optional(),
  }),
};

export const CYCLE_TYPES = ['Annual Review', 'Mid-Year Review', 'Quarterly OKR'];

const cycleFields = z.object({
  name: z.string().trim().min(2, 'A cycle name needs at least 2 characters.').max(80),
  type: z.enum(CYCLE_TYPES).optional(),
  startDate: dateKey,
  endDate: dateKey,
  status: z.enum(['Draft', 'Active', 'Closed', 'Archived']).optional().default('Draft'),
  description: z.string().max(1000).optional().default(''),
});

export const cycleSchema = {
  body: cycleFields.refine((d) => d.endDate >= d.startDate, {
    message: 'The cycle end date cannot fall before its start date.',
    path: ['endDate'],
  }),
};

// Only these fields are editable; counts and authorship are not.
export const updateCycleSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(cycleFields).omit({ status: true })
    .extend({ status: z.enum(['Draft', 'Active', 'Closed', 'Archived']).optional() })
    .refine((d) => Object.keys(d).length > 0, { message: 'Supply at least one field to update.' }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

export default { listSchema, reviewSchema, updateReviewSchema, selfReviewSchema, goalSchema, updateGoalSchema, feedbackSchema, promotionSchema, cycleSchema, updateCycleSchema, idParamSchema };
