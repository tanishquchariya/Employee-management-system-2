/**
 * Indian-English amount in words, in the Indian numbering system (thousand,
 * lakh, crore), as printed on payslips, certificates and cheques.
 *
 *   amountInWords(1234567.05)
 *   → "Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and
 *      Five Paise Only"
 *
 * Mirrors the frontend's src/utils/amountInWords.ts; verify-india-locale
 * checks both against the same samples.
 */
import { CURRENCY_UNITS } from './invoiceCurrency.js';

const UNITS = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n) {
  if (n < 20) return UNITS[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${UNITS[n % 10]}` : '');
}

/** Words for a non-negative integer; '' for zero. */
function integerToWords(n) {
  if (n === 0) return '';
  const parts = [];
  const crore = Math.floor(n / 10_000_000);
  // Above 99 crore the crore count itself is spelled in the same system.
  if (crore) parts.push(`${integerToWords(crore)} Crore`);
  const rest = n % 10_000_000;
  const lakh = Math.floor(rest / 100_000);
  const thousand = Math.floor((rest % 100_000) / 1000);
  const hundred = Math.floor((rest % 1000) / 100);
  const remainder = rest % 100;
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (hundred) parts.push(`${UNITS[hundred]} Hundred`);
  if (remainder) parts.push(belowHundred(remainder));
  return parts.join(' ');
}

/** '' for a missing or non-numeric amount: never words for a guessed figure. */
export function amountInWords(amount) {
  if (amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  // Whole paise, so float noise cannot leak into the words.
  const totalPaise = Math.round(Math.abs(n) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const sign = n < 0 && totalPaise > 0 ? 'Minus ' : '';
  const rupeeWords = integerToWords(rupees) || 'Zero';
  return `${sign}Rupees ${rupeeWords}${paise ? ` and ${belowHundred(paise)} Paise` : ''} Only`;
}

/** Words for a non-negative integer in the international system (thousand, million, billion). */
function internationalWords(n) {
  if (n === 0) return '';
  const scales = [[1_000_000_000_000, 'Trillion'], [1_000_000_000, 'Billion'], [1_000_000, 'Million'], [1000, 'Thousand']];
  const parts = [];
  let rest = n;
  for (const [size, name] of scales) {
    const count = Math.floor(rest / size);
    if (count) parts.push(`${internationalWords(count)} ${name}`);
    rest %= size;
  }
  const hundred = Math.floor(rest / 100);
  if (hundred) parts.push(`${UNITS[hundred]} Hundred`);
  if (rest % 100) parts.push(belowHundred(rest % 100));
  return parts.join(' ');
}

/**
 * Amount in words in an invoice currency. INR is "Rupees … Only" in the
 * Indian system; a foreign currency uses its own unit names and the
 * international system, e.g. "US Dollars One Thousand Two Hundred and
 * Fifty Cents Only". '' for a missing amount or an unknown currency.
 */
export function amountInWordsIn(amount, currency = 'INR') {
  if (currency === 'INR') return amountInWords(amount);
  const units = CURRENCY_UNITS[currency];
  if (!units || amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  const factor = 10 ** units.decimals;
  const totalMinor = Math.round(Number((Math.abs(n) * factor).toPrecision(15)));
  const major = Math.floor(totalMinor / factor);
  const minor = totalMinor % factor;
  const sign = n < 0 && totalMinor > 0 ? 'Minus ' : '';
  const majorWords = internationalWords(major) || 'Zero';
  return `${sign}${units.major} ${majorWords}${minor && units.minor ? ` and ${belowHundred(minor)} ${units.minor}` : ''} Only`;
}

export default amountInWords;
