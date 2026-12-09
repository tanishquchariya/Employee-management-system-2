/**
 * Display locale and currency constants for this India-only deployment.
 *
 * Kept in its own dependency-free module so engines and utilities can import
 * it without pulling in `lib/utils` (which reads system settings and would
 * create an import cycle from the service layer).
 *
 * Anything user-facing that formats a date, a month name or a number uses
 * `APP_LOCALE` rather than hard-coding a locale string.
 *
 * Weekday-name lookups used as LOGIC KEYS — attendanceEngine compares
 * them against the English day names stored in the shift configuration
 * — deliberately stay pinned to a fixed English locale and must not be
 * switched to this constant.
 */
export const APP_LOCALE = 'en-IN';

/**
 * The one timezone. Mirrors `APP_TIME_ZONE` in the backend's `utils/dates.js`,
 * and `verify-config.mjs` asserts the two agree.
 *
 * THE DEFECT THIS CLOSES. Thirty-odd call sites derived "today" as
 * `new Date().toISOString().split('T')[0]`, which is **UTC** — not the browser's
 * zone and not India's. In an IST browser at 00:30 on the 13th that returns
 * `2026-09-12`, so between 00:00 and 05:30 IST every default date, every filter
 * and every date sent in a payload was yesterday's.
 *
 * The server now computes its dates in Asia/Kolkata. A client computing them in
 * UTC would disagree with it for five and a half hours of every day — a
 * regularisation filed at 1am landing on the previous day's record, and an audit
 * filter labelled "Today" returning yesterday's rows.
 */
export const APP_TIME_ZONE = 'Asia/Kolkata';

const DATE_KEY_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The calendar date an instant falls on, in the app zone, as `YYYY-MM-DD`.
 *
 * Read from `formatToParts` rather than from a locale's formatted string, so the
 * result does not depend on which order `en-GB` happens to put the parts in.
 */
export function toDateKey(instant: Date = new Date()): string {
  if (Number.isNaN(instant.getTime())) return '';
  const parts = DATE_KEY_PARTS.formatToParts(instant);
  const at = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${at('year')}-${at('month')}-${at('day')}`;
}

/** Today, in the app zone. The same day the server means. */
export function todayKey(): string {
  return toDateKey(new Date());
}

/**
 * A date key as LOCAL midnight — the inverse of `pickedDateToKey`.
 *
 * For handing a stored key back to a date picker, which renders a Date in the
 * browser's zone. `new Date('2026-09-13')` parses as UTC midnight and renders as
 * the 12th west of UTC.
 */
export function dateKeyToLocalDate(dateKey: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey));
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/**
 * A date key moved by whole days. UTC-midnight arithmetic, so it is immune to
 * the browser's zone and to DST — a date key is a calendar date, not an instant.
 */
export function shiftDateKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * A `Date` a user picked in a date picker, as the date key they saw.
 *
 * A picker hands back local midnight of the chosen day. `toISOString()` on that
 * is the previous day for any browser east of UTC — so every date picked in
 * `FormDatePicker` was stored one day early in IST. Local parts, because a
 * picked date is a calendar date and never an instant.
 */
export function pickedDateToKey(picked: Date): string {
  if (Number.isNaN(picked.getTime())) return '';
  const y = picked.getFullYear();
  const m = String(picked.getMonth() + 1).padStart(2, '0');
  const d = String(picked.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Used when system settings have not loaded yet. */
export const DEFAULT_CURRENCY_SYMBOL = '₹';

/**
 * Renders a payroll cycle key ('2026-08') as a display label ('August 2026').
 *
 * Cycle state and every API call use the KEY. The label is derived only for
 * display, because the payroll endpoints validate `^\d{4}-\d{2}$` and reject
 * the label outright.
 */
export function formatPayrollCycleLabel(cycleKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(cycleKey)) return cycleKey;
  const [year, month] = cycleKey.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  if (Number.isNaN(date.getTime())) return cycleKey;
  return date.toLocaleDateString(APP_LOCALE, { month: 'long', year: 'numeric' });
}

/** The cycle key for the current month in the app zone (IST), e.g. '2026-09'. */
export function currentPayrollCycleKey(now: Date = new Date()): string {
  return toDateKey(now).slice(0, 7);
}

/** A cycle key moved by whole months: shiftCycleKey('2026-01', -1) === '2025-12'. */
export function shiftCycleKey(cycleKey: string, months: number): string {
  const [y, m] = cycleKey.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
