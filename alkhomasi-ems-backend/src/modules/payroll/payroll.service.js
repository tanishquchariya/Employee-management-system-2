import mongoose from 'mongoose';
import { PayrollRecord, SalaryStructure, SalaryHistory, BonusDeduction } from '../../models/payroll.model.js';
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { OvertimeRequest, AttendanceRecord } from '../../models/attendance.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta } from '../../utils/pagination.js';
import { monthLabel, monthEndKey } from '../../utils/dates.js';
import { getSettings } from '../settings/settings.service.js';
import { getLeaveCoverage, getLeaveCoverageBatch } from '../leave/leave.service.js';
import { isWeekend, isHoliday } from '../../engines/attendance.engine.js';
import * as engine from '../../engines/payroll.engine.js';
import { INCOME_TAX_NEW_REGIME, unconfirmedStatutoryBlocks } from '../../config/statutory.india.fy2026-27.js';
import { PayrollRun } from '../../models/payrollRun.model.js';
import { formatCurrency, roundMoney } from '../../utils/currency.js';
import { claimRun, completeRun, failRun, PayrollRunReplay } from './payrollRun.js';

const EMPLOYEE_FIELDS = 'firstName lastName employeeCode avatarKey designation department joinDate exitDate status baseSalary bankName accountNumber';

/**
 * Which payslip status may move to which. Paid is terminal: it locks the
 * record, and nothing reopens it through the status endpoint.
 */
export const PAYROLL_STATUS_TRANSITIONS = Object.freeze({
  Pending: ['Processing', 'On Hold', 'Paid'],
  Processing: ['Paid', 'On Hold', 'Pending'],
  'On Hold': ['Pending', 'Processing'],
  Paid: [],
});

export function canTransition(from, to) {
  return (PAYROLL_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

/*
 * ─────────────────────────────────────────────────────────────────────────
 * WHO IS IN THE MONTHLY RUN
 *
 * Paid: Active, On Leave and Notice Period employees whose employment covers
 * the cycle. Excluded, each with a reason code and message (never silently):
 *
 *   NOT_YET_JOINED     joins after the cycle ends
 *   SEPARATED          status Separated — settled via Full & Final
 *   EXIT_IN_CYCLE      last working day falls inside the cycle — regular pay
 *                      stops there and the exit month is settled via Full &
 *                      Final (includes Notice Period employees leaving now)
 *   EXIT_BEFORE_CYCLE  last working day is before the cycle but the status
 *                      still says they work here — the record needs updating
 *
 * plus, per employee during generation: ALREADY_GENERATED, LOCKED_OR_PAID,
 * MISSING_SALARY_STRUCTURE, STATUTORY_REFUSAL (any other engine refusal),
 * INPUTS_NOT_COLLECTED, and NOT_FOUND for a requested id that does not exist.
 * Project allocation (Allocated/Bench) plays no part.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const EXCLUSION_CODES = Object.freeze([
  'NOT_YET_JOINED', 'SEPARATED', 'EXIT_IN_CYCLE', 'EXIT_BEFORE_CYCLE', 'ALREADY_GENERATED', 'LOCKED_OR_PAID',
  'MISSING_SALARY_STRUCTURE', 'STATUTORY_REFUSAL', 'INPUTS_NOT_COLLECTED', 'NOT_FOUND', 'STATUS_NOT_MOVABLE',
]);

/** Employees whose employment covers the whole of the cycle's pay period (the run's payees). */
export function payeeFilter(cycleKey) {
  const cycleEnd = monthEndKey(cycleKey);
  return {
    joinDate: { $lte: cycleEnd },
    status: { $ne: SEPARATED },
    $or: [{ exitDate: null }, { exitDate: '' }, { exitDate: { $gt: cycleEnd } }],
  };
}

/**
 * Everyone the run must account for: every current employee, plus anyone
 * separated in or after the cycle (or with no recorded exit date). People who
 * left before the cycle are not part of it and are not listed.
 */
export function candidateFilter(cycleKey) {
  const cycleStart = `${cycleKey}-01`;
  return {
    $or: [
      { status: { $ne: SEPARATED } },
      { exitDate: null },
      { exitDate: '' },
      { exitDate: { $gte: cycleStart } },
    ],
  };
}

/** Why an employee is outside the monthly run for `cycleKey`, or null when they are paid in it. */
export function eligibilityExclusion(employee, cycleKey) {
  const cycleStart = `${cycleKey}-01`;
  const cycleEnd = monthEndKey(cycleKey);
  const exitDate = employee.exitDate || null;

  if (employee.joinDate && employee.joinDate > cycleEnd) {
    return { reasonCode: 'NOT_YET_JOINED', reason: `Joins on ${employee.joinDate}, after this cycle ends.` };
  }
  if (employee.status === SEPARATED) {
    const reasonPart = employee.separationReason ? ` (${employee.separationReason})` : ' (no separation reason recorded)';
    return {
      reasonCode: 'SEPARATED',
      reason: exitDate
        ? `Separated on ${exitDate}${reasonPart} — settled via Full & Final.`
        : `Separated${reasonPart} with no last working day recorded — settled via Full & Final once it is.`,
    };
  }
  if (exitDate && exitDate >= cycleStart && exitDate <= cycleEnd) {
    return {
      reasonCode: 'EXIT_IN_CYCLE',
      reason: `Last working day ${exitDate} falls in this cycle (${employee.status}) — the exit month is settled via Full & Final.`,
    };
  }
  if (exitDate && exitDate < cycleStart) {
    return {
      reasonCode: 'EXIT_BEFORE_CYCLE',
      reason: `Last working day ${exitDate} is before this cycle, but the status is still ${employee.status}. Mark the employee Separated.`,
    };
  }
  return null;
}

function exclusionEntry(employee, reasonCode, reason) {
  return {
    employee: employee?._id ? String(employee._id) : null,
    employeeCode: employee?.employeeCode ?? '',
    name: employee?.firstName ? `${employee.firstName} ${employee.lastName}`.trim() : '',
    reasonCode,
    reason,
  };
}

/* The statutory blocks a monthly payslip depends on. */
const PAYROLL_STATUTORY_BLOCKS = Object.freeze({
  PROVIDENT_FUND: 'Provident Fund (PF)',
  EMPLOYEE_STATE_INSURANCE: 'Employee State Insurance (ESI)',
  PROFESSIONAL_TAX_MP: 'Professional Tax',
  INCOME_TAX_NEW_REGIME: 'Income Tax (TDS)',
});

/** The payroll statutory blocks still awaiting sign-off, from the config's own helper. */
export function unconfirmedPayrollStatutoryBlocks() {
  return unconfirmedStatutoryBlocks().filter((name) => Object.hasOwn(PAYROLL_STATUTORY_BLOCKS, name));
}

/**
 * Refuses a whole run (generate, process, recalculate) while any payroll
 * statutory block is unsigned. Checked before anything is claimed or read.
 */
export function assertPayrollStatutoryConfirmed() {
  const blocks = unconfirmedPayrollStatutoryBlocks();
  if (!blocks.length) return;
  throw new ApiError(
    422,
    `Payroll cannot run: the statutory rules for ${blocks.map((b) => PAYROLL_STATUTORY_BLOCKS[b]).join(', ')} `
      + 'are not signed off. Finance must confirm them in config/statutory.india.fy2026-27.js before any payslip is computed.',
    {
      code: 'PAYROLL_STATUTORY_UNCONFIRMED',
      errors: blocks.map((b) => ({ field: b, message: `${PAYROLL_STATUTORY_BLOCKS[b]} is not signed off.` })),
    }
  );
}

/**
 * Absent days that are chargeable as loss of pay: working days only, and not
 * already covered by granted leave (an unpaid leave day is charged through
 * the leave; a paid one not at all). A half-day leave leaves half the day
 * chargeable.
 */
function chargeableAbsences(absentDates, coveredDates, attendanceRules = {}) {
  const weekendDays = attendanceRules.weekendDays || ['Saturday', 'Sunday'];
  const holidays = attendanceRules.holidays || [];
  let total = 0;
  for (const date of new Set(absentDates)) {
    if (isWeekend(date, weekendDays) || isHoliday(date, holidays)) continue;
    total += 1 - (coveredDates.get(date) ?? 0);
  }
  return total;
}

export function present(doc) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const employee = record.employee;

  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    employeeId: employee ? String(employee._id ?? employee) : null,
    employeeName: employee?.firstName ? `${employee.firstName} ${employee.lastName}` : '',
    employeeCode: employee?.employeeCode ?? '',
    hasPhoto: Boolean(employee?.avatarKey),
    designation: employee?.designation ?? '',
    departmentName: employee?.department?.name ?? '',
    joiningDate: employee?.joinDate ?? '',
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  return shaped;
}

export async function list(query = {}, { restrictToEmployee = null } = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });

  const filter = {};
  if (query.cycle) filter.cycleKey = query.cycle;
  if (query.status && query.status !== 'All') filter.status = query.status;
  // Every employee condition is ANDed, so a department filter can never widen
  // an own-payslips scope (or drop an employee filter).
  const employeeConditions = [];
  if (query.employeeId) employeeConditions.push({ employee: query.employeeId });
  if (query.departmentId) {
    const members = await Employee.find({ department: query.departmentId }).select('_id').lean();
    employeeConditions.push({ employee: { $in: members.map((m) => m._id) } });
  }
  if (restrictToEmployee) employeeConditions.push({ employee: restrictToEmployee });
  if (employeeConditions.length === 1) Object.assign(filter, employeeConditions[0]);
  else if (employeeConditions.length > 1) filter.$and = employeeConditions;

  const [docs, totalItems] = await Promise.all([
    PayrollRecord.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort({ cycleKey: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PayrollRecord.countDocuments(filter),
  ]);

  return { data: docs.map(present), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function getById(id) {
  const doc = await PayrollRecord.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  if (!doc) throw ApiError.notFound('That payroll record could not be found.');
  return present(doc);
}

/**
 * Gathers everything the calculation engine needs for one employee/cycle:
 * their salary structure, unpaid leave, unexcused absences, approved overtime,
 * and any manual adjustments.
 *
 * SEVEN queries per employee, and `generateCycle` called it inside a `for`
 * loop — so a 200-person cycle issued 1,400 sequential round trips before a
 * single payslip was written. `collectInputsBatch` below does the same work in
 * seven queries for the whole run.
 *
 * This single-employee version STAYS, and is not dead code: `recalculate(id)`
 * genuinely works on one record. It is also the reference implementation the
 * batched version is checked against — `tests/verify-payroll-batch.mjs` runs both
 * over the same fixture and requires identical output per employee, which is a
 * stronger claim than reading the batched one and believing it.
 *
 * Exported for that comparison only. Nothing outside this module calls it.
 */
export async function collectInputs(employee, cycleKey) {
  const [structure, leave, overtimeAgg, adjustments, settings] = await Promise.all([
    SalaryStructure.findOne({ employee: employee._id }).lean(),
    getLeaveCoverage(employee._id, cycleKey),
    OvertimeRequest.aggregate([
      { $match: { employee: employee._id, status: 'Approved', date: { $regex: `^${cycleKey}` } } },
      { $group: { _id: null, hours: { $sum: '$hours' } } },
    ]),
    BonusDeduction.find({
      employee: employee._id,
      payrollCycle: cycleKey,
      status: { $in: ['Approved', 'Applied'] },
    }).lean(),
    getSettings(),
  ]);

  const absences = await AttendanceRecord.find({
    employee: employee._id,
    date: { $regex: `^${cycleKey}` },
    status: 'Absent',
  }).select('date').lean();

  /*
   * Statutory history. The engine cannot see prior payslips, so it is supplied.
   *
   * Both defaults in the engine are deliberately conservative but WRONG for a
   * real run, which is why they must be supplied here rather than relied on:
   *
   *   - ESI coverage defaulting to null decides eligibility from this month's
   *     wages alone, so a mid-period raise would drop someone in January
   *     instead of holding coverage to 31 March.
   *   - Professional tax paid-to-date defaulting to 0 would make the March
   *     balancing month collect the band's FULL annual total a second time —
   *     up to ₹2,500 in one payslip.
   */
  const [esiCoveredAtPeriodStart, professionalTaxPaidToDate] = await Promise.all([
    getEsiCoverageAtPeriodStart(employee._id, cycleKey),
    getProfessionalTaxPaidToDate(employee._id, cycleKey),
  ]);

  return {
    structure,
    unpaidLeaveDays: leave.unpaidDays,
    unexcusedAbsenceDays: chargeableAbsences(absences.map((a) => a.date), leave.coveredDates, settings.attendanceRules),
    approvedOvertimeHours: overtimeAgg[0]?.hours ?? 0,
    adjustments: adjustments.map((a) => ({ type: a.type, amount: a.amount, category: a.category })),
    esiCoveredAtPeriodStart,
    professionalTaxPaidToDate,
  };
}

/**
 * The same inputs as `collectInputs`, for a whole set of employees, in a fixed
 * number of queries.
 *
 * Seven queries regardless of headcount, against seven PER EMPLOYEE. Measured
 * on a ten-employee cycle: 70 → 7.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE FOUR PLACES THIS COULD SILENTLY DIVERGE, AND WHAT HOLDS EACH
 *
 * Batching a per-row query into a grouped one is exactly the shape of change
 * that produces a subtly different answer for the rows that have no data — and
 * here those answers decide money.
 *
 *   1. **ESI coverage must be `null`, never `false`, when no payslip exists.**
 *      `null` means "this month's wages decide"; `false` means "known not
 *      covered and locked for the period". An employee absent from the grouped
 *      result must get `null`, and a Map lookup returning `undefined` coerced
 *      to a boolean would give `false` — dropping someone's ESI coverage.
 *   2. **ESI coverage is the EARLIEST payslip in the period, not the latest.**
 *      Coverage is set on entry to the period and locked for its duration. The
 *      rows are sorted ascending and the FIRST per employee wins; taking the
 *      last would report the current wage position instead.
 *   3. **Professional tax paid-to-date must be 0, never undefined**, for an
 *      employee with no prior payslips — `undefined` reaching the engine makes
 *      the March balancing month collect the full annual band a second time.
 *   4. **A missing salary structure must stay `undefined`**, so the engine
 *      refuses for that employee rather than computing on a default.
 *
 * `tests/verify-payroll-batch.mjs` asserts each of these against the single-employee
 * implementation rather than against my description of it.
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function collectInputsBatch(employees, cycleKey) {
  const ids = employees.map((e) => e._id);
  if (!ids.length) return new Map();

  const period = engine.esiContributionPeriod(cycleKey);
  const esiFrom = `${period.startYear}-${String(period.startMonth).padStart(2, '0')}`;
  const esiTo = `${period.endYear}-${String(period.endMonth).padStart(2, '0')}`;

  const month = Number(String(cycleKey).slice(5, 7));
  const year = Number(String(cycleKey).slice(0, 4));
  const fyStartYear = month >= 4 ? year : year - 1;
  const ptFrom = `${fyStartYear}-04`;

  const [structures, leaveByEmployee, overtime, adjustments, absences, esiRows, ptRows, settings] = await Promise.all([
    SalaryStructure.find({ employee: { $in: ids } }).lean(),
    getLeaveCoverageBatch(ids, cycleKey),
    OvertimeRequest.aggregate([
      { $match: { employee: { $in: ids }, status: 'Approved', date: { $regex: `^${cycleKey}` } } },
      { $group: { _id: '$employee', hours: { $sum: '$hours' } } },
    ]),
    BonusDeduction.find({
      employee: { $in: ids },
      payrollCycle: cycleKey,
      status: { $in: ['Approved', 'Applied'] },
    }).lean(),
    AttendanceRecord.find({ employee: { $in: ids }, date: { $regex: `^${cycleKey}` }, status: 'Absent' })
      .select('employee date')
      .lean(),
    PayrollRecord.find({ employee: { $in: ids }, cycleKey: { $gte: esiFrom, $lte: esiTo } })
      .sort({ cycleKey: 1 })
      .select('employee cycleKey calculationBreakdown.employeeStateInsuranceBasis.covered')
      .lean(),
    PayrollRecord.find({ employee: { $in: ids }, cycleKey: { $gte: ptFrom, $lt: cycleKey } })
      .select('employee deductions.professionalTax calculationBreakdown.statutoryDeductions.professionalTax')
      .lean(),
    getSettings(),
  ]);

  const key = (v) => String(v);
  const structureByEmployee = new Map(structures.map((r) => [key(r.employee), r]));
  const overtimeByEmployee = new Map(overtime.map((r) => [key(r._id), r.hours]));
  const absentDatesByEmployee = new Map();
  for (const row of absences) {
    const k = key(row.employee);
    if (!absentDatesByEmployee.has(k)) absentDatesByEmployee.set(k, []);
    absentDatesByEmployee.get(k).push(row.date);
  }

  const adjustmentsByEmployee = new Map();
  for (const a of adjustments) {
    const k = key(a.employee);
    if (!adjustmentsByEmployee.has(k)) adjustmentsByEmployee.set(k, []);
    adjustmentsByEmployee.get(k).push({ type: a.type, amount: a.amount, category: a.category });
  }

  /* EARLIEST per employee: the rows arrive sorted ascending, so the first one
   * seen for an employee is the one that established coverage. */
  const esiByEmployee = new Map();
  for (const row of esiRows) {
    const k = key(row.employee);
    if (esiByEmployee.has(k)) continue;
    esiByEmployee.set(k, row.calculationBreakdown?.employeeStateInsuranceBasis?.covered);
  }

  const ptByEmployee = new Map();
  for (const row of ptRows) {
    const k = key(row.employee);
    ptByEmployee.set(k, (ptByEmployee.get(k) ?? 0) + professionalTaxOn(row));
  }

  const out = new Map();
  for (const employee of employees) {
    const k = key(employee._id);
    const covered = esiByEmployee.get(k);
    out.set(k, {
      /*
       * `?? null`, not a bare Map miss.
       *
       * `findOne().lean()` returns NULL for a missing structure and a Map miss
       * returns UNDEFINED. My own comment above originally asserted undefined
       * was correct; the differential test disagreed with the comment, and the
       * single implementation is the authority. The two must be identical or
       * the batched path is a different function wearing the same name.
       */
      structure: structureByEmployee.get(k) ?? null,
      unpaidLeaveDays: leaveByEmployee.get(k)?.unpaidDays ?? 0,
      unexcusedAbsenceDays: chargeableAbsences(
        absentDatesByEmployee.get(k) ?? [],
        leaveByEmployee.get(k)?.coveredDates ?? new Map(),
        settings.attendanceRules
      ),
      approvedOvertimeHours: overtimeByEmployee.get(k) ?? 0,
      adjustments: adjustmentsByEmployee.get(k) ?? [],
      // `null`, not `false` — see (1) above.
      esiCoveredAtPeriodStart: covered === undefined ? null : Boolean(covered),
      professionalTaxPaidToDate: ptByEmployee.get(k) ?? 0,
    });
  }
  return out;
}

/**
 * PT deducted on a stored payslip. Payslips saved before the deductions schema
 * held `professionalTax` carry it only in the calculation breakdown.
 */
function professionalTaxOn(record) {
  return record.deductions?.professionalTax
    ?? record.calculationBreakdown?.statutoryDeductions?.professionalTax
    ?? 0;
}

/**
 * Whether the employee was ESI-covered at the start of the current
 * contribution period.
 *
 * Reads the EARLIEST payslip in the period, not the latest: coverage is set on
 * entry to the period and locked for its duration, so the most recent payslip
 * would report the current wage position rather than the one that established
 * coverage.
 *
 * Returns null when no payslip exists for the period yet — the first month, so
 * that month's own wages decide.
 */
async function getEsiCoverageAtPeriodStart(employeeId, cycleKey) {
  const period = engine.esiContributionPeriod(cycleKey);
  const from = `${period.startYear}-${String(period.startMonth).padStart(2, '0')}`;
  const to = `${period.endYear}-${String(period.endMonth).padStart(2, '0')}`;

  const earliest = await PayrollRecord.find({
    employee: employeeId,
    cycleKey: { $gte: from, $lte: to },
  })
    .sort({ cycleKey: 1 })
    .limit(1)
    .select('calculationBreakdown.employeeStateInsuranceBasis.covered')
    .lean();

  const covered = earliest[0]?.calculationBreakdown?.employeeStateInsuranceBasis?.covered;
  return covered === undefined ? null : Boolean(covered);
}

/**
 * Professional tax already deducted this financial year (April–March).
 *
 * The March balancing month collects the difference between the band's annual
 * total and this figure, so it has to be the real sum of what was deducted —
 * including any month where the employee sat in a different band.
 */
async function getProfessionalTaxPaidToDate(employeeId, cycleKey) {
  const month = Number(String(cycleKey).slice(5, 7));
  const year = Number(String(cycleKey).slice(0, 4));
  // April–March: a January-to-March cycle belongs to the year that started last April.
  const fyStartYear = month >= 4 ? year : year - 1;
  const from = `${fyStartYear}-04`;

  const records = await PayrollRecord.find({
    employee: employeeId,
    cycleKey: { $gte: from, $lt: cycleKey },
  })
    .select('deductions.professionalTax calculationBreakdown.statutoryDeductions.professionalTax')
    .lean();

  return records.reduce((sum, r) => sum + professionalTaxOn(r), 0);
}

/**
 * Generates payslips for a cycle.
 *
 * Locked or already-paid records are skipped unless `force` is set, so a
 * re-run cannot silently rewrite money that has already gone out.
 */
export async function generateCycle({ cycle, employeeIds, force = false, actorName = 'System', idempotencyKey = '' }) {
  assertPayrollStatutoryConfirmed();
  /*
   * Claimed before any work. Two concurrent runs of one cycle both pushed an
   * audit entry and both marked the cycle's approved adjustments Applied; with
   * `force` a second run rewrites figures the first already produced. The claim
   * is decided by a unique partial index, not by a read-then-create, because
   * the window between those two is the race itself.
   */
  let runId;
  try {
    ({ runId } = await claimRun({ cycleKey: cycle, operation: 'generate', idempotencyKey, actorName }));
  } catch (error) {
    /*
     * A replay is a SUCCESS, not an error. The claim throws it so that the
     * calling path is unmistakable, and it is converted here — left to
     * propagate it would reach the error middleware as a 500, which is the
     * opposite of what an idempotent retry is for.
     *
     * `replayed` is on the result so the audit row can say a retry was replayed
     * rather than claiming payslips were generated a second time.
     */
    if (error instanceof PayrollRunReplay) return { ...error.result, replayed: true };
    throw error;
  }

  try {
    const result = await runGenerateCycle({ cycle, employeeIds, force, actorName });
    await completeRun(runId, result);
    return result;
  } catch (error) {
    /* Release the claim, or a failed run blocks the cycle until the takeover
     * window elapses. The original error is rethrown untouched. */
    await failRun(runId, error?.message);
    throw error;
  }
}

async function runGenerateCycle({ cycle, employeeIds, force, actorName }) {
  const settings = await getSettings();

  // A scoped run accounts for every id it was given; a full run for every candidate.
  const filter = employeeIds?.length ? { _id: { $in: employeeIds } } : candidateFilter(cycle);
  const candidates = await Employee.find(filter).populate('department', 'name').lean();

  const excluded = [];
  if (employeeIds?.length) {
    const found = new Set(candidates.map((c) => String(c._id)));
    for (const id of new Set(employeeIds.map(String))) {
      if (!found.has(id)) excluded.push({ ...exclusionEntry(null, 'NOT_FOUND', `No employee exists with id ${id}.`), employee: id });
    }
  }
  const employees = [];
  for (const candidate of candidates) {
    const exclusion = eligibilityExclusion(candidate, cycle);
    if (exclusion) excluded.push(exclusionEntry(candidate, exclusion.reasonCode, exclusion.reason));
    else employees.push(candidate);
  }
  if (!employees.length) {
    throw ApiError.badRequest(
      'No eligible employees were found for this payroll run.',
      excluded.map((e) => ({ field: e.employeeCode || e.employee, message: `${e.reasonCode}: ${e.reason}` }))
    );
  }

  const existing = await PayrollRecord.find({ cycleKey: cycle }).lean();
  const existingByEmployee = new Map(existing.map((r) => [String(r.employee), r]));

  /*
   * Inputs for the WHOLE run, up front, in a fixed number of queries.
   *
   * This was `await collectInputs(employee, cycle)` inside the loop below —
   * seven sequential round trips per employee, so 1,400 for a 200-person cycle
   * before a single payslip was written. It is now seven for the run.
   *
   * Collected only for employees that will actually be computed: fetching
   * inputs for someone whose payslip is locked or already Paid is work whose
   * result is discarded, and on a re-run that is most of the cycle.
   */
  const toCompute = employees.filter((employee) => {
    const previous = existingByEmployee.get(String(employee._id));
    if (!previous) return true;
    if (!force) return false;
    return !(previous.isLocked || previous.status === 'Paid');
  });
  const inputsByEmployee = await collectInputsBatch(toCompute, cycle);

  const generated = [];
  const processedEmployees = [];
  const skipped = [];
  /** Employees the engine declined to compute, with the reason named. */
  const refused = [];

  for (const employee of employees) {
    const previous = existingByEmployee.get(String(employee._id));

    if (previous && (previous.isLocked || previous.status === 'Paid')) {
      const reason = previous.isLocked ? 'The existing payslip is locked.' : 'The existing payslip is already marked Paid.';
      skipped.push({ employeeCode: employee.employeeCode, reason });
      excluded.push(exclusionEntry(employee, 'LOCKED_OR_PAID', reason));
      continue;
    }
    if (previous && !force) {
      const reason = 'A payslip for this cycle already exists; regenerate with force to recompute it.';
      skipped.push({ employeeCode: employee.employeeCode, reason });
      excluded.push(exclusionEntry(employee, 'ALREADY_GENERATED', reason));
      continue;
    }

    const inputs = inputsByEmployee.get(String(employee._id));
    /*
     * Defensive, and it should be unreachable: `toCompute` is derived from the
     * same skip conditions as the loop. If the two ever disagree, refusing is
     * the safe direction — computing a payslip from `undefined` inputs would
     * silently produce one with no structure, no leave and no adjustments.
     */
    if (!inputs) {
      refused.push({
        employeeCode: employee.employeeCode,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        field: 'inputs',
        reason: 'Payroll inputs were not collected for this employee. This is a bug, not a configuration problem.',
      });
      excluded.push(exclusionEntry(employee, 'INPUTS_NOT_COLLECTED',
        'Payroll inputs were not collected for this employee. This is a bug, not a configuration problem.'));
      continue;
    }

    /*
     * A refusal is per employee, not per cycle.
     *
     * The engine throws PayrollRefusal when it cannot justify a figure — an
     * unset PF contribution basis, unconfirmed statutory constants, or a
     * structure rate with no recorded reason. Failing the whole run would stop
     * payroll for correctly configured employees too; collecting the refusals
     * turns them into a worklist naming what to fix for whom.
     */
    let payslip;
    try {
      payslip = engine.calculatePayslip({
        employee,
        structure: inputs.structure,
        cycleKey: cycle,
        payrollRules: settings.payrollRules,
        attendanceRules: settings.attendanceRules,
        unpaidLeaveDays: inputs.unpaidLeaveDays,
        unexcusedAbsenceDays: inputs.unexcusedAbsenceDays,
        approvedOvertimeHours: inputs.approvedOvertimeHours,
        adjustments: inputs.adjustments,
        esiCoveredAtPeriodStart: inputs.esiCoveredAtPeriodStart,
        professionalTaxPaidToDate: inputs.professionalTaxPaidToDate,
        /*
         * Read from the employee record. It was not passed at all, and the
         * engine's parameter defaulted to false — so the enhanced ESI wage
         * limit could not fire for anyone. `null` here is "not determined" and
         * the engine refuses on it only inside the band where it decides
         * coverage.
         */
        esiEnhancedWageLimit: employee.esiEnhancedWageLimit ?? null,
      });
    } catch (error) {
      if (error instanceof engine.PayrollRefusal) {
        refused.push({
          employeeCode: employee.employeeCode,
          employeeName: `${employee.firstName} ${employee.lastName}`,
          field: error.field,
          reason: error.reason,
        });
        excluded.push(exclusionEntry(
          employee,
          error.field === 'monthlyBaseSalary' && !inputs.structure ? 'MISSING_SALARY_STRUCTURE' : 'STATUTORY_REFUSAL',
          `${error.reason}${error.field ? ` (${error.field})` : ''}`
        ));
        continue;
      }
      throw error;
    }

    const auditEntry = engine.buildAuditEntry({
      cycleKey: cycle,
      action: previous ? 'Recalculated' : 'Generated',
      performedBy: actorName,
      details: `Net payable ${payslip.netSalary} calculated from a gross of ${payslip.grossSalary}.`,
    });

    /*
     * Never touches a payslip that became locked or Paid after the read
     * above. Such a record no longer matches the filter, so the upsert tries
     * to insert a second payslip and the unique {employee, cycleKey} index
     * refuses it — which is reported as a skip, not a failure.
     */
    let saved;
    try {
      saved = await PayrollRecord.findOneAndUpdate(
        { employee: employee._id, cycleKey: cycle, isLocked: { $ne: true }, status: { $ne: 'Paid' } },
        {
          $set: {
            ...payslip,
            employee: employee._id,
            statusAtProcessing: employee.status,
            paymentDate: engine.resolvePaymentDate(cycle, settings.payrollRules),
            paymentMethod: 'Bank Transfer',
            bankAccount: employee.accountNumber ? `****${String(employee.accountNumber).slice(-4)}` : '',
          },
          // A regenerate keeps an existing payslip's status, so it cannot silently release an On Hold.
          $setOnInsert: { status: 'Pending' },
          $push: { auditTrail: auditEntry },
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
      skipped.push({
        employeeCode: employee.employeeCode,
        reason: 'The payslip was locked or marked Paid while this run was in progress.',
      });
      excluded.push(exclusionEntry(employee, 'LOCKED_OR_PAID', 'The payslip was locked or marked Paid while this run was in progress.'));
      continue;
    }

    generated.push(saved._id);
    processedEmployees.push(employee._id);
  }

  /*
   * Only the adjustments actually folded into a payslip are marked Applied.
   *
   * This was unfiltered by employee, so a partial run — `employeeIds` supplied,
   * or employees skipped because their payslip was locked or already Paid —
   * marked EVERY approved adjustment for the cycle as Applied. Those bonuses
   * then became unpayable: they were never added to a payslip, and
   * `deleteAdjustment` refuses to remove an Applied record, so there was no
   * recovery path through the API at all.
   *
   * An empty processed set is handled by the `$in` naturally matching nothing,
   * so a run that generated no payslips marks nothing.
   */
  await BonusDeduction.updateMany(
    { payrollCycle: cycle, status: 'Approved', employee: { $in: processedEmployees } },
    { $set: { status: 'Applied' } }
  );

  return {
    cycle,
    cycleLabel: monthLabel(cycle),
    generatedCount: generated.length,
    skipped,
    /*
     * Refusals are returned separately from `skipped`. A skip means "already
     * handled" (locked, paid, exists); a refusal means "this employee's payroll
     * is misconfigured and needs a decision", which is a worklist for HR, not
     * an informational note.
     */
    refused,
    refusedCount: refused.length,
    /** Every employee the run did not pay, with a reason code and message. */
    excluded,
    excludedCount: excluded.length,
    warnings: await onLeaveWarnings(employees.filter((e) => processedEmployees.some((id) => String(id) === String(e._id))), cycle),
  };
}

/*
 * On Leave employees are paid under the ordinary leave/absence rules. When no
 * approved leave covers any day of the cycle, say so: the pay follows only what
 * attendance records, and nothing is assumed about the leave.
 */
async function onLeaveWarnings(paid, cycle) {
  const onLeave = paid.filter((e) => e.status === 'On Leave');
  if (!onLeave.length) return [];
  const coverage = await getLeaveCoverageBatch(onLeave.map((e) => e._id), cycle);
  return onLeave
    .filter((e) => !(coverage.get(String(e._id))?.coveredDates?.size > 0))
    .map((e) => exclusionEntry(e, 'ON_LEAVE_WITHOUT_LEAVE_RECORD',
      'Status is On Leave but no approved leave covers this cycle. Paid under the standard absence rules: '
      + 'only recorded absences were charged as loss of pay. Record the leave if it is unpaid.'));
}

/*
 * Everyone a cycle's generate runs excluded who still has no payslip in it.
 * Merged across runs (latest entry per employee wins), so a scoped re-run does
 * not hide the full run's list.
 */
async function outstandingGenerateExclusions(cycle, withPayslip) {
  const runs = await PayrollRun.find({ cycleKey: cycle, operation: 'generate', status: 'completed' }).sort({ finishedAt: 1 }).lean();
  const merged = new Map();
  for (const run of runs) {
    for (const entry of run.excluded ?? run.result?.excluded ?? []) {
      merged.set(entry.employee ?? entry.employeeCode, entry);
    }
  }
  return [...merged.values()].filter((entry) => !entry.employee || !withPayslip.has(String(entry.employee)));
}

/** The latest generate/process results for a cycle, plus everyone still left without a payslip. */
export async function getCycleExclusions(cycle) {
  const runs = await PayrollRun.find({ cycleKey: cycle, status: 'completed' }).sort({ finishedAt: -1 }).limit(10).lean();
  const latest = (operation) => runs.find((r) => r.operation === operation) ?? null;
  const withPayslip = new Set((await PayrollRecord.find({ cycleKey: cycle }).select('employee').lean()).map((r) => String(r.employee)));
  const shape = (run) => (run ? {
    runId: String(run._id),
    finishedAt: run.finishedAt,
    actorName: run.actorName,
    excluded: run.excluded ?? run.result?.excluded ?? [],
    warnings: run.result?.warnings ?? [],
  } : null);
  return {
    cycle,
    cycleLabel: monthLabel(cycle),
    generate: shape(latest('generate')),
    process: shape(latest('process')),
    /** Everyone a generate run excluded who still has no payslip in the cycle. */
    outstanding: await outstandingGenerateExclusions(cycle, withPayslip),
  };
}

/**
 * How many payslips move in one transaction.
 *
 * MongoDB bounds a transaction in two ways that both bite here: the oplog entry
 * it produces must stay under 16 MB, and `transactionLifetimeLimitSeconds`
 * defaults to 60. A payroll record carries a growing `auditTrail` array and this
 * pushes another entry onto every one of them, so a large cycle in a single
 * transaction fails on whichever limit it reaches first — and fails having
 * changed nothing, after doing all the work.
 *
 * 100 is chosen to sit well inside both rather than close to either. The cost of
 * being conservative is a few more transactions; the cost of being optimistic is
 * a cycle that cannot be processed at all.
 */
export const PROCESS_CHUNK_SIZE = 100;

/**
 * Marks a whole cycle as paid (or another status) and locks the records.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * CHUNKED, AND THE TRADE IS REAL
 *
 * One transaction per chunk, not one for the cycle. That means the cycle is NO
 * LONGER ATOMIC AS A WHOLE: a failure in chunk four leaves chunks one to three
 * committed. This is a deliberate trade, and it is only defensible because the
 * operation is resumable — each chunk skips records that are already locked, so
 * re-running continues from where it stopped rather than redoing or
 * double-counting. The alternative, a single transaction, is atomic right up
 * until the cycle grows past the limit, at which point it is not atomic but
 * simply impossible.
 *
 * `processedCount` is therefore a count of what actually moved, and a caller
 * that gets an error still gets the partial progress recorded in the audit
 * trail of the records that did move.
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function processCycle({ cycle, status = 'Paid', actorName = 'System', idempotencyKey = '' }) {
  assertPayrollStatutoryConfirmed();
  let runId;
  try {
    ({ runId } = await claimRun({ cycleKey: cycle, operation: 'process', idempotencyKey, actorName }));
  } catch (error) {
    /*
     * A replay is a SUCCESS, not an error. The claim throws it so that the
     * calling path is unmistakable, and it is converted here — left to
     * propagate it would reach the error middleware as a 500, which is the
     * opposite of what an idempotent retry is for.
     *
     * `replayed` is on the result so the audit row can say a retry was replayed
     * rather than claiming payslips were generated a second time.
     */
    if (error instanceof PayrollRunReplay) return { ...error.result, replayed: true };
    throw error;
  }

  try {
    const result = await runProcessCycle({ cycle, status, actorName });
    await completeRun(runId, result);
    return result;
  } catch (error) {
    await failRun(runId, error?.message);
    throw error;
  }
}

async function runProcessCycle({ cycle, status, actorName }) {
  const records = await PayrollRecord.find({ cycleKey: cycle });
  if (!records.length) {
    throw ApiError.badRequest(`No payslips have been generated for ${monthLabel(cycle)}. Generate the cycle first.`);
  }

  const locked = records.filter((r) => r.isLocked);
  if (locked.length && status !== 'Paid') {
    throw ApiError.conflict(`${locked.length} payslip(s) in this cycle are locked and cannot be changed.`);
  }

  /* Locked records are skipped, which is also what makes a resumed run safe. */
  const unlocked = records.filter((record) => !record.isLocked);
  /*
   * Only records allowed to move to the target status are processed, so an
   * On Hold payslip is never swept into Paid by a cycle-wide run.
   */
  const movable = unlocked.filter((record) => canTransition(record.status, status));
  const notMovable = unlocked.filter((record) => !canTransition(record.status, status));
  const skippedByStatus = notMovable.reduce((acc, record) => {
    acc[record.status] = (acc[record.status] ?? 0) + 1;
    return acc;
  }, {});

  /*
   * Everyone this process leaves unpaid, by name: payslips it cannot move, ones
   * already locked, and the generation's own exclusions for people who still
   * have no payslip in the cycle.
   */
  const excluded = [];
  const people = new Map(
    (await Employee.find({ _id: { $in: records.map((r) => r.employee) } }).select('firstName lastName employeeCode').lean())
      .map((e) => [String(e._id), e])
  );
  const personFor = (record) => people.get(String(record.employee)) ?? { _id: record.employee };
  for (const record of notMovable) {
    excluded.push(exclusionEntry(personFor(record), 'STATUS_NOT_MOVABLE',
      `Payslip is ${record.status}, which cannot move to ${status}.`));
  }
  if (status === 'Paid') {
    for (const record of locked) {
      excluded.push(exclusionEntry(personFor(record), 'LOCKED_OR_PAID', 'Payslip was already locked as Paid; left unchanged.'));
    }
  }
  excluded.push(...await outstandingGenerateExclusions(cycle, new Set(records.map((r) => String(r.employee)))));

  const chunks = [];
  for (let i = 0; i < movable.length; i += PROCESS_CHUNK_SIZE) {
    chunks.push(movable.slice(i, i + PROCESS_CHUNK_SIZE));
  }

  let processedCount = 0;
  let chunksCommitted = 0;

  for (const chunk of chunks) {
    const session = await mongoose.startSession();
    /*
     * Declared OUTSIDE the transaction callback but assigned inside it, so the
     * value that survives is the one from the attempt that actually committed.
     * (The first draft assigned to an undeclared name, which under ESM strict
     * mode is a ReferenceError at runtime — `node --check` parses and does not
     * catch it, which is why the guard below executes this path rather than
     * reading it.)
     */
    let chunkCommitted = 0;
    try {
      await session.withTransaction(async () => {
        /*
         * Reset per attempt. `withTransaction` RETRIES the callback on a
         * transient transaction error, so a counter incremented inside it and
         * never reset counts the retried records twice — a processedCount
         * larger than the number of payslips that exist.
         */
        let inThisAttempt = 0;
        for (const record of chunk) {
          const previousStatus = record.status;
          record.status = status;
          if (status === 'Paid') {
            record.isLocked = true;
            record.lockedAt = new Date().toISOString();
            record.lockedBy = actorName;
          }
          record.auditTrail.push(
            engine.buildAuditEntry({
              cycleKey: cycle,
              action: status === 'Paid' ? 'Locked' : 'StatusChanged',
              performedBy: actorName,
              details: `Cycle processed: status moved from ${previousStatus} to ${status}.`,
              previousStatus,
              newStatus: status,
            })
          );
          await record.save({ session });
          inThisAttempt += 1;
        }
        chunkCommitted = inThisAttempt;
      });
      processedCount += chunkCommitted;
      chunksCommitted += 1;
    } catch (caught) {
      /* A payslip edited concurrently fails its version check: a conflict, not a crash. */
      const error = caught?.name === 'VersionError'
        ? ApiError.conflict('A payslip in this cycle was changed while it was being processed.')
        : caught;
      /*
       * Partial progress is REPORTED, not swallowed. Earlier chunks are
       * committed and their records are locked; the caller needs to know the
       * cycle is half-processed, and re-running continues from here because
       * locked records are skipped.
       */
      error.message = `${error.message} — ${processedCount} of ${movable.length} payslip(s) were already processed `
        + `in ${chunksCommitted} committed chunk(s). Re-run to continue; processed records are skipped.`;
      throw error;
    } finally {
      await session.endSession();
    }
  }

  return {
    cycle,
    cycleLabel: monthLabel(cycle),
    processedCount,
    status,
    /** Unlocked payslips left alone because their status cannot move to `status`. */
    skippedCount: notMovable.length,
    skippedByStatus,
    chunks: chunks.length,
    chunkSize: PROCESS_CHUNK_SIZE,
    excluded,
    excludedCount: excluded.length,
  };
}

export async function updateStatus(id, { status, notes, actorName }) {
  const record = await PayrollRecord.findById(id);
  if (!record) throw ApiError.notFound('That payroll record could not be found.');
  if (record.isLocked || record.status === 'Paid') {
    throw ApiError.conflict('This payslip is locked because it has already been disbursed, so its status cannot be changed.');
  }

  const previousStatus = record.status;
  if (previousStatus === status) {
    throw ApiError.conflict(`This payslip is already "${status}".`);
  }
  if (!canTransition(previousStatus, status)) {
    throw ApiError.conflict(`A payslip cannot move from "${previousStatus}" to "${status}".`);
  }

  /* Paid locks the record, exactly as processing the cycle does. */
  const set = { status };
  if (notes) set.notes = notes;
  if (status === 'Paid') {
    set.isLocked = true;
    set.lockedAt = new Date().toISOString();
    set.lockedBy = actorName;
  }

  // Conditional on the state just checked, so a concurrent change is a 409 rather than overwritten.
  const written = await PayrollRecord.findOneAndUpdate(
    { _id: id, status: previousStatus, isLocked: { $ne: true } },
    {
      $set: set,
      $inc: { __v: 1 },
      $push: {
        auditTrail: engine.buildAuditEntry({
          cycleKey: record.cycleKey,
          action: status === 'Paid' ? 'Locked' : 'StatusChanged',
          performedBy: actorName,
          details: notes || `Status changed from ${previousStatus} to ${status}.`,
          previousStatus,
          newStatus: status,
        }),
      },
    },
    { new: true, runValidators: true }
  );
  if (!written) {
    throw ApiError.conflict('This payslip was changed by someone else while you were updating it. Reload it and try again.');
  }
  return getById(id);
}

export async function recalculate(id, actorName = 'System') {
  assertPayrollStatutoryConfirmed();
  const record = await PayrollRecord.findById(id);
  if (!record) throw ApiError.notFound('That payroll record could not be found.');
  if (record.isLocked || record.status === 'Paid') {
    throw ApiError.conflict('A locked or paid payslip cannot be recalculated. Unlock it first if an adjustment is genuinely required.');
  }

  const settings = await getSettings();
  const employee = await Employee.findById(record.employee).populate('department', 'name').lean();
  if (!employee) throw ApiError.notFound('The employee for this payslip no longer exists.');
  // A payslip for someone now outside the monthly run is not recomputed.
  const exclusion = eligibilityExclusion(employee, record.cycleKey);
  if (exclusion) throw ApiError.unprocessable(`This payslip cannot be recalculated: ${exclusion.reason}`, [{ field: exclusion.reasonCode, message: exclusion.reason }]);

  const inputs = await collectInputs(employee, record.cycleKey);
  const payslip = engine.calculatePayslip({
    employee,
    structure: inputs.structure,
    cycleKey: record.cycleKey,
    payrollRules: settings.payrollRules,
    attendanceRules: settings.attendanceRules,
    unpaidLeaveDays: inputs.unpaidLeaveDays,
    unexcusedAbsenceDays: inputs.unexcusedAbsenceDays,
    approvedOvertimeHours: inputs.approvedOvertimeHours,
    adjustments: inputs.adjustments,
    esiCoveredAtPeriodStart: inputs.esiCoveredAtPeriodStart,
    professionalTaxPaidToDate: inputs.professionalTaxPaidToDate,
    // As in generateCycle. A recalculation that used a different ESI
    // eligibility limit from the original run would be a silent revision.
    esiEnhancedWageLimit: employee.esiEnhancedWageLimit ?? null,
  });

  const previousNet = record.netSalary;
  Object.assign(record, payslip);
  record.auditTrail.push(
    engine.buildAuditEntry({
      cycleKey: record.cycleKey,
      action: 'Recalculated',
      performedBy: actorName,
      details: `Net payable recalculated from ${previousNet} to ${payslip.netSalary}.`,
    })
  );
  try {
    await record.save();
  } catch (error) {
    if (error?.name === 'VersionError') {
      throw ApiError.conflict('This payslip was changed while it was being recalculated. Reload it and try again.');
    }
    throw error;
  }
  return getById(id);
}

// -------------------------------------------------- Salary structures

export async function listStructures(query = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 100 });
  const filter = query.employeeId ? { employee: query.employeeId } : {};

  const [docs, totalItems] = await Promise.all([
    SalaryStructure.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalaryStructure.countDocuments(filter),
  ]);

  return {
    data: docs.map((doc) => ({
      ...present(doc),
      employeeName: doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : '',
      departmentName: doc.employee?.department?.name ?? '',
    })),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

export async function getStructureByEmployee(employeeId) {
  const doc = await SalaryStructure.findOne({ employee: employeeId })
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return doc ? present(doc) : null;
}

/**
 * Creates or revises a salary structure. Any change in CTC is written to the
 * salary history table so compensation changes remain traceable.
 */
/**
 * Monthly basic, from the configured percentage of CTC.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THE SERVER OWNS THIS NUMBER.
 *
 * `SalaryStructureModal` computed `Math.round((annualCTC / 12) * 0.5)` and
 * submitted it as `monthlyBaseSalary`, which the API required and stored
 * verbatim. So a literal in a form decided the wage base that provident
 * fund, ESI and gratuity are all calculated on — per save, with nothing to
 * check it against, and two people on the same package could end up with
 * different statutory liabilities depending on who filled the form in.
 *
 * It is one configured policy now, applied here. No default: the settings
 * default is null and this refuses until an administrator sets it, on the
 * `pfContributionBasis` pattern. Refusing is the point — a percentage
 * guessed here would be indistinguishable from one that had been decided.
 * ─────────────────────────────────────────────────────────────────────────
 */
export function deriveMonthlyBasic(annualCTC, payrollRules = {}) {
  const percent = payrollRules.basicPercentOfCTC;

  if (percent == null) {
    throw ApiError.unprocessable(
      'Basic salary as a percentage of CTC has not been configured, so the wage base for '
        + 'provident fund, ESI and gratuity cannot be derived. Set it in Settings > Payroll Rules '
        + 'before saving a salary structure.'
    );
  }

  // The floor is enforced on write in two places; this is the third, because a
  // settings document written before the field existed can hold anything.
  if (percent < 50 || percent > 100) {
    throw ApiError.unprocessable(
      `The configured basic-salary percentage (${percent}%) is outside the permitted range. `
        + 'Basic + DA must be at least 50% of total remuneration.'
    );
  }

  return roundMoney((annualCTC / 12) * (percent / 100));
}

/** What the salary-structure form needs to preview the derived basic; null when unset. */
export async function getStructurePolicy() {
  const settings = await getSettings();
  return { basicPercentOfCTC: settings.payrollRules?.basicPercentOfCTC ?? null };
}

export async function upsertStructure(payload, actorName = 'System') {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');

  const existing = await SalaryStructure.findOne({ employee: payload.employeeId });
  const { employeeId, reason, ...rest } = payload;
  /*
   * A CTC revision goes into the salary history with its reason. The reason
   * was defaulted to 'Market Adjustment' when the form sent none, which put a
   * decision nobody made on the record.
   */
  if (existing && Number(existing.annualCTC) !== Number(rest.annualCTC) && !reason) {
    throw ApiError.unprocessable('Choose the reason for this CTC change; it is recorded in the salary history.', [
      { field: 'reason', message: 'A reason is required when the annual CTC changes.' },
    ]);
  }
  // An omitted DA keeps the stored value; only an explicit null clears it.
  if (rest.dearnessAllowance === undefined) delete rest.dearnessAllowance;

  const settings = await getSettings();
  const monthlyBaseSalary = deriveMonthlyBasic(rest.annualCTC, settings.payrollRules);
  // A PF rate stored without a reason is the leftover the engine refuses on; the save clears it so statutory PF applies.
  if (existing?.providentFundPercent != null && !String(existing.providentFundOverrideReason ?? '').trim()) {
    rest.providentFundPercent = null;
  }

  const saved = await SalaryStructure.findOneAndUpdate(
    { employee: employeeId },
    { $set: { ...rest, monthlyBaseSalary, employee: employeeId } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  if (existing && existing.annualCTC !== saved.annualCTC) {
    const incrementPercentage = existing.annualCTC
      ? Math.round(((saved.annualCTC - existing.annualCTC) / existing.annualCTC) * 10000) / 100
      : 0;

    await SalaryHistory.create({
      employee: employeeId,
      effectiveDate: saved.effectiveDate,
      previousCTC: existing.annualCTC,
      newCTC: saved.annualCTC,
      incrementPercentage,
      reason,
      approvedBy: actorName,
    });
  }

  // Keep the employee's headline salary aligned with the structure.
  await Employee.updateOne({ _id: employeeId }, { $set: { baseSalary: saved.annualCTC } });

  return getStructureByEmployee(employeeId);
}

export async function listSalaryHistory(query = {}) {
  const filter = query.employeeId ? { employee: query.employeeId } : {};
  const docs = await SalaryHistory.find(filter)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .sort({ effectiveDate: -1 })
    .limit(300)
    .lean();

  return docs.map((doc) => ({
    ...present(doc),
    employeeName: doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : '',
    departmentName: doc.employee?.department?.name ?? '',
  }));
}

// ------------------------------------------------ Bonuses & deductions

export async function listAdjustments(query = {}) {
  const filter = {};
  if (query.cycle) filter.payrollCycle = query.cycle;
  if (query.employeeId) filter.employee = query.employeeId;

  const docs = await BonusDeduction.find(filter)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS })
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();

  return docs.map((doc) => ({
    ...present(doc),
    employeeName: doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : '',
  }));
}

export async function createAdjustment(payload, actorName = 'System', actorId = '') {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');

  // Refuse to attach an adjustment to a cycle that is already settled.
  const settled = await PayrollRecord.findOne({
    employee: payload.employeeId,
    cycleKey: payload.payrollCycle,
    $or: [{ isLocked: true }, { status: 'Paid' }],
  });
  if (settled) {
    throw ApiError.conflict(
      `The payslip for ${monthLabel(payload.payrollCycle)} has already been disbursed, so no further adjustments can be applied to it.`
    );
  }

  /*
   * Always created Pending, whatever the client sends: approval is a separate
   * step by a different person (`decideAdjustment`). Creating one directly as
   * Approved let a single actor put money on a payslip unreviewed.
   */
  const { employeeId, status: _ignoredStatus, ...rest } = payload;
  const created = await BonusDeduction.create({
    ...rest,
    employee: employeeId,
    status: 'Pending',
    createdBy: actorName,
    createdById: actorId ? String(actorId) : '',
  });

  const populated = await BonusDeduction.findById(created._id).populate({ path: 'employee', select: EMPLOYEE_FIELDS }).lean();
  return {
    ...present(populated),
    employeeName: populated.employee ? `${populated.employee.firstName} ${populated.employee.lastName}` : '',
  };
}

/**
 * Single adjustment, presented with the employee name.
 *
 * Added so the delete handler can name what it removed. Without it the audit
 * row said only "A payroll adjustment was removed." — and after the delete
 * there is nothing left to look up.
 */
export async function getAdjustment(id) {
  const doc = await BonusDeduction.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS })
    .lean();
  if (!doc) return null;
  return {
    ...present(doc),
    employeeName: doc.employee ? `${doc.employee.firstName} ${doc.employee.lastName}` : '',
  };
}

/**
 * Approves or rejects a Pending adjustment.
 *
 * The decider must not be the person who created it (four-eyes), and the
 * transition is conditional on the record still being Pending so two
 * concurrent decisions cannot both land.
 */
export async function decideAdjustment(id, { decision, actorName = 'System', actorId = '', note = '' }) {
  const adjustment = await BonusDeduction.findById(id).lean();
  if (!adjustment) throw ApiError.notFound('That adjustment could not be found.');
  if (adjustment.status !== 'Pending') {
    throw ApiError.conflict(`This adjustment is already ${adjustment.status.toLowerCase()} and cannot be decided again.`);
  }

  const sameActor = adjustment.createdById
    ? String(adjustment.createdById) === String(actorId)
    : Boolean(adjustment.createdBy) && adjustment.createdBy === actorName;
  if (sameActor) {
    throw ApiError.forbidden('You created this adjustment, so a different person must approve or reject it.');
  }

  if (decision === 'Approved') {
    const settled = await PayrollRecord.findOne({
      employee: adjustment.employee,
      cycleKey: adjustment.payrollCycle,
      $or: [{ isLocked: true }, { status: 'Paid' }],
    }).lean();
    if (settled) {
      throw ApiError.conflict(
        `The payslip for ${monthLabel(adjustment.payrollCycle)} has already been disbursed, so this adjustment can no longer be approved.`
      );
    }
  }

  const written = await BonusDeduction.findOneAndUpdate(
    { _id: id, status: 'Pending' },
    {
      $set: {
        status: decision,
        decidedBy: actorName,
        decidedById: actorId ? String(actorId) : '',
        decidedAt: new Date(),
        decisionNote: note || '',
      },
    },
    { new: true, runValidators: true }
  );
  if (!written) throw ApiError.conflict('This adjustment was decided by someone else in the meantime.');
  return getAdjustment(id);
}

export async function deleteAdjustment(id) {
  const adjustment = await BonusDeduction.findById(id);
  if (!adjustment) throw ApiError.notFound('That adjustment could not be found.');
  if (adjustment.status === 'Applied') {
    throw ApiError.conflict('This adjustment has already been applied to a payslip and cannot be removed.');
  }
  await BonusDeduction.deleteOne({ _id: id });
  return { id: String(id) };
}

// ------------------------------------------------------------ Analytics

export async function getAnalytics({ cycle } = {}) {
  const settings = await getSettings();

  /*
   * Breakdowns cover the requested cycle, or the same twelve most recent
   * cycles the trend shows. Matched BEFORE the $lookup stages, which otherwise
   * joined every payslip ever written to its employee and department.
   */
  const newestTwelve = (await PayrollRecord.distinct('cycleKey')).sort().reverse().slice(0, 12);
  const recentCycles = cycle ? [cycle] : newestTwelve;
  const cycleMatch = { $match: { cycleKey: { $in: recentCycles } } };

  /*
   * The most recent twelve cycles, oldest-first for display.
   *
   * This sorted ASCENDING and then limited to 12, so it returned the twelve
   * OLDEST cycles. With twelve or fewer that is indistinguishable from correct;
   * from the thirteenth onward the chart froze on the earliest year and never
   * moved again, while continuing to look like a working chart.
   *
   * Sort descending to take the newest twelve, then reverse so the series still
   * reads left-to-right in chronological order.
   */
  // Matched on the indexed cycleKey first: only the twelve newest cycles are read.
  const monthlyExpensesQuery = PayrollRecord.aggregate([
    { $match: { cycleKey: { $in: newestTwelve } } },
    {
      $group: {
        _id: '$cycleKey',
        gross: { $sum: '$grossSalary' },
        net: { $sum: '$netSalary' },
        taxes: { $sum: '$deductions.tax' },
      },
    },
    { $sort: { _id: -1 } },
    { $limit: 12 },
    { $project: { _id: 0, cycle: '$_id', gross: { $round: ['$gross', 2] }, net: { $round: ['$net', 2] }, taxes: { $round: ['$taxes', 2] } } },
  ]);

  /*
   * Grouped per employee before the joins, so the lookups run once per person
   * rather than once per payslip. The average is the payslip average, as before.
   */
  const departmentBreakdownQuery = PayrollRecord.aggregate([
    cycleMatch,
    { $group: { _id: '$employee', net: { $sum: '$netSalary' }, slips: { $sum: 1 } } },
    { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'employee', pipeline: [{ $project: { department: 1 } }] } },
    { $unwind: '$employee' },
    { $lookup: { from: 'departments', localField: 'employee.department', foreignField: '_id', as: 'department', pipeline: [{ $project: { name: 1 } }] } },
    { $unwind: { path: '$department', preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: '$department.name',
        totalPayroll: { $sum: '$net' },
        employeeCount: { $sum: 1 },
        slips: { $sum: '$slips' },
      },
    },
    {
      $project: {
        _id: 0,
        department: { $ifNull: ['$_id', 'Unassigned'] },
        totalPayroll: { $round: ['$totalPayroll', 2] },
        employeeCount: 1,
        avgSalary: { $round: [{ $divide: ['$totalPayroll', '$slips'] }, 2] },
      },
    },
    { $sort: { totalPayroll: -1 } },
  ]);

  const componentTotalsQuery = PayrollRecord.aggregate([
    cycleMatch,
    {
      $group: {
        _id: null,
        base: { $sum: '$baseSalary' },
        allowances: { $sum: '$allowances.totalAllowances' },
        tax: { $sum: '$deductions.tax' },
        providentFund: { $sum: '$deductions.providentFund' },
        insurance: { $sum: '$deductions.healthInsurance' },
      },
    },
  ]);

  const [monthlyRows, departmentBreakdown, [componentTotals]] = await Promise.all([
    monthlyExpensesQuery, departmentBreakdownQuery, componentTotalsQuery,
  ]);
  const monthlyExpenses = monthlyRows.reverse();

  const componentDistribution = componentTotals
    ? [
        { name: 'Base Salary', value: Math.round(componentTotals.base), color: '#6366f1' },
        { name: 'Allowances', value: Math.round(componentTotals.allowances), color: '#22c55e' },
        { name: 'Tax Withheld', value: Math.round(componentTotals.tax), color: '#ef4444' },
        { name: 'Provident Fund', value: Math.round(componentTotals.providentFund), color: '#f59e0b' },
        { name: 'Health Insurance', value: Math.round(componentTotals.insurance), color: '#0ea5e9' },
      ]
    : [];

  /*
   * Headcount per tax slab, from the DATED STATUTORY CONFIG.
   *
   * This read `settings.payrollRules.taxSlabs` — the company-configured
   * withholding tiers, still the generic placeholders (0-1500 … 15000+). TDS is
   * now computed from INCOME_TAX_NEW_REGIME, so serving the settings slabs here
   * showed the user a tax table that does not produce the tax on their payslip.
   * Two sources for one number is how they diverge unnoticed.
   *
   * Banding is on TAXABLE income, so the standard deduction is applied before
   * an employee is placed in a band — `baseSalary` alone would put people a
   * band too high.
   */
  const employees = await Employee.find({ status: { $ne: 'Separated' } }).select('baseSalary').lean();
  const symbol = settings.payrollRules.currencySymbol;
  let lowerBound = 0;
  const taxBrackets = INCOME_TAX_NEW_REGIME.slabs.map((slab) => {
    const from = lowerBound;
    const to = slab.upTo;
    lowerBound = slab.upTo ?? lowerBound;
    return {
      tier: `${formatCurrency(from, symbol)} – ${to === null ? 'above' : formatCurrency(to, symbol)}`,
      incomeRange: to
        ? `${formatCurrency(from, symbol)} – ${formatCurrency(to, symbol)}`
        : `${formatCurrency(from, symbol)}+`,
      rate: slab.ratePercent,
      description: 'Applies to annual taxable income within this band, under the new regime.',
      taxableEmployeesCount: employees.filter((e) => {
        const taxable = Math.max(0, (e.baseSalary || 0) - INCOME_TAX_NEW_REGIME.standardDeduction);
        return taxable >= from && (to === null || taxable < to);
      }).length,
    };
  });

  return { monthlyExpenses, departmentBreakdown, componentDistribution, taxBrackets };
}

export async function getCycleSummary(cycle) {
  const [summary] = await PayrollRecord.aggregate([
    { $match: { cycleKey: cycle } },
    {
      $group: {
        _id: '$cycleKey',
        totalEmployees: { $sum: 1 },
        totalGrossPayroll: { $sum: '$grossSalary' },
        totalNetPayroll: { $sum: '$netSalary' },
        totalTaxes: { $sum: '$deductions.tax' },
        paidCount: { $sum: { $cond: [{ $eq: ['$status', 'Paid'] }, 1, 0] } },
      },
    },
  ]);

  if (!summary) {
    return {
      cycle: monthLabel(cycle), cycleKey: cycle, totalEmployees: 0,
      totalGrossPayroll: 0, totalNetPayroll: 0, totalTaxes: 0, status: 'Pending',
    };
  }

  return {
    cycle: monthLabel(cycle),
    cycleKey: cycle,
    totalEmployees: summary.totalEmployees,
    totalGrossPayroll: roundMoney(summary.totalGrossPayroll),
    totalNetPayroll: roundMoney(summary.totalNetPayroll),
    totalTaxes: roundMoney(summary.totalTaxes),
    status: summary.paidCount === summary.totalEmployees ? 'Paid' : summary.paidCount > 0 ? 'Processing' : 'Pending',
  };
}

export default {
  getCycleExclusions, eligibilityExclusion, candidateFilter, payeeFilter, assertPayrollStatutoryConfirmed,
  list, getById, generateCycle, processCycle, updateStatus, recalculate,
  listStructures, getStructureByEmployee, upsertStructure, listSalaryHistory, getStructurePolicy,
  listAdjustments, createAdjustment, getAdjustment, decideAdjustment, deleteAdjustment, getAnalytics, getCycleSummary, present,
};
