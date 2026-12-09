/**
 * The invoice PDF a reminder attaches: the same renderer as
 * `GET /invoices/:id/pdf` and the invoice email, from the stored snapshot,
 * with the invoice's credit notes as the download shows them.
 *
 * `getInvoicePdf(invoice) -> { filename, buffer }`; a render failure throws
 * and the reminder is recorded as Failed — it is never sent without its PDF.
 */
import { CreditNote } from '../../models/creditNote.model.js';
import { renderInvoicePdf, invoicePdfFileName } from './invoice.pdf.js';

export async function getInvoicePdf(invoice) {
  const notes = await CreditNote.find({ invoice: invoice._id ?? invoice.id }).sort({ createdAt: 1 }).lean();
  const creditNotes = notes.map((n) => ({
    id: String(n._id), number: n.number, status: n.status, type: n.type, reason: n.reason, total: n.totals.total, creditNoteDate: n.creditNoteDate,
  }));
  const buffer = await renderInvoicePdf({ ...invoice, id: String(invoice._id ?? invoice.id), creditNotes });
  if (!Buffer.isBuffer(buffer) || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('The invoice PDF renderer returned something that is not a PDF.');
  }
  return { filename: invoicePdfFileName(invoice), buffer };
}

export default { getInvoicePdf };
