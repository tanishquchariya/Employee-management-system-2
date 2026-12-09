import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/**
 * The canonical leave lifecycle.
 *
 *   Pending -> Manager Approved -> Fully Approved
 *   (+ Rejected, Cancelled as terminal states)
 *
 * `'Approved'` and `'HR Approved'` were removed. `'Approved'` was ambiguous —
 * it was written both when a single-tier decision finalised a request and as
 * the terminal state of a two-tier one, so nothing reading the field could tell
 * whether HR had signed off. The UI filter meanwhile offered "Manager Approved"
 * and "Fully Approved", values the model never produced, so that filter matched
 * nothing.
 *
 * `LEAVE_FINAL_APPROVED` exists so consumers match one constant rather than
 * repeating a literal; the previous split across two spellings is how the
 * calendar and the loss-of-pay calculation came to disagree about which records
 * counted.
 */
export const LEAVE_FINAL_APPROVED = 'Fully Approved';
export const LEAVE_MANAGER_APPROVED = 'Manager Approved';
export const LEAVE_STATUSES = ['Pending', LEAVE_MANAGER_APPROVED, LEAVE_FINAL_APPROVED, 'Rejected', 'Cancelled'];

/** Statuses that mean the leave is granted and should be counted. */
export const LEAVE_GRANTED_STATUSES = [LEAVE_FINAL_APPROVED];
export const HALF_DAY_TYPES = ['None', 'First Half', 'Second Half'];

const approvalStepSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['Manager', 'HR'], required: true },
    approverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approverName: { type: String, default: '' },
    // Per-step outcome. Distinct from the request's overall status: a step is
    // Approved or Rejected by one approver, or Not Required when policy does
    // not call for that stage at all.
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Not Required'], default: 'Pending' },
    updatedAt: { type: String, default: null },
    // When the step was decided (or marked Not Required). Was written by the
    // engine but dropped by strict mode because the schema lacked it.
    decidedAt: { type: String, default: null },
    comments: { type: String, default: '' },
  },
  { _id: false }
);

const commentSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    userId: { type: String, default: '' },
    userName: { type: String, required: true },
    userRole: { type: String, default: '' },
    comment: { type: String, required: true, maxlength: 1000 },
    createdAt: { type: String, default: () => new Date().toISOString() },
  },
  { _id: false }
);

const leaveRequestSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    // Stored as the leave-type CODE from settings.leaveRules.leaveTypes, so the
    // catalogue stays configurable without a schema migration.
    leaveType: { type: String, required: true, index: true },
    leaveTypeName: { type: String, default: '' },
    /*
     * Holds the pre-migration `leaveType` value so migration 002 can be
     * reverted. Declared here because Mongoose runs in strict mode and would
     * otherwise drop it silently on write — the migration would appear to
     * succeed while leaving nothing to revert from.
     *
     * Absent on any row the migration has not touched. Safe to drop once the
     * migration is confirmed on all environments.
     */
    leaveTypeMigrationBackup: { type: String, default: undefined, select: false },
    /* Pre-migration `status`, so migration 004 can be reverted. Declared because
       Mongoose strict mode would otherwise drop it silently. */
    statusMigrationBackup: { type: String, default: undefined, select: false },
    startDate: { type: String, required: true, index: true },
    endDate: { type: String, required: true },
    halfDay: { type: String, enum: HALF_DAY_TYPES, default: 'None' },
    totalDays: { type: Number, required: true, min: 0.5 },
    /*
     * Working days charged to each calendar leave year, e.g.
     * [{ year: 2026, days: 2 }, { year: 2027, days: 3 }] for 30 Dec - 5 Jan.
     * Written on every new request; a request without it (filed before the
     * split existed) is charged wholly to its start year, as it always was.
     */
    yearSplit: {
      type: [{ _id: false, year: { type: Number, required: true }, days: { type: Number, required: true, min: 0.5 } }],
      default: undefined,
    },
    /* Started before the day it was submitted: allowed, and flagged to the approver. */
    backDated: { type: Boolean, default: false },
    /* The notice rule a back-dated request did not meet ("Earned Leave needs 7 days' notice"); null when the type needs none. */
    noticeRule: { type: String, default: null },
    reason: { type: String, required: true, minlength: 5, maxlength: 1000 },
    status: { type: String, enum: LEAVE_STATUSES, default: 'Pending', index: true },
    appliedDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
    approvedBy: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    documentUrl: { type: String, default: '' },
    documentName: { type: String, default: '' },
    emergencyContact: { type: String, default: '' },
    delegateEmployee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    managerApproval: { type: approvalStepSchema, default: () => ({ role: 'Manager', status: 'Pending' }) },
    hrApproval: { type: approvalStepSchema, default: () => ({ role: 'HR', status: 'Pending' }) },
    comments: { type: [commentSchema], default: [] },
    cancelledBy: { type: String, default: '' },
    cancelledAt: { type: String, default: null },
  },
  { timestamps: true }
);

leaveRequestSchema.plugin(toJSONPlugin);
leaveRequestSchema.index({ employee: 1, startDate: 1, endDate: 1 });
// The list's default order.
leaveRequestSchema.index({ createdAt: -1 });

export const LeaveRequest = mongoose.model('LeaveRequest', leaveRequestSchema);

const leaveNotificationSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    leaveRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveRequest', required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: { type: String, enum: ['applied', 'approved', 'rejected', 'cancelled', 'comment'], required: true },
    read: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);
leaveNotificationSchema.plugin(toJSONPlugin);
export const LeaveNotification = mongoose.model('LeaveNotification', leaveNotificationSchema);

/*
 * Days an employee carried INTO the carry-forward start year
 * (`leaveRules.carryForwardFromYear`), per leave type, as HR recorded them at
 * go-live. Every later year's carry-in is derived from this and the leave
 * filed since; without a record the start year's carry-in is "not recorded",
 * never assumed.
 */
const leaveOpeningBalanceSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    year: { type: Number, required: true, min: 2000, max: 2100 },
    leaveType: { type: String, required: true },
    days: { type: Number, required: true, min: 0, max: 365 },
    note: { type: String, default: '', maxlength: 500 },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    recordedByName: { type: String, default: '' },
    recordedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);
leaveOpeningBalanceSchema.plugin(toJSONPlugin);
leaveOpeningBalanceSchema.index({ employee: 1, year: 1, leaveType: 1 }, { unique: true });
export const LeaveOpeningBalance = mongoose.model('LeaveOpeningBalance', leaveOpeningBalanceSchema);

export default { LeaveRequest, LeaveNotification, LeaveOpeningBalance };
