/**
 * Typed dates for the shared date field: shown DD/MM/YYYY, stored YYYY-MM-DD.
 *
 * A native <input type="date"> displays in the BROWSER's locale (mm/dd/yyyy
 * in an en-US browser), whatever the page says; the product shows DD/MM/YYYY
 * everywhere, so the field is a text box that understands both forms.
 */

const isRealDate = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
};

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD → DD/MM/YYYY ('' for anything that is not a date key). */
export function keyToDisplay(key: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * What the person typed → YYYY-MM-DD, or null if it is not a whole, real date.
 * Accepts DD/MM/YYYY (with / - or . and one- or two-digit day and month) and
 * YYYY-MM-DD. Never guesses a two-digit year or swaps day and month.
 */
export function parseTypedDate(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  return null;
}

/** Why a typed value is not accepted, or null when it is (bounds are YYYY-MM-DD). */
export function typedDateProblem(text: string, min?: string, max?: string): string | null {
  if (!text.trim()) return null;
  const key = parseTypedDate(text);
  if (!key) return 'Enter the date as DD/MM/YYYY.';
  if (min && key < min) return `Must be on or after ${keyToDisplay(min)}.`;
  if (max && key > max) return `Must be on or before ${keyToDisplay(max)}.`;
  return null;
}
