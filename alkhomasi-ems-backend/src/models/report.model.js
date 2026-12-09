import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/** Formats a schedule can be delivered in. */
export const SCHEDULE_FORMATS = Object.freeze(['XLSX', 'CSV']);
export const SCHEDULE_RUN_STATUSES = Object.freeze(['Queued', 'Retrying', 'Succeeded', 'Failed']);

const savedReportSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 150 },
    description: { type: String, default: '' },
    reportType: { type: String, default: 'Overview' },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    columns: { type: [String], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: '' },
    isShared: { type: Boolean, default: false },
  },
  { timestamps: true }
);
savedReportSchema.plugin(toJSONPlugin);
export const SavedReport = mongoose.model('SavedReport', savedReportSchema);

const scheduledReportSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 150 },
    reportType: { type: String, default: 'Overview' },
    frequency: { type: String, enum: ['Daily', 'Weekly', 'Monthly', 'Quarterly'], default: 'Monthly' },
    dayOfWeek: { type: String, default: '' },
    dayOfMonth: { type: Number, default: 1, min: 1, max: 31 },
    timeOfDay: { type: String, default: '09:00' },
    recipients: { type: [String], default: [] },
    // PDF was removed; migration 013 moves stored PDF schedules to XLSX.
    format: { type: String, enum: SCHEDULE_FORMATS, default: 'XLSX' },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    isActive: { type: Boolean, default: true, index: true },
    lastRunAt: { type: String, default: null },
    lastRunBy: { type: String, default: '' },
    /** Outcome of the latest delivery attempt, written by the report worker. */
    lastRunStatus: { type: String, enum: [...SCHEDULE_RUN_STATUSES, null], default: null },
    lastError: { type: String, default: '', maxlength: 2000 },
    // ISO instant. The worker claims a due run by advancing this atomically.
    nextRunAt: { type: String, default: null },
    // Owner. Schedules created before this field existed have none and are
    // manageable only by HR-level users.
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    createdByName: { type: String, default: '' },
  },
  { timestamps: true }
);
scheduledReportSchema.index({ isActive: 1, nextRunAt: 1 });
scheduledReportSchema.plugin(toJSONPlugin);
export const ScheduledReport = mongoose.model('ScheduledReport', scheduledReportSchema);

export default { SavedReport, ScheduledReport };
