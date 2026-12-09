import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

const budgetCategorySchema = new mongoose.Schema(
  {
    category: { type: String, required: true },
    allocated: { type: Number, default: 0, min: 0 },
    spent: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const kpiSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true },
    target: { type: String, default: '' },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    status: { type: String, enum: ['On Track', 'At Risk', 'Behind', 'Completed'], default: 'On Track' },
    ownerName: { type: String, default: '' },
  },
  { _id: false }
);

const okrSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    objective: { type: String, required: true },
    keyResults: {
      type: [
        {
          _id: false,
          id: String,
          title: String,
          current: Number,
          target: Number,
          unit: String,
        },
      ],
      default: [],
    },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    quarter: { type: String, default: '' },
  },
  { _id: false }
);

const departmentSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Department name is required'], unique: true, trim: true, maxlength: 100 },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 12 },
    description: { type: String, default: '' },
    head: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    // null = not set; 0 is a real recorded figure.
    annualBudget: { type: Number, default: null, min: 0 },
    spentBudget: { type: Number, default: null, min: 0 },
    location: { type: String, default: '' },
    /*
     * Denormalised active headcount, maintained by
     * employees.service.recalculateHeadcount().
     *
     * This path was missing from the schema while the service and the seed both
     * wrote to it. Mongoose runs strict by default, so every one of those $set
     * calls was silently discarded and the presenter's `employeeCount ?? 0` made
     * it look like a genuine zero rather than a dropped write.
     */
    employeeCount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['Active', 'Inactive'], default: 'Active', index: true },
    missionStatement: { type: String, default: '' },
    kpiProgress: { type: Number, min: 0, max: 100, default: 0 },
    activeProjectsCount: { type: Number, default: 0, min: 0 },
    tags: { type: [String], default: [] },
    budgetBreakdown: { type: [budgetCategorySchema], default: [] },
    monthlyHeadcountHistory: { type: [{ _id: false, month: String, count: Number }], default: [] },
    monthlyBudgetHistory: { type: [{ _id: false, month: String, allocated: Number, spent: Number }], default: [] },
    kpis: { type: [kpiSchema], default: [] },
    okrs: { type: [okrSchema], default: [] },
    createdDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
  },
  { timestamps: true }
);

departmentSchema.plugin(toJSONPlugin);

export const Department = mongoose.model('Department', departmentSchema);
export default Department;
