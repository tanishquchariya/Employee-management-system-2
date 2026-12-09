import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { getSystemSettingsSync } from '../services/settings.service';
import { APP_LOCALE, DEFAULT_CURRENCY_SYMBOL, dateKeyToLocalDate } from '../config/locale';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Re-exported so existing `lib/utils` consumers keep one import site.
export { APP_LOCALE, DEFAULT_CURRENCY_SYMBOL } from '../config/locale';

export function formatDate(dateString: string | Date, customFormat?: string): string {
  if (!dateString) return '-';
  // A bare 'YYYY-MM-DD' is a calendar date: parse it as local midnight, not UTC.
  const date = typeof dateString === 'string'
    ? dateKeyToLocalDate(dateString) ?? new Date(dateString)
    : dateString;
  if (isNaN(date.getTime())) return '-';

  const settings = getSystemSettingsSync();
  // Falls back to the Indian convention, matching the server's default
  // (general.dateFormat: 'DD/MM/YYYY'); this used to fall back to ISO.
  const formatPattern = customFormat || settings?.general?.dateFormat || 'DD/MM/YYYY';

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  if (formatPattern === 'MM/DD/YYYY') {
    return `${month}/${day}/${year}`;
  } else if (formatPattern === 'DD/MM/YYYY') {
    return `${day}/${month}/${year}`;
  } else if (formatPattern === 'YYYY-MM-DD') {
    return `${year}-${month}-${day}`;
  }

  return new Intl.DateTimeFormat(APP_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatCurrency(amount: number, overrideSymbolOrCode?: string): string {
  // A missing amount is shown as missing, never as ₹0.
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';

  const settings = getSystemSettingsSync();
  // Fell back to '$' when settings had not loaded, briefly showing dollars.
  const symbol = overrideSymbolOrCode || settings?.payrollRules?.currencySymbol || DEFAULT_CURRENCY_SYMBOL;

  /*
   * en-IN grouping: the lakh/crore convention, ₹42,00,000 rather than
   * ₹4,200,000.
   *
   * An earlier fix pinned every format to en-US, because `toLocaleString()`
   * with no locale was picking up the SERVER's and producing Indian grouping
   * inconsistently. The inconsistency was the defect, not the grouping — for an
   * Indian company the lakh convention is the correct one, so it is now chosen
   * deliberately and everywhere rather than arrived at by accident.
   */
  // Whole rupees print without decimals; anything with paise prints both digits (₹1,234.50).
  const hasPaise = Math.round(Math.abs(amount) * 100) % 100 !== 0;
  const formattedNum = new Intl.NumberFormat(APP_LOCALE, {
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);

  // A currency CODE is accepted only as INR; any other code is printed as a label, never converted.
  if (symbol === 'INR') return `${DEFAULT_CURRENCY_SYMBOL}${formattedNum}`;
  if (/^[A-Z]{3}$/.test(symbol)) return `${symbol} ${formattedNum}`;

  return `${symbol}${formattedNum}`;
}

export function formatTime(timeStr: string): string {
  if (!timeStr) return '';
  const settings = getSystemSettingsSync();
  const is24h = settings?.general?.timeFormat === '24h';

  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return timeStr;

  let hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  if (isNaN(hours) || isNaN(minutes)) return timeStr;

  if (is24h) {
    const hStr = hours < 10 ? `0${hours}` : `${hours}`;
    const mStr = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${hStr}:${mStr}`;
  } else {
    const period = hours >= 12 ? 'PM' : 'AM';
    if (hours === 0) hours = 12;
    else if (hours > 12) hours -= 12;
    const hStr = hours < 10 ? `0${hours}` : `${hours}`;
    const mStr = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${hStr}:${mStr} ${period}`;
  }
}

export function getInitials(name: string): string {
  // '?' rather than 'EM': a placeholder that looks like real initials is the
  // same class of problem as an invented name — it implies knowledge we lack.
  if (!name) return '?';
  return name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .substring(0, 2);
}


/**
 * A payslip amount, rounded to whole rupees.
 *
 * Indian payroll is settled in whole rupees: paise on a payslip do not
 * correspond to anything that can be paid, and they accumulate rounding
 * disputes against the amount actually credited.
 */
export function formatPayslipAmount(amount: number, symbol = '₹'): string {
  if (!Number.isFinite(amount)) return '—';
  const whole = Math.round(amount);
  return `${symbol}${new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 }).format(whole)}`;
}
