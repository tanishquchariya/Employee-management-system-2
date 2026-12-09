import {
  LeaveRequest, LeaveNotification, LeaveOpeningBalance, LEAVE_GRANTED_STATUSES, LEAVE_MANAGER_APPROVED, LEAVE_FINAL_APPROVED,
} from '../../models/leave.model.js';
import { Employee } from '../../models/employee.model.js';
import { Notification } from '../../models/notification.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { applyScopeToFilter } from '../../middleware/scope.js';
import { getPaginationParams, buildPaginationMeta } from '../../utils/pagination.js';
import { todayKey, currentYear, monthEndKey } from '../../utils/dates.js';
import { getSettings } from '../settings/settings.service.js';
import * as engine from '../../engines/leave.engine.js';

const EMPLOYEE_FIELDS = 'firstName lastName employeeCode avatarKey department designation joinDate manager';

/** DD/MM/YYYY, as people read dates in notifications. */
const fmtDate = (d) => (d ? String(d).split('-').reverse().join('/') : '');

export function present(doc, leaveRules = {}) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const employee = record.employee;
  const typeRule = (leaveRules.leaveTypes || []).find((t) => t.code === record.leaveType);

  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    employeeId: employee ? String(employee._id ?? employee) : null,
    employeeName: employee?.firstName ? `${employee.firstName} ${employee.lastName}` : '',
    employeeCode: employee?.employeeCode ?? '',
    hasPhoto: Boolean(employee?.avatarKey),
    departmentName: employee?.department?.name ?? '',
    // Who decides at the manager stage, so a screen can tell an approver which requests are theirs.
    employeeManagerId: employee?.manager ? String(employee.manager._id ?? employee.manager) : null,
    leaveTypeName: record.leaveTypeName || typeRule?.name || record.leaveType,
    leaveTypeColor: typeRule?.color ?? '#6366f1',
    delegateEmployeeId: record.delegateEmployee ? String(record.delegateEmployee._id ?? record.delegateEmployee) : null,
    delegateEmployeeName: record.delegateEmployee?.firstName
      ? `${record.delegateEmployee.firstName} ${record.delegateEmployee.lastName}`
      : '',
  };

  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  delete shaped.delegateEmployee;
  return shaped;
}

async function notifyLeaveEvent({ employeeId, leaveRequestId, title, message, type }) {
  try {
    await LeaveNotification.create({ employee: employeeId, leaveRequest: leaveRequestId, title, message, type });

    // Also surface it in the global notification centre for the affected user.
    const user = await User.findOne({ employeeId }).select('_id').lean();
    if (user) {
      await Notification.create({
        title,
        message,
        category: 'leave',
        priority: type === 'rejected' ? 'high' : 'medium',
        recipient: user._id,
        actionUrl: '/leave',
        actionLabel: 'View request',
        sender: { name: 'Leave Management', role: 'System' },
        metadata: { leaveRequestId: String(leaveRequestId) },
      });
    }
  } catch {
    // Notification delivery is best-effort and must never fail the workflow.
  }
}

export async function list(query = {}, { restrictToEmployee = null, restrictToDepartment = null } = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const settings = await getSettings();

  const filter = {};
  if (query.status && query.status !== 'All') filter.status = query.status;
  if (query.leaveType) filter.leaveType = query.leaveType;
  if (query.employeeId) filter.employee = query.employeeId;
  if (restrictToEmployee) filter.employee = restrictToEmployee;

  if (query.from || query.to) {
    if (query.from) filter.endDate = { $gte: query.from };
    if (query.to) filter.startDate = { $lte: query.to };
  }

  const departmentId = restrictToDepartment || query.departmentId;
  if (departmentId) {
    const members = await Employee.find({ department: departmentId }).select('_id').lean();
    const ids = members.map((m) => m._id);
    filter.employee = filter.employee
      ? { $in: ids.filter((id) => String(id) === String(filter.employee)) }
      : { $in: ids };
  }

  const [docs, totalItems] = await Promise.all([
    LeaveRequest.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .populate({ path: 'delegateEmployee', select: 'firstName lastName' })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    LeaveRequest.countDocuments(filter),
  ]);

  return {
    data: docs.map((doc) => present(doc, settings.leaveRules)),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

export async function getById(id) {
  const settings = await getSettings();
  const doc = await LeaveRequest.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .populate({ path: 'delegateEmployee', select: 'firstName lastName' })
    .lean();
  if (!doc) throw ApiError.notFound('That leave request could not be found.');
  return present(doc, settings.leaveRules);
}

/**
 * Submits a leave application.
 *
 * The day count is computed server-side from the configured weekend and holiday
 * calendar; any figure supplied by the client is ignored.
 */
export async function create({ employee, payload }) {
  const settings = await getSettings();
  const { leaveRules, attendanceRules } = settings;

  const [existingRequests, openingBalances] = await Promise.all([
    LeaveRequest.find({ employee: employee._id }).lean(),
    LeaveOpeningBalance.find({ employee: employee._id }).lean(),
  ]);

  const { calculatedDays, rule, yearSplit, backDated, noticeRule } = engine.validateLeaveRequest({
    employee,
    leaveType: payload.leaveType,
    startDate: payload.startDate,
    endDate: payload.endDate,
    halfDay: payload.halfDay,
    reason: payload.reason,
    documentName: payload.documentName,
    existingRequests,
    openingBalances,
    leaveRules,
    weekendDays: attendanceRules.weekendDays,
    holidays: attendanceRules.holidays,
  });

  if (payload.delegateEmployeeId) {
    const delegate = await Employee.findById(payload.delegateEmployeeId);
    if (!delegate) throw ApiError.badRequest('The nominated delegate could not be found.');
    if (String(delegate._id) === String(employee._id)) {
      throw ApiError.badRequest('You cannot nominate yourself as your own delegate.');
    }
  }

  const created = await LeaveRequest.create({
    employee: employee._id,
    leaveType: rule.code,
    leaveTypeName: rule.name,
    startDate: payload.startDate,
    endDate: payload.endDate,
    halfDay: payload.halfDay || 'None',
    totalDays: calculatedDays,
    yearSplit,
    backDated,
    noticeRule,
    reason: payload.reason,
    status: 'Pending',
    appliedDate: todayKey(),
    documentUrl: payload.documentUrl || '',
    documentName: payload.documentName || '',
    emergencyContact: payload.emergencyContact || '',
    delegateEmployee: payload.delegateEmployeeId || null,
    managerApproval: { role: 'Manager', status: 'Pending' },
    hrApproval: { role: 'HR', status: 'Pending' },
  });

  await assertNoConcurrentConflict({ created, employee, rule, leaveRules, openingBalances });

  await notifyLeaveEvent({
    employeeId: employee._id,
    leaveRequestId: created._id,
    title: 'Leave request submitted',
    message: `Your ${rule.name} request for ${fmtDate(payload.startDate)} to ${fmtDate(payload.endDate)} (${calculatedDays} day(s)) is awaiting approval.`,
    type: 'applied',
  });

  return { request: await getById(created._id), calculatedDays, rule, yearSplit, backDated, noticeRule };
}

/**
 * Re-validates a just-inserted request against everything the employee has
 * filed, and withdraws it if a concurrent submission got there first.
 *
 * The validation above is read-then-create, so two simultaneous submissions
 * could both pass the overlap and balance checks. Only requests ordered BEFORE
 * this one (ObjectIds are time-ordered) are considered, so of two racing
 * requests exactly the later one is withdrawn rather than both.
 */
async function assertNoConcurrentConflict({ created, employee, rule, leaveRules, openingBalances = [] }) {
  const mine = String(created._id);
  const all = await LeaveRequest.find({ employee: employee._id }).lean();
  const earlier = all.filter((r) => String(r._id) < mine && ACTIVE_LEAVE_STATUSES.includes(r.status));

  const overlapping = earlier.find((r) => r.startDate <= created.endDate && r.endDate >= created.startDate);

  let overdrawn = false;
  if (!overlapping && !leaveRules.allowNegativeBalance && engine.drawsFromBalance(rule)) {
    // Every leave year the request draws on (and any later year its carry-forward feeds), with carry-in.
    const self = created.toObject ? created.toObject() : created;
    const yearSplit = self.yearSplit?.length
      ? self.yearSplit
      : [{ year: Number(String(self.startDate).slice(0, 4)), days: self.totalDays }];
    overdrawn = Boolean(engine.yearShortfall({
      yearSplit, rule, leaveRequests: earlier, leaveRules, openingBalances, joinDate: employee.joinDate ?? null,
    }));
  }

  if (overlapping || overdrawn) {
    await LeaveRequest.deleteOne({ _id: created._id });
    throw ApiError.conflict(
      overlapping
        ? `Another leave request from ${overlapping.startDate} to ${overlapping.endDate} was submitted at the same time and overlaps this one.`
        : `Another ${rule.name} request was submitted at the same time and there is no longer enough balance for this one.`
    );
  }
}

const ACTIVE_LEAVE_STATUSES = ['Pending', LEAVE_MANAGER_APPROVED, LEAVE_FINAL_APPROVED];

/** 409 for a request whose status moved between our read and our write. */
function changedUnderneath() {
  return ApiError.conflict('This leave request was changed by someone else while you were acting on it. Reload it and try again.');
}

/**
 * Records a manager or HR decision.
 *
 * Authorisation is checked here, not just in middleware: a department manager
 * may only decide on requests from their own reports, whereas an HR approver
 * acts organisation-wide.
 */
export async function decide({ id, stage, action, approver, comments, rejectionReason, canApproveOrgWide }) {
  const settings = await getSettings();
  const request = await LeaveRequest.findById(id).populate('employee', EMPLOYEE_FIELDS);
  if (!request) throw ApiError.notFound('That leave request could not be found.');

  if (String(request.employee._id) === String(approver.employeeId)) {
    throw ApiError.forbidden('You cannot approve or reject your own leave request.');
  }

  if (!canApproveOrgWide) {
    /*
     * The assigned manager decides, where there is one.
     *
     * This was `isDirectManager || sameDepartment`, which made the assigned
     * manager irrelevant: any department-scoped approver sharing the department
     * could approve, so a Team Lead could sign off leave for someone who
     * reports to a different manager entirely.
     *
     * The department fallback is deliberately kept for employees with NO
     * assigned manager — a strict managerId-only rule would leave those
     * requests unapprovable by anyone below org-wide, which is a worse failure
     * than the one being fixed.
     */
    const assignedManager = String(request.employee.manager ?? '');
    const isDirectManager = assignedManager && assignedManager === String(approver.employeeId ?? '');

    if (!isDirectManager) {
      if (assignedManager) {
        throw ApiError.forbidden(
          'This employee reports to another manager, who must decide on their leave. '
          + 'An HR-level approver can act on it if that manager is unavailable.'
        );
      }

      const approverEmployee = approver.employeeId
        ? await Employee.findById(approver.employeeId).select('department').lean()
        : null;
      const sameDepartment =
        approverEmployee && String(approverEmployee.department) === String(request.employee.department);
      if (!sameDepartment) {
        throw ApiError.forbidden('You may only act on leave requests from employees within your own team.');
      }
    }
  }

  const expectedStatus = request.status;
  const expectedManagerStep = request.managerApproval?.status ?? 'Pending';

  engine.applyApprovalDecision({
    request,
    stage,
    action,
    approverName: approver.name,
    approverId: approver.id,
    comments,
    rejectionReason,
    leaveRules: settings.leaveRules,
  });

  /*
   * Conditional on the state the decision was made against. A plain save()
   * let a concurrent cancel and approve both succeed, leaving a cancelled
   * request "Fully Approved".
   */
  const written = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, status: expectedStatus, 'managerApproval.status': expectedManagerStep },
    {
      $set: {
        status: request.status,
        managerApproval: request.managerApproval,
        hrApproval: request.hrApproval,
        rejectionReason: request.rejectionReason,
        approvedBy: request.approvedBy,
      },
    },
    { new: true, runValidators: true }
  );
  if (!written) throw changedUnderneath();

  const isFinal = [LEAVE_FINAL_APPROVED, 'Rejected'].includes(request.status);
  await notifyLeaveEvent({
    employeeId: request.employee._id,
    leaveRequestId: request._id,
    title: `Leave request ${request.status.toLowerCase()}`,
    message: isFinal
      ? `Your ${request.leaveTypeName} request (${fmtDate(request.startDate)} to ${fmtDate(request.endDate)}) was ${request.status.toLowerCase()} by ${approver.name}.`
      : `${stage} approval recorded by ${approver.name}. Awaiting the next approval stage.`,
    type: action === 'Approve' ? 'approved' : 'rejected',
  });

  return getById(id);
}

export async function cancel({ id, actor, canManageAll }) {
  const request = await LeaveRequest.findById(id);
  if (!request) throw ApiError.notFound('That leave request could not be found.');

  if (!canManageAll && String(request.employee) !== String(actor.employeeId)) {
    throw ApiError.forbidden('You may only withdraw your own leave requests.');
  }

  engine.assertCanCancel(request);

  // Conditional on the status just checked, for the same reason as decide().
  const written = await LeaveRequest.findOneAndUpdate(
    { _id: request._id, status: request.status },
    { $set: { status: 'Cancelled', cancelledBy: actor.name, cancelledAt: new Date().toISOString() } },
    { new: true }
  );
  if (!written) throw changedUnderneath();

  await notifyLeaveEvent({
    employeeId: request.employee,
    leaveRequestId: request._id,
    title: 'Leave request withdrawn',
    message: `The leave request for ${fmtDate(request.startDate)} to ${fmtDate(request.endDate)} was withdrawn by ${actor.name}.`,
    type: 'cancelled',
  });

  return getById(id);
}

export async function addComment({ id, author, comment }) {
  const request = await LeaveRequest.findById(id);
  if (!request) throw ApiError.notFound('That leave request could not be found.');

  request.comments.push({
    id: `cmt-${Date.now()}`,
    userId: author.id,
    userName: author.name,
    userRole: author.role,
    comment,
    createdAt: new Date().toISOString(),
  });
  await request.save();

  return getById(id);
}

/**
 * Balances for one calendar leave year, carry-forward included. One query
 * each for the employee's requests (every year: the carry chain reads them),
 * opening balances and join date, however many years the chain spans.
 */
export async function getBalances(employeeId, year = currentYear()) {
  const settings = await getSettings();
  const [requests, openingBalances, employee] = await Promise.all([
    LeaveRequest.find({ employee: employeeId }).lean(),
    LeaveOpeningBalance.find({ employee: employeeId }).lean(),
    Employee.findById(employeeId).select('joinDate').lean(),
  ]);
  return engine.calculateLeaveBalances({
    leaveRequests: requests, leaveRules: settings.leaveRules, fiscalYear: year, openingBalances, joinDate: employee?.joinDate ?? null,
  });
}

/* ------------------------------------------------------------ opening balances */

const OPENING_FIELDS = '_id firstName lastName employeeCode joinDate department';

function presentOpening(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    employeeId: String(doc.employee),
    year: doc.year,
    leaveType: doc.leaveType,
    days: doc.days,
    note: doc.note ?? '',
    recordedByName: doc.recordedByName ?? '',
    recordedAt: doc.recordedAt ?? null,
  };
}

/** The start year, or a 422 when carry-forward is not set up. */
function startYearOrRefuse(leaveRules) {
  const fromYear = engine.carryForwardFromYearOf(leaveRules);
  if (fromYear == null) {
    throw ApiError.unprocessable(
      'Carry-forward is not set up. Set the carry-forward start year in Settings › Leave Rules before recording opening balances.'
    );
  }
  return fromYear;
}

/**
 * What is wrong with one opening-balance row, as [{ field, message }] (empty
 * when it is valid). Shared by the single and bulk paths so they agree.
 */
function openingRowProblems({ employee, year, leaveType, days }, { leaveRules, fromYear }) {
  const problems = [];
  if (Number(year) !== fromYear) {
    problems.push({ field: 'year', message: `Opening balances are recorded for the carry-forward start year, ${fromYear}.` });
  }
  const rule = engine.normaliseLeaveType(leaveType, leaveRules);
  if (!rule) {
    problems.push({ field: 'leaveType', message: `"${leaveType ?? ''}" is not a configured leave type.` });
  } else if (!((rule.carryForwardLimitDays ?? 0) > 0)) {
    problems.push({ field: 'leaveType', message: `${rule.name} does not carry forward (its carry-forward limit is 0).` });
  }
  const n = typeof days === 'string' && days.trim() !== '' ? Number(days) : days;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    problems.push({ field: 'days', message: 'Enter the days carried in as a number.' });
  } else if (n < 0 || (rule && n > (rule.carryForwardLimitDays ?? 0))) {
    problems.push({ field: 'days', message: `Days must be from 0 to ${rule?.carryForwardLimitDays ?? 0} (the ${rule?.name ?? 'type'} carry-forward limit).` });
  } else if (!Number.isInteger(n * 2)) {
    problems.push({ field: 'days', message: 'Days must be in whole or half days.' });
  }
  if (employee) {
    const joinYear = Number(String(employee.joinDate ?? '').slice(0, 4)) || null;
    if (joinYear != null && joinYear >= fromYear) {
      problems.push({
        field: 'employee',
        message: `${employee.employeeCode} joined in ${joinYear}, so nothing carries into ${fromYear}; no opening balance is needed.`,
      });
    }
  }
  return { problems, rule, days: n };
}

/** An employee's opening balances for the start year, per carry-forward type. */
export async function getOpeningBalances(employeeId) {
  const settings = await getSettings();
  const fromYear = engine.carryForwardFromYearOf(settings.leaveRules);
  const employee = await Employee.findById(employeeId).select(OPENING_FIELDS).lean();
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  const joinYear = Number(String(employee.joinDate ?? '').slice(0, 4)) || null;
  const records = fromYear == null ? [] : await LeaveOpeningBalance.find({ employee: employeeId, year: fromYear }).lean();
  const types = (settings.leaveRules.leaveTypes || []).filter((t) => (t.carryForwardLimitDays ?? 0) > 0);
  return {
    carryForwardFromYear: fromYear,
    employeeId: String(employee._id),
    employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
    employeeCode: employee.employeeCode ?? '',
    joinDate: employee.joinDate ?? null,
    // Joined in or after the start year: their chain starts at joining, with nothing to record.
    needsOpeningBalance: fromYear != null && !(joinYear != null && joinYear >= fromYear),
    types: types.map((t) => ({
      leaveType: t.code,
      leaveTypeName: t.name,
      carryForwardLimitDays: t.carryForwardLimitDays,
      record: presentOpening(records.find((r) => r.leaveType === t.code)),
    })),
  };
}

async function upsertOpening({ employee, year, rule, days, note, actor }) {
  const before = await LeaveOpeningBalance.findOne({ employee: employee._id, year, leaveType: rule.code }).lean();
  const after = await LeaveOpeningBalance.findOneAndUpdate(
    { employee: employee._id, year, leaveType: rule.code },
    {
      $set: {
        days, note: note ?? '', recordedBy: actor?.id ?? null, recordedByName: actor?.name ?? '', recordedAt: new Date(),
      },
      // Stated explicitly so an insert carries its key fields whatever the driver infers from the filter.
      $setOnInsert: { employee: employee._id, year, leaveType: rule.code },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).lean();
  return { before: presentOpening(before), after: presentOpening(after), rule, employee };
}

/** Records (or replaces) one opening balance. */
export async function setOpeningBalance({ employeeId, year, leaveType, days, note, actor }) {
  const settings = await getSettings();
  const fromYear = startYearOrRefuse(settings.leaveRules);
  const employee = await Employee.findById(employeeId).select(OPENING_FIELDS).lean();
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  const checked = openingRowProblems({ employee, year, leaveType, days }, { leaveRules: settings.leaveRules, fromYear });
  if (checked.problems.length) {
    throw ApiError.unprocessable(checked.problems[0].message, checked.problems.map((p) => ({ field: `body.${p.field}`, message: p.message })));
  }
  return upsertOpening({ employee, year: fromYear, rule: checked.rule, days: checked.days, note, actor });
}

export async function getOpeningBalanceById(id) {
  const doc = await LeaveOpeningBalance.findById(id).lean();
  if (!doc) throw ApiError.notFound('That opening balance could not be found.');
  return presentOpening(doc);
}

/** Clears one opening balance: the start year's carry-in becomes "not recorded" again. */
export async function clearOpeningBalance(id) {
  const doc = await LeaveOpeningBalance.findById(id).lean();
  if (!doc) throw ApiError.notFound('That opening balance could not be found.');
  await LeaveOpeningBalance.deleteOne({ _id: doc._id });
  const employee = await Employee.findById(doc.employee).select(OPENING_FIELDS).lean();
  return { before: presentOpening(doc), employee };
}

/**
 * Records many opening balances at once (go-live load), all or nothing:
 * every row is checked first, and if any is invalid nothing is written and
 * the 422 lists each problem by row number.
 *
 * `inScope(employeeId)` is the caller's scope check (resolves or throws).
 */
export async function bulkSetOpeningBalances({ year, rows, actor, inScope }) {
  const settings = await getSettings();
  const fromYear = startYearOrRefuse(settings.leaveRules);

  const ids = rows.map((r) => r.employeeId).filter((v) => /^[0-9a-fA-F]{24}$/.test(String(v ?? '')));
  const codes = rows.map((r) => String(r.employeeCode ?? '').trim()).filter(Boolean);
  const employees = await Employee.find({ $or: [{ _id: { $in: ids } }, { employeeCode: { $in: codes } }] }).select(OPENING_FIELDS).lean();
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  const byCode = new Map(employees.map((e) => [String(e.employeeCode ?? '').toUpperCase(), e]));

  const errors = [];
  const planned = [];
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    const at = index + 1;
    const add = (field, message) => errors.push({ row: at, field: `rows.${index}.${field}`, message: `Row ${at}: ${message}` });
    const employee = row.employeeId ? byId.get(String(row.employeeId)) : byCode.get(String(row.employeeCode ?? '').trim().toUpperCase());
    if (!employee) {
      add('employee', row.employeeId || row.employeeCode ? `no employee "${row.employeeCode || row.employeeId}".` : 'name the employee (employee code).');
    } else {
      try { await inScope(String(employee._id)); } catch (error) {
        add('employee', error?.statusCode === 403 && /your own/.test(error.message)
          ? `${employee.employeeCode} is your own record; another HR administrator must record it.`
          : `${employee.employeeCode} is outside the records you may change.`);
      }
    }
    const checked = openingRowProblems({ employee, year, leaveType: row.leaveType, days: row.days }, { leaveRules: settings.leaveRules, fromYear });
    checked.problems.forEach((p) => add(p.field, p.message.charAt(0).toLowerCase() + p.message.slice(1)));
    if (employee && checked.rule) {
      const key = `${employee._id}:${checked.rule.code}`;
      if (seen.has(key)) add('leaveType', `${employee.employeeCode} ${checked.rule.code} appears more than once.`);
      seen.add(key);
    }
    planned.push({ employee, rule: checked.rule, days: checked.days, note: row.note });
  }
  if (errors.length) {
    throw ApiError.unprocessable(`No opening balances were saved: ${new Set(errors.map((e) => e.row)).size} of ${rows.length} row(s) have problems.`, errors);
  }

  const results = [];
  for (const p of planned) results.push(await upsertOpening({ ...p, year: fromYear, actor }));
  return results;
}

/** Approved and pending leave rendered as calendar events, plus public holidays. */
/**
 * Calendar events, constrained to the caller's scope.
 *
 * Scope is applied to the query rather than the response, so events outside it
 * are never loaded. AUTH-3 additionally redacts what remains for colleagues;
 * this function's job is to ensure nothing outside the caller's department
 * reaches them at all.
 */
export async function getCalendarEvents({ month, from, to, departmentId } = {}, scope = null) {
  const settings = await getSettings();

  // The route requires a month or a bounded from/to range; an unbounded call is refused, not served.
  let rangeStart = from;
  let rangeEnd = to;
  if (month) {
    const [year, monthPart] = month.split('-').map(Number);
    const lastDay = new Date(year, monthPart, 0).getDate();
    rangeStart = `${month}-01`;
    rangeEnd = `${month}-${String(lastDay).padStart(2, '0')}`;
  }
  if (!rangeStart || !rangeEnd) {
    throw ApiError.unprocessable('Choose the month to show (YYYY-MM), or a from/to range of up to three months.');
  }
  const filter = {
    status: { $in: [...LEAVE_GRANTED_STATUSES, LEAVE_MANAGER_APPROVED, 'Pending'] },
    startDate: { $lte: rangeEnd },
    endDate: { $gte: rangeStart },
  };
  const scopedFilter = scope
    ? await applyScopeToFilter(filter, scope, { employeeField: 'employee', requestedDepartmentId: departmentId })
    : filter;
  if (!scope && departmentId) {
    const members = await Employee.find({ department: departmentId }).select('_id').lean();
    scopedFilter.employee = { $in: members.map((m) => m._id) };
  }

  const requests = await LeaveRequest.find(scopedFilter)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();

  /**
   * Colour used for colleague events.
   *
   * Colour is derived per leave type, so carrying the real one through would
   * reinstate exactly what the redaction removes: a block rendered in the
   * sick-leave colour discloses the leave type just as plainly as a label.
   */
  const REDACTED_COLOUR = '#94a3b8';

  const ownEmployeeId = scope?.employeeId ? String(scope.employeeId) : null;

  const events = requests.reduce((acc, request) => {
    const typeRule = (settings.leaveRules.leaveTypes || []).find((t) => t.code === request.leaveType);
    const employeeName = `${request.employee?.firstName ?? ''} ${request.employee?.lastName ?? ''}`.trim();
    const employeeId = String(request.employee?._id ?? '');
    const isOwn = ownEmployeeId !== null && employeeId === ownEmployeeId;

    // Own records keep full detail.
    if (isOwn) {
      acc.push({
        id: String(request._id),
        title: `${employeeName} — ${typeRule?.name ?? request.leaveType}`.trim(),
        employeeId,
        employeeName,
        hasPhoto: Boolean(request.employee?.avatarKey),
        departmentName: request.employee?.department?.name ?? '',
        startDate: request.startDate,
        endDate: request.endDate,
        leaveType: request.leaveType,
        leaveTypeName: typeRule?.name ?? request.leaveType,
        color: typeRule?.color ?? '#6366f1',
        status: request.status,
        isOwn: true,
        isRedacted: false,
        isPublicHoliday: false,
      });
      return acc;
    }

    /*
     * Colleague records: who is away and when, and nothing else.
     *
     * Pending requests are dropped entirely — that someone has *applied* for
     * leave is itself sensitive, and a colleague has no need to know it before
     * it is granted. The type, the stated reason, the approval status and the
     * type-derived colour are all withheld, so the redaction cannot be undone
     * by inference from any single remaining field.
     */
    if (!LEAVE_GRANTED_STATUSES.includes(request.status)) return acc;

    acc.push({
      id: String(request._id),
      title: employeeName,
      employeeId,
      employeeName,
      hasPhoto: Boolean(request.employee?.avatarKey),
      departmentName: request.employee?.department?.name ?? '',
      startDate: request.startDate,
      endDate: request.endDate,
      color: REDACTED_COLOUR,
      isOwn: false,
      isRedacted: true,
      isPublicHoliday: false,
    });
    return acc;
  }, []);

  const holidays = (settings.attendanceRules.holidays || [])
    .filter((holiday) => holiday.date >= rangeStart && holiday.date <= rangeEnd)
    .map((holiday) => ({
      id: holiday.id,
      title: holiday.name,
      startDate: holiday.date,
      endDate: holiday.date,
      isPublicHoliday: true,
      holidayName: holiday.name,
      color: '#94a3b8',
    }));

  return [...events, ...holidays];
}

export async function listNotifications(employeeId) {
  const notifications = await LeaveNotification.find({ employee: employeeId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  return notifications.map((n) => ({
    id: String(n._id),
    employeeId: String(n.employee),
    leaveRequestId: String(n.leaveRequest),
    title: n.title,
    message: n.message,
    type: n.type,
    read: n.read,
    createdAt: n.createdAt,
  }));
}

export async function markNotificationRead(id, employeeId) {
  const updated = await LeaveNotification.findOneAndUpdate(
    { _id: id, employee: employeeId },
    { $set: { read: true } },
    { new: true }
  );
  if (!updated) throw ApiError.notFound('That notification could not be found.');
  return { id: String(id), read: true };
}

/**
 * Granted leave overlapping a cycle, folded into what payroll needs.
 *
 * Per employee: `unpaidDays` — unpaid leave in WORKING days (weekends and
 * holidays excluded, half-days counted as 0.5), clipped to the cycle — and
 * `coveredDates`, every date in the cycle covered by any granted leave, paid
 * or unpaid, with the fraction of the day covered. Payroll uses the latter so
 * an `Absent` record on a leave day is not charged a second time.
 *
 * Only requests overlapping the cycle are loaded; this used to read every
 * granted unpaid request the employee had ever filed, and counted calendar
 * days, so a Friday-to-Monday unpaid leave deducted four days instead of two.
 */
function foldLeaveForCycle(requests, monthKey, { unpaidCodes, weekendDays, holidays }) {
  const from = `${monthKey}-01`;
  const to = monthEndKey(monthKey);
  const byEmployee = new Map();
  for (const request of requests) {
    const key = String(request.employee);
    if (!byEmployee.has(key)) byEmployee.set(key, { unpaidDays: 0, coveredDates: new Map() });
    const entry = byEmployee.get(key);
    const coverage = engine.leaveCoverageInRange(request, { from, to, weekendDays, holidays });
    for (const [date, fraction] of coverage) {
      entry.coveredDates.set(date, Math.min(1, (entry.coveredDates.get(date) ?? 0) + fraction));
      if (unpaidCodes.includes(request.leaveType)) entry.unpaidDays += fraction;
    }
  }
  return byEmployee;
}

async function leaveCycleContext(monthKey) {
  const settings = await getSettings();
  return {
    unpaidCodes: (settings.leaveRules?.leaveTypes || []).filter((t) => !t.isPaid).map((t) => t.code),
    weekendDays: settings.attendanceRules?.weekendDays || ['Saturday', 'Sunday'],
    holidays: settings.attendanceRules?.holidays || [],
    filter: {
      status: { $in: LEAVE_GRANTED_STATUSES },
      startDate: { $lte: monthEndKey(monthKey) },
      endDate: { $gte: `${monthKey}-01` },
    },
  };
}

const EMPTY_COVERAGE = Object.freeze({ unpaidDays: 0, coveredDates: new Map() });

/** Leave coverage for one employee in a cycle. See `foldLeaveForCycle`. */
export async function getLeaveCoverage(employeeId, monthKey) {
  const context = await leaveCycleContext(monthKey);
  const requests = await LeaveRequest.find({ ...context.filter, employee: employeeId }).lean();
  return foldLeaveForCycle(requests, monthKey, context).get(String(employeeId)) ?? EMPTY_COVERAGE;
}

/**
 * Leave coverage for MANY employees in one query. Folded by the same function
 * as the single version, so the two cannot drift; `tests/verify-payroll-batch.mjs`
 * compares them.
 */
export async function getLeaveCoverageBatch(employeeIds, monthKey) {
  if (!employeeIds?.length) return new Map();
  const context = await leaveCycleContext(monthKey);
  const requests = await LeaveRequest.find({ ...context.filter, employee: { $in: employeeIds } }).lean();
  return foldLeaveForCycle(requests, monthKey, context);
}

/** Working days of unpaid leave in a cycle — consumed by payroll for loss-of-pay. */
export async function getUnpaidLeaveDays(employeeId, monthKey) {
  return (await getLeaveCoverage(employeeId, monthKey)).unpaidDays;
}

/** `getUnpaidLeaveDays` for many employees, in one query. */
export async function getUnpaidLeaveDaysBatch(employeeIds, monthKey) {
  const coverage = await getLeaveCoverageBatch(employeeIds, monthKey);
  return new Map([...coverage].map(([k, v]) => [k, v.unpaidDays]));
}

export default {
  list, getById, create, decide, cancel, addComment, getBalances,
  getOpeningBalances, setOpeningBalance, getOpeningBalanceById, clearOpeningBalance, bulkSetOpeningBalances,
  getCalendarEvents, listNotifications, markNotificationRead, getUnpaidLeaveDays,
  getUnpaidLeaveDaysBatch, getLeaveCoverage, getLeaveCoverageBatch, present,
};
