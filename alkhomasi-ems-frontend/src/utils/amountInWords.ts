/**
 * Indian-English amount in words, using the Indian numbering system
 * (thousand, lakh, crore), as printed on payslips and cheques.
 *
 *   amountInWords(12345678.5)
 *   → "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred
 *      Seventy Eight and Fifty Paise Only"
 */
import { CURRENCY_UNITS } from './invoiceCurrency';

const UNITS = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return UNITS[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${UNITS[n % 10]}` : '');
}

/** Words for a non-negative integer; '' for zero. */
function integerToWords(n: number): string {
  if (n === 0) return '';
  const parts: string[] = [];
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

export function amountInWords(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  // Work in whole paise so float noise cannot leak into the words.
  const totalPaise = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const sign = amount < 0 && totalPaise > 0 ? 'Minus ' : '';

  // Always "Rupees … Only", so a sub-rupee amount reads "Rupees Zero and Five Paise Only".
  const rupeeWords = integerToWords(rupees) || 'Zero';
  return `${sign}Rupees ${rupeeWords}${paise ? ` and ${belowHundred(paise)} Paise` : ''} Only`;
}

/** Words in the international system (thousand, million, billion), for foreign currencies. */
function internationalWords(n: number): string {
  if (n === 0) return '';
  const scales: [number, string][] = [[1_000_000_000_000, 'Trillion'], [1_000_000_000, 'Billion'], [1_000_000, 'Million'], [1000, 'Thousand']];
  const parts: string[] = [];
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
 * Amount in words in an invoice currency. INR is "Rupees … Only" in lakh and
 * crore; a foreign currency uses its own units in the international system,
 * e.g. "US Dollars One Thousand and Fifty Cents Only". '' when unknown.
 */
export function amountInWordsIn(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '';
  if (currency === 'INR') return amountInWords(amount);
  const units = CURRENCY_UNITS[currency];
  if (!units) return '';
  const factor = 10 ** units.decimals;
  const totalMinor = Math.round(Number((Math.abs(amount) * factor).toPrecision(15)));
  const major = Math.floor(totalMinor / factor);
  const minor = totalMinor % factor;
  const sign = amount < 0 && totalMinor > 0 ? 'Minus ' : '';
  return `${sign}${units.major} ${internationalWords(major) || 'Zero'}${minor && units.minor ? ` and ${belowHundred(minor)} ${units.minor}` : ''} Only`;
}
