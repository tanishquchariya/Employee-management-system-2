import { APP_LOCALE, todayKey } from '../../config/locale';

/**
 * Report periods, derived from today in the app timezone.
 *
 * Saved templates store the id, so "Current month" stays relative to the day
 * the template is applied rather than freezing the month it was saved in.
 */
export type ReportDateRangeId =
  | 'current-month'
  | 'last-month'
  | 'this-quarter'
  | 'last-quarter'
  | 'ytd'
  | 'all';

export interface ReportDateRange {
  id: ReportDateRangeId;
  label: string;
  /** Inclusive YYYY-MM-DD bounds; null for "All time". */
  from: string | null;
  to: string | null;
}

export const DEFAULT_REPORT_DATE_RANGE: ReportDateRangeId = 'current-month';

const pad = (n: number) => String(n).padStart(2, '0');
const key = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthName = (y: number, m: number) =>
  new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(APP_LOCALE, { month: 'short', timeZone: 'UTC' });
const monthLabel = (y: number, m: number) => `${monthName(y, m)} ${y}`;

export function getReportDateRanges(today: string = todayKey()): ReportDateRange[] {
  const [y, m, d] = today.split('-').map(Number);

  const lmY = m === 1 ? y - 1 : y;
  const lmM = m === 1 ? 12 : m - 1;

  const qStartM = Math.floor((m - 1) / 3) * 3 + 1;
  const lqY = qStartM === 1 ? y - 1 : y;
  const lqStartM = qStartM === 1 ? 10 : qStartM - 3;

  const quarter = (qy: number, qm: number): Pick<ReportDateRange, 'from' | 'to'> & { span: string } => ({
    from: key(qy, qm, 1),
    to: key(qy, qm + 2, lastDay(qy, qm + 2)),
    span: `${monthName(qy, qm)} – ${monthName(qy, qm + 2)} ${qy}`,
  });
  const thisQ = quarter(y, qStartM);
  const lastQ = quarter(lqY, lqStartM);

  return [
    { id: 'current-month', label: `Current month (${monthLabel(y, m)})`, from: key(y, m, 1), to: key(y, m, lastDay(y, m)) },
    { id: 'last-month', label: `Last month (${monthLabel(lmY, lmM)})`, from: key(lmY, lmM, 1), to: key(lmY, lmM, lastDay(lmY, lmM)) },
    { id: 'this-quarter', label: `This quarter (${thisQ.span})`, from: thisQ.from, to: thisQ.to },
    { id: 'last-quarter', label: `Last quarter (${lastQ.span})`, from: lastQ.from, to: lastQ.to },
    { id: 'ytd', label: `Year to date (1 Jan – ${d} ${monthName(y, m)} ${y})`, from: key(y, 1, 1), to: today },
    { id: 'all', label: 'All time', from: null, to: null },
  ];
}

export function isReportDateRangeId(value: unknown): value is ReportDateRangeId {
  return getReportDateRanges().some((r) => r.id === value);
}

export function resolveReportDateRange(id: ReportDateRangeId, today: string = todayKey()): ReportDateRange {
  const ranges = getReportDateRanges(today);
  return ranges.find((r) => r.id === id) ?? ranges[ranges.length - 1];
}

/** Label for a stored template value; older templates stored free text. */
export function describeReportDateRange(value: string | undefined | null): string {
  if (!value) return '—';
  return isReportDateRangeId(value) ? resolveReportDateRange(value).label : value;
}

/** True when a single YYYY-MM-DD (or ISO timestamp) date falls in the range. */
export function dateInRange(date: string | undefined | null, range: ReportDateRange): boolean {
  if (!range.from || !range.to) return true;
  if (!date) return false;
  const k = date.slice(0, 10);
  return k >= range.from && k <= range.to;
}

/** True when [start, end] overlaps the range (e.g. a leave spanning a boundary). */
export function spanOverlapsRange(
  start: string | undefined | null,
  end: string | undefined | null,
  range: ReportDateRange
): boolean {
  if (!range.from || !range.to) return true;
  const s = (start || end || '').slice(0, 10);
  const e = (end || start || '').slice(0, 10);
  if (!s || !e) return false;
  return s <= range.to && e >= range.from;
}

/** True when a YYYY-MM cycle key's month overlaps the range. */
export function monthKeyInRange(cycleKey: string | undefined | null, range: ReportDateRange): boolean {
  if (!range.from || !range.to) return true;
  const m = /^(\d{4})-(\d{2})/.exec(cycleKey ?? '');
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return spanOverlapsRange(key(y, mo, 1), key(y, mo, lastDay(y, mo)), range);
}
