/**
 * E-invoicing (IRN from the Invoice Registration Portal) — the seam, not an
 * integration.
 *
 * The invoice model already stores what an IRN integration returns
 * (`eInvoice.irn`, `ackNo`, `ackDate`, `signedQr`, `status`), and the invoice
 * service asks this module at issue time. Until a provider is wired in,
 * `isEInvoicingConfigured()` is false, every issued invoice is recorded as
 * `NotApplicable`, and `generateIrn` refuses with a typed 503 rather than
 * pretending. To integrate: implement a provider with `generate(invoice)` and
 * `cancel(invoice, reason)` returning the fields above, register it with
 * `setEInvoiceProvider`, and have issue call `generateIrn` for B2B and export
 * invoices once the organisation's turnover makes e-invoicing mandatory.
 */
import { ApiError } from '../utils/ApiError.js';

export const E_INVOICE_NOT_CONFIGURED = 'E_INVOICE_NOT_CONFIGURED';

let provider = null;

/** Test and integration seam: `{ generate(invoice), cancel(invoice, reason) }`, or null. */
export function setEInvoiceProvider(next) {
  provider = next;
}

export function isEInvoicingConfigured() {
  return Boolean(provider);
}

/** The e-invoice status a newly issued invoice starts with. */
export function initialEInvoiceStatus(invoice) {
  if (!provider) return 'NotApplicable';
  return ['B2B', 'Export'].includes(invoice.supplyType) ? 'Pending' : 'NotApplicable';
}

export async function generateIrn(invoice) {
  if (!provider) {
    throw new ApiError(503, 'E-invoicing is not configured: no IRN provider is connected, so no IRN can be generated.', { code: E_INVOICE_NOT_CONFIGURED });
  }
  const result = await provider.generate(invoice);
  return { status: 'Generated', irn: result.irn, ackNo: result.ackNo, ackDate: result.ackDate, signedQr: result.signedQr };
}

export async function cancelIrn(invoice, reason) {
  if (!provider) {
    throw new ApiError(503, 'E-invoicing is not configured: there is no IRN to cancel.', { code: E_INVOICE_NOT_CONFIGURED });
  }
  await provider.cancel(invoice, reason);
  return { status: 'Cancelled' };
}

export default { setEInvoiceProvider, isEInvoicingConfigured, initialEInvoiceStatus, generateIrn, cancelIrn };
