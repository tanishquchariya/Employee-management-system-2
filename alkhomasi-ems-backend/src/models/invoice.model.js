import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import { CURRENCIES } from '../config/billing.reference.js';

/*
 * A tax invoice (domestic, GST) or an export invoice (zero-rated under LUT).
 *
 *   Draft → PendingApproval → Approved → Issued → PartiallyPaid → Paid
 *   Draft / PendingApproval / Approved → Cancelled (cancel, before issue)
 *   Issued / PartiallyPaid → Cancelled only through a full credit note
 *
 * The number is assigned when the invoice is issued, never at draft. From
 * Issued on, the document (lines, parties, tax, totals) is immutable; only
 * payments, TDS, credit-note totals and the e-invoice fields change.
 *
 * Payments and TDS are embedded: they belong to exactly one invoice, there are
 * few of them, and the balance and status must change in the same write as the
 * payment itself — one document, one atomic save with optimistic concurrency.
 */
export const INVOICE_STATUSES = ['Draft', 'PendingApproval', 'Approved', 'Issued', 'PartiallyPaid', 'Paid', 'Cancelled'];
export const UNISSUED_STATUSES = ['Draft', 'PendingApproval', 'Approved'];
export const OPEN_RECEIVABLE_STATUSES = ['Issued', 'PartiallyPaid'];
export const ISSUED_STATUSES = ['Issued', 'PartiallyPaid', 'Paid'];
export const INVOICE_KINDS = ['TaxInvoice', 'ExportInvoice'];
export const SUPPLY_TYPES = ['B2B', 'B2C', 'Export'];
export const LINE_KINDS = ['Hours', 'Milestone', 'Retainer', 'Manual'];
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'IMPS', 'Cheque', 'UPI', 'SWIFT', 'Other'];
export const TDS_CERTIFICATE_STATUSES = ['Pending', 'Received'];
export const E_INVOICE_STATUSES = ['NotApplicable', 'Pending', 'Generated', 'Cancelled'];

const actor = { by: { type: String, default: null }, byId: { type: String, default: null }, at: { type: Date, default: null } };

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, default: '' },
    line2: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: null },
    stateCode: { type: String, default: null },
    postalCode: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  { _id: false }
);

const partySchema = new mongoose.Schema(
  {
    name: { type: String, default: '' },
    legalName: { type: String, default: '' },
    gstin: { type: String, default: null },
    pan: { type: String, default: null },
    address: { type: addressSchema, default: () => ({}) },
    contactName: { type: String, default: '' },
    contactEmail: { type: String, default: '' },
    type: { type: String, default: null },
  },
  { _id: false }
);

/* Timesheet days a T&M line bills: per timesheet line, the dates and their hours. */
const hoursSourceSchema = new mongoose.Schema(
  {
    timesheetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Timesheet', required: true },
    lineId: { type: String, required: true },
    weekStart: { type: String, required: true },
    dates: { type: [String], default: [] },
    hours: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const creditedSchema = new mongoose.Schema(
  { taxable: { type: Number, default: 0 }, cgst: { type: Number, default: 0 }, sgst: { type: Number, default: 0 }, igst: { type: Number, default: 0 } },
  { _id: false }
);

const lineSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    kind: { type: String, enum: LINE_KINDS, required: true },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    sacCode: { type: String, default: null },
    quantity: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true, trim: true, maxlength: 30 },
    /* Snapshotted at draft: a later change to the assignment rate does not touch this invoice. */
    rate: { type: Number, required: true, min: 0 },
    rateSource: { type: String, default: null },
    amount: { type: Number, required: true },
    /* "38.5 h × ₹2,400.00", recomputed with the line. */
    basis: { type: String, default: '' },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    employeeName: { type: String, default: null },
    hoursSources: { type: [hoursSourceSchema], default: [] },
    milestoneId: { type: String, default: null },
    retainerPeriod: { type: String, default: null },
    manualReason: { type: String, default: null },
    taxRate: { type: Number, default: null },
    cgst: { type: Number, default: null },
    sgst: { type: Number, default: null },
    igst: { type: Number, default: null },
    taxBlocked: { type: String, default: null },
    credited: { type: creditedSchema, default: () => ({}) },
  },
  { _id: false }
);

const totalsSchema = new mongoose.Schema(
  {
    taxable: { type: Number, default: 0 },
    cgst: { type: Number, default: null },
    sgst: { type: Number, default: null },
    igst: { type: Number, default: null },
    totalTax: { type: Number, default: null },
    roundOff: { type: Number, default: null },
    total: { type: Number, default: null },
    /* Export: total × exchange rate, paise. */
    totalInr: { type: Number, default: null },
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    date: { type: String, required: true },
    /* In the invoice currency. */
    amount: { type: Number, required: true, min: 0.01 },
    mode: { type: String, enum: PAYMENT_MODES, required: true },
    reference: { type: String, required: true, trim: true, maxlength: 120 },
    /* Export only, optional: charges the banks kept, in the invoice currency, and the rupees realised. */
    bankCharges: { type: Number, default: null, min: 0 },
    inrRealised: { type: Number, default: null, min: 0 },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    recordedBy: { type: String, required: true },
    recordedById: { type: String, required: true },
    recordedAt: { type: Date, required: true },
  },
  { _id: false }
);

const tdsSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    section: { type: String, required: true, trim: true, maxlength: 20 },
    ratePercent: { type: Number, required: true, min: 0, max: 100 },
    amount: { type: Number, required: true, min: 0.01 },
    deductedOn: { type: String, required: true },
    certificateStatus: { type: String, enum: TDS_CERTIFICATE_STATUSES, required: true },
    /* Quarter the client files the deduction in, e.g. 'Q3 2026-27'. */
    quarter: { type: String, default: null },
    certificateReceivedOn: { type: String, default: null },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    recordedBy: { type: String, required: true },
    recordedById: { type: String, required: true },
    recordedAt: { type: Date, required: true },
  },
  { _id: false }
);

const trailSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    note: { type: String, default: '' },
    by: { type: String, required: true },
    byId: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    /* Null until issued. */
    number: { type: String, default: null },
    financialYear: { type: String, default: null },
    sequence: { type: Number, default: null },
    status: { type: String, enum: INVOICE_STATUSES, required: true, index: true },
    kind: { type: String, enum: INVOICE_KINDS, required: true },
    supplyType: { type: String, enum: SUPPLY_TYPES, required: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    projectCode: { type: String, required: true },
    projectName: { type: String, required: true },
    billingModel: { type: String, required: true },
    /* The project manager when drafted, for PM scope. */
    projectManager: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    currency: { type: String, enum: CURRENCIES, required: true },
    /* Billing period (T&M hours, retainer month); null for milestone-only and manual invoices. */
    periodFrom: { type: String, default: null },
    periodTo: { type: String, default: null },
    retainerPeriod: { type: String, default: null },
    /* `${project}:${period}` while the invoice holds the period; null once released. Unique. */
    retainerKey: { type: String, default: null },
    supplier: { type: partySchema, default: () => ({}) },
    recipient: { type: partySchema, default: () => ({}) },
    placeOfSupply: {
      stateCode: { type: String, default: null },
      stateName: { type: String, default: null },
      country: { type: String, default: null },
    },
    taxRegime: { type: String, enum: ['IntraState', 'InterState', 'Export'], default: null },
    lines: { type: [lineSchema], default: [] },
    totals: { type: totalsSchema, default: () => ({}) },
    taxComplete: { type: Boolean, default: false },
    /* Recorded by finance from a named source; never fetched or defaulted. */
    exchangeRate: {
      rate: { type: Number, default: null },
      source: { type: String, default: null },
      asOf: { type: String, default: null },
      enteredBy: { type: String, default: null },
      enteredAt: { type: Date, default: null },
    },
    /* Snapshotted at issue. */
    lut: { arn: { type: String, default: null }, validFrom: { type: String, default: null }, validTo: { type: String, default: null } },
    bank: {
      accountName: { type: String, default: null },
      bankName: { type: String, default: null },
      accountNumber: { type: String, default: null },
      ifsc: { type: String, default: null },
      branch: { type: String, default: null },
      swift: { type: String, default: null },
    },
    invoiceDate: { type: String, default: null },
    dueDate: { type: String, default: null },
    paymentTermsDays: { type: Number, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    /* Receivable state, kept with the payments in one write. */
    payments: { type: [paymentSchema], default: [] },
    tds: { type: [tdsSchema], default: [] },
    amountPaid: { type: Number, default: 0 },
    tdsTotal: { type: Number, default: 0 },
    creditedTotal: { type: Number, default: 0 },
    creditedRoundOff: { type: Number, default: 0 },
    balanceDue: { type: Number, default: null },
    /* Ready for an IRN integration (services/eInvoice.service.js); nothing generates one yet. */
    eInvoice: {
      status: { type: String, enum: E_INVOICE_STATUSES, default: 'NotApplicable' },
      irn: { type: String, default: null },
      ackNo: { type: String, default: null },
      ackDate: { type: Date, default: null },
      signedQr: { type: String, default: null },
    },
    emails: {
      type: [{ _id: false, to: String, at: Date, by: String, messageId: String }],
      default: [],
    },
    /* Payment reminders paused by finance (disputed, payment promised); the reason is mandatory. */
    reminderPause: {
      paused: { type: Boolean, default: false },
      reason: { type: String, default: null },
      by: { type: String, default: null },
      byId: { type: String, default: null },
      at: { type: Date, default: null },
      resumedBy: { type: String, default: null },
      resumedAt: { type: Date, default: null },
      resumeReason: { type: String, default: null },
    },
    drafted: { type: actor, default: () => ({}) },
    submitted: { type: actor, default: () => ({}) },
    approved: { type: actor, default: () => ({}) },
    issued: { type: actor, default: () => ({}) },
    cancelled: { type: actor, default: () => ({}) },
    cancelReason: { type: String, default: null },
    trail: { type: [trailSchema], default: [] },
  },
  { timestamps: true, optimisticConcurrency: true }
);

invoiceSchema.plugin(toJSONPlugin);
invoiceSchema.index({ number: 1 }, { unique: true, name: 'invoice_number_unique', partialFilterExpression: { number: { $type: 'string' } } });
invoiceSchema.index({ retainerKey: 1 }, { unique: true, name: 'invoice_retainer_period_unique', partialFilterExpression: { retainerKey: { $type: 'string' } } });
invoiceSchema.index({ status: 1, dueDate: 1 });
invoiceSchema.index({ financialYear: 1, sequence: 1 });
// List order, for everyone and for a project manager's own projects.
invoiceSchema.index({ createdAt: -1 });
invoiceSchema.index({ project: 1, createdAt: -1 });

export const Invoice = mongoose.model('Invoice', invoiceSchema);
export default Invoice;
