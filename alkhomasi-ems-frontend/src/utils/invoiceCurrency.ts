/**
 * Currencies an invoice can be raised in: unit names for the amount in words
 * and the invoice figure format. Mirrors the backend's utils/invoiceCurrency.js.
 *
 * Export invoices legitimately carry foreign currencies, so this is the one
 * file the locale guard (scripts/check-india-locale.mjs) allows their names
 * in. INR prints ₹ with Indian grouping; a foreign currency prints its ISO
 * code with thousand/million grouping, so it is never read as rupees.
 */
import { APP_LOCALE } from '../config/locale';

export const CURRENCY_UNITS: Record<string, { major: string; minor: string | null; decimals: number }> = {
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
};

const groupThousands = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** An exchange rate in rupees exactly as recorded (up to 6 decimals), never rounded to paise: "₹83.4567". */
export function formatExchangeRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return '—';
  return `₹${new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(rate))}`;
}

/** An invoice figure with its minor units: "₹12,34,567.50", "USD 1,234,567.50". Missing prints "—". */
export function formatInvoiceAmount(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';
  const value = Number(amount);
  if (currency === 'INR') {
    return `₹${new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  }
  const decimals = CURRENCY_UNITS[currency]?.decimals ?? 2;
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${currency} ${sign}${groupThousands(whole)}${fraction ? `.${fraction}` : ''}`;
}
