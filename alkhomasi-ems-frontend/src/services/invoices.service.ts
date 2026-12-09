import {
  invoiceRepository, creditNoteRepository, InvoiceRepository, CreditNoteRepository,
} from '../repositories/invoices.repository';
import { assertServicePermission, assertAnyServicePermission, PERMISSIONS } from '../config/permissions';
import type { CreditNoteType, DraftInput, InvoiceFilters, ManualLineInput, PaymentInput, TdsInput } from '../types/invoices';

const VIEW = [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN];

/** Invoices, credit notes and receivables. The server enforces every rule and scope; these guards only fail fast. */
export class InvoicesService {
  constructor(private invoices: InvoiceRepository = invoiceRepository, private notes: CreditNoteRepository = creditNoteRepository) {}

  list(filters?: InvoiceFilters) { assertAnyServicePermission(VIEW, 'view invoices'); return this.invoices.list(filters); }
  get(id: string) { assertAnyServicePermission(VIEW, 'view an invoice'); return this.invoices.get(id); }
  summary() { assertAnyServicePermission(VIEW, 'view invoicing figures'); return this.invoices.summary(); }
  receivables() { assertAnyServicePermission(VIEW, 'view receivables'); return this.invoices.receivables(); }
  config() { assertAnyServicePermission(VIEW, 'view the invoicing configuration'); return this.invoices.config(); }
  unbilled(projectId: string) { assertAnyServicePermission([...VIEW, PERMISSIONS.INVOICES_DRAFT], 'view unbilled work'); return this.invoices.unbilled(projectId); }
  document(id: string) { assertAnyServicePermission(VIEW, 'print an invoice'); return this.invoices.document(id); }
  pdf(id: string) { assertAnyServicePermission(VIEW, 'download an invoice PDF'); return this.invoices.pdf(id); }

  draft(input: DraftInput) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'draft an invoice'); return this.invoices.draft(input); }
  recompute(id: string) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'recompute an invoice'); return this.invoices.recompute(id); }
  updateNotes(id: string, notes: string) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'edit an invoice'); return this.invoices.updateNotes(id, notes); }
  addLine(id: string, line: ManualLineInput) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'add an invoice line'); return this.invoices.addLine(id, line); }
  updateLine(id: string, lineId: string, changes: Partial<ManualLineInput>) {
    assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'change an invoice line');
    return this.invoices.updateLine(id, lineId, changes);
  }
  removeLine(id: string, lineId: string, reason: string) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'remove an invoice line'); return this.invoices.removeLine(id, lineId, reason); }
  submit(id: string) { assertServicePermission(PERMISSIONS.INVOICES_DRAFT, 'submit an invoice'); return this.invoices.action(id, 'submit'); }
  approve(id: string, note = '') { assertServicePermission(PERMISSIONS.INVOICES_APPROVE, 'approve an invoice'); return this.invoices.action(id, 'approve', note); }
  issue(id: string) { assertServicePermission(PERMISSIONS.INVOICES_APPROVE, 'issue an invoice'); return this.invoices.action(id, 'issue'); }
  returnToDraft(id: string, reason: string) {
    assertAnyServicePermission([PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE], 'return an invoice to draft');
    return this.invoices.withReason(id, 'return-to-draft', reason);
  }
  cancel(id: string, reason: string) {
    assertAnyServicePermission([PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE], 'cancel a draft invoice');
    return this.invoices.withReason(id, 'cancel', reason);
  }
  setExchangeRate(id: string, input: { rate: number; source: string; asOf: string }) {
    assertServicePermission(PERMISSIONS.INVOICES_APPROVE, 'record an exchange rate');
    return this.invoices.setExchangeRate(id, input);
  }
  recordPayment(id: string, input: PaymentInput) { assertServicePermission(PERMISSIONS.INVOICES_RECORD_PAYMENT, 'record a payment'); return this.invoices.recordPayment(id, input); }
  recordTds(id: string, input: TdsInput) { assertServicePermission(PERMISSIONS.INVOICES_RECORD_PAYMENT, 'record TDS'); return this.invoices.recordTds(id, input); }
  updateTdsCertificate(id: string, tdsId: string, input: { certificateStatus: 'Pending' | 'Received'; quarter: string | null }) {
    assertServicePermission(PERMISSIONS.INVOICES_RECORD_PAYMENT, 'update a TDS certificate');
    return this.invoices.updateTdsCertificate(id, tdsId, input);
  }
  email(id: string, input: { to: string | null; message: string }) {
    assertAnyServicePermission([PERMISSIONS.INVOICES_APPROVE, PERMISSIONS.INVOICES_RECORD_PAYMENT], 'email an invoice');
    return this.invoices.email(id, input);
  }
  reminders(id: string) { assertAnyServicePermission(VIEW, 'view payment reminders'); return this.invoices.reminders(id); }
  pauseReminders(id: string, reason: string) {
    assertServicePermission(PERMISSIONS.INVOICES_MANAGE_REMINDERS, 'pause payment reminders');
    return this.invoices.reminderControl(id, 'pause', reason);
  }
  resumeReminders(id: string, reason: string) {
    assertServicePermission(PERMISSIONS.INVOICES_MANAGE_REMINDERS, 'resume payment reminders');
    return this.invoices.reminderControl(id, 'resume', reason);
  }
  sendReminderNow(id: string) { assertServicePermission(PERMISSIONS.INVOICES_MANAGE_REMINDERS, 'send a payment reminder'); return this.invoices.sendReminderNow(id); }
  createCreditNote(id: string, input: { type: CreditNoteType; reason: string; credits: { lineId: string; amount: number }[] }) {
    assertServicePermission(PERMISSIONS.CREDIT_NOTES_ISSUE, 'raise a credit note');
    return this.invoices.createCreditNote(id, input);
  }

  listCreditNotes(filters?: { status?: string; invoiceId?: string; search?: string }) { assertAnyServicePermission(VIEW, 'view credit notes'); return this.notes.list(filters); }
  creditNoteDocument(id: string) { assertAnyServicePermission(VIEW, 'print a credit note'); return this.notes.document(id); }
  creditNotePdf(id: string) { assertAnyServicePermission(VIEW, 'download a credit note PDF'); return this.notes.pdf(id); }
  approveCreditNote(id: string) { assertServicePermission(PERMISSIONS.INVOICES_APPROVE, 'approve a credit note'); return this.notes.action(id, 'approve'); }
  issueCreditNote(id: string) { assertServicePermission(PERMISSIONS.INVOICES_APPROVE, 'issue a credit note'); return this.notes.action(id, 'issue'); }
  cancelCreditNote(id: string, reason: string) {
    assertAnyServicePermission([PERMISSIONS.CREDIT_NOTES_ISSUE, PERMISSIONS.INVOICES_APPROVE], 'cancel a credit note');
    return this.notes.cancel(id, reason);
  }
}

export const invoicesService = new InvoicesService();
