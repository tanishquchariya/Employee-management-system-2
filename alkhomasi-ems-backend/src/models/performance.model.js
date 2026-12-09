import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

const kpiSchema = new mongoose.Schema(
  {
    id: { type: String, default: () => `kpi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
    title: { type: String, required: true },
    category: { type: String, default: 'General' },
    weightage: { type: Number, default: 0, min: 0, max: 100 },
    score: { type: Number, default: 0, min: 0, max: 5 },
    comment: { type: String, default: '' },
    targetMetric: { type: String, default: '' },
    achievedMetric: { type: String, default: '' },
  },
  { _id: false }
);

const selfReviewSchema = new mongoose.Schema(
  {
    accomplishments: { type: String, default: '' },
    challengesFaced: { type: String, default: '' },
    selfRating: { type: Number, min: 0, max: 5, default: 0 },
    careerAspirations: { type: String, default: '' },
    submittedAt: { type: String, default: null },
    status: { type: String, enum: ['Draft', 'Submitted'], default: 'Draft' },
  },
  { _id: false }
);

const reviewSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewerName: { type: String, default: '' },
    reviewerRole: { type: String, default: '' },
    cycle: { type: mongoose.Schema.Types.ObjectId, ref: 'AppraisalCycle', default: null },
    cycleName: { type: String, required: true, index: true },
    rating: { type: Number, min: 0, max: 5, default: 0 },
    kpis: { type: [kpiSchema], default: [] },
    strengths: { type: [String], default: [] },
    areasOfImprovement: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['Completed', 'In Progress', 'Pending Review', 'Scheduled', 'Self Review Pending'],
      default: 'Scheduled',
      index: true,
    },
    reviewDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
    nextReviewDate: { type: String, default: '' },
    selfReview: { type: selfReviewSchema, default: null },
    managerComments: { type: String, default: '' },
    promotionRecommended: { type: Boolean, default: false },
  },
  { timestamps: true }
);
reviewSchema.plugin(toJSONPlugin);
reviewSchema.index({ employee: 1, cycleName: 1 }, { unique: true });
// The list's default order.
reviewSchema.index({ reviewDate: -1 });
export const PerformanceReview = mongoose.model('PerformanceReview', reviewSchema);

const goalSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    title: { type: String, required: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 2000 },
    category: { type: String, enum: ['Individual', 'Departmental', 'Company'], default: 'Individual' },
    targetDate: { type: String, required: true },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    status: { type: String, enum: ['Not Started', 'In Progress', 'Completed', 'At Risk'], default: 'Not Started', index: true },
    alignment: { type: String, default: '' },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
);
goalSchema.plugin(toJSONPlugin);
export const PerformanceGoal = mongoose.model('PerformanceGoal', goalSchema);

const feedbackSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, required: true },
    authorRole: { type: String, default: '' },
    type: { type: String, enum: ['Praise', 'Constructive', 'Peer Review'], default: 'Praise' },
    message: { type: String, required: true, minlength: 3, maxlength: 2000 },
    date: { type: String, default: () => new Date().toISOString().split('T')[0] },
    tags: { type: [String], default: [] },
  },
  { timestamps: true }
);
feedbackSchema.plugin(toJSONPlugin);
export const ContinuousFeedback = mongoose.model('ContinuousFeedback', feedbackSchema);

const promotionSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    previousDesignation: { type: String, required: true },
    newDesignation: { type: String, required: true },
    previousGrade: { type: String, default: '' },
    newGrade: { type: String, default: '' },
    effectiveDate: { type: String, required: true },
    justification: { type: String, default: '', maxlength: 2000 },
    approvedBy: { type: String, default: '' },
    salaryImpact: { type: Number, default: null },
  },
  { timestamps: true }
);
promotionSchema.plugin(toJSONPlugin);
export const PromotionRecord = mongoose.model('PromotionRecord', promotionSchema);

const appraisalCycleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    type: { type: String, enum: ['Annual Review', 'Mid-Year Review', 'Quarterly OKR', null], default: null },
    status: { type: String, enum: ['Draft', 'Active', 'Closed', 'Archived'], default: 'Draft', index: true },
    description: { type: String, default: '' },
    participantCount: { type: Number, default: 0, min: 0 },
    completedCount: { type: Number, default: 0, min: 0 },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
);
appraisalCycleSchema.plugin(toJSONPlugin);
export const AppraisalCycle = mongoose.model('AppraisalCycle', appraisalCycleSchema);

export default { PerformanceReview, PerformanceGoal, ContinuousFeedback, PromotionRecord, AppraisalCycle };
