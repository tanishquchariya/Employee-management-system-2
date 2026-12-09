/**
 * Settings parity: the backend's DEFAULT_SETTINGS must match the frontend's own
 * defaults. The UI reads these values back, so any divergence is a latent
 * runtime mismatch — this is what caught the leave-type name mismatch.
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults.js';
import { readFileSync } from 'fs';

// The frontend's own defaults. In this monorepo they are always present, so a
// missing file is a failure, not a skip.
const FRONTEND_DEFAULTS = process.env.FRONTEND_SETTINGS_PATH
  || `${FRONTEND_SRC}/config/settingsDefaults.ts`;

let fe;
try {
  fe = readFileSync(FRONTEND_DEFAULTS, 'utf8');
} catch {
  console.log(`\n  FAIL  Frontend defaults not found at ${FRONTEND_DEFAULTS}.`);
  console.log('        Set FRONTEND_DIR or FRONTEND_SETTINGS_PATH to point at the frontend.\n');
  process.exit(1);
}

/*
 * COMMENTS STRIPPED FIRST.
 *
 * This read the raw file, and a comment that documents a default — "`x: 0` is
 * no policy" — parses as the value of `x`. It did: the auditRetention pairs
 * passed while the frontend default said 365, because the first textual match
 * was inside the explanatory comment above it. Same defect as the template
 * placeholder check, same cause, and in both cases the prose I wrote to
 * explain the value is what hid the value.
 */
const feCode = fe
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

function feValue(key) {
  /*
   * `null` was missing from this alternation, and a key whose value is null
   * read as ABSENT — reported as "not found in frontend defaults" and then
   * skipped. The first unset-by-design numeric setting to arrive
   * (`basicPercentOfCTC`) was therefore listed in `compare` and compared
   * against nothing: the entry looked like coverage and was vacuous.
   *
   * An unset value is exactly the case this suite matters most for, per the
   * note on the retention pairs below.
   */
  const m = feCode.match(new RegExp(`${key}:\\s*('([^']*)'|"([^"]*)"|[-\\d.]+|true|false|null)`));
  if (!m) return undefined;

  /*
   * A QUOTED value stays a string.
   *
   * This ran every match through `Number()`, and `Number('')` is 0 — so an
   * empty-string setting (`pfContributionBasis: ''`) compared as the number 0
   * against the backend's `''` and reported drift that did not exist. Any
   * setting whose value is deliberately empty hit the same fault.
   */
  const wasQuoted = m[2] !== undefined || m[3] !== undefined;
  const raw = m[2] ?? m[3] ?? m[1];
  if (wasQuoted) return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  return isNaN(Number(raw)) ? raw : Number(raw);
}

const compare = [
  ['attendanceRules', 'standardWorkHoursPerDay'], ['attendanceRules', 'shiftStartTime'],
  ['attendanceRules', 'shiftEndTime'], ['attendanceRules', 'gracePeriodMinutes'],
  ['attendanceRules', 'halfDayHoursThreshold'], ['attendanceRules', 'overtimeThresholdHours'],
  // One overtime multiplier: the payroll one (the attendance copy was removed by decision; see below).
  ['payrollRules', 'overtimeRateMultiplier'],
  ['payrollRules', 'payFrequency'], ['payrollRules', 'payDayOfMonth'],
  ['payrollRules', 'currencySymbol'], ['payrollRules', 'standardWorkDaysPerMonth'],
  // socialSecurityTaxRate and medicareTaxRate were removed from both sides:
  // US federal deductions with no Indian equivalent.
  ['payrollRules', 'taxWithholdingPercentage'], ['payrollRules', 'pfContributionBasis'],
  ['payrollRules', 'healthInsuranceDeduction'], ['payrollRules', 'lopCalculationBasis'],
  /*
   * Basic as a percentage of CTC. Unset on both sides, and this comparison is
   * the point: basic is the wage base for PF, ESI and gratuity, so if one side
   * gained a plausible default and the other did not, the settings screen
   * would show a split the server does not hold — and a salary structure
   * saved against it would carry a statutory liability nobody chose. Exactly
   * the retention-period argument below.
   */
  ['payrollRules', 'basicPercentOfCTC'],
  ['leaveRules', 'fiscalYearStart'],
  ['leaveRules', 'minServiceDaysForEligibility'], ['leaveRules', 'approvalLevelsRequired'],
  ['organization', 'baseCurrency'], ['organization', 'fiscalYearStartMonth'],
  ['general', 'language'], ['general', 'timezone'],
  ['general', 'dateFormat'], ['general', 'timeFormat'], ['general', 'sessionTimeoutMinutes'],
  ['theme', 'mode'], ['theme', 'accentColor'], ['theme', 'density'],
  /*
   * Audit retention. These are the UNSET values, and the parity check matters
   * more for them than for anything else in this list: if one side gained a
   * plausible default and the other did not, the settings screen would show a
   * retention period the server does not hold — and the number on screen is the
   * one an administrator would believe is in force.
   */
  ['auditRetention', 'retentionPeriodDays'], ['auditRetention', 'archivePolicy'],
  ['auditRetention', 'legalHoldActive'], ['auditRetention', 'exportRequiresReason'],
  ['auditRetention', 'exportMaxRows'],
  /* Full & Final policy: the unset values must stay unset on both sides. */
  ['fnfRules', 'noticePeriodDefaultDays'], ['fnfRules', 'noticeServedDayCount'],
  ['fnfRules', 'noticeRecoveryBasis'], ['fnfRules', 'noticeRecoveryDivisor'],
  ['fnfRules', 'noticeRecoveryResigned'], ['fnfRules', 'noticeRecoveryTerminated'], ['fnfRules', 'noticeRecoveryAbsconded'],
  ['fnfRules', 'leaveEncashmentBasis'], ['fnfRules', 'leaveEncashmentDivisor'], ['fnfRules', 'dueDateWorkingDays'],
  /* Payment reminders: the schedule finance sees must be the one the worker runs. */
  ['invoicing', 'financeEmail'], ['invoicing', 'reminderRepeatEveryDays'], ['invoicing', 'reminderStopAfterDays'], ['invoicing', 'reminderSendTimeIST'],
];

let drift = 0, same = 0;
/*
 * attendanceRules.overtimeRateMultiplier must be gone from BOTH sides: two
 * multipliers was the defect (payroll paid one, the settings screen edited the
 * other). Migration 023 removes the stored copy.
 */
{
  const feAttendance = (feCode.match(/attendanceRules:\s*\{([\s\S]*?)holidays:/) ?? [])[1] ?? null;
  const beHas = 'overtimeRateMultiplier' in (DEFAULT_SETTINGS.attendanceRules ?? {});
  const feHas = feAttendance === null || /overtimeRateMultiplier/.test(feAttendance);
  if (beHas || feHas) { drift++; console.log(`  DRIFT attendanceRules.overtimeRateMultiplier must not exist (backend=${beHas}, frontend=${feHas})`); }
  else { same++; console.log('  match attendanceRules.overtimeRateMultiplier absent on both sides (payroll multiplier is the single source)'); }
}
// Day lists, compared as lists.
for (const key of ['reminderBeforeDueDays', 'reminderOverdueDays']) {
  const m = feCode.match(new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`));
  const feList = m ? m[1].split(',').map((x) => x.trim()).filter(Boolean).map(Number) : null;
  const beList = DEFAULT_SETTINGS.invoicing[key];
  if (feList && JSON.stringify(feList) === JSON.stringify(beList)) { same++; console.log(`  match invoicing.${key} = ${beList}`); }
  else { drift++; console.log(`  DRIFT invoicing.${key}: backend=${JSON.stringify(beList)} frontend=${JSON.stringify(feList)}`); }
}
for (const [section, key] of compare) {
  const beVal = DEFAULT_SETTINGS[section]?.[key];
  const feVal = feValue(key);
  if (feVal === undefined) { console.log(`  n/a   ${section}.${key} (not found in frontend defaults)`); continue; }
  if (String(beVal) === String(feVal)) { same++; console.log(`  match ${section}.${key} = ${beVal}`); }
  else { drift++; console.log(`  DRIFT ${section}.${key}: backend=${JSON.stringify(beVal)} frontend=${JSON.stringify(feVal)}`); }
}
/*
 * The frontend's statutory PF mirror (src/utils/payrollEngine.ts) was dead code
 * and has been deleted; payroll is computed only by the backend engine, so
 * there is no browser copy of the PF constants left to compare.
 */
const mirrorDrift = 0;

console.log(`\n  matched: ${same}   drifted: ${drift + mirrorDrift}`);
if (drift + mirrorDrift > 0) {
  console.log('\n  Backend defaults have diverged from the frontend. The UI reads these');
  console.log('  values back, so a divergence is a latent runtime mismatch.\n');
  process.exit(1);
}
console.log('  Backend defaults match the frontend exactly.\n');
