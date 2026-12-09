import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import { CURRENCIES } from '../config/billing.reference.js';

/*
 * A client project. Status moves along PROJECT_TRANSITIONS only; billing
 * terms depend on the billing model (see project.service): FixedPrice carries a
 * contract value and milestones, Retainer a monthly amount and billing day,
 * TimeAndMaterials hourly rates on its assignments.
 */
export const BILLING_MODELS = ['TimeAndMaterials', 'FixedPrice', 'Retainer'];
export const PROJECT_STATUSES = ['Draft', 'Active', 'OnHold', 'Completed', 'Cancelled'];
export const PROJECT_TRANSITIONS = Object.freeze({
  Draft: ['Active', 'Cancelled'],
  Active: ['OnHold', 'Completed', 'Cancelled'],
  OnHold: ['Active', 'Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
});
/* Hours may be logged against these. */
export const LOGGABLE_PROJECT_STATUSES = ['Active', 'Completed'];
/* Assignments on these count towards an employee's allocation. */
export const ALLOCATING_PROJECT_STATUSES = ['Draft', 'Active', 'OnHold'];

export const MILESTONE_STATUSES = ['Pending', 'InProgress', 'Completed', 'Invoiced'];

const actor = {
  by: { type: String, required: true },
  byId: { type: String, required: true },
  at: { type: Date, required: true },
};

const milestoneSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    dueDate: { type: String, required: true },
    /* Exactly one of amount or percentage (of the contract value) is set. */
    amount: { type: Number, default: null, min: 0 },
    percentage: { type: Number, default: null, min: 0, max: 100 },
    status: { type: String, enum: MILESTONE_STATUSES, required: true },
    completedOn: { type: String, default: null },
    completedBy: { type: String, default: null },
    completedById: { type: String, default: null },
    /* Written only by invoicing. */
    invoiceRef: { type: String, default: null },
    invoicedAt: { type: Date, default: null },
  },
  { _id: false }
);

const rateSchema = new mongoose.Schema(
  {
    designation: { type: String, required: true, trim: true, maxlength: 120 },
    hourlyRate: { type: Number, required: true, min: 0.01 },
  },
  { _id: false }
);

const retainerSchema = new mongoose.Schema(
  {
    monthlyAmount: { type: Number, required: true, min: 0.01 },
    /* Day of the month the retainer is invoiced, 1–28 so it exists in every month. */
    billingDay: { type: Number, required: true, min: 1, max: 28 },
  },
  { _id: false }
);

const trailSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    note: { type: String, default: '' },
    ...actor,
  },
  { _id: false }
);

const projectSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    description: { type: String, trim: true, maxlength: 4000, default: '' },
    billingModel: { type: String, enum: BILLING_MODELS, required: true },
    currency: { type: String, enum: CURRENCIES, required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, default: null },
    status: { type: String, enum: PROJECT_STATUSES, required: true, index: true },
    projectManager: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    /* Six-digit services code; required by invoicing, optional until then. */
    sacCode: { type: String, default: null },
    /* FixedPrice only. */
    contractValue: { type: Number, default: null, min: 0.01 },
    /* Retainer only; the retainer runs from startDate to endDate. */
    retainer: { type: retainerSchema, default: null },
    /* TimeAndMaterials: fallback hourly rate by designation when an assignment has none. */
    defaultRates: { type: [rateSchema], default: [] },
    plannedHours: { type: Number, default: null, min: 0 },
    milestones: { type: [milestoneSchema], default: [] },
    notes: { type: String, trim: true, maxlength: 4000, default: '' },
    trail: { type: [trailSchema], default: [] },
    createdBy: { type: String, required: true },
    createdById: { type: String, required: true },
  },
  { timestamps: true, optimisticConcurrency: true }
);

projectSchema.plugin(toJSONPlugin);
projectSchema.index({ code: 1 }, { unique: true, name: 'project_code_unique' });
projectSchema.index({ status: 1, billingModel: 1 });

export const Project = mongoose.model('Project', projectSchema);
export default Project;
