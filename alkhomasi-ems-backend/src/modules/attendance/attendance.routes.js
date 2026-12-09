import { Router } from 'express';
import * as controller from './attendance.controller.js';
import * as schemas from './attendance.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canViewAttendance = requireAnyPermission(
  PERMISSIONS.ATTENDANCE_VIEW,
  PERMISSIONS.ATTENDANCE_VIEW_DEPT,
  PERMISSIONS.ATTENDANCE_CLOCK
);

// --- Self-service clocking
router.post('/clock-in', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.clockSchema), controller.clockIn);
router.post('/clock-out', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.clockSchema), controller.clockOut);
router.post('/break', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.clockSchema), controller.toggleBreak);
router.get('/today', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.todaySchema), controller.todayStatus);

// --- Reporting
// Reports and summaries require a genuine view permission. `attendance.clock`
// is held by every employee so it cannot gate an aggregate view.
const canViewAttendanceReports = requireAnyPermission(
  PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_MANAGE
);

router.get('/summary', canViewAttendanceReports, validate(schemas.summarySchema), controller.dailySummary);
router.get('/calendar', canViewAttendance, validate(schemas.calendarSchema), controller.calendar);
router.get('/monthly-report', canViewAttendanceReports, validate(schemas.monthlyReportSchema), controller.monthlyReport);
router.get('/late-entries', requireAnyPermission(PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_VIEW_DEPT), controller.lateEntries);

// --- Shifts
router.get('/shifts', canViewAttendance, controller.listShifts);
router.post('/shifts', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.shiftSchema), controller.createShift);
router.put('/shifts/:id', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.updateShiftSchema), controller.updateShift);
router.post('/shifts/:id/assign', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.assignShiftSchema), controller.assignShift);
router.delete('/shifts/:id', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.idParamSchema), controller.deleteShift);

// --- Overtime
router.get('/overtime', canViewAttendance, validate(schemas.statusFilterSchema), controller.listOvertime);
router.post('/overtime', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.overtimeSchema), controller.createOvertime);
router.patch('/overtime/:id/decision', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.decisionSchema), controller.decideOvertime);

// --- Corrections
router.get('/corrections', canViewAttendance, validate(schemas.statusFilterSchema), controller.listCorrections);
router.post('/corrections', requirePermissions(PERMISSIONS.ATTENDANCE_CLOCK), validate(schemas.correctionSchema), controller.createCorrection);
router.patch('/corrections/:id/decision', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.decisionSchema), controller.decideCorrection);

// --- Records (generic routes last so they don't shadow the paths above)
router.get('/', canViewAttendance, validate(schemas.listAttendanceSchema), controller.list);
router.post('/', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.createRecordSchema), controller.createRecord);
router.put('/:id', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.updateRecordSchema), controller.updateRecord);
router.patch('/:id', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.updateRecordSchema), controller.updateRecord);
router.delete('/:id', requirePermissions(PERMISSIONS.ATTENDANCE_MANAGE), validate(schemas.idParamSchema), controller.removeRecord);

export default router;
