import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import { CURRENCIES } from '../config/billing.reference.js';

/*
 * A credit note against an issued invoice: the only way to correct one.
 *
 *   PendingApproval → Approved → Issued;  PendingApproval / Approved → Cancelled
 *
 * Its own number series (e.g. AK/CN/26-27/0001), assigned at issue. A full
 * credit note cancels the invoice and releases what it billed (hours,
 * milestones, retainer period); a partial one reduces the balance due.
 */
export const CREDIT_NOTE_STATUSES = ['PendingApproval', 'Approved', 'Issued', 'Cancelled'];
export const CREDIT_NOTE_TYPES = ['Full', 'Partial'];

const actor = { by: { type: String, default: null }, byId: { type: String, default: null }, at: { type: Date, default: null } };

const lineSchema = new mongoose.Schema(
  {
    invoiceLineId: { type: String, required: true },
    description: { type: String, required: true },
    sacCode: { type: String, default: null },
    amount: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
  },
  { _id: false }
);

const creditNoteSchema = new mongoose.Schema(
  {
    number: { type: String, default: null },
    financialYear: { type: String, default: null },
    sequence: { type: Number, default: null },
    status: { type: String, enum: CREDIT_NOTE_STATUSES, required: true, index: true },
    type: { type: String, enum: CREDIT_NOTE_TYPES, required: true },
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    invoiceNumber: { type: String, required: true },
    invoiceDate: { type: String, required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true },
    projectManager: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    clientName: { type: String, required: true },
    projectCode: { type: String, required: true },
    currency: { type: String, enum: CURRENCIES, required: true },
    taxRegime: { type: String, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    lines: { type: [lineSchema], default: [] },
    totals: {
      taxable: { type: Number, default: 0 },
      cgst: { type: Number, default: 0 },
      sgst: { type: Number, default: 0 },
      igst: { type: Number, default: 0 },
      totalTax: { type: Number, default: 0 },
      roundOff: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
      totalInr: { type: Number, default: null },
    },
    creditNoteDate: { type: String, default: null },
    created: { type: actor, default: () => ({}) },
    approved: { type: actor, default: () => ({}) },
    issued: { type: actor, default: () => ({}) },
    cancelled: { type: actor, default: () => ({}) },
    cancelReason: { type: String, default: null },
    trail: {
      type: [{ _id: false, action: String, fromStatus: String, toStatus: String, note: String, by: String, byId: String, at: Date }],
      default: [],
    },
  },
  { timestamps: true, optimisticConcurrency: true }
);

creditNoteSchema.plugin(toJSONPlugin);
creditNoteSchema.index({ number: 1 }, { unique: true, name: 'credit_note_number_unique', partialFilterExpression: { number: { $type: 'string' } } });

export const CreditNote = mongoose.model('CreditNote', creditNoteSchema);
export default CreditNote;
