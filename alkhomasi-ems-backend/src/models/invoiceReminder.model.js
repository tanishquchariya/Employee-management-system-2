import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/*
 * One payment-reminder step of one invoice: the scheduled courtesy and
 * overdue steps (`before-3`, `overdue-7`, `repeat-45`, …) and same-day manual
 * sends (`manual-YYYY-MM-DD`).
 *
 * A collection rather than an array on the invoice because the claim is the
 * unique index on (invoice, step): inserting the row IS the claim, so two
 * workers (or a worker and a "Send now") can never both send the same step.
 * An embedded array cannot carry a unique constraint across its elements, and
 * keeping the history apart leaves the invoice document — and its optimistic
 * concurrency on payments — untouched by every attempt.
 *
 *   Claimed → Sent | Failed | Skipped
 *   Failed (retryable) → Claimed again on a later IST day or by "Send now"
 */
export const REMINDER_STATUSES = ['Claimed', 'Sent', 'Failed', 'Skipped'];
export const REMINDER_KINDS = ['before', 'overdue', 'repeat', 'manual'];
export const REMINDER_TRIGGERS = ['schedule', 'user'];

const attemptSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    outcome: { type: String, enum: ['Sent', 'Failed', 'Skipped', 'Retrying'], required: true },
    reason: { type: String, default: '' },
    triggeredBy: { type: String, enum: REMINDER_TRIGGERS, required: true },
    by: { type: String, default: null },
  },
  { _id: false }
);

const invoiceReminderSchema = new mongoose.Schema(
  {
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
    invoiceNumber: { type: String, required: true },
    step: { type: String, required: true },
    kind: { type: String, enum: REMINDER_KINDS, required: true },
    /* Days from the due date: -3 for before-3, 7 for overdue-7; null for a manual send. */
    offsetDays: { type: Number, default: null },
    /* The IST calendar day the step falls on. */
    scheduledFor: { type: String, required: true },
    status: { type: String, enum: REMINDER_STATUSES, required: true },
    /* Machine-readable cause of a Failed / Skipped outcome. */
    code: { type: String, default: null },
    reason: { type: String, default: '' },
    /* A failure a later attempt may fix (mail or PDF not configured, mail server down). */
    retryable: { type: Boolean, default: false },
    triggeredBy: { type: String, enum: REMINDER_TRIGGERS, required: true },
    requestedBy: { type: String, default: null },
    requestedById: { type: String, default: null },
    recipients: {
      to: { type: [String], default: [] },
      cc: { type: [String], default: [] },
      notes: { type: [String], default: [] },
    },
    subject: { type: String, default: '' },
    messageId: { type: String, default: null },
    claimToken: { type: String, default: null },
    claimedAt: { type: Date, default: null },
    /* IST day of the latest claim: a failed step is retried at most once a day. */
    lastAttemptOn: { type: String, default: null },
    attemptCount: { type: Number, default: 0 },
    attempts: { type: [attemptSchema], default: [] },
    sentAt: { type: Date, default: null },
    /* IST day it was sent: "Send now" is refused once a reminder went out that day. */
    sentOn: { type: String, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

invoiceReminderSchema.plugin(toJSONPlugin);
invoiceReminderSchema.index({ invoice: 1, step: 1 }, { unique: true, name: 'invoice_reminder_step_unique' });
invoiceReminderSchema.index({ status: 1, claimedAt: 1 });
invoiceReminderSchema.index({ invoice: 1, sentOn: 1 });

export const InvoiceReminder = mongoose.model('InvoiceReminder', invoiceReminderSchema);
export default InvoiceReminder;
