/**
 * Currencies an invoice can be raised in: the unit names printed in an
 * amount in words, the minor-unit precision, and the invoice figure format.
 *
 * Export invoices legitimately carry foreign currencies, so this file (and its
 * frontend mirror, src/config/invoiceCurrencies.ts) is the one place the
 * locale guard allows their names. INR stays ₹ with Indian grouping; a foreign
 * currency prints its ISO code with international (thousand/million) grouping
 * so it is never read as rupees.
 */
import { APP_LOCALE } from './currency.js';

export const CURRENCY_UNITS = Object.freeze({
  INR: { major: 'Rupees', minor: 'Paise', decimals: 2 },
  USD: { major: 'US Dollars', minor: 'Cents', decimals: 2 },
  EUR: { major: 'Euros', minor: 'Cents', decimals: 2 },
  GBP: { major: 'Pounds Sterling', minor: 'Pence', decimals: 2 },
  AED: { major: 'UAE Dirhams', minor: 'Fils', decimals: 2 },
  SGD: { major: 'Singapore Dollars', minor: 'Cents', decimals: 2 },
  AUD: { major: 'Australian Dollars', minor: 'Cents', decimals: 2 },
  CAD: { major: 'Canadian Dollars', minor: 'Cents', decimals: 2 },
  CHF: { major: 'Swiss Francs', minor: 'Centimes', decimals: 2 },
  JPY: { major: 'Japanese Yen', minor: null, decimals: 0 },
  SAR: { major: 'Saudi Riyals', minor: 'Halalas', decimals: 2 },
  QAR: { major: 'Qatari Riyals', minor: 'Dirhams', decimals: 2 },
});

/** Minor-unit digits of a currency (2, or 0 for JPY); null for an unknown code. */
export function currencyDecimals(currency) {
  return CURRENCY_UNITS[currency]?.decimals ?? null;
}

/** "1234567.5" → "1,234,567" grouping in threes, without any locale. */
function groupThousands(integerDigits) {
  return integerDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** An exchange rate in rupees exactly as recorded (up to 6 decimals), never rounded to paise: "₹83.4567". */
export function formatExchangeRate(rate) {
  if (rate === null || rate === undefined || rate === '' || !Number.isFinite(Number(rate))) return '—';
  return `₹${new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(rate))}`;
}

/**
 * An invoice figure: always with its minor units ("₹12,34,567.50",
 * "USD 1,234,567.50", "JPY 120,000"). Missing amounts print as "—".
 */
export function formatInvoiceAmount(amount, currency) {
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(Number(amount))) return '—';
  const decimals = currencyDecimals(currency) ?? 2;
  const value = Number(amount);
  if (currency === 'INR') {
    return `₹${new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  }
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${currency} ${sign}${groupThousands(whole)}${fraction ? `.${fraction}` : ''}`;
}

export default { CURRENCY_UNITS, currencyDecimals, formatInvoiceAmount };
