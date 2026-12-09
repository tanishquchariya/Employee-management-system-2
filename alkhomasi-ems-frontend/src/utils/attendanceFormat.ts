/**
 * Small, pure helpers for showing attendance figures. Nothing here computes
 * attendance — the server does — it only formats what the server returned.
 */

/** "09:05 AM" or "21:05" -> "21:05" (what an <input type="time"> holds); '' when unparseable. */
export function toTimeInputValue(value: string | null | undefined): string {
  if (!value) return '';
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return '';
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return '';
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * A stored clock time in one display form, "09:05 AM" — records hold both
 * "09:05" and "09:05 AM", depending on how they were written. Unparseable
 * values are shown as stored rather than guessed at; missing is a dash.
 */
export function formatClock(value: string | null | undefined): string {
  if (!value) return '—';
  const hhmm = toTimeInputValue(value);
  if (!hhmm) return value;
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

/** Hours to at most two decimals, without float noise (12.300000000000001 -> "12.3"). */
export function formatHours(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return String(Math.round(Number(value) * 100) / 100);
}

/** Sum of hours, rounded the way the server rounds (two decimals). */
export function sumHours(values: Array<number | null | undefined>): number {
  return Math.round(values.reduce<number>((acc, v) => acc + (Number(v) || 0), 0) * 100) / 100;
}

/** Days as the leave and attendance screens print them: "1 day", "0.5 days", "3 days". */
export function formatDays(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const n = Math.round(Number(value) * 10) / 10;
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}
