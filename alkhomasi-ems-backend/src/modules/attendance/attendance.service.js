import { AttendanceRecord, Shift, OvertimeRequest, AttendanceCorrectionRequest } from '../../models/attendance.model.js';
import { LeaveRequest, LEAVE_GRANTED_STATUSES } from '../../models/leave.model.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { applyScopeToFilter } from '../../middleware/scope.js';
import { getPaginationParams, buildPaginationMeta } from '../../utils/pagination.js';
import { todayKey, monthKeyOf, parseTimeToMinutes, shiftDateKey, monthLabel, monthEndKey } from '../../utils/dates.js';
import { PayrollRecord } from '../../models/payroll.model.js';
import { getSettings } from '../settings/settings.service.js';
import * as engine from '../../engines/attendance.engine.js';
import { leaveCoverageInRange } from '../../engines/leave.engine.js';

const EMPLOYEE_FIELDS = 'firstName lastName employeeCode avatarKey department designation';

/** Denormalises an attendance row into the flat shape the tables render. */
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
    departmentName: employee?.department?.name ?? '',
    shiftId: record.shift ? String(record.shift) : null,
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  delete shaped.shift;
  return shaped;
}

/**
 * Resolves which employee an action applies to.
 * A caller may only act for someone else when they hold attendance.manage —
 * otherwise the employeeId in the body is ignored in favour of their own.
 */
export async function resolveTargetEmployee(req, requestedEmployeeId, canManageOthers) {
  const targetId = canManageOthers && requestedEmployeeId ? requestedEmployeeId : req.user.employeeId;
  if (!targetId) {
    throw ApiError.badRequest('Your user account is not linked to an employee record, so attendance cannot be recorded.');
  }
  const employee = await Employee.findById(targetId).populate('department', 'name');
  if (!employee) throw ApiError.notFound('The employee record for this action could not be found.');
  if (employee.status === 'Separated') {
    throw ApiError.badRequest('Attendance cannot be recorded against a separated employee.');
  }
  return employee;
}

/**
 * Attendance rows within the caller's resolved scope (`resolveDataScope`).
 * The scope's employee constraint is ANDed with any requested employee and
 * search, so neither can widen it.
 */
export async function list(query = {}, scope = null) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });

  let filter = {};
  if (query.date) filter.date = query.date;
  if (query.from || query.to) {
    filter.date = {};
    if (query.from) filter.date.$gte = query.from;
    if (query.to) filter.date.$lte = query.to;
  }
  if (query.status && query.status !== 'All') filter.status = query.status;

  if (scope) {
    filter = await applyScopeToFilter(filter, scope, { employeeField: 'employee', requestedDepartmentId: query.departmentId });
  } else if (query.departmentId) {
    const members = await Employee.find({ department: query.departmentId }).select('_id').lean();
    filter.employee = { $in: members.map((m) => m._id) };
  }

  const employeeConstraints = [];
  if (filter.employee) employeeConstraints.push({ employee: filter.employee });
  if (query.employeeId) employeeConstraints.push({ employee: query.employeeId });

  if (query.search) {
    const escaped = String(query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    const matches = await Employee.find({
      $or: [{ firstName: regex }, { lastName: regex }, { employeeCode: regex }],
    }).select('_id').lean();
    employeeConstraints.push({ employee: { $in: matches.map((m) => m._id) } });
  }

  delete filter.employee;
  if (employeeConstraints.length === 1) filter.employee = employeeConstraints[0].employee;
  else if (employeeConstraints.length > 1) filter.$and = employeeConstraints;

  const sortField = query.sortBy || 'date';
  const sort = { [sortField]: query.sortOrder === 'asc' ? 1 : -1 };

  const [docs, totalItems] = await Promise.all([
    AttendanceRecord.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    // Unfiltered, the collection's own count; a counted scan of a year of attendance is not needed.
    Object.keys(filter).length ? AttendanceRecord.countDocuments(filter) : AttendanceRecord.estimatedDocumentCount(),
  ]);

  return { data: docs.map(present), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

/**
 * Records a clock-in for today.
 *
 * The unique (employee, date) index is the real guard against duplicates: even
 * if two requests race, only one row can be created and the second surfaces as
 * a clean conflict rather than a duplicate record.
 */
export async function clockIn({ employee, location, notes }) {
  const settings = await getSettings();
  const rules = settings.attendanceRules;
  const today = todayKey();

  const shifts = await Shift.find().lean();
  const shift = engine.resolveShift(employee._id, shifts, rules);
  const checkIn = engine.currentTimeString();

  const existing = await findOpenRecord(employee._id, shift, checkIn);
  if (existing && existing.date !== today) {
    throw ApiError.conflict(
      `You are still clocked in from ${existing.date} at ${existing.checkIn}. Please clock out of that shift first.`
    );
  }
  engine.assertCanClockIn(existing);

  const metrics = engine.computeAttendanceMetrics({ checkIn, checkOut: null, shift, rules });

  try {
    const created = await AttendanceRecord.create({
      employee: employee._id,
      date: today,
      checkIn,
      checkOut: null,
      workHours: 0,
      overtimeHours: 0,
      lateMinutes: metrics.lateMinutes,
      status: metrics.lateMinutes > 0 ? 'Late' : 'Present',
      location: location || '',
      notes: notes || '',
      shift: shift?._id ?? null,
      shiftName: metrics.shiftName,
      source: 'Self',
    });

    const populated = await AttendanceRecord.findById(created._id)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .lean();

    return { record: present(populated), message: `Clocked in at ${checkIn}.` };
  } catch (err) {
    if (err.code === 11000) {
      throw ApiError.conflict('You have already clocked in for today.');
    }
    throw err;
  }
}

/** Longest a shift may run past midnight and still be closed from the next day. */
const OVERNIGHT_WINDOW_MINUTES = 16 * 60;

/**
 * The record a clock-out (or break) applies to: today's, or — when there is
 * none — yesterday's still-open one, if the shift crosses midnight or it was
 * opened recently enough to be the same shift. Without this, a night shift
 * could never clock out after midnight.
 */
async function findOpenRecord(employeeId, shift, now = engine.currentTimeString()) {
  const today = todayKey();
  const todays = await AttendanceRecord.findOne({ employee: employeeId, date: today });
  if (todays) return todays;

  const previous = await AttendanceRecord.findOne({ employee: employeeId, date: shiftDateKey(today, -1) });
  if (!previous?.checkIn || previous.checkOut) return null;

  const inMinutes = parseTimeToMinutes(previous.checkIn);
  const nowMinutes = parseTimeToMinutes(now);
  const elapsed = inMinutes !== null && nowMinutes !== null ? 1440 - inMinutes + nowMinutes : Infinity;
  return engine.shiftCrossesMidnight(shift) || elapsed <= OVERNIGHT_WINDOW_MINUTES ? previous : null;
}

/** Clock minutes from `from` to `to`; a break that runs past midnight wraps rather than counting zero. */
export function minutesSince(from, to) {
  const start = parseTimeToMinutes(from);
  const end = parseTimeToMinutes(to);
  if (start === null || end === null) return 0;
  return end >= start ? end - start : end + 1440 - start;
}

export async function clockOut({ employee, location }) {
  const settings = await getSettings();
  const rules = settings.attendanceRules;

  const shifts = await Shift.find().lean();
  const shift = engine.resolveShift(employee._id, shifts, rules);
  const checkOut = engine.currentTimeString();

  const existing = await findOpenRecord(employee._id, shift, checkOut);
  engine.assertCanClockOut(existing);

  // A break still running at clock-out is closed off and counted.
  let breakMinutes = existing.totalBreakMinutes || 0;
  if (existing.isOnBreak && existing.breakStartTime) {
    breakMinutes += minutesSince(existing.breakStartTime, checkOut);
  }

  const metrics = engine.computeAttendanceMetrics({
    checkIn: existing.checkIn,
    checkOut,
    shift,
    rules,
    breakMinutes,
  });

  existing.checkOut = checkOut;
  existing.workHours = metrics.workHours;
  existing.overtimeHours = metrics.overtimeHours;
  existing.lateMinutes = metrics.lateMinutes;
  existing.status = metrics.status;
  existing.isOnBreak = false;
  existing.breakStartTime = null;
  existing.totalBreakMinutes = breakMinutes;
  if (location) existing.location = location;
  await existing.save();

  const populated = await AttendanceRecord.findById(existing._id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();

  return {
    record: present(populated),
    message: `Clocked out at ${checkOut}. Recorded ${metrics.workHours} hour(s).`,
  };
}

export async function toggleBreak({ employee }) {
  const settings = await getSettings();
  const shifts = await Shift.find().lean();
  const shift = engine.resolveShift(employee._id, shifts, settings.attendanceRules);
  const record = await findOpenRecord(employee._id, shift);

  if (!record || !record.checkIn) throw ApiError.badRequest('You must clock in before starting a break.');
  if (record.checkOut) throw ApiError.badRequest('You have already clocked out for today.');

  const now = engine.currentTimeString();

  if (record.isOnBreak) {
    const elapsed = minutesSince(record.breakStartTime, now);
    record.totalBreakMinutes = (record.totalBreakMinutes || 0) + elapsed;
    record.isOnBreak = false;
    record.breakStartTime = null;
    await record.save();
    return { record: present(record), message: `Break ended after ${elapsed} minute(s).` };
  }

  record.isOnBreak = true;
  record.breakStartTime = now;
  await record.save();
  return { record: present(record), message: `Break started at ${now}.` };
}

export async function getTodayStatus(employeeId) {
  // An overnight shift still open from yesterday is "today's" shift until it is closed.
  const settings = await getSettings();
  const shifts = await Shift.find().lean();
  const open = await findOpenRecord(employeeId, engine.resolveShift(employeeId, shifts, settings.attendanceRules));
  const record = open
    ? await AttendanceRecord.findById(open._id)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .lean()
    : null;

  return {
    date: todayKey(),
    hasClockedIn: Boolean(record?.checkIn),
    hasClockedOut: Boolean(record?.checkOut),
    isOnBreak: Boolean(record?.isOnBreak),
    record: present(record),
  };
}

/**
 * An absence is only meaningful on a working day. Payroll already ignores
 * Absent rows on weekends/holidays; refusing them here stops the bad data.
 */
function assertAbsentOnWorkingDay(date, status, rules = {}) {
  if (status !== 'Absent') return;
  const weekendDays = rules.weekendDays || ['Saturday', 'Sunday'];
  const holiday = (rules.holidays || []).find((h) => (typeof h === 'string' ? h : h.date) === date);
  if (engine.isWeekend(date, weekendDays) || holiday) {
    const reason = holiday ? `a holiday${holiday.name ? ` (${holiday.name})` : ''}` : 'a weekend';
    throw ApiError.unprocessable(`${date} is ${reason}; an absence cannot be recorded on a non-working day.`, [
      { field: 'status', message: 'Absent is not allowed on a weekend or holiday.' },
    ]);
  }
}

/** Clock times describe something that happened: none for a future day, and no check-out without a check-in. */
function assertRecordableTimes(date, checkIn, checkOut) {
  if ((checkIn || checkOut) && date > todayKey()) {
    throw ApiError.unprocessable(`${date} has not happened yet, so no clock times can be recorded for it.`, [
      { field: 'date', message: 'Clock times can only be recorded for today or earlier.' },
    ]);
  }
  if (checkOut && !checkIn) {
    throw ApiError.unprocessable('A check-out time needs a check-in time.', [
      { field: 'checkIn', message: 'Enter the check-in time as well.' },
    ]);
  }
}

/**
 * Manual entry / correction by an administrator. Recomputed, never trusted as-is.
 * `totalBreakMinutes` is the recorded break; when omitted, the break already
 * recorded on that day (if any) is kept, so a corrected time does not erase it.
 */
export async function upsertRecord({ employeeId, date, checkIn, checkOut, status, location, notes, totalBreakMinutes, source = 'Admin' }) {
  const employee = await Employee.findById(employeeId);
  if (!employee) throw ApiError.notFound('The specified employee does not exist.');
  assertRecordableTimes(date, checkIn, checkOut);

  const settings = await getSettings();
  const rules = settings.attendanceRules;
  const shifts = await Shift.find().lean();
  const shift = engine.resolveShift(employeeId, shifts, rules);

  const existing = totalBreakMinutes === undefined
    ? await AttendanceRecord.findOne({ employee: employeeId, date }).select('totalBreakMinutes').lean()
    : null;
  const breakMinutes = totalBreakMinutes ?? existing?.totalBreakMinutes ?? 0;
  const metrics = engine.computeAttendanceMetrics({ checkIn, checkOut, shift, rules, breakMinutes });
  assertAbsentOnWorkingDay(date, status || metrics.status, rules);

  const record = await AttendanceRecord.findOneAndUpdate(
    { employee: employeeId, date },
    {
      $set: {
        checkIn: checkIn ?? null,
        checkOut: checkOut ?? null,
        workHours: metrics.workHours,
        overtimeHours: metrics.overtimeHours,
        lateMinutes: metrics.lateMinutes,
        status: status || metrics.status,
        location: location ?? '',
        notes: notes ?? '',
        shift: shift?._id ?? null,
        shiftName: metrics.shiftName,
        totalBreakMinutes: breakMinutes,
        source,
      },
    },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  )
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();

  return present(record);
}

/**
 * Single attendance record, through the same presenter the update returns.
 *
 * Added so the controller can take a `before` snapshot for the audit diff in
 * the SAME namespace as the `after` it compares against — diffing a raw
 * document against a presented DTO is how the employee diff silently lost
 * department transfers.
 */
export async function getRecord(id) {
  const doc = await AttendanceRecord.findById(id).populate('employee', 'firstName lastName employeeCode').lean();
  if (!doc) throw ApiError.notFound('That attendance record could not be found.');
  return present(doc);
}

/** Single shift, presented. Same reason as getRecord. */
export async function getShift(id) {
  const doc = await Shift.findById(id).lean();
  if (!doc) throw ApiError.notFound('That shift could not be found.');
  return presentShift(doc);
}

export async function updateRecord(id, payload) {
  const record = await AttendanceRecord.findById(id);
  if (!record) throw ApiError.notFound('That attendance record could not be found.');

  const settings = await getSettings();
  const rules = settings.attendanceRules;
  const shifts = await Shift.find().lean();
  const shift = engine.resolveShift(record.employee, shifts, rules);

  const checkIn = payload.checkIn !== undefined ? payload.checkIn : record.checkIn;
  const checkOut = payload.checkOut !== undefined ? payload.checkOut : record.checkOut;
  const breakMinutes = payload.totalBreakMinutes !== undefined ? payload.totalBreakMinutes : (record.totalBreakMinutes || 0);
  assertRecordableTimes(record.date, checkIn, checkOut);

  const metrics = engine.computeAttendanceMetrics({ checkIn, checkOut, shift, rules, breakMinutes });
  assertAbsentOnWorkingDay(record.date, payload.status || metrics.status, rules);

  Object.assign(record, {
    checkIn,
    checkOut,
    workHours: metrics.workHours,
    overtimeHours: metrics.overtimeHours,
    lateMinutes: metrics.lateMinutes,
    status: payload.status || metrics.status,
    totalBreakMinutes: breakMinutes,
    notes: payload.notes ?? record.notes,
    location: payload.location ?? record.location,
    source: 'Correction',
  });
  await record.save();

  const populated = await AttendanceRecord.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return present(populated);
}

export async function removeRecord(id) {
  const deleted = await AttendanceRecord.findByIdAndDelete(id);
  if (!deleted) throw ApiError.notFound('That attendance record could not be found.');
  return { id: String(id) };
}

/**
 * Company-wide snapshot for a single day, used by the dashboard headline stats.
 *
 * "On leave" counts people with granted leave covering the day as well as
 * rows marked On Leave, so someone on approved leave is not reported absent.
 * On a weekend or holiday nobody is absent (`isWorkingDay: false`).
 */
export async function getDailySummary(date = todayKey(), scope = null) {
  // Headcount and records must be constrained together, or a department-scoped
  // caller sees their own department's attendance against a company headcount.
  const employeeFilter = { status: { $ne: 'Separated' } };
  let recordFilter = { date };

  if (scope) {
    recordFilter = await applyScopeToFilter({ date }, scope, { employeeField: 'employee' });
    if (scope.kind === 'department') employeeFilter.department = scope.departmentId;
    if (scope.kind === 'self') employeeFilter._id = scope.employeeId;
  }

  const settings = await getSettings();
  const rules = settings.attendanceRules || {};
  const isWorkingDay = !engine.isWeekend(date, rules.weekendDays || ['Saturday', 'Sunday'])
    && !engine.isHoliday(date, rules.holidays || []);

  const [employees, records] = await Promise.all([
    Employee.find(employeeFilter).select('_id').lean(),
    AttendanceRecord.find(recordFilter).select('employee status').lean(),
  ]);
  const totalEmployees = employees.length;

  const counts = records.reduce((acc, record) => {
    acc[record.status] = (acc[record.status] || 0) + 1;
    return acc;
  }, {});

  const present = counts.Present || 0;
  const late = counts.Late || 0;
  const remote = counts.Remote || 0;
  const halfDay = counts['Half Day'] || 0;
  const logged = present + late + remote + halfDay;

  const withRecord = new Set(records.map((r) => String(r.employee)));
  const onGrantedLeave = isWorkingDay
    ? await LeaveRequest.find({
      employee: { $in: employees.map((e) => e._id) },
      status: { $in: LEAVE_GRANTED_STATUSES },
      startDate: { $lte: date },
      endDate: { $gte: date },
    }).select('employee').lean()
    : [];
  const leaveWithoutRecord = new Set(
    onGrantedLeave.map((l) => String(l.employee)).filter((id) => !withRecord.has(id))
  );
  const onLeave = (counts['On Leave'] || 0) + leaveWithoutRecord.size;

  return {
    date,
    isWorkingDay,
    totalEmployees,
    present,
    late,
    remote,
    onLeave,
    halfDay,
    absent: isWorkingDay ? Math.max(0, totalEmployees - logged - onLeave) : 0,
    attendancePercentage: totalEmployees ? Math.round((logged / totalEmployees) * 1000) / 10 : 0,
  };
}

/**
 * Granted leave per employee as working-day coverage within the month
 * (date -> 1, or 0.5 for a half day). Weekends and holidays inside a leave
 * span are not leave days, exactly as the leave engine charges them.
 */
async function leaveCoverageByEmployee(employeeIds, month, rules) {
  const from = `${month}-01`;
  const to = monthEndKey(month);
  const leaves = await LeaveRequest.find({
    employee: { $in: employeeIds },
    status: { $in: LEAVE_GRANTED_STATUSES },
    startDate: { $lte: to },
    endDate: { $gte: from },
  }).select('employee startDate endDate halfDay').lean();

  const byEmployee = new Map();
  for (const leave of leaves) {
    const key = String(leave.employee);
    if (!byEmployee.has(key)) byEmployee.set(key, new Map());
    const coverage = byEmployee.get(key);
    const days = leaveCoverageInRange(leave, {
      from, to, weekendDays: rules.weekendDays || ['Saturday', 'Sunday'], holidays: rules.holidays || [],
    });
    for (const [date, fraction] of days) coverage.set(date, Math.min(1, (coverage.get(date) ?? 0) + fraction));
  }
  return byEmployee;
}

export async function getCalendar(employeeId, month) {
  const settings = await getSettings();
  const [records, employee] = await Promise.all([
    AttendanceRecord.find({ employee: employeeId, date: { $regex: `^${month}` } }).lean(),
    Employee.findById(employeeId).select('joinDate exitDate').lean(),
  ]);

  // Approved leave is overlaid so the calendar distinguishes leave from absence.
  const coverage = (await leaveCoverageByEmployee([employeeId], month, settings.attendanceRules)).get(String(employeeId));

  return engine.buildAttendanceCalendar({
    monthKey: month,
    records,
    rules: settings.attendanceRules,
    leaveCoverage: coverage ?? new Map(),
    employment: { joinDate: employee?.joinDate ?? null, exitDate: employee?.exitDate ?? null },
  });
}

export async function getMonthlyReport({ month, departmentId, employeeId }, scope = null) {
  const settings = await getSettings();
  const monthStart = `${month}-01`;
  const monthEnd = monthEndKey(month);

  // Everyone employed at some point in the month: a leaver appears in the
  // months they worked, a future joiner does not appear before joining.
  const employeeFilter = {
    joinDate: { $lte: monthEnd },
    $or: [{ status: { $ne: 'Separated' } }, { exitDate: { $gte: monthStart } }],
  };
  if (departmentId) employeeFilter.department = departmentId;
  if (employeeId) employeeFilter._id = employeeId;

  // Applied against the Employee collection itself, so `_id` is the employee
  // reference rather than an `employee` path.
  if (scope) {
    Object.assign(
      employeeFilter,
      await applyScopeToFilter(employeeFilter, scope, { employeeField: '_id', requestedDepartmentId: departmentId })
    );
  }

  const employees = await Employee.find(employeeFilter).populate('department', 'name').lean();
  const employeeIds = employees.map((e) => e._id);

  const records = await AttendanceRecord.find({
    employee: { $in: employeeIds },
    date: { $regex: `^${month}` },
  }).lean();

  const recordsByEmployee = new Map();
  for (const record of records) {
    const key = String(record.employee);
    if (!recordsByEmployee.has(key)) recordsByEmployee.set(key, []);
    recordsByEmployee.get(key).push(record);
  }

  const coverageByEmployee = await leaveCoverageByEmployee(employeeIds, month, settings.attendanceRules);

  return employees.map((employee) =>
    engine.buildMonthlyReport({
      employee: {
        ...employee,
        fullName: `${employee.firstName} ${employee.lastName}`,
        departmentName: employee.department?.name ?? '',
      },
      monthKey: month,
      records: recordsByEmployee.get(String(employee._id)) || [],
      rules: settings.attendanceRules,
      leaveCoverage: coverageByEmployee.get(String(employee._id)) ?? new Map(),
    })
  );
}

export async function getLateEntries({ departmentId, from, to } = {}, scope = null) {
  let filter = { status: 'Late', lateMinutes: { $gt: 0 } };
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  if (scope) {
    // A client-supplied departmentId is intersected with the caller's scope,
    // not honoured blindly — that was how a department manager could target
    // another department's late arrivals.
    filter = await applyScopeToFilter(filter, scope, { employeeField: 'employee', requestedDepartmentId: departmentId });
  } else if (departmentId) {
    const members = await Employee.find({ department: departmentId }).select('_id').lean();
    filter.employee = { $in: members.map((m) => m._id) };
  }

  const records = await AttendanceRecord.find(filter)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .sort({ date: -1, lateMinutes: -1 })
    .limit(200)
    .lean();

  return records.map(present);
}

// ---------------------------------------------------------------- Shifts

export function presentShift(doc) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    ...record,
    id: String(record._id ?? record.id),
    assignedEmployeeIds: (record.assignedEmployees || []).map((e) => String(e._id ?? e)),
    _id: undefined,
    __v: undefined,
    assignedEmployees: undefined,
  };
}

export async function listShifts() {
  const shifts = await Shift.find().sort({ startTime: 1 }).lean();
  return shifts.map(presentShift);
}

function assertShiftWindow(startTime, endTime) {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start !== null && start === end) {
    throw ApiError.unprocessable('A shift cannot start and end at the same time.', [
      { field: 'endTime', message: 'End time must differ from start time.' },
    ]);
  }
}

async function assertEmployeesExist(employeeIds) {
  const unique = [...new Set(employeeIds.map(String))];
  const found = await Employee.countDocuments({ _id: { $in: unique } });
  if (found !== unique.length) {
    throw ApiError.badRequest('One or more of the selected employees could not be found.');
  }
  return unique;
}

export async function createShift(payload) {
  assertShiftWindow(payload.startTime, payload.endTime);
  const taken = await Shift.findOne({ code: payload.code });
  if (taken) throw ApiError.conflict(`Shift code "${payload.code}" is already in use.`);

  const { assignedEmployeeIds, ...rest } = payload;
  const created = await Shift.create({ ...rest, assignedEmployees: assignedEmployeeIds || [] });
  return presentShift(created);
}

/**
 * Edits a shift. `assignedEmployeeIds`, when given, is the complete roster:
 * whoever is listed is moved off any other shift, whoever is left out is
 * unassigned (and falls back to the default shift from settings).
 */
export async function updateShift(id, payload) {
  const current = await Shift.findById(id).lean();
  if (!current) throw ApiError.notFound('That shift could not be found.');

  const { assignedEmployeeIds, ...rest } = payload;
  assertShiftWindow(rest.startTime ?? current.startTime, rest.endTime ?? current.endTime);

  const updates = { ...rest };
  if (assignedEmployeeIds) {
    updates.assignedEmployees = await assertEmployeesExist(assignedEmployeeIds);
    await Shift.updateMany(
      { _id: { $ne: id } },
      { $pull: { assignedEmployees: { $in: updates.assignedEmployees } } }
    );
  }

  const shift = await Shift.findByIdAndUpdate(id, { $set: updates }, { new: true, runValidators: true });
  if (!shift) throw ApiError.notFound('That shift could not be found.');
  return presentShift(shift);
}

/** Assigning a shift removes the employees from any other shift first, so an
 *  employee is never on two shifts at once. */
export async function assignShift(shiftId, employeeIds) {
  const shift = await Shift.findById(shiftId);
  if (!shift) throw ApiError.notFound('That shift could not be found.');

  employeeIds = await assertEmployeesExist(employeeIds);

  await Shift.updateMany(
    { _id: { $ne: shiftId } },
    { $pull: { assignedEmployees: { $in: employeeIds } } }
  );
  await Shift.updateOne({ _id: shiftId }, { $addToSet: { assignedEmployees: { $each: employeeIds } } });

  const updated = await Shift.findById(shiftId).lean();
  return presentShift(updated);
}

export async function deleteShift(id) {
  const deleted = await Shift.findByIdAndDelete(id);
  if (!deleted) throw ApiError.notFound('That shift could not be found.');
  return { id: String(id) };
}

// ------------------------------------------------------------- Overtime

function presentRequest(doc) {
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
    departmentName: employee?.department?.name ?? '',
    createdAt: record.createdAt,
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  return shaped;
}

function buildRequestFilter(query, restrictToEmployee) {
  const filter = {};
  if (query.status && query.status !== 'All') filter.status = query.status;
  if (query.employeeId) filter.employee = query.employeeId;
  if (restrictToEmployee) filter.employee = restrictToEmployee;
  return filter;
}

export async function listOvertime(query = {}, restrictToEmployee = null, scope = null) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  let filter = buildRequestFilter(query, restrictToEmployee);
  if (scope) {
    filter = await applyScopeToFilter(filter, scope, { employeeField: 'employee', requestedDepartmentId: query.departmentId });
  }

  const [docs, totalItems] = await Promise.all([
    OvertimeRequest.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    OvertimeRequest.countDocuments(filter),
  ]);

  return { data: docs.map(presentRequest), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function createOvertime({ employee, date, hours, reason, rateMultiplier }) {
  const settings = await getSettings();

  const duplicate = await OvertimeRequest.findOne({
    employee: employee._id,
    date,
    status: { $in: ['Pending', 'Approved'] },
  });
  if (duplicate) {
    throw ApiError.conflict(`An overtime claim for ${date} has already been submitted and is currently ${duplicate.status.toLowerCase()}.`);
  }

  let created;
  try {
    created = await OvertimeRequest.create({
      employee: employee._id,
      date,
      hours,
      reason,
      rateMultiplier: rateMultiplier ?? settings.payrollRules.overtimeRateMultiplier ?? 1.5,
      payrollCycle: monthKeyOf(date),
    });
  } catch (error) {
    // The unique partial index caught a concurrent duplicate the read above missed.
    if (error?.code === 11000) {
      throw ApiError.conflict(`An overtime claim for ${date} has already been submitted.`);
    }
    throw error;
  }

  const populated = await OvertimeRequest.findById(created._id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return presentRequest(populated);
}

/**
 * Refuses an approval that would change pay for a cycle already disbursed.
 * The payslip is locked, so the approved hours or corrected attendance could
 * never reach it — approving would record a change that silently does nothing.
 */
async function assertCycleOpen(employeeId, date) {
  const cycleKey = monthKeyOf(date);
  const settled = await PayrollRecord.findOne({
    employee: employeeId,
    cycleKey,
    $or: [{ isLocked: true }, { status: 'Paid' }],
  }).select('_id').lean();
  if (settled) {
    throw ApiError.conflict(
      `Payroll for ${monthLabel(cycleKey)} has already been disbursed and locked for this employee, `
      + 'so this cannot be approved. Record an adjustment on an open cycle instead.'
    );
  }
}

/** Nobody decides their own claim: the approval is the second pair of eyes on paid hours. */
function assertNotOwnRequest(request, approverEmployeeId, what) {
  if (approverEmployeeId && String(request.employee) === String(approverEmployeeId)) {
    throw ApiError.forbidden(`You cannot approve or reject your own ${what}. Another attendance manager must decide it.`);
  }
}

export async function decideOvertime(id, { status, comment, approverName, approverId, approverEmployeeId }) {
  const request = await OvertimeRequest.findById(id);
  if (!request) throw ApiError.notFound('That overtime request could not be found.');
  assertNotOwnRequest(request, approverEmployeeId, 'overtime claim');
  if (request.status !== 'Pending') {
    throw ApiError.conflict(`This request has already been ${request.status.toLowerCase()}.`);
  }
  if (status === 'Approved') await assertCycleOpen(request.employee, request.date);

  // Conditional on Pending, so two concurrent decisions cannot both land.
  const written = await OvertimeRequest.findOneAndUpdate(
    { _id: id, status: 'Pending' },
    {
      $set: {
        status,
        isActiveClaim: status !== 'Rejected',
        approvedBy: approverId || null,
        approverName: approverName || '',
        decidedAt: new Date(),
        ...(comment ? { reason: `${request.reason}\n\nReviewer note: ${comment}` } : {}),
      },
    },
    { new: true, runValidators: true }
  );
  if (!written) throw ApiError.conflict('This request was decided by someone else in the meantime.');

  const populated = await OvertimeRequest.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return presentRequest(populated);
}

// ---------------------------------------------------------- Corrections

export async function listCorrections(query = {}, restrictToEmployee = null, scope = null) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  let filter = buildRequestFilter(query, restrictToEmployee);
  if (scope) {
    filter = await applyScopeToFilter(filter, scope, { employeeField: 'employee', requestedDepartmentId: query.departmentId });
  }

  const [docs, totalItems] = await Promise.all([
    AttendanceCorrectionRequest.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AttendanceCorrectionRequest.countDocuments(filter),
  ]);

  return { data: docs.map(presentRequest), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function createCorrection({ employee, date, requestedCheckIn, requestedCheckOut, reason }) {
  if (date > todayKey()) {
    throw ApiError.badRequest('Corrections can only be requested for dates that have already passed.');
  }

  const inMinutes = parseTimeToMinutes(requestedCheckIn);
  const outMinutes = parseTimeToMinutes(requestedCheckOut);
  if (inMinutes !== null && outMinutes !== null && outMinutes === inMinutes) {
    throw ApiError.badRequest('The requested check-in and check-out times cannot be identical.');
  }

  const duplicate = await AttendanceCorrectionRequest.findOne({ employee: employee._id, date, status: 'Pending' });
  if (duplicate) {
    throw ApiError.conflict(`A correction request for ${date} is already awaiting review.`);
  }

  const created = await AttendanceCorrectionRequest.create({
    employee: employee._id,
    date,
    requestedCheckIn,
    requestedCheckOut,
    reason,
  });

  const populated = await AttendanceCorrectionRequest.findById(created._id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return presentRequest(populated);
}

/** Approving a correction writes the corrected times through to the actual
 *  attendance record, which is the point of the workflow. */
export async function decideCorrection(id, { status, comment, approverName, approverId, approverEmployeeId }) {
  const request = await AttendanceCorrectionRequest.findById(id);
  if (!request) throw ApiError.notFound('That correction request could not be found.');
  assertNotOwnRequest(request, approverEmployeeId, 'correction request');
  if (request.status !== 'Pending') {
    throw ApiError.conflict(`This request has already been ${request.status.toLowerCase()}.`);
  }
  if (status === 'Approved') await assertCycleOpen(request.employee, request.date);

  const written = await AttendanceCorrectionRequest.findOneAndUpdate(
    { _id: id, status: 'Pending' },
    {
      $set: {
        status,
        approvedBy: approverId || null,
        approverName: approverName || '',
        comment: comment || '',
        decidedAt: new Date(),
      },
    },
    { new: true, runValidators: true }
  );
  if (!written) throw ApiError.conflict('This request was decided by someone else in the meantime.');

  if (status === 'Approved') {
    await upsertRecord({
      employeeId: request.employee,
      date: request.date,
      checkIn: request.requestedCheckIn,
      checkOut: request.requestedCheckOut,
      notes: `Adjusted via approved correction request: ${request.reason}`,
      source: 'Correction',
    });
  }

  const populated = await AttendanceCorrectionRequest.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  return presentRequest(populated);
}

export default {
  list, clockIn, clockOut, toggleBreak, getTodayStatus, upsertRecord, updateRecord, removeRecord,
  getRecord, getShift,
  getDailySummary, getCalendar, getMonthlyReport, getLateEntries,
  listShifts, createShift, updateShift, assignShift, deleteShift,
  listOvertime, createOvertime, decideOvertime,
  listCorrections, createCorrection, decideCorrection,
  resolveTargetEmployee, present,
};
