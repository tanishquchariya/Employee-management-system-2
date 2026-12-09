import * as service from './attendance.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { resolveDataScope, assertInScope } from '../../middleware/scope.js';
import { ApiError } from '../../utils/ApiError.js';
import { todayKey } from '../../utils/dates.js';

export const list = asyncHandler(async (req, res) => {
  // The shared resolver: a department-scoped caller with no department (or no
  // linked employee) is refused rather than falling through to every row.
  const scope = await resolveDataScope(req, 'attendance');
  const { data, meta } = await service.list(req.query, scope);
  return sendPaginated(res, { data, meta, message: 'Attendance records retrieved.' });
});

export const clockIn = asyncHandler(async (req, res) => {
  const canManage = await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_MANAGE);
  const employee = await service.resolveTargetEmployee(req, req.body.employeeId, canManage);

  const result = await service.clockIn({ employee, location: req.body.location, notes: req.body.notes });

  await audit.record(req, {
    action: 'attendance.clock_in',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: result.record.id,
    description: `${employee.firstName} ${employee.lastName} clocked in.`,
  });

  return sendCreated(res, result.record, result.message);
});

export const clockOut = asyncHandler(async (req, res) => {
  const canManage = await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_MANAGE);
  const employee = await service.resolveTargetEmployee(req, req.body.employeeId, canManage);

  const result = await service.clockOut({ employee, location: req.body.location });

  await audit.record(req, {
    action: 'attendance.clock_out',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: result.record.id,
    description: `${employee.firstName} ${employee.lastName} clocked out.`,
  });

  return sendSuccess(res, { message: result.message, data: result.record });
});

export const toggleBreak = asyncHandler(async (req, res) => {
  const canManage = await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_MANAGE);
  const employee = await service.resolveTargetEmployee(req, req.body.employeeId, canManage);
  const result = await service.toggleBreak({ employee });

  /*
   * Logged because break time is DEDUCTED from worked hours, so a break toggle
   * is an edit to a payroll input — unlike marking a notification read, which
   * is exempt. The row is `info`: it is a routine self-service action, and
   * raising every break to a warning would bury the manual overrides that
   * matter.
   *
   * `canManage` is on the row implicitly: when a manager toggles someone
   * else's break, the actor and the subject differ, which is the case worth
   * finding.
   */
  await audit.record(req, {
    action: 'attendance.break_toggle',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: result.record?.id ?? '',
    description: `${result.message} for ${employee.firstName} ${employee.lastName}.`,
  });

  return sendSuccess(res, { message: result.message, data: result.record });
});

export const todayStatus = asyncHandler(async (req, res) => {
  const employeeId = req.query.employeeId && (await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_VIEW))
    ? req.query.employeeId
    : req.user.employeeId;

  if (!employeeId) {
    return sendSuccess(res, {
      message: 'No employee record is linked to this account.',
      data: { date: todayKey(), hasClockedIn: false, hasClockedOut: false, isOnBreak: false, record: null },
    });
  }

  const data = await service.getTodayStatus(employeeId);
  return sendSuccess(res, { message: 'Today\u2019s attendance status retrieved.', data });
});

export const createRecord = asyncHandler(async (req, res) => {
  const record = await service.upsertRecord({ ...req.body, source: 'Admin' });
  await audit.record(req, {
    action: 'attendance.manual_entry',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: record.id,
    description: `Manual attendance entry recorded for ${record.employeeName} on ${record.date}.`,
    severity: 'warning',
  });
  return sendCreated(res, record, 'Attendance record saved.');
});

export const updateRecord = asyncHandler(async (req, res) => {
  const before = await service.getRecord(req.params.id);
  const record = await service.updateRecord(req.params.id, req.body);

  /*
   * `changes: req.body` stood here, which is a DIFFERENT SHAPE from every other
   * row: `{ checkIn: '09:15' }` rather than `{ checkIn: { from, to } }`. It
   * recorded what the value became and not what it was — on the one action
   * whose whole point is that someone overrode a recorded time — and it left
   * the collection holding two incompatible `changes` shapes for the change
   * viewer to reconcile.
   *
   * Derived fields are included alongside the submitted ones: an edit to
   * `checkIn` recalculates `status`, `lateMinutes` and `workedHours`, and the
   * recalculated values are the part that actually affects payroll.
   */
  const changes = audit.diff(before, record, [
    ...Object.keys(req.body),
    'status', 'lateMinutes', 'workHours', 'overtimeHours', 'totalBreakMinutes',
  ]);

  await audit.record(req, {
    action: 'attendance.update',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: record.id,
    description: `Adjusted attendance for ${record.employeeName} on ${record.date}.`,
    severity: 'warning',
    changes,
  });
  return sendSuccess(res, { message: 'Attendance record updated.', data: record });
});

export const removeRecord = asyncHandler(async (req, res) => {
  // Read before deleting: 'Attendance record deleted.' named neither the
  // employee nor the day, and after the delete there is nothing left to ask.
  const before = await service.getRecord(req.params.id);
  const result = await service.removeRecord(req.params.id);
  await audit.record(req, {
    action: 'attendance.delete',
    module: 'Attendance',
    entityType: 'AttendanceRecord',
    entityId: req.params.id,
    description: `Deleted the attendance record for ${before.employeeName} on ${before.date}`
      + `${before.checkIn ? ` (in ${before.checkIn}${before.checkOut ? `, out ${before.checkOut}` : ''})` : ''}.`,
    severity: 'warning',
  });
  return sendSuccess(res, { message: 'Attendance record deleted.', data: result });
});

export const dailySummary = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const data = await service.getDailySummary(req.query.date, scope);
  return sendSuccess(res, { message: 'Daily attendance summary computed.', data });
});

export const calendar = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const employeeId = req.query.employeeId || req.user.employeeId;

  if (!employeeId) throw ApiError.badRequest('No employee record is linked to this account.');

  // Another employee's calendar is a scoped read, not one gated on a
  // permission every role happens to hold.
  await assertInScope(scope, employeeId, 'attendance calendar');

  const data = await service.getCalendar(employeeId, req.query.month);
  return sendSuccess(res, { message: 'Attendance calendar generated.', data });
});

export const monthlyReport = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const data = await service.getMonthlyReport(req.query, scope);
  return sendSuccess(res, { message: 'Monthly attendance report generated.', data });
});

export const lateEntries = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const data = await service.getLateEntries(req.query, scope);
  return sendSuccess(res, { message: 'Late arrival records retrieved.', data });
});

// -------- Shifts

export const listShifts = asyncHandler(async (req, res) => {
  const data = await service.listShifts();
  return sendSuccess(res, { message: 'Shifts retrieved.', data });
});

export const createShift = asyncHandler(async (req, res) => {
  const shift = await service.createShift(req.body);
  await audit.record(req, {
    action: 'shift.create', module: 'Attendance', entityType: 'Shift', entityId: shift.id,
    description: `Created shift "${shift.name}".`,
  });
  return sendCreated(res, shift, 'Shift created successfully.');
});

export const updateShift = asyncHandler(async (req, res) => {
  const before = await service.getShift(req.params.id);
  const shift = await service.updateShift(req.params.id, req.body);

  /*
   * This had no audit row at all, and it is the most consequential unlogged
   * write in the module: a shift's start time, end time and grace period are
   * inputs to the attendance engine, so editing one silently changes how late
   * and overtime are computed for EVERY employee assigned to it — including,
   * on a recalculation, for days already recorded. `shift.create` and
   * `shift.assign` were both logged; the edit in between was not.
   */
  await audit.record(req, {
    action: 'shift.update', module: 'Attendance', entityType: 'Shift', entityId: shift.id,
    description: `Updated shift "${shift.name}".`,
    severity: 'warning',
    changes: audit.diff(before, shift, Object.keys(req.body)),
  });

  return sendSuccess(res, { message: 'Shift updated successfully.', data: shift });
});

export const assignShift = asyncHandler(async (req, res) => {
  const shift = await service.assignShift(req.params.id, req.body.employeeIds);
  await audit.record(req, {
    action: 'shift.assign', module: 'Attendance', entityType: 'Shift', entityId: req.params.id,
    description: `Assigned ${req.body.employeeIds.length} employee(s) to shift "${shift.name}".`,
  });
  return sendSuccess(res, { message: `${req.body.employeeIds.length} employee(s) assigned to this shift.`, data: shift });
});

export const deleteShift = asyncHandler(async (req, res) => {
  // Also unlogged. Deleting a shift unassigns whoever was on it, so the row
  // names the shift and how many people it covered — after the delete neither
  // is recoverable.
  const before = await service.getShift(req.params.id);
  const result = await service.deleteShift(req.params.id);

  await audit.record(req, {
    action: 'shift.delete', module: 'Attendance', entityType: 'Shift', entityId: req.params.id,
    description: `Deleted shift "${before.name}"`
      + `${before.assignedEmployeeIds?.length ? `, which had ${before.assignedEmployeeIds.length} employee(s) assigned` : ''}.`,
    severity: 'warning',
  });

  return sendSuccess(res, { message: 'Shift deleted successfully.', data: result });
});

// -------- Overtime

export const listOvertime = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const { data, meta } = await service.listOvertime(req.query, null, scope);
  return sendPaginated(res, { data, meta, message: 'Overtime requests retrieved.' });
});

export const createOvertime = asyncHandler(async (req, res) => {
  const canManage = await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_MANAGE);
  const employee = await service.resolveTargetEmployee(req, req.body.employeeId, canManage);
  // The rate is policy: only an attendance manager may set one on a claim.
  const { rateMultiplier, ...claim } = req.body;
  const request = await service.createOvertime({ employee, ...claim, rateMultiplier: canManage ? rateMultiplier : undefined });

  await audit.record(req, {
    action: 'overtime.create', module: 'Attendance', entityType: 'OvertimeRequest', entityId: request.id,
    description: `Overtime claim submitted for ${request.date} (${request.hours}h).`,
  });

  return sendCreated(res, request, 'Overtime request submitted for approval.');
});

export const decideOvertime = asyncHandler(async (req, res) => {
  const request = await service.decideOvertime(req.params.id, {
    status: req.body.status,
    comment: req.body.comment,
    approverName: req.user.name,
    approverId: req.user.id,
    approverEmployeeId: req.user.employeeId,
  });

  await audit.record(req, {
    action: `overtime.${req.body.status.toLowerCase()}`, module: 'Attendance',
    entityType: 'OvertimeRequest', entityId: request.id,
    description: `Overtime request for ${request.employeeName} was ${req.body.status.toLowerCase()}.`,
  });

  return sendSuccess(res, { message: `Overtime request ${req.body.status.toLowerCase()}.`, data: request });
});

// -------- Corrections

export const listCorrections = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'attendance');
  const { data, meta } = await service.listCorrections(req.query, null, scope);
  return sendPaginated(res, { data, meta, message: 'Attendance correction requests retrieved.' });
});

export const createCorrection = asyncHandler(async (req, res) => {
  const canManage = await userHasPermission(req.user, PERMISSIONS.ATTENDANCE_MANAGE);
  const employee = await service.resolveTargetEmployee(req, req.body.employeeId, canManage);
  const request = await service.createCorrection({ employee, ...req.body });

  await audit.record(req, {
    action: 'attendance_correction.create', module: 'Attendance',
    entityType: 'AttendanceCorrectionRequest', entityId: request.id,
    description: `Correction requested for ${request.date}.`,
  });

  return sendCreated(res, request, 'Correction request submitted for approval.');
});

export const decideCorrection = asyncHandler(async (req, res) => {
  const request = await service.decideCorrection(req.params.id, {
    status: req.body.status,
    comment: req.body.comment,
    approverName: req.user.name,
    approverId: req.user.id,
    approverEmployeeId: req.user.employeeId,
  });

  await audit.record(req, {
    action: `attendance_correction.${req.body.status.toLowerCase()}`, module: 'Attendance',
    entityType: 'AttendanceCorrectionRequest', entityId: request.id,
    description: `Correction request for ${request.employeeName} was ${req.body.status.toLowerCase()}.`,
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: req.body.status === 'Approved'
      ? 'Correction approved and the attendance record has been updated.'
      : 'Correction request rejected.',
    data: request,
  });
});

export default {
  list, clockIn, clockOut, toggleBreak, todayStatus, createRecord, updateRecord, removeRecord,
  dailySummary, calendar, monthlyReport, lateEntries,
  listShifts, createShift, updateShift, assignShift, deleteShift,
  listOvertime, createOvertime, decideOvertime,
  listCorrections, createCorrection, decideCorrection,
};
