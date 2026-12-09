import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/*
 * One employee on one project for a date range. `endDate` null means "until
 * the project ends". The 100% allocation ceiling across overlapping
 * assignments is enforced by the project service inside a transaction.
 */
const projectAssignmentSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    role: { type: String, required: true, trim: true, maxlength: 120 },
    allocationPercent: { type: Number, required: true, min: 1, max: 100 },
    startDate: { type: String, required: true },
    endDate: { type: String, default: null },
    billable: { type: Boolean, required: true },
    /* Hourly, in the project's currency. Null falls back to the project's rate for the designation. */
    billingRate: { type: Number, default: null, min: 0.01 },
    createdBy: { type: String, required: true },
    createdById: { type: String, required: true },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true }
);

projectAssignmentSchema.plugin(toJSONPlugin);
projectAssignmentSchema.index({ employee: 1, startDate: 1 });

export const ProjectAssignment = mongoose.model('ProjectAssignment', projectAssignmentSchema);
export default ProjectAssignment;
