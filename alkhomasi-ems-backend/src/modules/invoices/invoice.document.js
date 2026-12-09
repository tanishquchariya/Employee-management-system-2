/**
 * The printable invoice and credit note: self-contained HTML, rendered on the
 * server so the screen, the download and the emailed copy are the same
 * document. Every figure is the stored one; a missing value prints as missing.
 */
import { formatInvoiceAmount, formatExchangeRate } from '../../utils/invoiceCurrency.js';
import { amountInWordsIn } from '../../utils/amountInWords.js';
import { EXPORT_LUT_DECLARATION } from '../../config/gst.india.js';
import { COUNTRIES } from '../../config/billing.reference.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const e = escapeHtml;
/** 'YYYY-MM-DD' → 'DD/MM/YYYY'; '' when missing. */
export const fmtDate = (d) => (d ? d.split('-').reverse().join('/') : '');
export const countryName = (code) => COUNTRIES.find((c) => c.code === code)?.name ?? code ?? '';

const STYLE = `
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0; } h2 { font-size: 12px; margin: 16px 0 6px; text-transform: uppercase; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; } td, th { border-bottom: 1px solid #ddd; padding: 4px 6px; vertical-align: top; text-align: left; }
  th { background: #f4f4f5; font-size: 11px; } .amt { text-align: right; white-space: nowrap; } .muted { color: #666; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 12px; } .box { border: 1px solid #ccc; padding: 8px; }
  .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 16px; margin-top: 10px; }
  .total { margin-top: 12px; padding: 10px; border: 2px solid #111; } .warn { margin: 10px 0; padding: 8px; border: 1px solid #a40000; color: #a40000; }
  .declaration { margin-top: 10px; padding: 8px; border: 1px dashed #555; }
`;

/** A party's snapshotted address as printable lines (the HTML and PDF documents share it). */
export function addressLines(party) {
  const a = party?.address ?? {};
  const lines = [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', '), [a.postalCode, a.country && a.country !== 'IN' && a.country !== 'India' ? countryName(a.country) : a.country === 'IN' ? 'India' : a.country].filter(Boolean).join(' ')];
  return lines.filter(Boolean);
}

function address(party) {
  return addressLines(party).map(e).join('<br/>');
}

function partyBox(title, party, { gstLabel }) {
  return `<div class="box"><div class="muted">${e(title)}</div>
    <div><strong>${e(party?.legalName || party?.name || 'Not recorded')}</strong></div>
    <div>${address(party) || '<span class="muted">Address not recorded</span>'}</div>
    <div>${e(gstLabel)}</div>
    ${party?.pan ? `<div>PAN: ${e(party.pan)}</div>` : ''}
    ${party?.address?.stateCode ? `<div>State code: ${e(party.address.stateCode)}</div>` : ''}
  </div>`;
}

function taxCell(value, rate, currency, blocked) {
  if (blocked) return '<span class="muted">Rate not confirmed</span>';
  if (value === null || value === undefined) return '—';
  return `${e(formatInvoiceAmount(value, currency))}${rate !== null && rate !== undefined ? `<div class="muted">@ ${e(rate)}%</div>` : ''}`;
}

export function invoiceTitle(invoice) {
  if (invoice.kind === 'ExportInvoice') return 'Export Invoice';
  return 'Tax Invoice';
}

export function buildInvoiceHtml(invoice) {
  const c = invoice.currency;
  const intra = invoice.taxRegime === 'IntraState';
  const exportInvoice = invoice.kind === 'ExportInvoice';
  const issued = Boolean(invoice.number);
  const t = invoice.totals ?? {};
  const taxHeads = exportInvoice
    ? '<th class="amt">IGST</th>'
    : intra ? '<th class="amt">CGST</th><th class="amt">SGST</th>' : '<th class="amt">IGST</th>';
  const lineRows = (invoice.lines ?? []).map((l, i) => {
    const heads = exportInvoice
      ? '<td class="amt">0.00 (zero-rated)</td>'
      : intra
        ? `<td class="amt">${taxCell(l.cgst, l.taxRate === null ? null : l.taxRate / 2, c, Boolean(l.taxBlocked))}</td><td class="amt">${taxCell(l.sgst, l.taxRate === null ? null : l.taxRate / 2, c, Boolean(l.taxBlocked))}</td>`
        : `<td class="amt">${taxCell(l.igst, l.taxRate, c, Boolean(l.taxBlocked))}</td>`;
    return `<tr><td>${i + 1}</td><td>${e(l.description)}<div class="muted">${e(l.basis)}</div></td><td>${e(l.sacCode ?? 'Missing')}</td>
      <td class="amt">${e(Number(l.quantity.toFixed(2)))} ${e(l.unit)}</td><td class="amt">${e(formatInvoiceAmount(l.rate, c))}</td>
      <td class="amt">${e(formatInvoiceAmount(l.amount, c))}</td>${heads}</tr>`;
  }).join('');
  const summaryRows = [
    ['Taxable value', t.taxable],
    ...(exportInvoice ? [['IGST (zero-rated under LUT)', 0]] : intra ? [['CGST', t.cgst], ['SGST', t.sgst]] : [['IGST', t.igst]]),
    ...(t.roundOff ? [['Round off', t.roundOff]] : []),
  ].map(([k, v]) => `<tr><td>${e(k)}</td><td class="amt">${v === null || v === undefined ? 'Not computed' : e(formatInvoiceAmount(v, c))}</td></tr>`).join('');
  const total = t.total === null || t.total === undefined ? null : t.total;
  const words = total === null ? '' : amountInWordsIn(total, c);
  const pos = exportInvoice
    ? `Outside India — ${e(countryName(invoice.placeOfSupply?.country))}`
    : invoice.placeOfSupply?.stateCode ? `${e(invoice.placeOfSupply.stateName ?? '')} (${e(invoice.placeOfSupply.stateCode)})` : 'Not known';
  const rate = invoice.exchangeRate ?? {};
  const exportBlock = exportInvoice ? `<div class="declaration"><strong>${e(EXPORT_LUT_DECLARATION)}</strong><br/>
      LUT ARN: ${e(invoice.lut?.arn ?? 'Not recorded')}${invoice.lut?.validFrom ? ` (valid ${e(fmtDate(invoice.lut.validFrom))} to ${e(fmtDate(invoice.lut.validTo))})` : ''}<br/>
      Exchange rate: ${rate.rate ? `1 ${e(c)} = ${e(formatExchangeRate(rate.rate))} (${e(rate.source)}, ${e(fmtDate(rate.asOf))})` : 'Not recorded'}<br/>
      INR equivalent of the invoice value: ${t.totalInr === null || t.totalInr === undefined ? 'Not computed' : e(formatInvoiceAmount(t.totalInr, 'INR'))}</div>` : '';
  const bank = invoice.bank ?? {};
  const bankBlock = issued ? `<h2>Remittance</h2><div class="box">Account name: ${e(bank.accountName)}<br/>Bank: ${e(bank.bankName)}${bank.branch ? `, ${e(bank.branch)}` : ''}<br/>
      Account number: ${e(bank.accountNumber)}<br/>IFSC: ${e(bank.ifsc)}${bank.swift ? `<br/>SWIFT/BIC: ${e(bank.swift)}` : ''}</div>` : '';
  const draftBanner = issued ? '' : `<div class="warn">DRAFT (${e(invoice.status)}) — not a tax invoice. It has no number until finance issues it.</div>`;
  const recipientGst = exportInvoice ? 'GSTIN: not applicable (export)' : invoice.recipient?.gstin ? `GSTIN: ${invoice.recipient.gstin}` : 'GSTIN: unregistered (B2C)';
  const irn = invoice.eInvoice?.irn ? `<div>IRN: ${e(invoice.eInvoice.irn)} (Ack ${e(invoice.eInvoice.ackNo)})</div>` : '';
  return `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8" />
<title>${e(invoiceTitle(invoice))} ${e(invoice.number ?? 'Draft')} — ${e(invoice.recipient?.name)}</title>
<style>${STYLE}</style></head><body>
<h1>${e(invoiceTitle(invoice))}</h1>
<div class="muted">${e(invoice.supplier?.legalName || invoice.supplier?.name)}</div>
${draftBanner}
<div class="meta">
  <div>Invoice number: <strong>${e(invoice.number ?? 'Not issued')}</strong></div>
  <div>Invoice date: ${e(invoice.invoiceDate ? fmtDate(invoice.invoiceDate) : 'Not issued')}</div>
  <div>Due date: ${e(invoice.dueDate ? fmtDate(invoice.dueDate) : 'Set at issue')}</div>
  <div>Place of supply: ${pos}</div>
  <div>Supply: ${e(invoice.supplyType)}${exportInvoice ? '' : intra ? ' — intra-state (CGST + SGST)' : ' — inter-state (IGST)'}</div>
  <div>Project: ${e(invoice.projectCode)} ${e(invoice.projectName)}</div>
  ${invoice.periodFrom ? `<div>Period: ${e(fmtDate(invoice.periodFrom))} to ${e(fmtDate(invoice.periodTo))}</div>` : ''}
  <div>Currency: ${e(c)}</div>
  ${irn}
</div>
<div class="parties">
  ${partyBox('Supplier', invoice.supplier, { gstLabel: `GSTIN: ${invoice.supplier?.gstin ?? 'Not recorded'}` })}
  ${partyBox('Bill to', invoice.recipient, { gstLabel: recipientGst })}
</div>
<h2>Services</h2>
<table><thead><tr><th>#</th><th>Description</th><th>SAC</th><th class="amt">Qty</th><th class="amt">Rate</th><th class="amt">Taxable value</th>${taxHeads}</tr></thead>
<tbody>${lineRows || '<tr><td colspan="8" class="muted">No lines</td></tr>'}</tbody></table>
<h2>Tax summary</h2>
<table><tbody>${summaryRows}</tbody></table>
<div class="total">Invoice total: <strong>${total === null ? 'Not computed — GST rate not confirmed' : e(formatInvoiceAmount(total, c))}</strong>
  ${words ? `<div>${e(words)}</div>` : ''}</div>
${exportBlock}
${bankBlock}
${invoice.notes ? `<h2>Notes</h2><div>${e(invoice.notes)}</div>` : ''}
<p class="muted">This is a computer-generated invoice.</p>
</body></html>`;
}

export function buildCreditNoteHtml(note, invoice) {
  const c = note.currency;
  const intra = note.taxRegime === 'IntraState';
  const exportNote = note.taxRegime === 'Export';
  const t = note.totals ?? {};
  const heads = exportNote ? '' : intra ? '<th class="amt">CGST</th><th class="amt">SGST</th>' : '<th class="amt">IGST</th>';
  const rows = (note.lines ?? []).map((l) => `<tr><td>${e(l.description)}</td><td>${e(l.sacCode ?? '')}</td><td class="amt">${e(formatInvoiceAmount(l.amount, c))}</td>
    ${exportNote ? '' : intra ? `<td class="amt">${e(formatInvoiceAmount(l.cgst, c))}</td><td class="amt">${e(formatInvoiceAmount(l.sgst, c))}</td>` : `<td class="amt">${e(formatInvoiceAmount(l.igst, c))}</td>`}</tr>`).join('');
  const summary = [['Taxable value', t.taxable], ...(exportNote ? [] : intra ? [['CGST', t.cgst], ['SGST', t.sgst]] : [['IGST', t.igst]]), ...(t.roundOff ? [['Round off', t.roundOff]] : [])]
    .map(([k, v]) => `<tr><td>${e(k)}</td><td class="amt">${e(formatInvoiceAmount(v, c))}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8" />
<title>Credit Note ${e(note.number ?? 'Draft')} — ${e(note.clientName)}</title>
<style>${STYLE}</style></head><body>
<h1>Credit Note</h1>
<div class="muted">${e(invoice?.supplier?.legalName || invoice?.supplier?.name)}</div>
${note.number ? '' : `<div class="warn">${e(note.status)} — not issued; it has no number yet.</div>`}
<div class="meta">
  <div>Credit note number: <strong>${e(note.number ?? 'Not issued')}</strong></div>
  <div>Date: ${e(note.creditNoteDate ? fmtDate(note.creditNoteDate) : 'Not issued')}</div>
  <div>Type: ${e(note.type)}</div>
  <div>Against invoice: <strong>${e(note.invoiceNumber)}</strong> dated ${e(fmtDate(note.invoiceDate))}</div>
  <div>Supplier GSTIN: ${e(invoice?.supplier?.gstin ?? 'Not recorded')}</div>
  <div>Recipient GSTIN: ${e(invoice?.recipient?.gstin ?? (exportNote ? 'Not applicable (export)' : 'Unregistered'))}</div>
</div>
<div class="parties">
  ${partyBox('Supplier', invoice?.supplier, { gstLabel: `GSTIN: ${invoice?.supplier?.gstin ?? 'Not recorded'}` })}
  ${partyBox('Issued to', invoice?.recipient, { gstLabel: invoice?.recipient?.gstin ? `GSTIN: ${invoice.recipient.gstin}` : '' })}
</div>
<h2>Reason</h2><div>${e(note.reason)}</div>
<h2>Credited</h2>
<table><thead><tr><th>Line</th><th>SAC</th><th class="amt">Taxable value</th>${heads}</tr></thead><tbody>${rows}</tbody></table>
<h2>Summary</h2><table><tbody>${summary}</tbody></table>
<div class="total">Credit note total: <strong>${e(formatInvoiceAmount(t.total, c))}</strong><div>${e(amountInWordsIn(t.total, c))}</div></div>
<p class="muted">This is a computer-generated credit note.</p>
</body></html>`;
}

export default { buildInvoiceHtml, buildCreditNoteHtml, escapeHtml, invoiceTitle, addressLines, fmtDate, countryName };
