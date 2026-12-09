import { APP_LOCALE, APP_TIME_ZONE, DEFAULT_CURRENCY_SYMBOL } from '../../config/locale';

/**
 * Compact rupee amounts for chart axes, using the Indian scale:
 * ₹950, ₹12K, ₹1.2L (lakh), ₹3.4Cr (crore).
 */
export function formatCompactINR(value: number | string, symbol: string = DEFAULT_CURRENCY_SYMBOL): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const trim = (x: number) => String(Number(x.toFixed(1)));
  if (abs >= 1e7) return `${sign}${symbol}${trim(abs / 1e7)}Cr`;
  if (abs >= 1e5) return `${sign}${symbol}${trim(abs / 1e5)}L`;
  if (abs >= 1e3) return `${sign}${symbol}${trim(abs / 1e3)}K`;
  return `${sign}${symbol}${trim(abs)}`;
}

const DATE_FORMAT = new Intl.DateTimeFormat(APP_LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: APP_TIME_ZONE,
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat(APP_LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: APP_TIME_ZONE,
});

const toDate = (input: string | number | Date | null | undefined): Date | null => {
  if (input === null || input === undefined || input === '') return null;
  // A bare YYYY-MM-DD is a calendar date: read it as local, not UTC, midnight.
  if (typeof input === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  }
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** en-IN date in the app timezone, e.g. "4 Oct 2026"; "—" when missing/invalid. */
export function formatAppDate(input: string | number | Date | null | undefined): string {
  const d = toDate(input);
  return d ? DATE_FORMAT.format(d) : '—';
}

/** en-IN date and time in the app timezone; "—" when missing/invalid. */
export function formatAppDateTime(input: string | number | Date | null | undefined): string {
  const d = toDate(input);
  return d ? DATE_TIME_FORMAT.format(d) : '—';
}
