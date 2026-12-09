/**
 * The invoice and credit note as PDF (A4), drawn with pdfkit — pure JS, no
 * browser on the host. Same content rules as the HTML document: every figure
 * is the stored one, a missing value prints as missing, and an issued
 * document renders from its snapshot only, never from live client or settings
 * data.
 *
 * Issued documents are byte-for-byte reproducible: the PDF dates are the issue
 * timestamp and pdfkit derives the file ID from them, so the same stored
 * invoice always yields the same bytes.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { CURRENCY_UNITS, formatInvoiceAmount, formatExchangeRate } from '../../utils/invoiceCurrency.js';
import { amountInWordsIn } from '../../utils/amountInWords.js';
import { APP_TIME_ZONE } from '../../utils/dates.js';
import { EXPORT_LUT_DECLARATION } from '../../config/gst.india.js';
import { ApiError } from '../../utils/ApiError.js';
import { addressLines, countryName, fmtDate, invoiceTitle } from './invoice.document.js';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/* DejaVu Sans Condensed: has the rupee sign (U+20B9) and wide Latin coverage. */
const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
export const FONT_FILES = {
  regular: path.join(FONT_DIR, 'DejaVuSansCondensed.ttf'),
  bold: path.join(FONT_DIR, 'DejaVuSansCondensed-Bold.ttf'),
};
const LOGO_FILE = path.join(HERE, '../../assets/brand/logo-wordmark.png');

let assets = null;
function loadAssets() {
  if (assets) return assets;
  try {
    assets = {
      regular: fs.readFileSync(FONT_FILES.regular),
      bold: fs.readFileSync(FONT_FILES.bold),
      logo: fs.existsSync(LOGO_FILE) ? fs.readFileSync(LOGO_FILE) : null,
    };
  } catch (error) {
    throw new ApiError(503, `The invoice PDF cannot be produced: its font is not installed (${error.message}). Run npm install.`, { code: 'PDF_FONT_MISSING' });
  }
  return assets;
}

/* ------------------------------------------------------------ layout constants */

const PAGE = { width: 595.28, height: 841.89 };
const M = { top: 40, bottom: 56, left: 40, right: 40 };
const W = PAGE.width - M.left - M.right;
const BOTTOM = PAGE.height - M.bottom;
const C = { ink: '#111827', muted: '#4b5563', faint: '#9ca3af', rule: '#d1d5db', fill: '#eef2f7', accent: '#0d4f9e', danger: '#b91c1c' };
const F = { regular: 'Body', bold: 'Bold' };

const IST = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
/** An instant as 'DD/MM/YYYY HH:mm IST'; '' when missing. */
export function istDateTime(instant) {
  if (!instant) return '';
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(IST.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute} IST`;
}

const money = (v, c) => formatInvoiceAmount(v, c);
const qty = (l) => `${Number(Number(l.quantity).toFixed(2))} ${l.unit ?? ''}`.trim();
const rateText = (r) => (r === null || r === undefined ? '' : `@ ${Number(r.toFixed(3))}%`);
const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

/* ------------------------------------------------------------ file names */

export function invoicePdfFileName(invoice) {
  if (invoice.number) return `${safeName(invoice.number)}.pdf`;
  return `Draft-${safeName(invoice.projectCode)}-${invoice.id ?? invoice._id}.pdf`;
}

export function creditNotePdfFileName(note) {
  if (note.number) return `${safeName(note.number)}.pdf`;
  return `Draft-CN-${safeName(note.invoiceNumber)}-${note.id ?? note._id}.pdf`;
}

/* ------------------------------------------------------------ party text */

function partyLines(party, gstLine, { supplier = false } = {}) {
  const lines = [];
  lines.push({ text: party?.legalName || party?.name || 'Name not recorded', bold: true });
  if (party?.legalName && party?.name && party.name.toLowerCase() !== party.legalName.toLowerCase()) lines.push({ text: party.name });
  const addr = addressLines(party);
  if (addr.length) addr.forEach((t) => lines.push({ text: t }));
  else lines.push({ text: 'Address not recorded', muted: true });
  if (gstLine) lines.push({ text: gstLine });
  if (party?.pan) lines.push({ text: `PAN: ${party.pan}` });
  else if (supplier) lines.push({ text: 'PAN: Not recorded', muted: true });
  if (party?.address?.stateCode) lines.push({ text: `State code: ${party.address.stateCode}` });
  return lines;
}

function recipientGstLine(recipient, exportDoc) {
  if (exportDoc) return 'GSTIN: Not applicable (export)';
  return recipient?.gstin ? `GSTIN: ${recipient.gstin}` : 'GSTIN: Unregistered';
}

function placeOfSupplyText(placeOfSupply, exportDoc) {
  if (exportDoc) return `Outside India — ${countryName(placeOfSupply?.country) || 'country not recorded'}`;
  if (!placeOfSupply?.stateCode) return 'Not known';
  return `${placeOfSupply.stateName ?? 'State not recorded'} (${placeOfSupply.stateCode})`;
}

const REGIME_TEXT = { IntraState: 'Intra-state (CGST + SGST)', InterState: 'Inter-state (IGST)', Export: 'Export under LUT (zero-rated)' };

/* ------------------------------------------------------------ table columns */

function columnsFor(regime, { withQty = true } = {}) {
  const head = [{ key: 'no', label: 'S.No', width: 27, align: 'center' }, { key: 'desc', label: 'Description of service', width: 0 }, { key: 'sac', label: 'SAC', width: 40 }];
  const mid = withQty ? [{ key: 'qty', label: 'Qty / hours', width: 46, align: 'right' }, { key: 'rate', label: 'Rate', width: 62, align: 'right' }] : [];
  const tax = regime === 'IntraState'
    ? [{ key: 'cgst', label: 'CGST', width: 64, align: 'right' }, { key: 'sgst', label: 'SGST', width: 64, align: 'right' }]
    : [{ key: 'igst', label: regime === 'Export' ? 'IGST (LUT)' : 'IGST', width: regime === 'Export' ? 64 : 78, align: 'right' }];
  const cols = [...head, ...mid, { key: 'taxable', label: 'Taxable value', width: regime === 'IntraState' ? 72 : 80, align: 'right' }, ...tax];
  const fixed = cols.reduce((s, c) => s + c.width, 0);
  cols[1].width = W - fixed;
  return cols;
}

function taxCells(line, regime, currency) {
  if (regime === 'Export') return { igst: { main: money(0, currency), sub: 'Zero-rated' } };
  if (line.taxBlocked) {
    const blocked = { main: 'Rate not confirmed', muted: true };
    return regime === 'IntraState' ? { cgst: blocked, sgst: blocked } : { igst: blocked };
  }
  const half = line.taxRate === null || line.taxRate === undefined ? null : line.taxRate / 2;
  if (regime === 'IntraState') {
    return { cgst: { main: money(line.cgst, currency), sub: rateText(half) }, sgst: { main: money(line.sgst, currency), sub: rateText(half) } };
  }
  return { igst: { main: money(line.igst, currency), sub: rateText(line.taxRate) } };
}

/* ------------------------------------------------------------ document specs */

/** What an invoice prints, from its stored snapshot only. */
export function invoiceSpec(invoice, { creditNotes = invoice.creditNotes ?? [] } = {}) {
  const c = invoice.currency;
  const exportDoc = invoice.kind === 'ExportInvoice';
  const regime = exportDoc ? 'Export' : invoice.taxRegime;
  const issued = Boolean(invoice.number);
  const t = invoice.totals ?? {};
  const title = invoiceTitle(invoice);

  let watermark = null;
  let banner = null;
  if (!issued) {
    watermark = invoice.status === 'Cancelled' ? 'CANCELLED — NOT A TAX INVOICE' : 'DRAFT — NOT A TAX INVOICE';
    banner = invoice.status === 'Cancelled'
      ? { text: `Cancelled before issue${invoice.cancelReason ? `: ${invoice.cancelReason}` : ''}. This is not a tax invoice.` }
      : { text: `${invoice.status === 'PendingApproval' ? 'Awaiting approval' : invoice.status} — not a tax invoice. The number is assigned when finance issues it.` };
  } else if (invoice.status === 'Cancelled') {
    const issuedNotes = creditNotes.filter((n) => n.status === 'Issued' && n.number);
    const full = issuedNotes.filter((n) => n.type === 'Full');
    const refs = (full.length ? full : issuedNotes).map((n) => n.number);
    banner = { text: refs.length ? `CANCELLED — see credit note ${refs.join(', ')}` : `CANCELLED — ${invoice.cancelReason || 'by credit note'}` };
  }

  const rows = (invoice.lines ?? []).map((l, i) => ({
    no: { main: String(i + 1) },
    desc: { main: l.description, sub: l.basis || '' },
    sac: { main: l.sacCode ?? 'Missing', muted: !l.sacCode },
    qty: { main: qty(l) },
    rate: { main: money(l.rate, c) },
    taxable: { main: money(l.amount, c) },
    ...taxCells(l, regime, c),
  }));

  const notComputed = 'Not computed';
  const v = (x) => (x === null || x === undefined ? notComputed : money(x, c));
  const summary = [['Taxable value', v(t.taxable)]];
  if (regime === 'Export') summary.push(['IGST (zero-rated under LUT)', money(0, c)]);
  else if (regime === 'IntraState') summary.push(['CGST', v(t.cgst)], ['SGST', v(t.sgst)]);
  else summary.push(['IGST', v(t.igst)]);
  if (t.roundOff) summary.push(['Round off', money(t.roundOff, c)]);
  const total = t.total === null || t.total === undefined ? null : t.total;

  const blocks = [];
  if (exportDoc) {
    const rate = invoice.exchangeRate ?? {};
    const lut = invoice.lut ?? {};
    blocks.push({
      title: 'Export declaration',
      lines: [
        { text: EXPORT_LUT_DECLARATION, bold: true },
        { text: `LUT ARN: ${lut.arn ?? (issued ? 'Not recorded' : 'Recorded at issue')}${lut.validFrom ? ` (valid ${fmtDate(lut.validFrom)} to ${fmtDate(lut.validTo)})` : ''}` },
        { text: `Invoice currency: ${c}${CURRENCY_UNITS[c] ? ` (${CURRENCY_UNITS[c].major})` : ''}` },
        { text: `Exchange rate: ${rate.rate ? `1 ${c} = ${formatExchangeRate(rate.rate)} (${rate.source ?? 'source not recorded'}, ${fmtDate(rate.asOf) || 'date not recorded'})` : 'Not recorded'}` },
        { text: `INR equivalent of the invoice value: ${t.totalInr === null || t.totalInr === undefined ? 'Not computed' : money(t.totalInr, 'INR')}`, bold: true },
      ],
    });
  }
  const bank = invoice.bank ?? {};
  const days = invoice.paymentTermsDays;
  const hasDays = days !== null && days !== undefined;
  const terms = issued
    ? `Payment terms: due by ${fmtDate(invoice.dueDate)}${hasDays ? ` (${days} days from the invoice date)` : ''}.`
    : `Payment terms: ${hasDays ? `${days} days from the invoice date; the due date is set at issue.` : 'not recorded.'}`;
  blocks.push({
    title: 'Payment and bank details for remittance',
    lines: [
      { text: terms, bold: true },
      ...(issued
        ? [
          { text: `Account name: ${bank.accountName ?? 'Not recorded'}` },
          { text: `Bank: ${bank.bankName ?? 'Not recorded'}${bank.branch ? `, ${bank.branch}` : ''}` },
          { text: `Account number: ${bank.accountNumber ?? 'Not recorded'}` },
          { text: `IFSC: ${bank.ifsc ?? 'Not recorded'}` },
          ...(bank.swift || exportDoc ? [{ text: `SWIFT/BIC: ${bank.swift ?? 'Not recorded'}` }] : []),
        ]
        : [{ text: 'Bank details are printed when the invoice is issued.', muted: true }]),
    ],
  });
  if (invoice.notes) blocks.push({ title: 'Notes', lines: [{ text: invoice.notes }] });

  const e = invoice.eInvoice ?? {};
  const eInvoice = e.irn ? { irn: e.irn, ackNo: e.ackNo, ackDate: e.ackDate, qr: e.signedQr || null } : null;

  const signoff = [];
  if (invoice.approved?.at) signoff.push(`Approved by ${invoice.approved.by} on ${istDateTime(invoice.approved.at)}`);
  if (invoice.issued?.at) signoff.push(`Issued by ${invoice.issued.by} on ${istDateTime(invoice.issued.at)}`);
  if (!signoff.length) signoff.push('Not yet approved or issued.');

  const supplier = invoice.supplier ?? {};
  return {
    title,
    runningTitle: `${title} ${invoice.number ?? '(draft)'}`,
    numberLabel: 'Invoice number',
    number: invoice.number,
    watermark,
    banner,
    supplier: partyLines(supplier, `GSTIN: ${supplier.gstin ?? 'Not recorded'}`, { supplier: true }),
    recipientTitle: 'Bill to',
    recipient: [
      ...partyLines(invoice.recipient, recipientGstLine(invoice.recipient, exportDoc)),
      ...(invoice.recipient?.contactName ? [{ text: `Attn: ${invoice.recipient.contactName}` }] : []),
    ],
    meta: [
      ['Invoice number', invoice.number ?? 'Number assigned at issue', true],
      ['Invoice date', invoice.invoiceDate ? fmtDate(invoice.invoiceDate) : 'Set at issue'],
      ['Due date', invoice.dueDate ? fmtDate(invoice.dueDate) : 'Set at issue'],
      ['Place of supply', placeOfSupplyText(invoice.placeOfSupply, exportDoc)],
      ['Reverse charge', 'No'],
    ],
    supplyMeta: [
      ['Supply type', invoice.supplyType ?? 'Not recorded'],
      ['Tax', REGIME_TEXT[regime] ?? 'Not determined'],
      ['Project', `${invoice.projectCode} — ${invoice.projectName}`],
      ...(invoice.periodFrom ? [['Billing period', `${fmtDate(invoice.periodFrom)} to ${fmtDate(invoice.periodTo)}`]] : []),
      ['Currency', c],
    ],
    preTable: [],
    columns: columnsFor(regime),
    rows,
    summary,
    totalLabel: 'Invoice total',
    total: total === null ? 'Not computed — GST rate not confirmed' : money(total, c),
    words: total === null ? null : amountInWordsIn(total, c),
    blocks,
    eInvoice,
    signatory: supplier.legalName || supplier.name || null,
    signoff,
    footer: 'This is a computer-generated invoice.',
    info: {
      Title: `${title} ${invoice.number ?? 'draft'}`,
      Subject: `${title} for ${invoice.recipient?.name ?? ''}`.trim(),
      Author: supplier.legalName || supplier.name || '',
    },
    at: issued ? invoice.issued?.at ?? invoice.updatedAt : invoice.updatedAt,
    modifiedAt: invoice.status === 'Cancelled' && invoice.cancelled?.at ? invoice.cancelled.at : null,
  };
}

/** What a credit note prints: its own figures and number, the original invoice's parties. */
export function creditNoteSpec(note, invoice) {
  const c = note.currency;
  const regime = note.taxRegime;
  const exportDoc = regime === 'Export';
  const issued = Boolean(note.number);
  const t = note.totals ?? {};
  const invLines = new Map((invoice?.lines ?? []).map((l) => [l.id, l]));

  let watermark = null;
  let banner = null;
  if (!issued) {
    watermark = note.status === 'Cancelled' ? 'CANCELLED — NOT A CREDIT NOTE' : 'DRAFT — NOT A CREDIT NOTE';
    banner = note.status === 'Cancelled'
      ? { text: `Cancelled before issue${note.cancelReason ? `: ${note.cancelReason}` : ''}. This is not a credit note.` }
      : { text: `${note.status === 'PendingApproval' ? 'Awaiting approval' : note.status} — not issued. The number is assigned when finance issues it.` };
  }

  const rows = (note.lines ?? []).map((l, i) => {
    const src = invLines.get(l.invoiceLineId) ?? {};
    const line = { ...l, taxRate: src.taxRate ?? null, taxBlocked: null };
    return {
      no: { main: String(i + 1) },
      desc: { main: l.description, sub: src.basis ? `Invoice line: ${src.basis}` : '' },
      sac: { main: l.sacCode ?? 'Missing', muted: !l.sacCode },
      taxable: { main: money(l.amount, c) },
      ...taxCells(line, regime, c),
    };
  });

  const summary = [['Taxable value credited', money(t.taxable, c)]];
  if (exportDoc) summary.push(['IGST (zero-rated under LUT)', money(0, c)]);
  else if (regime === 'IntraState') summary.push(['CGST reversed', money(t.cgst, c)], ['SGST reversed', money(t.sgst, c)]);
  else summary.push(['IGST reversed', money(t.igst, c)]);
  if (t.roundOff) summary.push(['Round off', money(t.roundOff, c)]);

  const blocks = [];
  if (exportDoc) {
    const rate = invoice?.exchangeRate ?? {};
    blocks.push({
      title: 'Export',
      lines: [
        { text: `Credit note currency: ${c}${CURRENCY_UNITS[c] ? ` (${CURRENCY_UNITS[c].major})` : ''}` },
        { text: `Exchange rate of the original invoice: ${rate.rate ? `1 ${c} = ${formatExchangeRate(rate.rate)} (${rate.source ?? 'source not recorded'}, ${fmtDate(rate.asOf) || 'date not recorded'})` : 'Not recorded'}` },
        { text: `INR equivalent of the credit: ${t.totalInr === null || t.totalInr === undefined ? 'Not computed' : money(t.totalInr, 'INR')}`, bold: true },
      ],
    });
  }

  const signoff = [];
  if (note.created?.at) signoff.push(`Raised by ${note.created.by} on ${istDateTime(note.created.at)}`);
  if (note.approved?.at) signoff.push(`Approved by ${note.approved.by} on ${istDateTime(note.approved.at)}`);
  if (note.issued?.at) signoff.push(`Issued by ${note.issued.by} on ${istDateTime(note.issued.at)}`);

  const supplier = invoice?.supplier ?? {};
  return {
    title: 'Credit Note',
    runningTitle: `Credit Note ${note.number ?? '(draft)'}`,
    number: note.number,
    watermark,
    banner,
    supplier: partyLines(supplier, `GSTIN: ${supplier.gstin ?? 'Not recorded'}`, { supplier: true }),
    recipientTitle: 'Issued to',
    recipient: partyLines(invoice?.recipient, recipientGstLine(invoice?.recipient, exportDoc)),
    meta: [
      ['Credit note number', note.number ?? 'Number assigned at issue', true],
      ['Credit note date', note.creditNoteDate ? fmtDate(note.creditNoteDate) : 'Set at issue'],
      ['Original invoice', note.invoiceNumber, true],
      ['Original invoice date', fmtDate(note.invoiceDate) || 'Not recorded'],
      ['Place of supply', placeOfSupplyText(invoice?.placeOfSupply, exportDoc)],
      ['Reverse charge', 'No'],
    ],
    supplyMeta: [
      ['Credit type', note.type === 'Full' ? 'Full — cancels the invoice' : 'Partial'],
      ['Tax', REGIME_TEXT[regime] ?? 'Not determined'],
      ['Project', `${note.projectCode}${invoice?.projectName ? ` — ${invoice.projectName}` : ''}`],
      ['Currency', c],
    ],
    preTable: [{ title: 'Reason for the credit', lines: [{ text: note.reason }] }],
    columns: columnsFor(regime, { withQty: false }),
    rows,
    summary,
    totalLabel: 'Credit note total',
    total: money(t.total, c),
    words: amountInWordsIn(t.total, c),
    blocks,
    eInvoice: null,
    signatory: supplier.legalName || supplier.name || null,
    signoff: signoff.length ? signoff : ['Not yet approved or issued.'],
    footer: 'This is a computer-generated credit note.',
    info: {
      Title: `Credit Note ${note.number ?? 'draft'}`,
      Subject: `Credit note against ${note.invoiceNumber} for ${note.clientName ?? ''}`.trim(),
      Author: supplier.legalName || supplier.name || '',
    },
    at: issued ? note.issued?.at ?? note.updatedAt : note.updatedAt,
    modifiedAt: null,
  };
}

/* ------------------------------------------------------------ renderer */

class Renderer {
  constructor(spec) {
    const { regular, bold, logo } = loadAssets();
    const at = spec.at ? new Date(spec.at) : new Date(0);
    this.spec = spec;
    this.logo = logo;
    this.doc = new PDFDocument({
      size: 'A4',
      margins: M,
      bufferPages: true,
      compress: true,
      lang: 'en-IN',
      displayTitle: true,
      info: { ...spec.info, Creator: 'Al Khomasi EMS', Producer: 'PDFKit', CreationDate: at, ModDate: spec.modifiedAt ? new Date(spec.modifiedAt) : at },
    });
    this.doc.registerFont(F.regular, regular);
    this.doc.registerFont(F.bold, bold);
    this.y = M.top;
  }

  style(font = F.regular, size = 8.5, color = C.ink) {
    this.doc.font(font).fontSize(size).fillColor(color);
    return this.doc;
  }

  heightOf(text, width, font = F.regular, size = 8.5) {
    this.style(font, size);
    return this.doc.heightOfString(String(text ?? ''), { width, lineGap: 1 });
  }

  write(text, x, y, width, { font = F.regular, size = 8.5, color = C.ink, align = 'left' } = {}) {
    this.style(font, size, color).text(String(text ?? ''), x, y, { width, align, lineGap: 1 });
    return this.heightOf(text, width, font, size);
  }

  /** A new page with the running header; tables repeat their own header. */
  newPage() {
    this.doc.addPage();
    this.y = M.top;
    this.write(`${this.spec.runningTitle} — continued`, M.left, this.y, W, { font: F.bold, size: 9, color: C.muted });
    this.y += 14;
    this.doc.moveTo(M.left, this.y).lineTo(M.left + W, this.y).lineWidth(0.5).strokeColor(C.rule).stroke();
    this.y += 8;
  }

  ensure(height) {
    if (this.y + height > BOTTOM) this.newPage();
  }

  header() {
    const s = this.spec;
    const top = this.y;
    if (this.logo) this.doc.image(this.logo, M.left, top, { width: 128 });
    this.write(s.title, M.left + W - 260, top - 2, 260, { font: F.bold, size: 18, color: C.accent, align: 'right' });
    this.write(s.number ?? 'Number assigned at issue', M.left + W - 260, top + 22, 260, { font: F.bold, size: 10, align: 'right', color: s.number ? C.ink : C.muted });
    this.y = top + 42;
    this.doc.moveTo(M.left, this.y).lineTo(M.left + W, this.y).lineWidth(1.2).strokeColor(C.accent).stroke();
    this.y += 10;
    if (s.banner) {
      const h = this.heightOf(s.banner.text, W - 16, F.bold, 10) + 12;
      this.doc.rect(M.left, this.y, W, h).lineWidth(1).fillAndStroke('#fef2f2', C.danger);
      this.write(s.banner.text, M.left + 8, this.y + 6, W - 16, { font: F.bold, size: 10, color: C.danger });
      this.y += h + 10;
    }
  }

  linesHeight(lines, width) {
    return lines.reduce((h, l) => h + this.heightOf(l.text, width, l.bold ? F.bold : F.regular, 8.5) + 1, 0);
  }

  drawLines(lines, x, y, width) {
    let yy = y;
    for (const l of lines) {
      yy += this.write(l.text, x, yy, width, { font: l.bold ? F.bold : F.regular, color: l.muted ? C.muted : C.ink }) + 1;
    }
    return yy - y;
  }

  kvHeight(rows, width) {
    const lw = 92;
    return rows.reduce((h, [, v, bold]) => h + Math.max(11, this.heightOf(v, width - lw, bold ? F.bold : F.regular, 8.5)) + 2, 0);
  }

  drawKv(rows, x, y, width) {
    const lw = 92;
    let yy = y;
    for (const [k, v, bold] of rows) {
      this.write(k, x, yy, lw - 4, { color: C.muted });
      const h = this.write(v, x + lw, yy, width - lw, { font: bold ? F.bold : F.regular });
      yy += Math.max(11, h) + 2;
    }
    return yy - y;
  }

  /** Two boxes side by side: a party on the left, key/values on the right. */
  partyRow(leftTitle, leftLines, rightRows) {
    const gap = 12;
    const lw = (W - gap) * 0.52;
    const rw = W - gap - lw;
    const pad = 7;
    const hl = 14 + this.linesHeight(leftLines, lw - 2 * pad);
    const hr = 4 + this.kvHeight(rightRows, rw - 2 * pad);
    const h = Math.max(hl, hr) + 2 * pad;
    this.ensure(h + 10);
    const y = this.y;
    this.doc.rect(M.left, y, lw, h).lineWidth(0.6).strokeColor(C.rule).stroke();
    this.doc.rect(M.left + lw + gap, y, rw, h).lineWidth(0.6).strokeColor(C.rule).stroke();
    this.write(leftTitle.toUpperCase(), M.left + pad, y + pad, lw - 2 * pad, { font: F.bold, size: 7, color: C.accent });
    this.drawLines(leftLines, M.left + pad, y + pad + 12, lw - 2 * pad);
    this.drawKv(rightRows, M.left + lw + gap + pad, y + pad + 2, rw - 2 * pad);
    this.y = y + h + 10;
  }

  tableHeader() {
    const cols = this.spec.columns;
    const h = cols.reduce((m, c) => Math.max(m, this.heightOf(c.label, c.width - 6, F.bold, 7.5)), 0) + 8;
    this.doc.rect(M.left, this.y, W, h).fill(C.fill);
    let x = M.left;
    for (const c of cols) {
      this.write(c.label, x + 3, this.y + 4, c.width - 6, { font: F.bold, size: 7.5, color: C.ink, align: c.align ?? 'left' });
      x += c.width;
    }
    this.y += h;
    this.doc.moveTo(M.left, this.y).lineTo(M.left + W, this.y).lineWidth(0.8).strokeColor(C.ink).stroke();
  }

  rowHeight(row) {
    return this.spec.columns.reduce((m, c) => {
      const cell = row[c.key] ?? { main: '' };
      const w = c.width - 6;
      const h = this.heightOf(cell.main, w, F.regular, 8) + (cell.sub ? this.heightOf(cell.sub, w, F.regular, 7) : 0);
      return Math.max(m, h);
    }, 0) + 7;
  }

  table() {
    const { columns, rows } = this.spec;
    this.ensure(60);
    this.tableHeader();
    if (!rows.length) {
      this.write('No lines', M.left + 3, this.y + 4, W - 6, { color: C.muted });
      this.y += 18;
      return;
    }
    for (const row of rows) {
      const h = this.rowHeight(row);
      if (this.y + h > BOTTOM) {
        this.newPage();
        this.tableHeader();
      }
      let x = M.left;
      for (const c of columns) {
        const cell = row[c.key] ?? { main: '' };
        const w = c.width - 6;
        const mh = this.write(cell.main, x + 3, this.y + 3.5, w, { size: 8, color: cell.muted ? C.muted : C.ink, align: c.align ?? 'left' });
        if (cell.sub) this.write(cell.sub, x + 3, this.y + 3.5 + mh, w, { size: 7, color: C.muted, align: c.align ?? 'left' });
        x += c.width;
      }
      this.y += h;
      this.doc.moveTo(M.left, this.y).lineTo(M.left + W, this.y).lineWidth(0.4).strokeColor(C.rule).stroke();
    }
  }

  totals() {
    const s = this.spec;
    const gap = 14;
    const rw = 236;
    const lw = W - rw - gap;
    const rowsH = s.summary.length * 13 + 26;
    const wordsH = 14 + (s.words ? this.heightOf(s.words, lw - 14, F.bold, 9) : 0);
    this.y += 8;
    this.ensure(Math.max(rowsH, wordsH) + 10);
    const y = this.y;
    const rx = M.left + lw + gap;
    let yy = y;
    for (const [k, v] of s.summary) {
      this.write(k, rx, yy, rw - 110, { color: C.muted });
      this.write(v, rx + rw - 110, yy, 110, { align: 'right' });
      yy += 13;
    }
    this.doc.rect(rx, yy + 1, rw, 22).fill(C.fill);
    this.write(s.totalLabel, rx + 6, yy + 7, rw - 130, { font: F.bold, size: 9.5 });
    this.write(s.total, rx + rw - 130, yy + 6.5, 124, { font: F.bold, size: 10, align: 'right' });
    yy += 24;
    if (s.words) {
      this.doc.rect(M.left, y, lw, wordsH + 10).lineWidth(0.6).strokeColor(C.rule).stroke();
      this.write('AMOUNT IN WORDS', M.left + 7, y + 6, lw - 14, { font: F.bold, size: 7, color: C.accent });
      this.write(s.words, M.left + 7, y + 18, lw - 14, { font: F.bold, size: 9 });
    }
    this.y = Math.max(yy, y + wordsH + 10) + 12;
  }

  block(b) {
    const pad = 7;
    const h = 12 + this.linesHeight(b.lines, W - 2 * pad) + 2 * pad;
    this.ensure(h + 8);
    this.doc.rect(M.left, this.y, W, h).lineWidth(0.6).strokeColor(C.rule).stroke();
    this.write(b.title.toUpperCase(), M.left + pad, this.y + pad, W - 2 * pad, { font: F.bold, size: 7, color: C.accent });
    this.drawLines(b.lines, M.left + pad, this.y + pad + 12, W - 2 * pad);
    this.y += h + 8;
  }

  eInvoice() {
    const e = this.spec.eInvoice;
    if (!e) return;
    const size = 92;
    const pad = 7;
    const lines = [
      { text: `IRN: ${e.irn}`, bold: true },
      { text: `Acknowledgement number: ${e.ackNo ?? 'Not recorded'}` },
      { text: `Acknowledgement date: ${e.ackDate ? istDateTime(e.ackDate) : 'Not recorded'}` },
      ...(e.qr ? [] : [{ text: 'Signed QR code not recorded.', muted: true }]),
    ];
    const textW = W - 2 * pad - (e.qr ? size + 12 : 0);
    const h = Math.max(12 + this.linesHeight(lines, textW), e.qr ? size : 0) + 2 * pad;
    this.ensure(h + 8);
    const y = this.y;
    this.doc.rect(M.left, y, W, h).lineWidth(0.6).strokeColor(C.rule).stroke();
    this.write('E-INVOICE', M.left + pad, y + pad, textW, { font: F.bold, size: 7, color: C.accent });
    this.drawLines(lines, M.left + pad, y + pad + 12, textW);
    if (e.qr) {
      const qr = QRCode.create(e.qr, { errorCorrectionLevel: 'M' }).modules;
      const cell = size / qr.size;
      const x0 = M.left + W - pad - size;
      for (let r = 0; r < qr.size; r += 1) {
        for (let col = 0; col < qr.size; col += 1) {
          if (qr.get(r, col)) this.doc.rect(x0 + col * cell, y + pad + r * cell, cell, cell);
        }
      }
      this.doc.fill(C.ink);
    }
    this.y = y + h + 8;
  }

  signoff() {
    const s = this.spec;
    const h = 20 + s.signoff.length * 11;
    this.ensure(h);
    if (s.signatory) this.write(`For ${s.signatory}`, M.left, this.y, W, { font: F.bold, size: 9, align: 'right' });
    s.signoff.forEach((line, i) => this.write(line, M.left, this.y + 16 + i * 11, W, { size: 7.5, color: C.muted, align: 'right' }));
    this.y += h;
  }

  /** Watermark and footer on every page, once the page count is known. */
  finishPages() {
    const { start, count } = this.doc.bufferedPageRange();
    for (let i = start; i < start + count; i += 1) {
      this.doc.switchToPage(i);
      const margins = this.doc.page.margins;
      this.doc.page.margins = { ...margins, bottom: 0 };
      if (this.spec.watermark) {
        const cx = PAGE.width / 2;
        const cy = PAGE.height / 2;
        this.doc.save();
        this.doc.rotate(-45, { origin: [cx, cy] });
        this.doc.fillOpacity(0.12);
        this.style(F.bold, 40, C.danger).text(this.spec.watermark, cx - 380, cy - 24, { width: 760, align: 'center', lineBreak: false });
        this.doc.restore();
      }
      const fy = PAGE.height - M.bottom + 18;
      this.doc.moveTo(M.left, fy - 6).lineTo(M.left + W, fy - 6).lineWidth(0.4).strokeColor(C.rule).stroke();
      this.write(this.spec.footer, M.left, fy, W - 90, { size: 7.5, color: C.muted });
      this.write(`Page ${i - start + 1} of ${count}`, M.left + W - 90, fy, 90, { size: 7.5, color: C.muted, align: 'right' });
      this.doc.page.margins = margins;
    }
  }

  render() {
    const s = this.spec;
    this.header();
    this.partyRow('Supplier', s.supplier, s.meta);
    this.partyRow(s.recipientTitle, s.recipient, s.supplyMeta);
    for (const b of s.preTable) this.block(b);
    this.table();
    this.totals();
    for (const b of s.blocks) this.block(b);
    this.eInvoice();
    this.signoff();
    this.finishPages();
    return new Promise((resolve, reject) => {
      const chunks = [];
      this.doc.on('data', (c) => chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
      this.doc.end();
    });
  }
}

export function renderInvoicePdf(invoice, options = {}) {
  return new Renderer(invoiceSpec(invoice, options)).render();
}

export function renderCreditNotePdf(note, invoice) {
  return new Renderer(creditNoteSpec(note, invoice)).render();
}

export default { renderInvoicePdf, renderCreditNotePdf, invoicePdfFileName, creditNotePdfFileName, invoiceSpec, creditNoteSpec, istDateTime };
