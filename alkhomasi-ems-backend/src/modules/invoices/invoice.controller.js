import * as service from './invoice.service.js';
import * as creditNotes from './creditNote.service.js';
import * as reminders from './reminder.service.js';
import { configStatus } from './invoice.config.js';
import { buildInvoiceHtml, buildCreditNoteHtml, invoiceTitle } from './invoice.document.js';
import { renderInvoicePdf, renderCreditNotePdf, invoicePdfFileName, creditNotePdfFileName } from './invoice.pdf.js';
import { Invoice } from '../../models/invoice.model.js';
import * as audit from '../audit/audit.service.js';
import { sendMail } from '../../services/mail.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency.js';
import { displayDate } from '../../utils/dates.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';

const PAGE = '/billing/invoices';
const actorOf = (req) => ({ name: req.user.name, id: String(req.user.id) });

/** One audit row per invoice or credit-note action, on the Invoicing module. */
function entry(invoice, action, description, { severity = 'info', changes = null, page = PAGE } = {}) {
  return {
    action: `invoice.${action}`,
    module: 'Invoicing',
    page,
    entityType: 'Invoice',
    entityId: String(invoice.id ?? invoice._id),
    description: `${invoice.number ?? 'Draft invoice (' + invoice.projectCode + ')'}: ${description}`,
    severity,
    changes,
  };
}

function noteEntry(note, action, description, { severity = 'warning', changes = null } = {}) {
  return {
    action: `credit_note.${action}`,
    module: 'Invoicing',
    page: '/billing/credit-notes',
    entityType: 'CreditNote',
    entityId: String(note.id ?? note._id),
    description: `${note.number ?? 'Credit note on ' + note.invoiceNumber}: ${description}`,
    severity,
    changes,
  };
}

const statusChange = (from, to) => (from === to ? null : { status: { from, to } });
const money = (inv, amount) => formatInvoiceAmount(amount, inv.currency);

export const list = asyncHandler(async (req, res) => {
  const { data, meta } = await service.list(req.user, req.query);
  return sendPaginated(res, { data, meta, message: 'Invoices retrieved.' });
});

export const summary = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Invoicing summary retrieved.', data: await service.summary(req.user) }));

export const receivables = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Receivables retrieved.', data: await service.receivables(req.user) }));

export const config = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Invoicing configuration status retrieved.', data: await configStatus() }));

export const unbilled = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Unbilled work retrieved.', data: await service.unbilledFor(req.user, req.query.projectId) }));

export const getById = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Invoice retrieved.', data: await service.getById(req.user, req.params.id) }));

export const createDraft = asyncHandler(async (req, res) => {
  const { invoice } = await service.createDraft(req.user, req.body, actorOf(req));
  const kind = invoice.kind === 'ExportInvoice' ? 'export' : 'tax';
  await audit.record(req, entry(invoice, 'draft',
    `Drafted a ${kind} invoice for ${invoice.recipient?.name} from ${req.body.source.toLowerCase()} with ${invoice.lines.length} line(s).`,
    { changes: { status: { from: null, to: 'Draft' }, taxable: { from: null, to: invoice.totals.taxable } } }));
  return sendCreated(res, invoice, 'Invoice drafted.');
});

export const recompute = asyncHandler(async (req, res) => {
  const { invoice, before, after } = await service.recompute(req.user, req.params.id, actorOf(req));
  await audit.record(req, entry(invoice, 'recompute', 'Recomputed parties and tax.', { changes: before === after ? null : { total: { from: before, to: after } } }));
  return sendSuccess(res, { message: 'Invoice recomputed.', data: invoice });
});

export const updateDetails = asyncHandler(async (req, res) => {
  const { invoice, changes } = await service.updateDetails(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'update', 'Updated the invoice notes.', { changes }));
  return sendSuccess(res, { message: 'Invoice updated.', data: invoice });
});

export const addLine = asyncHandler(async (req, res) => {
  const { invoice, line } = await service.addLine(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'line_add', `Added manual line "${line.description}": ${req.body.reason}`,
    { severity: 'warning', changes: { line: { from: null, to: money(invoice, line.rate) + ' × ' + line.quantity + ' ' + line.unit } } }));
  return sendCreated(res, invoice, 'Line added.');
});

export const updateLine = asyncHandler(async (req, res) => {
  const { invoice, line, changes } = await service.updateLine(req.user, req.params.id, req.params.lineId, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'line_update', `Changed line "${line.description}"${req.body.reason ? `: ${req.body.reason}` : ''}.`,
    { severity: 'warning', changes: Object.keys(changes).length ? changes : null }));
  return sendSuccess(res, { message: 'Line updated.', data: invoice });
});

export const removeLine = asyncHandler(async (req, res) => {
  const { invoice, line } = await service.removeLine(req.user, req.params.id, req.params.lineId, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'line_remove', `Removed line "${line.description}" and released its source: ${req.body.reason}`,
    { severity: 'warning', changes: { line: { from: money(invoice, line.amount), to: null } } }));
  return sendSuccess(res, { message: 'Line removed.', data: invoice });
});

export const setExchangeRate = asyncHandler(async (req, res) => {
  const { invoice, changes } = await service.setExchangeRate(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'exchange_rate',
    `Recorded the ${invoice.currency} exchange rate (${req.body.source}, ${req.body.asOf}).`, { severity: 'warning', changes }));
  return sendSuccess(res, { message: 'Exchange rate recorded.', data: invoice });
});

export const submit = asyncHandler(async (req, res) => {
  const { invoice, from } = await service.submit(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'submit', 'Submitted for approval.', { changes: statusChange(from, invoice.status) }));
  return sendSuccess(res, { message: 'Invoice submitted for approval.', data: invoice });
});

export const returnToDraft = asyncHandler(async (req, res) => {
  const { invoice, from } = await service.returnToDraft(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'return_to_draft', `Returned to draft: ${req.body.reason}`, { severity: 'warning', changes: statusChange(from, invoice.status) }));
  return sendSuccess(res, { message: 'Invoice returned to draft.', data: invoice });
});

export const approve = asyncHandler(async (req, res) => {
  const { invoice, from } = await service.approve(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'approve', `Approved${req.body.note ? `: ${req.body.note}` : '.'}`, { severity: 'warning', changes: statusChange(from, invoice.status) }));
  return sendSuccess(res, { message: 'Invoice approved.', data: invoice });
});

export const issue = asyncHandler(async (req, res) => {
  const { invoice, from } = await service.issue(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'issue', `Issued to ${invoice.recipient?.name}, due ${displayDate(invoice.dueDate)}.`, {
    severity: 'critical',
    changes: { ...statusChange(from, invoice.status), number: { from: null, to: invoice.number }, total: { from: null, to: money(invoice, invoice.totals.total) } },
  }));
  return sendSuccess(res, { message: `Invoice ${invoice.number} issued.`, data: invoice });
});

export const cancel = asyncHandler(async (req, res) => {
  const { invoice, from } = await service.cancel(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'cancel', `Cancelled before issue and released its hours, milestones or retainer month: ${req.body.reason}`,
    { severity: 'warning', changes: statusChange(from, invoice.status) }));
  return sendSuccess(res, { message: 'Draft invoice cancelled.', data: invoice });
});

export const recordPayment = asyncHandler(async (req, res) => {
  const { invoice, payment, from } = await service.recordPayment(req.user, req.params.id, req.body, actorOf(req));
  const paid = money(invoice, payment.amount);
  await audit.record(req, entry(invoice, 'payment', `Recorded a payment received on ${displayDate(payment.date)} by ${payment.mode} (${payment.reference}).`, {
    severity: 'warning',
    changes: { ...statusChange(from, invoice.status), payment: { from: null, to: paid }, balanceDue: { from: null, to: money(invoice, invoice.balanceDue) } },
  }));
  return sendCreated(res, invoice, 'Payment recorded.');
});

export const recordTds = asyncHandler(async (req, res) => {
  const { invoice, tds, from } = await service.recordTds(req.user, req.params.id, req.body, actorOf(req));
  const deducted = money(invoice, tds.amount);
  await audit.record(req, entry(invoice, 'tds', `Recorded TDS under section ${tds.section} at ${tds.ratePercent}% (certificate ${tds.certificateStatus}).`, {
    severity: 'warning',
    changes: { ...statusChange(from, invoice.status), tds: { from: null, to: deducted }, balanceDue: { from: null, to: money(invoice, invoice.balanceDue) } },
  }));
  return sendCreated(res, invoice, 'TDS recorded.');
});

export const updateTdsCertificate = asyncHandler(async (req, res) => {
  const { invoice, tds, changes } = await service.updateTdsCertificate(req.user, req.params.id, req.params.tdsId, req.body, actorOf(req));
  await audit.record(req, entry(invoice, 'tds_certificate', `TDS certificate (${tds.section}) marked ${tds.certificateStatus}.`, { changes }));
  return sendSuccess(res, { message: 'TDS certificate updated.', data: invoice });
});

/** The printable document. Viewing it is a read; it is not audited per open. */
export const document = asyncHandler(async (req, res) => {
  const invoice = await service.getById(req.user, req.params.id);
  return sendSuccess(res, {
    message: 'Invoice document rendered.',
    data: { html: buildInvoiceHtml(invoice), fileName: `${(invoice.number ?? `DRAFT-${invoice.projectCode}`).replace(/\//g, '-')}.html` },
  });
});

/** A PDF download: never cached, always an attachment. */
function sendPdf(res, buffer, fileName) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'no-store');
  return res.end(buffer);
}

/** The invoice as PDF, from its stored snapshot. A financial document leaving the system: every download is audited. */
export const pdf = asyncHandler(async (req, res) => {
  const invoice = await service.getById(req.user, req.params.id);
  const buffer = await renderInvoicePdf(invoice);
  const fileName = invoicePdfFileName(invoice);
  await audit.record(req, entry(invoice, 'pdf_download', `Downloaded the PDF (${fileName}).`));
  return sendPdf(res, buffer, fileName);
});

/** Emails the issued invoice to the client contact. Unconfigured mail is a typed 503, never a fake success. */
export const email = asyncHandler(async (req, res) => {
  const invoice = await service.getById(req.user, req.params.id);
  if (!invoice.can.email) throw ApiError.forbidden('Only finance can email an issued invoice.');
  const to = req.body.to ?? invoice.recipient?.contactEmail;
  if (!to) throw ApiError.unprocessable('The client has no contact email; enter a recipient.');
  const html = buildInvoiceHtml(invoice);
  const pdfBuffer = await renderInvoicePdf(invoice);
  const intro = req.body.message ? `${req.body.message}\n\n` : '';
  const result = await sendMail({
    to,
    subject: `${invoiceTitle(invoice)} ${invoice.number} from ${invoice.supplier?.legalName || invoice.supplier?.name}`,
    text: `${intro}Please find attached ${invoiceTitle(invoice).toLowerCase()} ${invoice.number} for ${money(invoice, invoice.totals.total)}, due on ${displayDate(invoice.dueDate)}.`,
    html,
    attachments: [{ filename: invoicePdfFileName(invoice), contentType: 'application/pdf', content: pdfBuffer }],
  });
  await Invoice.updateOne({ _id: invoice.id }, { $push: { emails: { to, at: new Date(), by: req.user.name, messageId: result.messageId ?? '' } } });
  await audit.record(req, entry(invoice, 'email', `Emailed to ${to}.`, { changes: { emailedTo: { from: null, to } } }));
  return sendSuccess(res, { message: `Invoice emailed to ${to}.`, data: { to, messageId: result.messageId ?? null } });
});

/* ------------------------------------------------------------ payment reminders */

/* The reminder service writes its own audit rows (sent, skipped, failed, paused, resumed) with this request's actor. */
export const reminderOverview = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Payment reminders retrieved.', data: await reminders.overview(req.user, req.params.id) }));

export const pauseReminders = asyncHandler(async (req, res) => {
  await reminders.pause(req.user, req.params.id, req.body.reason, actorOf(req), { req });
  return sendSuccess(res, { message: 'Payment reminders paused.', data: await reminders.overview(req.user, req.params.id) });
});

export const resumeReminders = asyncHandler(async (req, res) => {
  await reminders.resume(req.user, req.params.id, req.body.reason, actorOf(req), { req });
  return sendSuccess(res, { message: 'Payment reminders resumed.', data: await reminders.overview(req.user, req.params.id) });
});

export const sendReminderNow = asyncHandler(async (req, res) => {
  const { reminder, invoiceNumber } = await reminders.sendNow(req.user, req.params.id, actorOf(req), { req });
  return sendSuccess(res, { message: `Payment reminder for ${invoiceNumber} sent to ${reminder.recipients.to.join(', ')}.`, data: reminder });
});

/* ------------------------------------------------------------ credit notes */

export const createCreditNote = asyncHandler(async (req, res) => {
  const { creditNote } = await creditNotes.create(req.user, req.params.id, req.body, actorOf(req));
  const credit = formatInvoiceAmount(creditNote.totals.total, creditNote.currency);
  await audit.record(req, noteEntry(creditNote, 'create',
    `Raised a ${creditNote.type.toLowerCase()} credit note against ${creditNote.invoiceNumber}: ${creditNote.reason}`,
    { changes: { status: { from: null, to: creditNote.status }, credit: { from: null, to: credit } } }));
  return sendCreated(res, creditNote, 'Credit note raised for approval.');
});

export const listCreditNotes = asyncHandler(async (req, res) => {
  const { data, meta } = await creditNotes.list(req.user, req.query);
  return sendPaginated(res, { data, meta, message: 'Credit notes retrieved.' });
});

export const getCreditNote = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Credit note retrieved.', data: await creditNotes.getById(req.user, req.params.id) }));

export const approveCreditNote = asyncHandler(async (req, res) => {
  const { creditNote, from } = await creditNotes.approve(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, noteEntry(creditNote, 'approve', 'Approved.', { changes: statusChange(from, creditNote.status) }));
  return sendSuccess(res, { message: 'Credit note approved.', data: creditNote });
});

export const cancelCreditNote = asyncHandler(async (req, res) => {
  const { creditNote, from } = await creditNotes.cancel(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, noteEntry(creditNote, 'cancel', `Cancelled before issue: ${req.body.reason}`, { changes: statusChange(from, creditNote.status) }));
  return sendSuccess(res, { message: 'Credit note cancelled.', data: creditNote });
});

export const issueCreditNote = asyncHandler(async (req, res) => {
  const { creditNote, invoice, invoiceFrom } = await creditNotes.issue(req.user, req.params.id, req.body, actorOf(req));
  const credit = formatInvoiceAmount(creditNote.totals.total, creditNote.currency);
  const effect = creditNote.type === 'Full' ? 'Cancelled by full' : 'Reduced by partial';
  await audit.record(req, noteEntry(creditNote, 'issue', `Issued against ${creditNote.invoiceNumber}.`, {
    severity: 'critical', changes: { status: { from: 'Approved', to: 'Issued' }, number: { from: null, to: creditNote.number }, credit: { from: null, to: credit } },
  }));
  const balance = formatInvoiceAmount(invoice.balanceDue, invoice.currency);
  await audit.record(req, entry({ id: invoice._id, number: invoice.number }, 'credited', `${effect} credit note ${creditNote.number}.`, {
    severity: 'critical', changes: { ...statusChange(invoiceFrom, invoice.status), balanceDue: { from: null, to: balance } },
  }));
  return sendSuccess(res, { message: `Credit note ${creditNote.number} issued.`, data: creditNote });
});

export const creditNoteDocument = asyncHandler(async (req, res) => {
  const note = await creditNotes.getById(req.user, req.params.id);
  const invoice = await Invoice.findById(note.invoiceId).lean();
  return sendSuccess(res, {
    message: 'Credit note document rendered.',
    data: { html: buildCreditNoteHtml(note, invoice), fileName: `${(note.number ?? `DRAFT-CN-${note.invoiceNumber}`).replace(/\//g, '-')}.html` },
  });
});

export const creditNotePdf = asyncHandler(async (req, res) => {
  const note = await creditNotes.getById(req.user, req.params.id);
  const invoice = await Invoice.findById(note.invoiceId).lean();
  const buffer = await renderCreditNotePdf(note, invoice);
  const fileName = creditNotePdfFileName(note);
  await audit.record(req, noteEntry(note, 'pdf_download', `Downloaded the PDF (${fileName}).`, { severity: 'info' }));
  return sendPdf(res, buffer, fileName);
});
