/**
 * Invoice and credit note PDFs: content read back out of the generated file
 * (pdfjs), the bundled font's rupee glyph, byte-for-byte reproducibility of
 * issued documents, rendering from the snapshot only, the draft watermark,
 * page breaks with a repeated table header, permissions, audit rows and the
 * emailed attachment — against the real app on the in-memory store.
 *
 *   NODE_ENV=test node tests/verify-invoice-pdf.mjs
 *
 * Set PDF_SAMPLE_DIR to also write one sample of each document there.
 */
import fs from 'fs';
import path from 'path';
import * as fontkit from 'fontkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { AuditLog, Project, Invoice, SystemSettings, Client } = await import('../src/models/index.js');
const engine = await import('../src/engines/invoice.engine.js');
const { amountInWordsIn } = await import('../src/utils/amountInWords.js');
const { formatInvoiceAmount } = await import('../src/utils/invoiceCurrency.js');
const { gstinCheckDigit } = await import('../src/config/billing.reference.js');
const { SAC_DESCRIPTIONS } = await import('../src/config/gst.india.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { FONT_FILES, istDateTime } = await import('../src/modules/invoices/invoice.pdf.js');
const dates = await import('../src/utils/dates.js');
const gstScript = await import('../scripts/gst-sign-off.mjs');
const mail = await import('../src/services/mail.service.js');
const { env } = await import('../src/config/env.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const show = (v) => JSON.stringify(v)?.slice(0, 600);
const SAMPLE_DIR = process.env.PDF_SAMPLE_DIR || null;
const sample = (name, buf) => { if (SAMPLE_DIR) { fs.mkdirSync(SAMPLE_DIR, { recursive: true }); fs.writeFileSync(path.join(SAMPLE_DIR, name), buf); } };

/** Text of every page, whitespace collapsed, as pdfjs reads it back through the embedded font's ToUnicode map. */
async function pdfText(buf) {
  const pdf = await getDocument({ data: new Uint8Array(buf), disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => it.str).join(' ').replace(/\s+/g, ' '));
  }
  const fonts = [...buf.toString('latin1').matchAll(/\/BaseFont \/([A-Z]{6}\+[^\s/>]+)/g)].map((m) => m[1]);
  const { info } = await pdf.getMetadata();
  return { pages, all: pages.join(' \n '), count: pdf.numPages, fonts, info };
}

/* ================================================================ */
section('Bundled font');
const regular = fontkit.openSync(FONT_FILES.regular);
const bold = fontkit.openSync(FONT_FILES.bold);
const rupeeGlyph = (font) => font.layout('₹').glyphs[0];
record('The regular and bold fonts carry a real rupee glyph (U+20B9), not .notdef', [regular, bold].every((f) => f.hasGlyphForCodePoint(0x20b9) && rupeeGlyph(f).id !== 0 && rupeeGlyph(f).advanceWidth > 0),
  `${rupeeGlyph(regular).id} ${rupeeGlyph(bold).id}`);
record('…and the Latin, dash and multiplication signs the documents print', [...'AZaz09—×@%/₹'].every((ch) => regular.hasGlyphForCodePoint(ch.codePointAt(0)) && bold.hasGlyphForCodePoint(ch.codePointAt(0))));

/* ================================================================ */
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

async function call(method, urlPath, token, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsedBody = null;
  try { parsedBody = text ? JSON.parse(text) : null; } catch { parsedBody = text; }
  return { status: res.status, body: parsedBody };
}
async function download(urlPath, token) {
  const res = await fetch(`${BASE}${urlPath}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), cache: res.headers.get('cache-control'), buf };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;

const SUPER = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const PAY = await login('rachel.green@company.com');
const EMP = await login('david.kim@company.com');
const GUEST = await login('alex.rivera@guest.com');
const PM = await login('priya.nair@company.com');

const today = dates.todayKey();
const ddmmyyyy = (k) => k.split('-').reverse().join('/');
const fy = engine.financialYearOf(today);
const fyShort = `${fy.slice(2, 4)}-${fy.slice(5)}`;
const P1 = await Project.findOne({ name: 'Narmada ERP Rollout' }).lean();
const P2 = await Project.findOne({ name: 'Sahyadri Fleet Tracking Platform' }).lean();
const P3 = await Project.findOne({ name: 'Brightwater Data Pipeline Support' }).lean();
const P5 = await Project.findOne({ name: 'Narmada HR Portal Phase 1' }).lean();

const seeded = (await call('GET', '/invoices?limit=200', PAY)).body.data;
const seededTm = seeded.find((i) => i.projectId === String(P1._id));
const seededMs = seeded.find((i) => i.projectId === String(P2._id));
const seededRet = seeded.find((i) => i.projectId === String(P3._id));

/* ================================================================ */
section('A draft before GST sign-off');
let d = await download(`/invoices/${seededTm.id}/pdf`, PM);
let txt = await pdfText(d.buf);
record('A draft downloads as application/pdf, no-store, named Draft-<project>-<id>.pdf', d.status === 200 && d.type === 'application/pdf' && d.cache === 'no-store'
  && d.disposition === `attachment; filename="Draft-${seededTm.projectCode}-${seededTm.id}.pdf"` && d.buf.subarray(0, 5).toString() === '%PDF-', `${d.status} ${d.type} ${d.disposition}`);
record('…carries the diagonal watermark and no number', txt.all.includes('DRAFT — NOT A TAX INVOICE') && txt.all.includes('Number assigned at issue') && !/AK\/\d\d-\d\d\/\d{4}/.test(txt.all), txt.all.slice(0, 300));
record('…and prints unconfirmed tax as missing, never a guessed figure', txt.all.includes('Rate not confirmed') && txt.all.includes('Not computed — GST rate not confirmed') && txt.all.includes('Bank details are printed when the invoice is issued'));

/* ================================================================ */
section('Finance configures GST, GSTIN, bank and LUT; three invoices are issued');
await gstScript.signOff({ rates: Object.fromEntries(Object.keys(SAC_DESCRIPTIONS).map((s) => [s, 18])), source: 'Test sign-off for the PDF suite', by: 'Test Finance' });
const settingsDoc = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
const orgGstin = `23AAKCA4321B1Z${gstinCheckDigit('23AAKCA4321B1Z')}`;
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { organization: { ...settingsDoc.organization, gstin: orgGstin } } });
await invalidateSettingsCache();
const invoicingBody = {
  ...settingsDoc.invoicing, bankAccountName: 'AL KHOMASI SOFTWARE PRIVATE LIMITED', bankName: 'Test Bank', bankAccountNumber: '123456789012',
  bankIfsc: 'TEST0001234', bankBranch: 'Gwalior', bankSwift: 'TESTINBB', lutArn: 'AD230326000123X', lutValidFrom: dates.shiftDateKey(today, -30), lutValidTo: dates.shiftDateKey(today, 330),
};
delete invoicingBody._id;
let r = await call('PUT', '/settings/invoicing', SUPER, invoicingBody);
record('Bank, SWIFT and LUT saved', r.status === 200, `${r.status} ${show(r.body)}`);

await call('POST', `/invoices/${seededTm.id}/submit`, PM, {});
await call('POST', `/invoices/${seededTm.id}/approve`, PAY, {});
r = await call('POST', `/invoices/${seededTm.id}/issue`, PAY, {});
const intra = r.body?.data;
await call('POST', `/invoices/${seededMs.id}/submit`, PM, {});
await call('POST', `/invoices/${seededMs.id}/approve`, PAY, {});
r = await call('POST', `/invoices/${seededMs.id}/issue`, PAY, {});
const inter = r.body?.data;
await call('POST', `/invoices/${seededRet.id}/submit`, PAY, {});
await call('POST', `/invoices/${seededRet.id}/approve`, SUPER, {});
await call('PUT', `/invoices/${seededRet.id}/exchange-rate`, SUPER, { rate: 83.2575, source: 'RBI reference rate', asOf: today });
r = await call('POST', `/invoices/${seededRet.id}/issue`, SUPER, {});
const exp = r.body?.data;
record('Intra-state, inter-state and export invoices issued', intra?.taxRegime === 'IntraState' && inter?.taxRegime === 'InterState' && exp?.kind === 'ExportInvoice', show([intra?.number, inter?.number, exp?.number]));

/* ================================================================ */
section('Intra-state tax invoice');
d = await download(`/invoices/${intra.id}/pdf`, PM);
const intraPdf = d.buf;
txt = await pdfText(intraPdf);
sample('tax-invoice-intra-state-issued.pdf', intraPdf);
const money = (v) => formatInvoiceAmount(v, 'INR');
record(`File name ${intra.number.replace(/\//g, '-')}.pdf, attachment, no-store`, d.status === 200 && d.type === 'application/pdf' && d.cache === 'no-store'
  && d.disposition === `attachment; filename="AK-${fyShort}-0001.pdf"`, `${d.disposition}`);
record('Title, number, dates DD/MM/YYYY and reverse charge', txt.all.includes('Tax Invoice') && txt.all.includes(intra.number)
  && txt.all.includes(`Invoice date ${ddmmyyyy(intra.invoiceDate)}`) && txt.all.includes(`Due date ${ddmmyyyy(intra.dueDate)}`) && txt.all.includes('Reverse charge No'), txt.all.slice(0, 600));
record('Supplier and recipient GSTINs, PAN and place of supply (state + code)', txt.all.includes(`GSTIN: ${orgGstin}`) && txt.all.includes(`GSTIN: ${intra.recipient.gstin}`)
  && (!intra.supplier.pan || txt.all.includes(`PAN: ${intra.supplier.pan}`)) && txt.all.includes(`Place of supply ${intra.placeOfSupply.stateName} (${intra.placeOfSupply.stateCode})`));
record('CGST and SGST columns, no IGST', txt.pages[0].includes('CGST') && txt.pages[0].includes('SGST') && !txt.all.includes('IGST') && txt.all.includes('@ 9%'));
record('Every line with its SAC, basis and taxable value', intra.lines.every((l) => txt.all.includes(l.basis) && txt.all.includes(money(l.amount))) && txt.all.includes('998314'));
record(`Totals in rupees with Indian grouping (${money(intra.totals.total)})`, txt.all.includes(`Invoice total ${money(intra.totals.total)}`) && txt.all.includes(`CGST ${money(intra.totals.cgst)}`)
  && /₹\d{1,2},\d{2},\d{3}\.\d{2}/.test(txt.all), money(intra.totals.total));
record('Round-off line when the total was rounded', !intra.totals.roundOff || txt.all.includes(`Round off ${money(intra.totals.roundOff)}`), String(intra.totals.roundOff));
record('The ₹ sign is in the text and no $ anywhere on an INR invoice', txt.all.includes('₹') && !txt.all.includes('$'));
record('Amount in words', txt.all.includes(amountInWordsIn(intra.totals.total, 'INR')), amountInWordsIn(intra.totals.total, 'INR'));
record('Bank details for remittance and payment terms', txt.all.includes('IFSC: TEST0001234') && txt.all.includes('Account number: 123456789012') && txt.all.includes(`due by ${ddmmyyyy(intra.dueDate)}`));
record('Issued: no watermark, no draft text; footer and page X of Y', !txt.all.includes('DRAFT') && !txt.all.includes('Number assigned at issue')
  && txt.all.includes('This is a computer-generated invoice.') && txt.all.includes(`Page 1 of ${txt.count}`));
record('Approval and issue recorded in IST', txt.all.includes(`Issued by Rachel Green on ${istDateTime((await Invoice.findById(intra.id).lean()).issued.at)}`));
record('No e-invoice block without an IRN', !txt.all.includes('E-INVOICE') && !txt.all.includes('IRN'));
record('The bundled font is embedded as a subset', txt.fonts.some((f) => /DejaVuSansCondensed$/.test(f)) && txt.fonts.some((f) => /DejaVuSansCondensed-Bold$/.test(f)), show(txt.fonts));
record('The logo is embedded', /\/Subtype \/Image/.test(intraPdf.toString('latin1')));

section('Reproducible and rendered from the snapshot');
d = await download(`/invoices/${intra.id}/pdf`, PAY);
record('Downloading the issued invoice again gives the same bytes', d.buf.equals(intraPdf), `${d.buf.length} vs ${intraPdf.length}`);
const pdfDate = (at) => `D:${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
const issuedAt = (await Invoice.findById(intra.id).lean()).issued.at;
record('PDF creation and modification dates are the issue timestamp', (await pdfText(intraPdf)).info.CreationDate === pdfDate(issuedAt)
  && (await pdfText(intraPdf)).info.ModDate === pdfDate(issuedAt), show((await pdfText(intraPdf)).info));
const client = await Client.findById(P1.client).lean();
await Client.updateOne({ _id: client._id }, { $set: { 'billingAddress.line1': 'MOVED — 99 New Street', legalName: 'Renamed Client Pvt Ltd' } });
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { 'organization.address': 'MOVED — New Office', 'organization.legalName': 'Renamed Supplier Pvt Ltd' } });
await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, bankAccountNumber: '999999999999', bankIfsc: 'TEST0009999' });
await invalidateSettingsCache();
d = await download(`/invoices/${intra.id}/pdf`, PAY);
txt = await pdfText(d.buf);
record('After the client, organisation and bank change, the PDF is byte-identical (snapshot only)', d.buf.equals(intraPdf) && !txt.all.includes('MOVED') && !txt.all.includes('Renamed') && txt.all.includes('123456789012'));
await Client.updateOne({ _id: client._id }, { $set: { billingAddress: client.billingAddress, legalName: client.legalName } });
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { organization: { ...settingsDoc.organization, gstin: orgGstin } } });
await call('PUT', '/settings/invoicing', SUPER, invoicingBody);
await invalidateSettingsCache();

/* ================================================================ */
section('Inter-state tax invoice');
d = await download(`/invoices/${inter.id}/pdf`, PAY);
txt = await pdfText(d.buf);
record('IGST column, no CGST/SGST; place of supply Maharashtra (27)', txt.pages[0].includes('IGST') && !txt.all.includes('CGST') && !txt.all.includes('SGST')
  && txt.all.includes('Place of supply Maharashtra (27)') && txt.all.includes(`IGST ${money(inter.totals.igst)}`) && txt.all.includes('@ 18%'));
record('Total and words', txt.all.includes(`Invoice total ${money(inter.totals.total)}`) && txt.all.includes(amountInWordsIn(inter.totals.total, 'INR')) && !txt.all.includes('$'));

/* ================================================================ */
section('Export invoice (USD) under LUT');
d = await download(`/invoices/${exp.id}/pdf`, PAY);
txt = await pdfText(d.buf);
sample('export-invoice-usd-issued.pdf', d.buf);
record('Titled Export Invoice, amounts in USD, never as rupees', txt.all.includes('Export Invoice') && txt.all.includes('USD 8,500.00') && txt.all.includes(`Invoice total USD 8,500.00`) && !txt.all.includes('₹8,500'));
record('LUT declaration, ARN and validity', txt.all.includes('Supply meant for export under Letter of Undertaking without payment of integrated tax (IGST).')
  && txt.all.includes(`LUT ARN: AD230326000123X (valid ${ddmmyyyy(invoicingBody.lutValidFrom)} to ${ddmmyyyy(invoicingBody.lutValidTo)})`));
record('Exchange rate with source and date, INR equivalent with Indian grouping', txt.all.includes(`1 USD = ₹83.2575 (RBI reference rate, ${ddmmyyyy(today)})`) && txt.all.includes('INR equivalent of the invoice value: ₹7,07,688.75'));
record('The rate prints exactly as recorded, never rounded to paise (₹83.26 would not reproduce the INR figure)', !txt.all.includes('₹83.26'));
record('Amount in words in US dollars; SWIFT for remittance; zero-rated IGST', txt.all.includes('US Dollars Eight Thousand Five Hundred Only') && txt.all.includes('SWIFT/BIC: TESTINBB')
  && txt.all.includes('Zero-rated') && txt.all.includes('GSTIN: Not applicable (export)') && txt.all.includes('Outside India'));

/* ================================================================ */
section('A 60-line invoice');
const manualLines = Array.from({ length: 50 }, (_, i) => ({ description: `Support hour ${i + 1} — portal maintenance and user queries`, sacCode: '998314', quantity: 1, unit: 'hour', rate: 2000, reason: 'Support outside the fixed-price scope, agreed by email' }));
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P5._id), source: 'Manual', manualLines });
const long = r.body?.data;
for (let i = 51; i <= 60; i += 1) {
  await call('POST', `/invoices/${long.id}/lines`, PAY, { description: `Support hour ${i} — portal maintenance and user queries`, sacCode: '998314', quantity: 1, unit: 'hour', rate: 2000, reason: 'Further support agreed by email' });
}
const longDraft = (await call('GET', `/invoices/${long.id}`, PAY)).body.data;
record('Drafted with 60 lines', r.status === 201 && longDraft.lines.length === 60 && longDraft.totals.total === 141600, `${r.status} ${longDraft?.lines?.length} ${longDraft?.totals?.total}`);
d = await download(`/invoices/${long.id}/pdf`, PAY);
txt = await pdfText(d.buf);
sample('tax-invoice-draft.pdf', d.buf);
record('The draft spans pages, watermark on every page', txt.count > 1 && txt.pages.every((p) => p.includes('DRAFT — NOT A TAX INVOICE')), `${txt.count} pages`);
await call('POST', `/invoices/${long.id}/submit`, PAY, {});
await call('POST', `/invoices/${long.id}/approve`, SUPER, {});
r = await call('POST', `/invoices/${long.id}/issue`, SUPER, {});
d = await download(`/invoices/${long.id}/pdf`, PAY);
txt = await pdfText(d.buf);
const tablePages = txt.pages.filter((p) => /Support hour \d+ /.test(p));
record('Issued: more than one page, numbered "Page X of Y"', r.status === 200 && txt.count > 1 && txt.pages.every((p, i) => p.includes(`Page ${i + 1} of ${txt.count}`)), `${r.status} ${txt.count}`);
record('The table header repeats on every page the lines run onto, under a continued heading', tablePages.length > 1
  && tablePages.every((p) => p.includes('S.No') && p.includes('Description of service') && p.includes('Taxable value')) && txt.pages.slice(1).every((p) => p.includes('— continued')), `${tablePages.length}`);
record('All 60 lines are printed once each', Array.from({ length: 60 }, (_, i) => i + 1).every((n) => (txt.all.match(new RegExp(`Support hour ${n} —`, 'g')) ?? []).length === 1));
record('Total ₹1,41,600.00 with Indian grouping, words, no watermark', txt.all.includes('Invoice total ₹1,41,600.00') && txt.all.includes('Rupees One Lakh Forty One Thousand Six Hundred Only') && !txt.all.includes('DRAFT'));

/* ================================================================ */
section('Credit notes');
const msLine = inter.lines[0];
r = await call('POST', `/invoices/${inter.id}/credit-notes`, PAY, { type: 'Partial', reason: 'Discovery workshop shortened by agreement', credits: [{ lineId: msLine.id, amount: 10000 }] });
const pcn = r.body?.data;
d = await download(`/credit-notes/${pcn.id}/pdf`, PAY);
txt = await pdfText(d.buf);
record('A credit note awaiting approval carries the draft watermark and no number', d.status === 200 && txt.all.includes('DRAFT — NOT A CREDIT NOTE') && txt.all.includes('Number assigned at issue')
  && d.disposition === `attachment; filename="Draft-CN-AK-${fyShort}-0002-${pcn.id}.pdf"`, `${d.status} ${d.disposition}`);
await call('POST', `/credit-notes/${pcn.id}/approve`, SUPER, {});
r = await call('POST', `/credit-notes/${pcn.id}/issue`, SUPER, {});
const cnNumber = r.body?.data?.number;
d = await download(`/credit-notes/${pcn.id}/pdf`, PM);
txt = await pdfText(d.buf);
sample('credit-note-issued.pdf', d.buf);
record(`Issued credit note ${cnNumber}: own number, file name, no watermark`, d.status === 200 && txt.all.includes('Credit Note') && txt.all.includes(cnNumber)
  && d.disposition === `attachment; filename="${cnNumber.replace(/\//g, '-')}.pdf"` && !txt.all.includes('DRAFT'), `${d.disposition}`);
record('References the original invoice number and date, and the reason', txt.all.includes(`Original invoice ${inter.number}`) && txt.all.includes(`Original invoice date ${ddmmyyyy(inter.invoiceDate)}`)
  && txt.all.includes('Discovery workshop shortened by agreement') && txt.all.includes(`Credit note date ${ddmmyyyy(today)}`));
record('Reversed line and IGST, total and words', txt.all.includes('₹10,000.00') && txt.all.includes('IGST reversed ₹1,800.00') && txt.all.includes('Credit note total ₹11,800.00')
  && txt.all.includes('Rupees Eleven Thousand Eight Hundred Only') && txt.all.includes(`GSTIN: ${orgGstin}`) && txt.all.includes('This is a computer-generated credit note.'));
const again = await download(`/credit-notes/${pcn.id}/pdf`, PAY);
record('An issued credit note downloads byte-identical again', again.buf.equals(d.buf));

r = await call('POST', `/invoices/${intra.id}/credit-notes`, PAY, { type: 'Full', reason: 'Hours billed against the wrong purchase order' });
await call('POST', `/credit-notes/${r.body.data.id}/approve`, SUPER, {});
r = await call('POST', `/credit-notes/${r.body.data.id}/issue`, SUPER, {});
const fullNumber = r.body?.data?.number;
d = await download(`/invoices/${intra.id}/pdf`, PAY);
txt = await pdfText(d.buf);
record(`A fully credited invoice shows "CANCELLED — see credit note ${fullNumber}"`, txt.all.includes(`CANCELLED — see credit note ${fullNumber}`) && txt.all.includes(intra.number) && !txt.all.includes('DRAFT'), txt.all.slice(0, 400));

/* ================================================================ */
section('Permissions');
for (const [who, token] of [['Employee', EMP], ['Guest', GUEST]]) {
  d = await download(`/invoices/${exp.id}/pdf`, token);
  record(`${who} cannot download an invoice PDF`, d.status === 403, `${d.status}`);
  d = await download(`/credit-notes/${pcn.id}/pdf`, token);
  record(`${who} cannot download a credit note PDF`, d.status === 403, `${d.status}`);
}
d = await download(`/invoices/${exp.id}/pdf`, PM);
record('A PM cannot download another project\'s invoice', d.status === 403 || d.status === 404, `${d.status}`);
d = await download(`/invoices/${exp.id}/pdf`, null);
record('No session: 401', d.status === 401, `${d.status}`);
d = await download(`/invoices/${exp.id}/pdf`, HR);
record('HR Admin (invoices.view) can', d.status === 200 && d.type === 'application/pdf');
d = await download('/invoices/000000000000000000000000/pdf', PAY);
record('An unknown invoice is a 404', d.status === 404, `${d.status}`);

/* ================================================================ */
section('Email attaches the PDF');
r = await call('POST', `/invoices/${inter.id}/email`, PAY, {});
record('Mail unconfigured is still a 503', r.status === 503 && r.body?.code === 'MAIL_NOT_CONFIGURED', `${r.status}`);
const sent = [];
mail.setMailTransport({ async send(message) { sent.push(message); return { messageId: 'fake-pdf-1' }; } });
env.mail.from = 'billing@alkhomasi.example';
env.mail.host = 'smtp.example.test';
r = await call('POST', `/invoices/${inter.id}/email`, PAY, {});
const attachment = sent[0]?.attachments?.[0];
const interPdf = (await download(`/invoices/${inter.id}/pdf`, PAY)).buf;
record('The email carries the invoice PDF as its attachment, the HTML as its body', r.status === 200 && attachment?.contentType === 'application/pdf'
  && attachment.filename === `${inter.number.replace(/\//g, '-')}.pdf` && attachment.content.equals(interPdf)
  && sent[0].raw.includes('Content-Type: application/pdf') && sent[0].html.includes('Tax Invoice'), show({ status: r.status, filename: attachment?.filename }));
env.mail.from = '';
env.mail.host = '';
mail.setMailTransport(null);

/* ================================================================ */
section('Audit');
const row = await AuditLog.findOne({ action: 'invoice.pdf_download', entityId: intra.id, actorName: 'Priya Nair', description: new RegExp(`AK-${fyShort}-0001\\.pdf`) }).lean();
record('Every invoice PDF download is audited with the actor and file name', row?.module === 'Invoicing' && row.page === '/billing/invoices' && row.description.includes(`AK-${fyShort}-0001.pdf`), show(row));
record('…once per download', (await AuditLog.countDocuments({ action: 'invoice.pdf_download', entityId: intra.id })) === 5);
record('Credit note PDF downloads are audited', await AuditLog.exists({ action: 'credit_note.pdf_download', entityId: pcn.id, actorName: 'Priya Nair' }));
record('Refused downloads write no download row', !(await AuditLog.exists({ action: 'invoice.pdf_download', actorName: { $in: ['David Kim', 'Alex Rivera'] } })));

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
