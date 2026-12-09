/**
 * Timezone guards.
 *
 * The defect these exist for: every date and time helper read the SERVER's local
 * clock. On a UTC container — the default for every cloud host — the attendance
 * day rolled at 05:30 IST and every recorded clock time was the IST time minus
 * 5:30, which moved the lateness window rather than disabling it.
 *
 * The important half of this file is BEHAVIOURAL, not textual. It re-runs the
 * real helpers in child processes under several `TZ` values and requires every
 * answer to be identical. A static check that "the code looks zone-aware" is the
 * kind of guard this project keeps finding to be worthless; a process that
 * actually runs under TZ=Pacific/Auckland and gets the Indian date is not.
 *
 * Dependency-free: utils/dates.js imports nothing.
 */
import { FRONTEND_DIR } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { execFileSync } from 'child_process';
import { APP_TIME_ZONE } from '../src/utils/dates.js';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';

const FE = FRONTEND_DIR;

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const result = fn();
    if (result === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${result}`); console.log(`  FAIL ${name} — ${result}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readIfPresent = (f) => { try { return read(f); } catch { return null; } };
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/*
 * Zones chosen for what each one would break:
 *   UTC               the cloud default, and the zone behind the original defect
 *   Asia/Kolkata      the app zone — the only one that used to be right
 *   Pacific/Auckland  ahead of IST, so a naive fix shifts the other way
 *   America/Los_Angeles  far behind, and on DST
 *   Europe/London     the DST zone that made daysBetweenInclusive return 5 for 6
 *   Asia/Kathmandu    +05:45 — a non-hour offset, the case integer maths misses
 */
const ZONES = ['UTC', 'Asia/Kolkata', 'Pacific/Auckland', 'America/Los_Angeles', 'Europe/London', 'Asia/Kathmandu'];

/*
 * A file:// URL, JSON-quoted — NOT the plain filesystem path this used to
 * interpolate.
 *
 * `path.resolve()` returns `E:\\Employee\\...\\src\\utils\\dates.js` on Windows, and
 * dropping that straight into a JavaScript string literal turns every
 * backslash into an escape: `\\u` in `\\utils` is read as the start of a Unicode
 * escape and the probe fails to parse before it runs. On POSIX the same line
 * has no backslashes at all, so this suite passed here and aborted the whole
 * `npm test` chain on the first Windows machine that ran it.
 *
 * `pathToFileURL` also happens to be the only form ESM `import()` is specified
 * to accept for an absolute path on Windows.
 */
const PROBE = `
const m = await import(${JSON.stringify(pathToFileURL(path.resolve('src/utils/dates.js')).href)});
const instant = new Date('2026-09-13T01:00:00+05:30');
console.log(JSON.stringify({
  instantToDateKey: m.instantToDateKey(instant),
  nowTimeString: m.nowTimeString(instant),
  dayName: m.dayNameOf('2026-09-13'),
  daysAcrossDst: m.daysBetweenInclusive('2026-03-28', '2026-04-02'),
  daysFebLeap: m.daysBetweenInclusive('2024-02-28', '2024-03-01'),
  each: m.eachDateBetween('2026-02-27', '2026-03-02').join(','),
  shiftBack: m.shiftDateKey('2026-03-01', -1),
  shiftMonth: m.shiftMonthKey('2026-01', -3),
  monthEnd: m.monthEndKey('2026-02'),
  daysInFeb: m.daysInMonth('2026-02'),
  wallClock: m.appZoneInstant('2026-09-13', '09:00').toISOString(),
  newYear: m.appZoneInstant('2026-01-01', '00:00').toISOString(),
  offset: m.appZoneOffsetMinutes(instant),
  nonLeapFeb29Rejected: m.isValidDateKey('2026-02-29'),
  rolledDateRejected: m.isValidDateKey('2026-02-30'),
}));
`;

const results = {};
for (const zone of ZONES) {
  const out = execFileSync(process.execPath, ['--input-type=module', '--eval', PROBE], {
    env: { ...process.env, TZ: zone },
    encoding: 'utf8',
  });
  results[zone] = JSON.parse(out.trim().split('\n').pop());
}

check('the helpers give the same answer in every server timezone', () => {
  const baseline = JSON.stringify(results[ZONES[0]]);
  const differing = ZONES.filter((z) => JSON.stringify(results[z]) !== baseline);
  if (differing.length) {
    const keys = Object.keys(results[ZONES[0]]);
    const detail = keys
      .filter((k) => new Set(ZONES.map((z) => String(results[z][k]))).size > 1)
      .map((k) => `${k}: ${ZONES.map((z) => `${z}=${results[z][k]}`).join(', ')}`);
    return `differs under ${differing.join(', ')} — ${detail.join(' | ')}`;
  }
  return ZONES.length >= 4 || `only ${ZONES.length} zones probed`;
});

check('the shared answer is the INDIAN one, not merely consistent', () => {
  /*
   * Consistency alone is satisfied by a helper that is uniformly wrong — pinning
   * everything to UTC would pass the check above. These are the values India
   * actually has.
   */
  const r = results.UTC;
  const expected = {
    instantToDateKey: '2026-09-13',
    nowTimeString: '01:00 AM',
    dayName: 'Sunday',
    daysAcrossDst: 6,
    daysFebLeap: 3,
    each: '2026-02-27,2026-02-28,2026-03-01,2026-03-02',
    shiftBack: '2026-02-28',
    shiftMonth: '2025-10',
    monthEnd: '2026-02-28',
    daysInFeb: 28,
    wallClock: '2026-09-13T03:30:00.000Z',
    newYear: '2025-12-31T18:30:00.000Z',
    offset: 330,
    nonLeapFeb29Rejected: false,
    rolledDateRejected: false,
  };
  const wrong = Object.entries(expected)
    .filter(([k, v]) => String(r[k]) !== String(v))
    .map(([k, v]) => `${k}: expected ${v}, got ${r[k]}`);
  return wrong.length === 0 || wrong.join('; ');
});

check('the old server-local helpers are gone', () => {
  // toDateKey/toMonthKey conflated "what day is it now" with "what does this
  // Date mean" behind a default argument, which is why the defect was invisible.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const code = stripComments(read(full));
        if (/\btoDateKey\s*\(/.test(code)) offenders.push(`${full}: toDateKey()`);
        if (/\btoMonthKey\s*\(/.test(code)) offenders.push(`${full}: toMonthKey()`);
      }
    }
  };
  walk('src');
  return offenders.length === 0
    || `${offenders.join(', ')} — use todayKey() for "now" and instantToDateKey() for an instant`;
});

check('nothing outside utils/dates.js reads the clock with local getters', () => {
  /*
   * The pattern, not the word: `new Date()` followed by a local accessor. A
   * constructed `new Date(year, month, 0)` is fine — it is calendar arithmetic
   * whose answer is the same everywhere — so the check is pinned to reading the
   * CURRENT time.
   */
  const LOCAL_NOW = /new Date\(\s*\)\s*\.\s*(getFullYear|getMonth|getDate|getHours|getMinutes|getDay|getTime\(\)\s*\)?\s*)/;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js') && !full.endsWith('utils/dates.js') && !full.includes('/seed/')) {
        const code = stripComments(read(full));
        for (const m of code.matchAll(/new Date\(\s*\)\s*\.\s*(getFullYear|getMonth|getDate|getHours|getMinutes|getDay)\b/g)) {
          offenders.push(`${full}: new Date().${m[1]}()`);
        }
      }
    }
  };
  walk('src');
  if (offenders.length) return offenders.join(', ');
  // Non-vacuity: the pattern must actually match something when it is there.
  return LOCAL_NOW.test('new Date().getFullYear()')
    || 'the detection pattern does not match the defect it is written for';
});

check('the app timezone is declared once and the settings default agrees', () => {
  // `general.timezone` is a read-only display of this value. A screen claiming a
  // zone the engines do not use is the auditLogLevel defect in another costume.
  const stored = DEFAULT_SETTINGS.general?.timezone;
  if (!stored) return 'general.timezone is missing from the backend defaults';
  return stored === APP_TIME_ZONE
    || `APP_TIME_ZONE is "${APP_TIME_ZONE}" and the settings default is "${stored}"`;
});

check('the frontend declares the same timezone', () => {
  const locale = readIfPresent(`${FE}/src/config/locale.ts`);
  if (locale === null) return 'SKIP: frontend not present';
  const m = /export const APP_TIME_ZONE = '([^']+)'/.exec(locale);
  if (!m) return 'APP_TIME_ZONE is not declared in the frontend locale config';
  return m[1] === APP_TIME_ZONE
    || `backend "${APP_TIME_ZONE}" vs frontend "${m[1]}"`;
});

check('the frontend derives no date key from UTC', () => {
  /*
   * `new Date().toISOString().split('T')[0]` is UTC — not the browser's zone and
   * not India's. Thirty call sites used it, so between 00:00 and 05:30 IST every
   * default date, filter and payload date was yesterday's, and disagreed with
   * the server, which now computes in Asia/Kolkata.
   */
  if (readIfPresent(`${FE}/src/config/locale.ts`) === null) return 'SKIP: frontend not present';
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name) && !full.endsWith('config/locale.ts')) {
        const code = stripComments(read(full));
        for (const m of code.matchAll(/new Date\([^)]*\)\.toISOString\(\)\.(?:split\('T'\)\[0\]|slice\(0,\s*10\))/g)) {
          offenders.push(`${full.replace(path.resolve(FE) + '/', '')}: ${m[0]}`);
        }
      }
    }
  };
  walk(path.resolve(FE, 'src'));
  return offenders.length === 0
    || `${offenders.length} UTC date-key derivation(s): ${offenders.slice(0, 3).join(', ')}`;
});

check('a picked date is not converted through toISOString', () => {
  const picker = readIfPresent(`${FE}/src/components/ui/form/FormDatePicker.tsx`);
  if (picker === null) return 'SKIP: frontend not present';
  const code = stripComments(picker);
  if (/toISOString\(\)/.test(code)) {
    return 'the picker still converts a picked date through toISOString — every date picked east of UTC is stored a day early';
  }
  return /pickedDateToKey\(/.test(code) && /dateKeyToLocalDate\(/.test(code)
    || 'the picker does not use the calendar-date helpers on both the read and the write path';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
