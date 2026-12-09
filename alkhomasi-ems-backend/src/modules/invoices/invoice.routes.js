import { Router } from 'express';
import * as controller from './invoice.controller.js';
import * as schemas from './invoice.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

/* Route gates admit the permission families; which invoices a caller reaches is decided per invoice by the service. */
const canView = requireAnyPermission(PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN);
const canDraft = requirePermissions(PERMISSIONS.INVOICES_DRAFT);
const canApprove = requirePermissions(PERMISSIONS.INVOICES_APPROVE);
const canPay = requirePermissions(PERMISSIONS.INVOICES_RECORD_PAYMENT);
const canCredit = requirePermissions(PERMISSIONS.CREDIT_NOTES_ISSUE);
const canReturn = requireAnyPermission(PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE);
const canCancel = requireAnyPermission(PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE);
const canEmail = requireAnyPermission(PERMISSIONS.INVOICES_APPROVE, PERMISSIONS.INVOICES_RECORD_PAYMENT);
const canRemind = requirePermissions(PERMISSIONS.INVOICES_MANAGE_REMINDERS);

export const invoiceRouter = Router();
invoiceRouter.get('/summary', canView, controller.summary);
invoiceRouter.get('/receivables', canView, controller.receivables);
invoiceRouter.get('/config', canView, controller.config);
invoiceRouter.get('/unbilled', requireAnyPermission(PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN, PERMISSIONS.INVOICES_DRAFT),
  validate(schemas.unbilledSchema), controller.unbilled);
invoiceRouter.get('/', canView, validate(schemas.listSchema), controller.list);
invoiceRouter.post('/draft', canDraft, validate(schemas.draftSchema), controller.createDraft);
invoiceRouter.get('/:id', canView, validate(schemas.idParamSchema), controller.getById);
invoiceRouter.get('/:id/document', canView, validate(schemas.idParamSchema), controller.document);
invoiceRouter.get('/:id/pdf', canView, validate(schemas.idParamSchema), controller.pdf);
invoiceRouter.patch('/:id', canDraft, validate(schemas.detailsSchema), controller.updateDetails);
invoiceRouter.post('/:id/recompute', canDraft, validate(schemas.idParamSchema), controller.recompute);
invoiceRouter.post('/:id/lines', canDraft, validate(schemas.addLineSchema), controller.addLine);
invoiceRouter.put('/:id/lines/:lineId', canDraft, validate(schemas.updateLineSchema), controller.updateLine);
invoiceRouter.delete('/:id/lines/:lineId', canDraft, validate(schemas.removeLineSchema), controller.removeLine);
invoiceRouter.put('/:id/exchange-rate', canApprove, validate(schemas.exchangeRateSchema), controller.setExchangeRate);
invoiceRouter.post('/:id/submit', canDraft, validate(schemas.noteSchema), controller.submit);
invoiceRouter.post('/:id/return-to-draft', canReturn, validate(schemas.reasonSchema), controller.returnToDraft);
invoiceRouter.post('/:id/approve', canApprove, validate(schemas.noteSchema), controller.approve);
invoiceRouter.post('/:id/issue', canApprove, validate(schemas.noteSchema), controller.issue);
invoiceRouter.post('/:id/cancel', canCancel, validate(schemas.reasonSchema), controller.cancel);
invoiceRouter.post('/:id/payments', canPay, validate(schemas.paymentSchema), controller.recordPayment);
invoiceRouter.post('/:id/tds', canPay, validate(schemas.tdsSchema), controller.recordTds);
invoiceRouter.patch('/:id/tds/:tdsId', canPay, validate(schemas.tdsCertificateSchema), controller.updateTdsCertificate);
invoiceRouter.post('/:id/email', canEmail, validate(schemas.emailSchema), controller.email);
invoiceRouter.get('/:id/reminders', canView, validate(schemas.idParamSchema), controller.reminderOverview);
invoiceRouter.post('/:id/reminders/pause', canRemind, validate(schemas.reasonSchema), controller.pauseReminders);
invoiceRouter.post('/:id/reminders/resume', canRemind, validate(schemas.reasonSchema), controller.resumeReminders);
invoiceRouter.post('/:id/reminders/send-now', canRemind, validate(schemas.idParamSchema), controller.sendReminderNow);
invoiceRouter.post('/:id/credit-notes', canCredit, validate(schemas.creditNoteCreateSchema), controller.createCreditNote);

export const creditNoteRouter = Router();
creditNoteRouter.get('/', canView, validate(schemas.creditNoteListSchema), controller.listCreditNotes);
creditNoteRouter.get('/:id', canView, validate(schemas.idParamSchema), controller.getCreditNote);
creditNoteRouter.get('/:id/document', canView, validate(schemas.idParamSchema), controller.creditNoteDocument);
creditNoteRouter.get('/:id/pdf', canView, validate(schemas.idParamSchema), controller.creditNotePdf);
creditNoteRouter.post('/:id/approve', canApprove, validate(schemas.noteSchema), controller.approveCreditNote);
creditNoteRouter.post('/:id/issue', canApprove, validate(schemas.noteSchema), controller.issueCreditNote);
creditNoteRouter.post('/:id/cancel', requireAnyPermission(PERMISSIONS.CREDIT_NOTES_ISSUE, PERMISSIONS.INVOICES_APPROVE),
  validate(schemas.reasonSchema), controller.cancelCreditNote);

export default invoiceRouter;
