import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/*
 * Full & Final settlement for one leaver.
 *
 * Draft → Submitted (HR) → Approved (finance, a different person) → Paid, plus
 * OnHold (absconded, until HR releases) and Cancelled. Amounts are recomputed
 * on every change while Draft and frozen from Submitted on.
 */
export const FNF_STATUSES = ['Draft', 'Submitted', 'Approved', 'Paid', 'OnHold', 'Cancelled'];
export const FNF_EARNING_LINE_TYPES = ['reimbursement', 'bonus', 'incentive', 'other'];
export const FNF_RECOVERY_LINE_TYPES = ['advance', 'loan', 'asset', 'other'];

const actorFields = {
  by: { type: String, required: true },
  byId: { type: String, required: true },
  at: { type: Date, required: true },
};

const manualLineSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    kind: { type: String, enum: ['earning', 'recovery'], required: true },
    type: { type: String, required: true },
    amount: { type: Number, required: true, min: 0.01 },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    reference: { type: String, trim: true, maxlength: 120, default: '' },
    ...actorFields,
  },
  { _id: false }
);

const decisionSchema = new mongoose.Schema(
  { ...actorFields, reason: { type: String, required: true, trim: true, maxlength: 1000 } },
  { _id: false }
);

const holdSchema = new mongoose.Schema(
  {
    reason: { type: String, required: true },
    placedAt: { type: Date, required: true },
    releasedBy: { type: String, default: null },
    releasedById: { type: String, default: null },
    releasedAt: { type: Date, default: null },
    releaseReason: { type: String, default: null },
  },
  { _id: false }
);

const trailSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    note: { type: String, default: '' },
    ...actorFields,
  },
  { _id: false }
);

const fnfSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    status: { type: String, enum: FNF_STATUSES, required: true, index: true },
    /* True for every status but Cancelled: at most one active F&F per employee. */
    isActive: { type: Boolean, required: true },

    separationReason: { type: String, default: null },
    lastWorkingDay: { type: String, required: true },
    /* Null when the due-date rule is not configured; never guessed. */
    dueDate: { type: String, default: null },

    manualLines: { type: [manualLineSchema], default: [] },
    noticeWaiver: { type: decisionSchema, default: null },
    gratuityForfeiture: { type: decisionSchema, default: null },
    hold: { type: holdSchema, default: null },

    /* The last computation: lines with their basis, totals, blockers. */
    computation: { type: mongoose.Schema.Types.Mixed, default: null },

    preparedBy: { type: String, required: true },
    preparedById: { type: String, required: true },
    submittedBy: { type: String, default: null },
    submittedById: { type: String, default: null },
    submittedAt: { type: Date, default: null },
    approvedBy: { type: String, default: null },
    approvedById: { type: String, default: null },
    approvedAt: { type: Date, default: null },
    paidBy: { type: String, default: null },
    paidById: { type: String, default: null },
    paymentDate: { type: String, default: null },
    paymentReference: { type: String, default: null },
    cancelReason: { type: String, default: null },

    trail: { type: [trailSchema], default: [] },
  },
  { timestamps: true, optimisticConcurrency: true }
);

fnfSchema.plugin(toJSONPlugin);
fnfSchema.index(
  { employee: 1 },
  { unique: true, name: 'fnf_one_active_per_employee', partialFilterExpression: { isActive: true } }
);
fnfSchema.index({ status: 1, dueDate: 1 });

export const FnfSettlement = mongoose.model('FnfSettlement', fnfSchema);
export default FnfSettlement;
