import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/*
 * One employee's week (Monday–Sunday, IST). Each project is a line with its
 * own status, so every project's manager approves that project's hours
 * independently:
 *
 *   Draft → Submitted → Approved | Rejected;  Rejected → Draft on edit;
 *   Approved → Draft only by a reopen with a reason (refused once invoiced).
 *
 * `billing`, `invoicedHours` and `invoiceRef` are written by invoicing only.
 * `billing` records which days of the line each invoice claims (Reserved on a
 * draft, Invoiced once issued); a line with any claim cannot be reopened.
 * `invoicedHours` counts issued hours; `invoiceRef` is the latest number.
 */
export const TIMESHEET_LINE_STATUSES = ['Draft', 'Submitted', 'Approved', 'Rejected'];
export const LOCKED_LINE_STATUSES = ['Submitted', 'Approved'];

const entrySchema = new mongoose.Schema(
  {
    date: { type: String, required: true },
    hours: { type: Number, required: true, min: 0, max: 24 },
    note: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { _id: false }
);

const billingSchema = new mongoose.Schema(
  {
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
    /* Invoice number once issued; null while the invoice is a draft. */
    invoiceNumber: { type: String, default: null },
    state: { type: String, enum: ['Reserved', 'Invoiced'], required: true },
    dates: { type: [String], default: [] },
    hours: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const lineSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    status: { type: String, enum: TIMESHEET_LINE_STATUSES, required: true },
    entries: { type: [entrySchema], default: [] },
    totalHours: { type: Number, required: true, min: 0 },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    submittedAt: { type: Date, default: null },
    decidedBy: { type: String, default: null },
    decidedById: { type: String, default: null },
    decidedAt: { type: Date, default: null },
    decisionComment: { type: String, default: '' },
    invoicedHours: { type: Number, default: 0, min: 0 },
    invoiceRef: { type: String, default: null },
    billing: { type: [billingSchema], default: [] },
  },
  { _id: false }
);

const trailSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    lineId: { type: String, default: null },
    project: { type: String, default: null },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    note: { type: String, default: '' },
    by: { type: String, required: true },
    byId: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const timesheetSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    weekStart: { type: String, required: true },
    weekEnd: { type: String, required: true },
    lines: { type: [lineSchema], default: [] },
    /* Denormalised from `lines` for queries by project and by status. */
    projects: { type: [mongoose.Schema.Types.ObjectId], default: [], index: true },
    lineStatuses: { type: [String], default: [] },
    totalHours: { type: Number, required: true, min: 0 },
    trail: { type: [trailSchema], default: [] },
  },
  { timestamps: true, optimisticConcurrency: true }
);

timesheetSchema.plugin(toJSONPlugin);
timesheetSchema.index({ employee: 1, weekStart: 1 }, { unique: true, name: 'timesheet_employee_week_unique' });
timesheetSchema.index({ weekStart: 1 });

/* Keeps the denormalised fields in step with the lines on every save. */
timesheetSchema.pre('save', function syncDerived(next) {
  for (const line of this.lines) {
    line.totalHours = Math.round(line.entries.reduce((s, e) => s + e.hours, 0) * 100) / 100;
  }
  this.projects = this.lines.map((l) => l.project);
  this.lineStatuses = [...new Set(this.lines.map((l) => l.status))];
  this.totalHours = Math.round(this.lines.reduce((s, l) => s + l.totalHours, 0) * 100) / 100;
  next();
});

export const Timesheet = mongoose.model('Timesheet', timesheetSchema);
export default Timesheet;
