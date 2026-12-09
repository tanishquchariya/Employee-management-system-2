/**
 * Invoice arithmetic. Pure: no database, no settings, no clock.
 *
 * Money is computed in integer minor units (paise, cents) so float noise never
 * reaches a figure:
 *
 *   line amount   = quantity × rate, rounded to the minor unit, per line
 *   tax per line  = taxable × rate%, rounded per head per line; intra-state
 *                   splits the rate in two halves (CGST and SGST each computed
 *                   on half the rate, so they are always equal); inter-state
 *                   is IGST at the full rate; export under LUT is zero-rated
 *   invoice total = Σ taxable + Σ tax heads (sums of the rounded line figures)
 *   round-off     = INR invoices only: the total is rounded to the nearest
 *                   rupee and the difference (±0.50 at most) is a separate
 *                   "Round off" figure; foreign-currency invoices keep cents
 *
 * A line whose GST rate is not known has null tax; the invoice then has a
 * taxable value but no tax or total (`taxComplete: false`), never a guess.
 */
import { currencyDecimals } from '../utils/invoiceCurrency.js';

export const TAX_REGIMES = ['IntraState', 'InterState', 'Export'];

const factorOf = (decimals) => 10 ** decimals;

/** A decimal amount to whole minor units; trims float noise (1.005 → 101 paise). */
export function toMinor(value, decimals = 2) {
  return Math.round(Number((Number(value) * factorOf(decimals)).toPrecision(15)));
}

export const fromMinor = (minor, decimals = 2) => minor / factorOf(decimals);

/** Quantity × rate, rounded to the currency's minor unit. */
export function lineAmount(quantity, rate, currency = 'INR') {
  const decimals = currencyDecimals(currency) ?? 2;
  return fromMinor(toMinor(Number(quantity) * Number(rate), decimals), decimals);
}

/** Tax on one taxable amount (in minor units) at a percent, rounded half away from zero. */
function taxMinor(taxableMinor, percent) {
  const raw = Number(((taxableMinor * percent) / 100).toPrecision(15));
  return Math.sign(raw) * Math.round(Math.abs(raw));
}

/**
 * The regime for a supply: export, or intra/inter-state by comparing the
 * supplier's GST state code with the place of supply.
 */
export function taxRegimeFor({ clientType, supplierStateCode, placeOfSupplyStateCode }) {
  if (clientType === 'Export') return 'Export';
  if (!supplierStateCode || !placeOfSupplyStateCode) return null;
  return supplierStateCode === placeOfSupplyStateCode ? 'IntraState' : 'InterState';
}

/**
 * Taxes and totals for a set of lines.
 *
 * @param {object} args
 * @param {Array<{amount:number, sacCode:string}>} args.lines  amounts already rounded
 * @param {'IntraState'|'InterState'|'Export'|null} args.regime
 * @param {(sac:string)=>number|null} args.rateFor  total GST percent for a SAC, null if unknown
 * @param {string} args.currency
 */
export function computeInvoice({ lines, regime, rateFor, currency = 'INR' }) {
  const decimals = currencyDecimals(currency) ?? 2;
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let complete = regime !== null;
  const out = lines.map((line) => {
    const amountMinor = toMinor(line.amount, decimals);
    taxable += amountMinor;
    if (regime === 'Export') {
      return { ...line, taxRate: 0, cgst: 0, sgst: 0, igst: 0, taxBlocked: null };
    }
    const rate = regime ? rateFor(line.sacCode) : null;
    if (!Number.isFinite(rate)) {
      complete = false;
      return {
        ...line, taxRate: null, cgst: null, sgst: null, igst: null,
        taxBlocked: regime ? `GST rate for SAC ${line.sacCode || '(none)'} is not confirmed.` : 'Place of supply is not known.',
      };
    }
    if (regime === 'IntraState') {
      const half = taxMinor(amountMinor, rate / 2);
      cgst += half;
      sgst += half;
      return { ...line, taxRate: rate, cgst: fromMinor(half, decimals), sgst: fromMinor(half, decimals), igst: 0, taxBlocked: null };
    }
    const full = taxMinor(amountMinor, rate);
    igst += full;
    return { ...line, taxRate: rate, cgst: 0, sgst: 0, igst: fromMinor(full, decimals), taxBlocked: null };
  });

  if (!complete) {
    return {
      lines: out,
      taxComplete: false,
      totals: { taxable: fromMinor(taxable, decimals), cgst: null, sgst: null, igst: null, totalTax: null, roundOff: null, total: null },
    };
  }
  const exact = taxable + cgst + sgst + igst;
  const roundOff = currency === 'INR' ? roundToWholeMinor(exact, decimals) - exact : 0;
  return {
    lines: out,
    taxComplete: true,
    totals: {
      taxable: fromMinor(taxable, decimals),
      cgst: fromMinor(cgst, decimals),
      sgst: fromMinor(sgst, decimals),
      igst: fromMinor(igst, decimals),
      totalTax: fromMinor(cgst + sgst + igst, decimals),
      roundOff: fromMinor(roundOff, decimals),
      total: fromMinor(exact + roundOff, decimals),
    },
  };
}

/** Nearest whole major unit, half away from zero, in minor units. */
function roundToWholeMinor(minor, decimals) {
  const f = factorOf(decimals);
  return Math.sign(minor) * Math.round(Math.abs(minor) / f) * f;
}

/** Foreign total to INR at a recorded rate, rounded to paise. */
export function toInr(amount, exchangeRate) {
  if (!Number.isFinite(Number(amount)) || !Number.isFinite(Number(exchangeRate)) || amount === null || exchangeRate === null) return null;
  return fromMinor(toMinor(Number(amount) * Number(exchangeRate), 2), 2);
}

/**
 * A credit note against an issued invoice.
 *
 * Full: every line's remaining taxable value and tax, and the remaining
 * round-off, so the invoice and its credit notes net to zero exactly.
 * Partial: the chosen taxable amounts per line, with each tax head reversed
 * in proportion (line head × credited / line taxable, rounded to the minor
 * unit), and an INR total rounded to the rupee.
 *
 * @param {object} args
 * @param {Array} args.invoiceLines  issued lines with `credited` { taxable, cgst, sgst, igst }
 * @param {object} args.invoiceTotals
 * @param {number} args.creditedRoundOff  round-off already reversed by earlier credit notes
 * @param {'Full'|'Partial'} args.type
 * @param {Array<{lineId:string, amount:number}>} [args.credits]  for Partial
 * @returns {{ lines: Array, totals: object, problems: string[] }}
 */
export function computeCreditNote({ invoiceLines, invoiceTotals, creditedRoundOff = 0, type, credits = [], currency = 'INR' }) {
  const decimals = currencyDecimals(currency) ?? 2;
  const m = (v) => toMinor(v ?? 0, decimals);
  const problems = [];
  const lines = [];
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  const remaining = (l) => ({
    taxable: m(l.amount) - m(l.credited?.taxable),
    cgst: m(l.cgst) - m(l.credited?.cgst),
    sgst: m(l.sgst) - m(l.credited?.sgst),
    igst: m(l.igst) - m(l.credited?.igst),
  });

  if (type === 'Full') {
    for (const l of invoiceLines) {
      const r = remaining(l);
      if (r.taxable <= 0 && r.cgst <= 0 && r.sgst <= 0 && r.igst <= 0) continue;
      lines.push({ invoiceLineId: l.id, description: l.description, sacCode: l.sacCode, amount: fromMinor(r.taxable, decimals),
        cgst: fromMinor(r.cgst, decimals), sgst: fromMinor(r.sgst, decimals), igst: fromMinor(r.igst, decimals) });
      taxable += r.taxable; cgst += r.cgst; sgst += r.sgst; igst += r.igst;
    }
    if (!lines.length) problems.push('Nothing remains to credit on this invoice.');
    const roundOff = m(invoiceTotals.roundOff) - m(creditedRoundOff);
    return finish(roundOff);
  }

  const seen = new Set();
  for (const c of credits) {
    const l = invoiceLines.find((x) => x.id === c.lineId);
    if (!l) { problems.push(`Line ${c.lineId} is not on this invoice.`); continue; }
    if (seen.has(c.lineId)) { problems.push(`"${l.description}" is credited twice.`); continue; }
    seen.add(c.lineId);
    const r = remaining(l);
    const want = m(c.amount);
    if (want <= 0) { problems.push(`The credit on "${l.description}" must be greater than zero.`); continue; }
    if (want > r.taxable) {
      problems.push(`"${l.description}" has ${fromMinor(r.taxable, decimals)} left to credit; ${fromMinor(want, decimals)} was asked.`);
      continue;
    }
    const lineTaxable = m(l.amount);
    // The last credit on a line takes exactly what tax remains, so rounding never leaves a residue.
    const share = (head) => (want === r.taxable ? r[head] : Math.round((m(l[head]) * want) / lineTaxable));
    const line = { invoiceLineId: l.id, description: l.description, sacCode: l.sacCode, amount: fromMinor(want, decimals),
      cgst: fromMinor(share('cgst'), decimals), sgst: fromMinor(share('sgst'), decimals), igst: fromMinor(share('igst'), decimals) };
    lines.push(line);
    taxable += want; cgst += m(line.cgst); sgst += m(line.sgst); igst += m(line.igst);
  }
  if (!lines.length && !problems.length) problems.push('Choose at least one line and amount to credit.');
  const exact = taxable + cgst + sgst + igst;
  return finish(currency === 'INR' ? roundToWholeMinor(exact, decimals) - exact : 0);

  function finish(roundOff) {
    return {
      lines,
      problems,
      totals: {
        taxable: fromMinor(taxable, decimals),
        cgst: fromMinor(cgst, decimals),
        sgst: fromMinor(sgst, decimals),
        igst: fromMinor(igst, decimals),
        totalTax: fromMinor(cgst + sgst + igst, decimals),
        roundOff: fromMinor(roundOff, decimals),
        total: fromMinor(taxable + cgst + sgst + igst + roundOff, decimals),
      },
    };
  }
}

/* ---------------------------------------------------------- numbering */

/** The Indian financial year (April–March) of a date key, e.g. '2026-27'. */
export function financialYearOf(dateKey) {
  const [y, mo] = String(dateKey).split('-').map(Number);
  const start = mo >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** 'AK' + '2026-27' + 1 → 'AK/26-27/0001'. */
export function formatDocumentNumber(prefix, financialYear, sequence) {
  const [start, end] = financialYear.split('-');
  return `${prefix}/${start.slice(2)}-${end}/${String(sequence).padStart(4, '0')}`;
}

/** GST caps a document number at 16 characters. */
export const MAX_DOCUMENT_NUMBER_LENGTH = 16;

/** Why a prefix cannot produce valid numbers, or null. Checked with the widest sequence the format allows. */
export function prefixProblem(prefix) {
  if (!/^[A-Z0-9]+(\/[A-Z0-9]+)*$/.test(String(prefix ?? ''))) {
    return 'A prefix is capital letters and digits, optionally in parts separated by "/" (e.g. AK or AK/CN).';
  }
  const longest = formatDocumentNumber(prefix, '2026-27', 9999);
  if (longest.length > MAX_DOCUMENT_NUMBER_LENGTH) {
    return `With this prefix a number reads ${longest} (${longest.length} characters); GST allows at most ${MAX_DOCUMENT_NUMBER_LENGTH}.`;
  }
  return null;
}

/* ------------------------------------------------------------ ageing */

export const AGE_BUCKETS = Object.freeze([
  { key: '0-30', label: '0–30 days', min: 0, max: 30 },
  { key: '31-60', label: '31–60 days', min: 31, max: 60 },
  { key: '61-90', label: '61–90 days', min: 61, max: 90 },
  { key: '90+', label: 'Over 90 days', min: 91, max: Infinity },
]);

/** The ageing bucket for an invoice outstanding `days` since its invoice date. */
export function ageingBucket(days) {
  return AGE_BUCKETS.find((b) => days >= b.min && days <= b.max)?.key ?? '0-30';
}

export default {
  toMinor, fromMinor, lineAmount, taxRegimeFor, computeInvoice, toInr, computeCreditNote,
  financialYearOf, formatDocumentNumber, prefixProblem, ageingBucket, AGE_BUCKETS, TAX_REGIMES,
};
