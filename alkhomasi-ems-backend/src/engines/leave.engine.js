import { eachDateBetween, daysBetweenInclusive, todayKey, dayNameOf, isValidDateKey, currentYear } from '../utils/dates.js';
import { LEAVE_FINAL_APPROVED, LEAVE_MANAGER_APPROVED, LEAVE_GRANTED_STATUSES } from '../models/leave.model.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Leave rules engine.
 *
 * Quotas, notice periods, eligibility, and approval depth all come from
 * SystemSettings.leaveRules. Day counts here are authoritative — the client may
 * preview a figure while a user fills the form, but the server recomputes and
 * stores its own value.
 */

// Requests that still consume entitlement: awaiting a decision, or granted.
// Lines elsewhere that read 'Approved' refer to a per-STEP outcome
// (managerApproval.status / hrApproval.status), which is a different field.
const ACTIVE_STATUSES = ['Pending', LEAVE_MANAGER_APPROVED, LEAVE_FINAL_APPROVED];
const CONSUMING_STATUSES = LEAVE_GRANTED_STATUSES;
const PENDING_STATUSES = ['Pending', 'Manager Approved'];

export function isWeekendDay(dateKey, weekendDays = ['Saturday', 'Sunday']) {
  const name = dayNameOf(dateKey).toLowerCase();
  return weekendDays.some((day) => {
    const normalised = day.toLowerCase();
    return normalised === name || normalised === name.slice(0, 3);
  });
}

/**
 * Working days consumed by a leave span, excluding weekends and holidays.
 * A half-day request consumes 0.5 days — or nothing when that day is itself a
 * weekend or holiday, exactly as a full day would.
 */
export function calculateWorkingDays({ startDate, endDate, halfDay = 'None', weekendDays = ['Saturday', 'Sunday'], holidays = [] }) {
  return workingDatesOf({ startDate, endDate, weekendDays, holidays }).length * (isHalfDay(halfDay) ? 0.5 : 1);
}

function isHalfDay(halfDay) {
  return Boolean(halfDay) && halfDay !== 'None';
}

/** The working dates (not weekend, not holiday) in an inclusive range. */
export function workingDatesOf({ startDate, endDate, weekendDays = ['Saturday', 'Sunday'], holidays = [] }) {
  if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) return [];
  if (startDate > endDate) return [];

  const holidaySet = new Set((holidays || []).map((h) => (typeof h === 'string' ? h : h.date)));
  return eachDateBetween(startDate, endDate).filter(
    (dateKey) => !isWeekendDay(dateKey, weekendDays) && !holidaySet.has(dateKey)
  );
}

/**
 * Per-date leave coverage of a request within [from, to], as a Map of
 * date -> fraction of the day (1, or 0.5 for a half-day). Weekends and
 * holidays are never covered, because they are never charged.
 */
export function leaveCoverageInRange(request, { from, to, weekendDays, holidays } = {}) {
  const startDate = from && request.startDate < from ? from : request.startDate;
  const endDate = to && request.endDate > to ? to : request.endDate;
  const fraction = isHalfDay(request.halfDay) ? 0.5 : 1;
  return new Map(workingDatesOf({ startDate, endDate, weekendDays, holidays }).map((d) => [d, fraction]));
}

/**
 * Leave years are calendar years (the balance year is a request's date's
 * YYYY). A request spanning 31 December is charged per year: the working days
 * falling in each year come from that year's balance. Returns
 * `[{ year, days }]` in year order, omitting years with no working day.
 */
export function splitByLeaveYear({ startDate, endDate, halfDay = 'None', weekendDays = ['Saturday', 'Sunday'], holidays = [] }) {
  const fraction = isHalfDay(halfDay) ? 0.5 : 1;
  const byYear = new Map();
  for (const date of workingDatesOf({ startDate, endDate, weekendDays, holidays })) {
    const year = Number(date.slice(0, 4));
    byYear.set(year, (byYear.get(year) ?? 0) + fraction);
  }
  return [...byYear].sort((a, b) => a[0] - b[0]).map(([year, days]) => ({ year, days }));
}

/**
 * Days a request charges to one leave year: its stored `yearSplit` when it
 * has one; a request filed before the split existed (no `yearSplit`) is
 * charged wholly to its start year, exactly as it always was.
 */
export function daysChargedToYear(request, year) {
  const target = Number(year);
  if (Array.isArray(request.yearSplit) && request.yearSplit.length) {
    return request.yearSplit.filter((entry) => Number(entry.year) === target).reduce((sum, entry) => sum + (entry.days || 0), 0);
  }
  return Number(String(request.startDate).slice(0, 4)) === target ? (request.totalDays || 0) : 0;
}

/** "Earned Leave needs 7 days' notice" — the notice rule a back-dated request skipped, or null when the type needs none. */
export function noticeRuleText(rule) {
  const days = rule?.advanceNoticeDays ?? 0;
  if (!(days > 0)) return null;
  return `${rule.name} needs ${days} ${days === 1 ? "day's" : "days'"} notice`;
}

/** Finds a configured leave type by code or display name (case-insensitive). */
/**
 * Resolves a stored leave type to its configured rule, matching EXACTLY.
 *
 * Deliberately stricter than `findLeaveTypeRule`, which ends with a substring
 * match. Fuzzy matching is reasonable for user input — someone typing "annual"
 * should find "Annual Paid Time Off (PTO)" — but it is not safe for rewriting
 * stored data: a substring can match more than one configured type, and a
 * migration that guesses wrong writes a wrong value permanently and silently.
 *
 * Returns the rule, or null. Callers rewriting data must treat null as a reason
 * to stop, not as a reason to skip the row.
 */
export function normaliseLeaveType(leaveType, leaveRules = {}) {
  const types = leaveRules.leaveTypes || [];
  const needle = String(leaveType ?? '').toLowerCase().trim();
  if (!needle) return null;

  return types.find(
    (rule) =>
      rule.code?.toLowerCase() === needle ||
      rule.name?.toLowerCase() === needle ||
      rule.id?.toLowerCase() === needle
  ) ?? null;
}

/**
 * Resolves user-supplied input to a configured rule.
 *
 * Exact matching is tried FIRST, via `normaliseLeaveType`, so there is exactly
 * one place that decides what a leave type is and every write path — the API,
 * the seed, the migration — agrees by construction.
 *
 * A substring pass follows, because the client submits display names and users
 * type partial ones. It requires exactly ONE candidate: an ambiguous substring
 * returns null rather than silently picking the first configured type that
 * happens to contain it. The old implementation returned the first match, so
 * adding a leave type whose name contained an existing one would have quietly
 * changed which type existing input resolved to.
 */
export function findLeaveTypeRule(leaveType, leaveRules = {}) {
  const exact = normaliseLeaveType(leaveType, leaveRules);
  if (exact) return exact;

  const needle = String(leaveType ?? '').toLowerCase().trim();
  if (!needle) return undefined;

  const candidates = (leaveRules.leaveTypes || []).filter((rule) =>
    rule.name?.toLowerCase().includes(needle)
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}


/** Carry-forward statuses a balance reports (`carryStatus`). */
export const CARRY_STATUS = Object.freeze({
  // The type carries nothing (limit 0).
  NONE: 'none',
  // Settings › Leave Rules has no carry-forward start year: nothing is applied.
  NOT_CONFIGURED: 'not-configured',
  // A year before the start year: the system never tracked it, so nothing carries.
  BEFORE_START: 'before-start',
  // Joined in this year or later: there is no prior year to carry from.
  JOINED: 'joined',
  // The start year's opening balance, as HR recorded it.
  RECORDED: 'recorded',
  // The start year's opening balance is not recorded (here or earlier in the chain).
  NOT_RECORDED: 'not-recorded',
  // Derived from the previous year's remaining balance.
  CARRIED: 'carried',
});

const round1 = (n) => Math.round(n * 10) / 10;
const yearOf = (dateKey) => (isValidDateKey(String(dateKey ?? '')) ? Number(String(dateKey).slice(0, 4)) : null);

/** The configured carry-forward start year, or null when not set up. */
export function carryForwardFromYearOf(leaveRules = {}) {
  const raw = leaveRules.carryForwardFromYear;
  if (raw === null || raw === undefined || raw === '') return null;
  const year = Number(raw);
  return Number.isInteger(year) ? year : null;
}

/** Used and pending days a type's requests charge to one leave year. */
function usageInYear(requests, code, year) {
  let used = 0;
  let pending = 0;
  for (const request of requests) {
    if (request.leaveType !== code) continue;
    const days = daysChargedToYear(request, year);
    if (!(days > 0)) continue;
    if (CONSUMING_STATUSES.includes(request.status)) used += days;
    else if (PENDING_STATUSES.includes(request.status)) pending += days;
  }
  return { used, pending };
}

/**
 * Days carried INTO `year` for one type, as `{ days, status }`. `days` is
 * null when the figure is not known (opening balance not recorded, or
 * carry-forward not set up); it is never guessed.
 *
 * The chain starts at the configured start year, whose carry-in is the
 * opening balance HR recorded; each later year carries
 * min(limit, max(0, remaining of the year before)), and that remaining
 * includes its own carry-in. Someone who joined in a year carries nothing
 * into it, and their chain starts there with no opening balance needed.
 */
function carryInto({ rule, year, requests, fromYear, joinYear, openings }) {
  const limit = rule.carryForwardLimitDays ?? 0;
  if (!(limit > 0)) return { days: 0, status: CARRY_STATUS.NONE };
  if (fromYear == null) return { days: null, status: CARRY_STATUS.NOT_CONFIGURED };
  if (joinYear != null && joinYear >= year) return { days: 0, status: CARRY_STATUS.JOINED };
  if (year < fromYear) return { days: 0, status: CARRY_STATUS.BEFORE_START };

  let carry;
  let firstYear = fromYear;
  if (joinYear != null && joinYear >= fromYear) {
    carry = { days: 0, status: CARRY_STATUS.JOINED };
    firstYear = joinYear;
  } else {
    const opening = openings.find((o) => o.leaveType === rule.code && Number(o.year) === fromYear);
    carry = opening && Number.isFinite(Number(opening.days))
      ? { days: Math.min(limit, Math.max(0, Number(opening.days))), status: CARRY_STATUS.RECORDED }
      : { days: null, status: CARRY_STATUS.NOT_RECORDED };
  }
  for (let y = firstYear; y < year; y += 1) {
    if (carry.days === null) return { days: null, status: CARRY_STATUS.NOT_RECORDED };
    const { used, pending } = usageInYear(requests, rule.code, y);
    const remaining = (rule.annualQuotaDays ?? 0) + carry.days - used - pending;
    carry = { days: round1(Math.min(limit, Math.max(0, remaining))), status: CARRY_STATUS.CARRIED };
  }
  return carry;
}

/**
 * Per-type balances for one calendar leave year (January–December):
 * total = annual quota + days carried in; remaining = total − approved − pending.
 * Pending requests are held separately so days awaiting approval cannot be
 * spent twice.
 *
 * Pure: the employee's requests (every year, for the carry chain), their
 * recorded opening balances and join date are inputs. `carriedInDays` is null
 * when it is not known; the total then holds the quota only and `carryStatus`
 * says why.
 */
export function calculateLeaveBalances({
  leaveRequests = [], leaveRules = {}, fiscalYear = currentYear(), openingBalances = [], joinDate = null,
}) {
  const types = leaveRules.leaveTypes || [];
  const year = Number(fiscalYear);
  const fromYear = carryForwardFromYearOf(leaveRules);
  const joinYear = yearOf(joinDate);

  return types.map((rule) => {
    // Per-year charge: a year-spanning request counts only its days in this year.
    const { used, pending } = usageInYear(leaveRequests, rule.code, year);
    const quotaDays = rule.annualQuotaDays ?? 0;
    const carry = carryInto({ rule, year, requests: leaveRequests, fromYear, joinYear, openings: openingBalances || [] });
    const totalDays = round1(quotaDays + (carry.days ?? 0));

    return {
      leaveType: rule.code,
      leaveTypeName: rule.name,
      color: rule.color,
      isPaid: rule.isPaid,
      leaveYear: year,
      quotaDays,
      carriedInDays: carry.days,
      carryStatus: carry.status,
      carryForwardLimitDays: rule.carryForwardLimitDays ?? 0,
      carryForwardFromYear: fromYear,
      totalDays,
      usedDays: round1(used),
      pendingDays: round1(pending),
      remainingDays: round1(totalDays - used - pending),
    };
  });
}

/** Why carry-forward did not count towards a balance, for a refusal; or ''. */
export function carryNote(balance) {
  if (balance?.carryStatus !== CARRY_STATUS.NOT_RECORDED) return '';
  return ` The days carried forward into ${balance.leaveYear} are not recorded yet, so only the ${balance.quotaDays}-day quota counts; HR can record the opening balance.`;
}

/**
 * Whether applying for this type spends a balance. An unpaid type with no
 * quota (Loss of Pay) has nothing to spend: it is taken unpaid, so a
 * "0 remaining" balance must not refuse it.
 */
export function drawsFromBalance(rule) {
  return !(rule && rule.isPaid === false && !(rule.annualQuotaDays > 0));
}

/**
 * Full validation for a new leave application. Throws the first failure as a
 * 4xx ApiError; returns the authoritative computed day count on success.
 */
export function validateLeaveRequest({
  employee,
  leaveType,
  startDate,
  endDate,
  halfDay = 'None',
  reason,
  documentName,
  existingRequests = [],
  leaveRules = {},
  weekendDays = ['Saturday', 'Sunday'],
  holidays = [],
  currentDate = todayKey(),
  excludeRequestId = null,
  openingBalances = [],
}) {
  if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) {
    throw ApiError.badRequest('Start date and end date must be valid calendar dates (YYYY-MM-DD).');
  }
  if (startDate > endDate) {
    throw ApiError.badRequest('The leave end date cannot fall before the start date.');
  }

  const rule = findLeaveTypeRule(leaveType, leaveRules);
  if (!rule) {
    const available = (leaveRules.leaveTypes || []).map((t) => t.code).join(', ');
    throw ApiError.badRequest(`"${leaveType}" is not a configured leave type. Available types: ${available || 'none'}.`);
  }

  if (halfDay !== 'None' && startDate !== endDate) {
    throw ApiError.badRequest('A half-day request must start and end on the same date.');
  }

  // Minimum service period before an employee becomes eligible for leave.
  const minServiceDays = leaveRules.minServiceDaysForEligibility ?? 0;
  if (minServiceDays > 0 && employee?.joinDate) {
    const served = daysBetweenInclusive(employee.joinDate, currentDate);
    if (served < minServiceDays) {
      throw ApiError.badRequest(
        `You become eligible to apply for leave after ${minServiceDays} days of service. You have completed ${Math.max(0, served)} days.`
      );
    }
  }

  // Leave is only for days of employment.
  if (employee?.joinDate && startDate < employee.joinDate) {
    throw ApiError.badRequest(`Leave cannot start before the joining date (${employee.joinDate.split('-').reverse().join('/')}).`);
  }
  if (employee?.exitDate && endDate > employee.exitDate) {
    throw ApiError.badRequest(`Leave cannot run past the last working day (${employee.exitDate.split('-').reverse().join('/')}).`);
  }

  /*
   * Advance notice applies to leave that has not started: a request starting
   * today or later must meet it, or is refused. A back-dated request (start
   * before today) is allowed and flagged to the approver with the rule it
   * would have needed (product decision).
   */
  const noticeDays = rule.advanceNoticeDays ?? 0;
  const backDated = startDate < currentDate;
  if (noticeDays > 0 && !backDated) {
    const notice = daysBetweenInclusive(currentDate, startDate) - 1;
    if (notice < noticeDays) {
      throw ApiError.badRequest(
        `${rule.name} requires at least ${noticeDays} day(s) of advance notice. This request gives ${Math.max(0, notice)} day(s).`
      );
    }
  }

  if (rule.requireMedicalCertificate && !documentName) {
    throw ApiError.badRequest(`${rule.name} requires a supporting medical certificate to be attached.`);
  }

  if (!reason || reason.trim().length < 5) {
    throw ApiError.badRequest('Please provide a reason of at least 5 characters for this leave request.');
  }

  // Overlap check against the employee's own active requests.
  const requestedDates = new Set(eachDateBetween(startDate, endDate));
  const overlapping = existingRequests.find((request) => {
    if (excludeRequestId && String(request._id ?? request.id) === String(excludeRequestId)) return false;
    if (!ACTIVE_STATUSES.includes(request.status)) return false;
    return eachDateBetween(request.startDate, request.endDate).some((date) => requestedDates.has(date));
  });

  if (overlapping) {
    throw ApiError.conflict(
      `This request overlaps an existing ${overlapping.status.toLowerCase()} leave from ${overlapping.startDate} to ${overlapping.endDate}.`
    );
  }

  const calculatedDays = calculateWorkingDays({ startDate, endDate, halfDay, weekendDays, holidays });
  if (calculatedDays <= 0) {
    throw ApiError.badRequest(
      'The selected range contains no working days — it falls entirely on weekends or public holidays.'
    );
  }

  const yearSplit = splitByLeaveYear({ startDate, endDate, halfDay, weekendDays, holidays });

  // Balance check per leave year, unless the policy explicitly permits negative balances.
  if (!leaveRules.allowNegativeBalance && drawsFromBalance(rule)) {
    const shortfall = yearShortfall({
      yearSplit, rule, leaveRequests: existingRequests, leaveRules, excludeRequestId, openingBalances, joinDate: employee?.joinDate ?? null,
    });
    if (shortfall) throw ApiError.badRequest(shortfallMessage({ shortfall, rule, yearSplit, calculatedDays }));
  }

  return { calculatedDays, rule, yearSplit, backDated, noticeRule: backDated ? noticeRuleText(rule) : null };
}

/**
 * The first leave year the request would overdraw, as
 * `{ year, days, available, balance, later }`, or null.
 *
 * Each year in `yearSplit` is checked with this request included, so days it
 * takes in one year also reduce what carries into the next. Later years that
 * already hold leave of this type are checked too (`later: true`): a request
 * may not take days a later, already-filed request is counting on through
 * carry-forward. `available` is what the year could still give this request.
 */
export function yearShortfall({
  yearSplit, rule, leaveRequests, leaveRules, excludeRequestId = null, openingBalances = [], joinDate = null,
}) {
  const others = excludeRequestId
    ? leaveRequests.filter((r) => String(r._id ?? r.id) !== String(excludeRequestId))
    : leaveRequests;
  if (!yearSplit?.length) return null;
  const candidate = { leaveType: rule.code, status: 'Pending', yearSplit, startDate: `${yearSplit[0].year}-01-01` };
  const balanceOf = (requests, year) => calculateLeaveBalances({ leaveRequests: requests, leaveRules, fiscalYear: year, openingBalances, joinDate })
    .find((b) => b.leaveType === rule.code);

  for (const { year, days } of yearSplit) {
    const withThis = balanceOf([...others, candidate], year);
    if (withThis && withThis.remainingDays < 0) {
      return { year, days, available: round1(withThis.remainingDays + days), balance: withThis, later: false };
    }
  }

  // Only a type that carries forward links one year to the next.
  if (!((rule.carryForwardLimitDays ?? 0) > 0)) return null;
  const lastSplit = yearSplit[yearSplit.length - 1].year;
  const laterYears = [...new Set(others
    .filter((r) => r.leaveType === rule.code && ACTIVE_STATUSES.includes(r.status))
    .flatMap((r) => (Array.isArray(r.yearSplit) && r.yearSplit.length ? r.yearSplit.map((e) => Number(e.year)) : [yearOf(r.startDate)]))
    .filter((y) => y != null && y > lastSplit))].sort((a, b) => a - b);
  for (const year of laterYears) {
    const withThis = balanceOf([...others, candidate], year);
    const without = balanceOf(others, year);
    if (withThis && without && withThis.remainingDays < 0 && without.remainingDays >= 0) {
      return { year, days: 0, available: 0, balance: withThis, later: true };
    }
  }
  return null;
}

/** The refusal for a `yearShortfall`, naming the year (and why carry-forward did not help). */
export function shortfallMessage({ shortfall, rule, yearSplit, calculatedDays }) {
  const { year, days, available, balance } = shortfall;
  const note = carryNote(balance);
  if (shortfall.later) {
    return `Insufficient ${rule.name} balance: this request would reduce the days carried forward into ${year}, `
      + `and the ${rule.name} already requested for ${year} would no longer be covered.${note}`;
  }
  const free = Math.max(0, available);
  const alreadyPending = round1(balance.pendingDays - days);
  return yearSplit.length > 1
    ? `Insufficient ${rule.name} balance for ${year}. This request uses ${days} day(s) in ${year} but only ${free} remain for ${year} (${alreadyPending} already pending).${note}`
    : `Insufficient ${rule.name} balance for ${year}. Requested ${calculatedDays} day(s) but only ${free} remain (${alreadyPending} already pending).${note}`;
}

/**
 * Applies an approval or rejection to a request and returns the resulting
 * status. Enforces stage ordering (manager before HR) and honours the
 * configured number of approval levels.
 */
export function applyApprovalDecision({ request, stage, action, approverName, approverId, comments, rejectionReason, leaveRules = {} }) {
  // Defaults to single-tier, matching settings.defaults.js and the schema
  // default. This used to fall back to 2, so a caller that passed no leave
  // rules silently got two-tier behaviour under a single-tier policy.
  const levelsRequired = leaveRules.approvalLevelsRequired ?? 1;
  const nowIso = new Date().toISOString();

  if ([LEAVE_FINAL_APPROVED, 'Rejected', 'Cancelled'].includes(request.status)) {
    throw ApiError.conflict(`This leave request is already ${request.status.toLowerCase()} and cannot be changed.`);
  }

  if (stage === 'HR' && levelsRequired === 2 && request.managerApproval?.status !== 'Approved') {
    throw ApiError.badRequest('Manager approval must be recorded before HR can act on this request.');
  }

  if (stage === 'Manager' && request.managerApproval?.status !== 'Pending') {
    throw ApiError.conflict(`Manager approval has already been recorded as "${request.managerApproval.status}".`);
  }

  // Two-tier approval means two people: the manager-stage approver cannot also sign off as HR.
  if (
    stage === 'HR'
    && levelsRequired === 2
    && request.managerApproval?.approverId
    && approverId
    && String(request.managerApproval.approverId) === String(approverId)
  ) {
    throw ApiError.forbidden('You recorded the manager approval for this request, so a different person must give the HR approval.');
  }

  const step = {
    role: stage,
    approverId: approverId || null,
    approverName: approverName || '',
    status: action === 'Approve' ? 'Approved' : 'Rejected',
    updatedAt: nowIso,
    decidedAt: nowIso,
    comments: comments || rejectionReason || '',
  };

  if (stage === 'Manager') request.managerApproval = step;
  else request.hrApproval = step;

  if (action === 'Reject') {
    request.status = 'Rejected';
    request.rejectionReason = rejectionReason || comments || 'No reason supplied.';
    request.approvedBy = approverName || '';
    return request;
  }

  if (stage === 'Manager') {
    if (levelsRequired === 1) {
      /*
       * Single-tier policy finalises here — but it says so explicitly.
       *
       * The HR step previously stayed 'Pending' forever while the request read
       * as approved, so a reader could not tell whether HR had signed off, was
       * still to, or was never going to. Recording 'Not Required' states which
       * of those it is, on the record, rather than leaving a manager decision
       * to silently finalise something that looks half-finished.
       */
      request.status = LEAVE_FINAL_APPROVED;
      request.hrApproval = {
        role: 'HR',
        status: 'Not Required',
        comments: 'Single-tier approval is configured, so no HR decision is required.',
        decidedAt: new Date().toISOString(),
      };
    } else {
      request.status = LEAVE_MANAGER_APPROVED;
    }
  } else {
    request.status = LEAVE_FINAL_APPROVED;
  }

  if (request.status === LEAVE_FINAL_APPROVED) request.approvedBy = approverName || '';
  return request;
}

/** Only future-dated, not-yet-finalised requests may be withdrawn. */
export function assertCanCancel(request, currentDate = todayKey()) {
  if (['Cancelled', 'Rejected'].includes(request.status)) {
    throw ApiError.conflict(`This request is already ${request.status.toLowerCase()}.`);
  }
  if (request.startDate <= currentDate && request.status === LEAVE_FINAL_APPROVED) {
    throw ApiError.badRequest('Approved leave that has already started cannot be cancelled. Contact HR for an adjustment.');
  }
}

export default {
  CARRY_STATUS,
  carryForwardFromYearOf,
  carryNote,
  shortfallMessage,
  splitByLeaveYear,
  daysChargedToYear,
  noticeRuleText,
  yearShortfall,
  calculateWorkingDays,
  workingDatesOf,
  leaveCoverageInRange,
  calculateLeaveBalances,
  validateLeaveRequest,
  applyApprovalDecision,
  findLeaveTypeRule,
  drawsFromBalance,
  assertCanCancel,
};
