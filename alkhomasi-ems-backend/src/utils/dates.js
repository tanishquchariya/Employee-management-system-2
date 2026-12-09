/**
 * Dates and times for an India-only deployment.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE DEFECT THIS FILE EXISTS TO CLOSE
 *
 * Every function here used the SERVER's local clock. `toDateKey()` read
 * `getFullYear()/getMonth()/getDate()`; `currentTimeString()` read
 * `getHours()/getMinutes()`. On a container in UTC — the default for every
 * cloud host — the attendance day rolled at **05:30 IST**, and every recorded
 * clock time was the IST time minus 5:30.
 *
 * Measured, on a UTC server, with a 09:30 shift and 15 minutes' grace:
 *
 *     clocks in 08:55 IST  ->  stored 03:25 AM  ->  lateMinutes   0
 *     clocks in 09:50 IST  ->  stored 04:20 AM  ->  lateMinutes   0
 *     clocks in 10:30 IST  ->  stored 05:00 AM  ->  lateMinutes   0
 *     clocks in 15:20 IST  ->  stored 09:50 AM  ->  lateMinutes  20   LATE
 *     clocks in 18:00 IST  ->  stored 12:30 PM  ->  lateMinutes 180   LATE
 *
 * So lateness was not merely disabled. The window MOVED: nobody arriving in the
 * morning was ever late, and anyone arriving after about 15:00 IST was flagged
 * late by a margin measured from the wrong origin. `workHours` and
 * `overtimeHours` were unaffected, because both clock strings carried the same
 * offset and the difference survives it.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE SHAPE OF THE FIX — two operations, not one function
 *
 * `toDateKey(date = new Date())` conflated two different questions behind one
 * default argument, which is why the defect was invisible:
 *
 *   1. "what calendar date is it NOW"        — needs a timezone
 *   2. "what date key does this Date mean"   — depends on what the Date IS
 *
 * And (2) splits again, because callers passed two kinds of Date: a real
 * INSTANT (a `createdAt`), and a local-midnight stand-in for a calendar date
 * (`new Date('2026-09-13T00:00:00')`). Converting those with the same function
 * is rule 9 in miniature — one control, two vocabularies. A single
 * zone-converting `toDateKey` would have silently shifted the second kind by a
 * day on any server east of the app zone.
 *
 * So they are separate here, and `toDateKey` is gone so that no call site can
 * be ambiguous:
 *
 *   - **"now" questions** (`todayKey`, `nowTimeString`, `currentMonthKey`,
 *     `currentYear`) resolve in `APP_TIME_ZONE` via `Intl`, reading the parts
 *     rather than trusting a locale's output shape.
 *   - **calendar-date arithmetic** (`eachDateBetween`, `daysBetweenInclusive`,
 *     `dayNameOf`) runs on UTC midnight, which is a bijection with a date key
 *     and has no timezone and no DST in it. `daysBetweenInclusive` divided a
 *     millisecond difference by 86,400,000 — off by one across a DST boundary
 *     in any DST server zone. India has no DST; the server might.
 *   - **instants** convert explicitly, through `instantToDateKey`.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * The one timezone. India-only is a confirmed decision, and
 * `general.timezone` in system settings is a read-only display of this value —
 * `tests/verify-config.mjs` asserts the two agree, so the screen cannot claim a zone
 * the engines do not use.
 */
export const APP_TIME_ZONE = 'Asia/Kolkata';

/*
 * `hourCycle: 'h23'` rather than `hour12: false`.
 *
 * `hour12: false` is permitted by ICU to render midnight as hour "24", which
 * would make `parseTimeToMinutes` return null and a clock-in record a blank
 * time. It happens not to on this build; pinning the cycle means it cannot
 * start to on another.
 */
const ZONED = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** The wall-clock parts of an instant, in the app zone. Read, never assumed. */
function zonedParts(instant) {
  const parts = ZONED.formatToParts(instant);
  const at = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    year: at('year'), month: at('month'), day: at('day'),
    hour: at('hour'), minute: at('minute'),
  };
}

/**
 * The calendar date an INSTANT falls on, in the app zone.
 *
 * Use for a stored timestamp (`createdAt`, an audit row's time). Do NOT use for
 * a local-midnight Date standing in for a calendar date — that has no instant
 * to convert and the answer would be off by a day on some servers.
 */
export function instantToDateKey(instant = new Date()) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return '';
  const { year, month, day } = zonedParts(d);
  return `${year}-${month}-${day}`;
}

/** Today, in the app zone. This is the attendance day. */
export function todayKey() {
  return instantToDateKey(new Date());
}

/** The current month, in the app zone. */
export function currentMonthKey() {
  return todayKey().slice(0, 7);
}

/** The current year as a number, in the app zone. */
export function currentYear() {
  return Number(todayKey().slice(0, 4));
}

/** The month key a date key belongs to. Pure string work — no Date involved. */
export function monthKeyOf(dateKey) {
  return String(dateKey ?? '').slice(0, 7);
}

/** Now, as "09:30 AM" in the app zone — the format every stored clock uses. */
export function nowTimeString(instant = new Date()) {
  const { hour, minute } = zonedParts(instant instanceof Date ? instant : new Date(instant));
  return formatMinutesTo12Hour(Number(hour) * 60 + Number(minute));
}

/** "09:30" or "09:30 AM" -> minutes past midnight. Returns null when unparseable. */
export function parseTimeToMinutes(value) {
  if (!value || typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return null;
  let hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** minutes past midnight -> "09:30 AM" (the display format the UI expects). */
export function formatMinutesTo12Hour(totalMinutes) {
  const normalised = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(normalised / 60);
  const minutes = normalised % 60;
  const meridiem = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${meridiem}`;
}

/* ------------------------------------------------------------------ *
 * Calendar-date arithmetic — UTC midnight, so no zone and no DST
 * ------------------------------------------------------------------ */

/** A date key as the UTC-midnight instant that represents it. */
export function dateKeyToUtcDate(dateKey) {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

/** A UTC-midnight Date back to its date key. Inverse of the above. */
function utcDateToKey(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayNameOf(dateKey) {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  // getUTCDay against a UTC-midnight Date: the same answer on every server.
  return names[dateKeyToUtcDate(dateKey).getUTCDay()];
}

export function eachDateBetween(startKey, endKey) {
  const out = [];
  const cursor = dateKeyToUtcDate(startKey);
  const end = dateKeyToUtcDate(endKey);
  while (cursor <= end) {
    out.push(utcDateToKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

export function daysBetweenInclusive(startKey, endKey) {
  // Exact: both ends are UTC midnight, so the difference is always a whole
  // number of 24-hour days. The previous version used local midnight, where a
  // DST transition makes one "day" 23 or 25 hours and the floor division is
  // off by one.
  const start = dateKeyToUtcDate(startKey);
  const end = dateKeyToUtcDate(endKey);
  return Math.floor((end - start) / 86400000) + 1;
}

/**
 * The app zone's offset from UTC, in minutes, at a given instant.
 *
 * Derived from `Intl` rather than hardcoded as +330. India has no DST and the
 * zone constant is fixed, so +330 would be correct today — and would be a
 * silent lie the day anybody changes `APP_TIME_ZONE`, which is exactly the kind
 * of constant this codebase has been bitten by.
 */
export function appZoneOffsetMinutes(instant = new Date()) {
  const d = instant instanceof Date ? instant : new Date(instant);
  const { year, month, day, hour, minute } = zonedParts(d);
  const wallClockAsUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  // Compare against the instant truncated to the minute, since the parts carry
  // no seconds and the difference would otherwise absorb them.
  const truncated = Math.floor(d.getTime() / 60000) * 60000;
  return Math.round((wallClockAsUtc - truncated) / 60000);
}

/**
 * The instant at which the app zone's wall clock reads `dateKey` + `timeOfDay`.
 *
 * Guess by treating the wall clock as UTC, subtract the zone offset at the
 * guess, then re-anchor on the drift that remains. One correction, not a loop.
 *
 * A second pass was written here and REMOVED. The reasoning for it was that the
 * offset at the guess can differ from the offset at the answer across a DST
 * transition — plausible, and false: the drift re-anchor already absorbs it. It
 * was tested against Europe/London at 09:00 on 28, 29 and 30 March and 25
 * October 2026, one pass and two, and the two agreed on every one. Untested code
 * kept for a reason that turned out not to hold is the kind that gets trusted
 * later, so it is gone rather than left in.
 *
 * Known limit, stated rather than looped over: a wall-clock time that does not
 * exist in the zone — 01:30 on a spring-forward morning — cannot be resolved,
 * and this returns the nearest representable instant instead. `APP_TIME_ZONE`
 * has no DST, so it cannot arise here; it would if the constant ever changed.
 */
export function appZoneInstant(dateKey, timeOfDay = '00:00') {
  const minutes = parseTimeToMinutes(timeOfDay) ?? 0;
  const guess = new Date(dateKeyToUtcDate(dateKey).getTime() + minutes * 60000);
  const corrected = new Date(guess.getTime() - appZoneOffsetMinutes(guess) * 60000);
  const { hour, minute } = zonedParts(corrected);
  const drift = minutes - (Number(hour) * 60 + Number(minute));
  return drift === 0 ? corrected : new Date(corrected.getTime() + drift * 60000);
}

/**
 * A date key moved by whole days. Zone-free: the arithmetic happens on UTC
 * midnight, so it cannot be pushed across a boundary by a server offset or a
 * DST transition.
 */
export function shiftDateKey(dateKey, days) {
  const d = dateKeyToUtcDate(dateKey);
  d.setUTCDate(d.getUTCDate() + days);
  return utcDateToKey(d);
}

/** A month key moved by whole months. Pure arithmetic on the two numbers. */
export function shiftMonthKey(monthKey, months) {
  const [year, month] = String(monthKey).split('-').map(Number);
  const total = year * 12 + (month - 1) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** The last day of the month a month key names, as a date key. */
export function monthEndKey(monthKey) {
  return `${monthKey}-${String(daysInMonth(monthKey)).padStart(2, '0')}`;
}

/** Days in the month a date key or month key names. No Date involved. */
export function daysInMonth(monthKey) {
  const [year, month] = String(monthKey).split('-').map(Number);
  // Day 0 of the next month, in UTC, is the last day of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = dateKeyToUtcDate(value);
  if (Number.isNaN(parsed.getTime())) return false;
  // Rejects 2026-02-30, which Date silently rolls into March.
  return utcDateToKey(parsed) === value;
}

/** A date key as people read it in India: '2026-10-05' → '05/10/2026'. Anything else is returned unchanged. */
export function displayDate(dateKey) {
  return isValidDateKey(dateKey) ? dateKey.split('-').reverse().join('/') : dateKey;
}

export function monthLabel(monthKey) {
  const [year, month] = monthKey.split('-');
  const names = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  return `${names[Number.parseInt(month, 10) - 1]} ${year}`;
}

export default {
  APP_TIME_ZONE,
  instantToDateKey, todayKey, currentMonthKey, currentYear, monthKeyOf, nowTimeString,
  parseTimeToMinutes, formatMinutesTo12Hour,
  dateKeyToUtcDate, dayNameOf, eachDateBetween, daysBetweenInclusive, daysInMonth,
  shiftDateKey, shiftMonthKey, monthEndKey, appZoneOffsetMinutes, appZoneInstant,
  isValidDateKey, monthLabel,
};
