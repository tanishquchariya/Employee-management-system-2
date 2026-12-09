/**
 * Money formatting for an India-only deployment.
 *
 * Amounts were being formatted with `toLocaleString('en-US')` and then given a
 * rupee symbol, which produced ₹4,200,000 on the dashboard while the same
 * figure rendered as ₹42,00,000 on the departments screen. Indian grouping (the
 * lakh/crore convention) is the correct one here, so it is chosen deliberately
 * and in one place rather than per call site.
 */

/** The locale every money and date string in this deployment is formatted in. */
export const APP_LOCALE = 'en-IN';

/** Default symbol, used when settings have not supplied one. */
export const DEFAULT_CURRENCY_SYMBOL = '₹';

/**
 * Formats an amount with Indian digit grouping and the given symbol.
 *
 * @param {number} amount
 * @param {string} [symbol] currency symbol from payroll settings
 * @param {{ maximumFractionDigits?: number }} [options]
 */
export function formatCurrency(amount, symbol = DEFAULT_CURRENCY_SYMBOL, options = {}) {
  // A missing amount is shown as missing, never as ₹0.
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(Number(amount))) return '—';
  const value = Number(amount);
  const maximumFractionDigits = options.maximumFractionDigits ?? 0;
  // When paise are shown at all, both digits are: ₹1,234.50, never ₹1,234.5.
  const hasPaise = maximumFractionDigits > 0 && Math.round(Math.abs(value) * 100) % 100 !== 0;
  const formatted = new Intl.NumberFormat(APP_LOCALE, {
    minimumFractionDigits: hasPaise ? Math.min(2, maximumFractionDigits) : 0,
    maximumFractionDigits,
  }).format(value);
  return `${symbol ?? DEFAULT_CURRENCY_SYMBOL}${formatted}`;
}

/**
 * Rounds a money amount to two decimal places.
 *
 * `Math.round(x * 100) / 100` rounds 1.005 down to 1.00 because 1.005 * 100 is
 * 100.49999999999999 in binary floating point. Trimming the product to 15
 * significant digits first removes that representation noise, so half-paise
 * round up as written while every other value rounds exactly as before.
 */
export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Number((n * 100).toPrecision(15))) / 100;
}

export default { APP_LOCALE, DEFAULT_CURRENCY_SYMBOL, formatCurrency, roundMoney };
