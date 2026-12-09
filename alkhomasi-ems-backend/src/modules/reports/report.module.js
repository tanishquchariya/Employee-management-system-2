import { z } from 'zod';
import mongoose from 'mongoose';
import { Router } from 'express';
import { SavedReport, ScheduledReport } from '../../models/report.model.js';
import { schedulerStatus, enqueueManualRun } from './scheduler.queue.js';
import { Employee } from '../../models/employee.model.js';
import { AttendanceRecord } from '../../models/attendance.model.js';
import { LeaveRequest } from '../../models/leave.model.js';
import { PayrollRecord } from '../../models/payroll.model.js';
import { PerformanceReview } from '../../models/performance.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated } from '../../utils/ApiResponse.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, userHasPermission } from '../../middleware/rbac.middleware.js';
import { resolveDataScope, applyScopeToFilter } from '../../middleware/scope.js';
import { PERMISSIONS, ROLES } from '../../config/permissions.js';
import {
  currentMonthKey, instantToDateKey, shiftDateKey, shiftMonthKey, daysInMonth,
  dateKeyToUtcDate, appZoneInstant,
} from '../../utils/dates.js';
import * as audit from '../audit/audit.service.js';
import { RATED_ONLY } from '../performance/performance.service.js';
import { ensureAllocationFresh } from '../projects/allocation.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format.');

const dataSchema = {
  query: z.object({
    from: dateKey.optional(),
    to: dateKey.optional(),
    departmentId: objectId.optional(),
    month: monthKey.optional(),
  }),
};

/**
 * Stored report filters. Strict: they are replayed into `buildBundle` when a
 * schedule runs, so only the keys the bundle understands, in validated form.
 */
export const reportFiltersSchema = z.object({
  month: monthKey.optional(),
  departmentId: objectId.optional(),
  from: dateKey.optional(),
  to: dateKey.optional(),
}).strict();

/*
 * A saved template also remembers the screen's view: the relative period id
 * ("current-month" stays relative), the department as the screen names it and
 * the search text. These were sent as top-level keys the schema stripped, so
 * every template saved no filters at all. Never replayed into a schedule.
 */
export const REPORT_PERIOD_IDS = ['current-month', 'last-month', 'this-quarter', 'last-quarter', 'ytd', 'all'];
export const savedReportFiltersSchema = reportFiltersSchema.extend({
  dateRange: z.enum(REPORT_PERIOD_IDS).optional(),
  departmentName: z.string().trim().max(120).optional(),
  searchQuery: z.string().trim().max(200).optional(),
}).strict();

const savedReportSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Report name must be at least 2 characters.').max(150),
    description: z.string().max(1000).optional().default(''),
    reportType: z.string().max(60).optional().default('Overview'),
    filters: savedReportFiltersSchema.optional().default({}),
    columns: z.array(z.string().max(60)).max(50).optional().default([]),
    isShared: z.boolean().optional().default(false),
  }),
};

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const scheduledReportSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(150),
    reportType: z.string().max(60).optional().default('Overview'),
    frequency: z.enum(['Daily', 'Weekly', 'Monthly', 'Quarterly']),
    dayOfWeek: z.string().trim().max(20).optional().default('')
      .refine((v) => v === '' || WEEKDAYS.some((d) => d.toLowerCase() === v.toLowerCase()), 'Day of week must be a weekday name.'),
    dayOfMonth: z.coerce.number().int().min(1).max(31).optional().default(1),
    timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be in 24-hour HH:MM format.').optional().default('09:00'),
    recipients: z.array(z.string().email('Each recipient must be a valid email address.')).min(1, 'Add at least one recipient.').max(50),
    // PDF is not offered: scheduled reports are delivered as XLSX or CSV.
    format: z.enum(['XLSX', 'CSV']).optional().default('XLSX'),
    filters: reportFiltersSchema.optional().default({}),
    isActive: z.boolean().optional().default(true),
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

const PRESENT_STATUSES = ['Present', 'Late', 'Half Day', 'Remote'];

/** Aggregation does not cast, so employee references are converted here. */
function toObjectIds(filter) {
  const cast = (v) => (mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(String(v)) : v);
  const out = { ...filter };
  if (typeof out.employee === 'string') out.employee = cast(out.employee);
  if (out.employee?.$in) out.employee = { $in: out.employee.$in.map(cast) };
  if (typeof out.department === 'string') out.department = cast(out.department);
  if (typeof out._id === 'string') out._id = cast(out._id);
  return out;
}

/**
 * The workforce section's employee filter, from the caller's SERVER-SIDE scope
 * (scope.js): a department-scoped caller is pinned to their own department and
 * a request for another is refused; org-wide callers may narrow by choice.
 */
async function workforceFilter(req, requestedDepartmentId) {
  const scope = await resolveDataScope(req, 'employeesWrite');
  return applyScopeToFilter({}, scope, { employeeField: '_id', requestedDepartmentId: requestedDepartmentId ?? null });
}

/**
 * Assembles the reporting bundle the analytics screens consume.
 * Each section is included only if the caller holds the matching permission,
 * and each is narrowed to the caller's own data scope for that domain.
 */
export async function buildBundle(query, req) {
  const user = req.user;
  const month = query.month || currentMonthKey();
  const bundle = { generatedAt: new Date().toISOString(), month, sections: [] };
  // Sections are independent, so they are computed concurrently and listed in a fixed order.
  const tasks = [];
  const section = (name, build) => tasks.push(build().then(() => name));

  if (await userHasPermission(user, PERMISSIONS.EMPLOYEES_VIEW)) section('workforce', async () => {
    await ensureAllocationFresh();
    const departmentFilter = toObjectIds(await workforceFilter(req, query.departmentId));
    const [headcount, byDepartment, byType, byStatus, tenure, byAllocation, onProbation] = await Promise.all([
      Employee.countDocuments({ ...departmentFilter, status: { $ne: 'Separated' } }),
      Employee.aggregate([
        { $match: { ...departmentFilter, status: { $ne: 'Separated' } } },
        { $lookup: { from: 'departments', localField: 'department', foreignField: '_id', as: 'dept' } },
        { $unwind: { path: '$dept', preserveNullAndEmptyArrays: true } },
        { $group: { _id: '$dept.name', count: { $sum: 1 } } },
        { $project: { _id: 0, department: { $ifNull: ['$_id', 'Unassigned'] }, count: 1 } },
        { $sort: { count: -1 } },
      ]),
      Employee.aggregate([
        { $match: { ...departmentFilter, status: { $ne: 'Separated' } } },
        { $group: { _id: '$employmentType', count: { $sum: 1 } } },
        { $project: { _id: 0, employmentType: '$_id', count: 1 } },
      ]),
      Employee.aggregate([
        { $match: departmentFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 0, status: '$_id', count: 1 } },
      ]),
      Employee.aggregate([
        { $match: { ...departmentFilter, status: { $ne: 'Separated' } } },
        { $group: { _id: { $substr: ['$joinDate', 0, 4] }, count: { $sum: 1 } } },
        { $project: { _id: 0, year: '$_id', count: 1 } },
        { $sort: { year: 1 } },
      ]),
      // Project allocation of current staff, derived from assignments.
      Employee.aggregate([
        { $match: { ...departmentFilter, status: { $ne: 'Separated' } } },
        { $group: { _id: { $ifNull: ['$allocationStatus', null] }, count: { $sum: 1 } } },
        { $project: { _id: 0, allocationStatus: '$_id', count: 1 } },
      ]),
      Employee.countDocuments({ ...departmentFilter, status: { $ne: 'Separated' }, isProbation: true }),
    ]);

    bundle.workforce = {
      headcount, byDepartment, byEmploymentType: byType, byStatus, joinsByYear: tenure,
      byAllocationStatus: byAllocation, onProbation,
    };
  });

  if (
    (await userHasPermission(user, PERMISSIONS.ATTENDANCE_VIEW)) ||
    (await userHasPermission(user, PERMISSIONS.ATTENDANCE_VIEW_DEPT))
  ) section('attendance', async () => {
    const scope = await resolveDataScope(req, 'attendance');
    const match = toObjectIds(await applyScopeToFilter(
      { date: { $regex: `^${month}` } }, scope, { requestedDepartmentId: query.departmentId ?? null }
    ));
    // Both series from one pass over the month's records.
    const [facets = {}] = await AttendanceRecord.aggregate([
      { $match: match },
      { $project: { _id: 0, status: 1, date: 1, workHours: 1, overtimeHours: 1 } },
      {
        $facet: {
          byStatus: [
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
                totalHours: { $sum: '$workHours' },
                overtimeHours: { $sum: '$overtimeHours' },
              },
            },
            { $project: { _id: 0, status: '$_id', count: 1, totalHours: { $round: ['$totalHours', 2] }, overtimeHours: { $round: ['$overtimeHours', 2] } } },
          ],
          dailyTrend: [
            // Present means at work (Late and Half Day included), not "has a record".
            { $group: { _id: '$date', present: { $sum: { $cond: [{ $in: ['$status', PRESENT_STATUSES] }, 1, 0] } }, hours: { $sum: '$workHours' } } },
            { $project: { _id: 0, date: '$_id', present: 1, hours: { $round: ['$hours', 2] } } },
            { $sort: { date: 1 } },
          ],
        },
      },
    ]);

    bundle.attendance = { byStatus: facets.byStatus ?? [], dailyTrend: facets.dailyTrend ?? [] };
  });

  if (
    (await userHasPermission(user, PERMISSIONS.LEAVE_VIEW)) ||
    (await userHasPermission(user, PERMISSIONS.LEAVE_APPROVE))
  ) section('leave', async () => {
    // `leave.view` is self-scope; org/department breadth comes from approval rights.
    const scope = await resolveDataScope(req, 'leave');
    const match = toObjectIds(await applyScopeToFilter({}, scope, { requestedDepartmentId: query.departmentId ?? null }));
    const leave = await LeaveRequest.aggregate([
      { $match: match },
      { $group: { _id: { type: '$leaveType', status: '$status' }, count: { $sum: 1 }, days: { $sum: '$totalDays' } } },
      { $project: { _id: 0, leaveType: '$_id.type', status: '$_id.status', count: 1, days: 1 } },
    ]);
    bundle.leave = { breakdown: leave };
  });

  if (await userHasPermission(user, PERMISSIONS.PAYROLL_VIEW)) section('payroll', async () => {
    // The twelve newest cycles come from the cycleKey index; only their payslips are read.
    const newest = (await PayrollRecord.distinct('cycleKey')).sort().reverse().slice(0, 12);
    const payroll = await PayrollRecord.aggregate([
      { $match: { cycleKey: { $in: newest } } },
      { $group: { _id: '$cycleKey', gross: { $sum: '$grossSalary' }, net: { $sum: '$netSalary' }, tax: { $sum: '$deductions.tax' }, count: { $sum: 1 } } },
      { $project: { _id: 0, cycle: '$_id', gross: { $round: ['$gross', 2] }, net: { $round: ['$net', 2] }, tax: { $round: ['$tax', 2] }, count: 1 } },
      { $sort: { cycle: -1 } },
      { $limit: 12 },
    ]);
    bundle.payroll = { byCycle: payroll };
  });

  if (
    (await userHasPermission(user, PERMISSIONS.PERFORMANCE_VIEW))
    || (await userHasPermission(user, PERMISSIONS.PERFORMANCE_MANAGE))
    || (await userHasPermission(user, PERMISSIONS.PERFORMANCE_MANAGE_DEPT))
  ) section('performance', async () => {
    // Organisation-wide with performance.view/manage; a department reviewer gets their own department.
    const scope = await resolveDataScope(req, 'performance');
    const match = toObjectIds(await applyScopeToFilter({}, scope, { requestedDepartmentId: query.departmentId ?? null }));
    const performance = await PerformanceReview.aggregate([
      { $match: match },
      { $group: { _id: '$cycleName', avgRating: { $avg: RATED_ONLY }, count: { $sum: 1 } } },
      { $project: { _id: 0, cycle: '$_id', avgRating: { $round: ['$avgRating', 2] }, count: 1 } },
      { $sort: { cycle: 1 } },
    ]);
    bundle.performance = { byCycle: performance };
  });

  bundle.sections = await Promise.all(tasks);
  return bundle;
}

/**
 * The next execution instant for a cadence, as an ISO string.
 *
 * `timeOfDay` is wall-clock time in the APP ZONE; the calendar day is chosen by
 * date-key arithmetic and resolved to an instant once, at the end. Daily: today
 * if the time is still ahead, else tomorrow. Weekly: the next `dayOfWeek`
 * (default: today's weekday). Monthly: `dayOfMonth` this month or next, clamped
 * to the month's length. Quarterly: `dayOfMonth` three months out.
 *
 * The report worker (src/worker.js) sends a schedule once this instant has
 * passed and advances it with this same function.
 */
export function computeNextRun({ frequency, dayOfWeek = '', dayOfMonth = 1, timeOfDay = '09:00' }, now = new Date()) {
  const today = instantToDateKey(now);
  const ahead = (key) => appZoneInstant(key, timeOfDay) > now;

  let targetKey;
  if (frequency === 'Daily') {
    targetKey = ahead(today) ? today : shiftDateKey(today, 1);
  } else if (frequency === 'Weekly') {
    const todayIndex = dateKeyToUtcDate(today).getUTCDay();
    const named = WEEKDAYS.findIndex((d) => d.toLowerCase() === String(dayOfWeek).toLowerCase());
    const targetIndex = named === -1 ? todayIndex : named;
    targetKey = shiftDateKey(today, (targetIndex - todayIndex + 7) % 7);
    if (!ahead(targetKey)) targetKey = shiftDateKey(targetKey, 7);
  } else {
    const step = frequency === 'Quarterly' ? 3 : 1;
    const dayIn = (mk) => `${mk}-${String(Math.min(Number(dayOfMonth) || 1, daysInMonth(mk))).padStart(2, '0')}`;
    let month = shiftMonthKey(today.slice(0, 7), frequency === 'Quarterly' ? 3 : 0);
    targetKey = dayIn(month);
    if (!ahead(targetKey)) {
      month = shiftMonthKey(month, step);
      targetKey = dayIn(month);
    }
  }

  return appZoneInstant(targetKey, timeOfDay).toISOString();
}

/** 503 with the reasons when scheduled sending is not possible here. */
async function assertSchedulerAvailable() {
  const status = await schedulerStatus();
  if (!status.available) {
    throw new ApiError(503, `Scheduled reports cannot be sent on this server: ${status.reasons.join(' ')}`, {
      code: 'SCHEDULER_UNAVAILABLE',
      errors: status.reasons,
    });
  }
  return status;
}

/** HR-level callers manage every schedule; everyone else only their own. */
async function canManageAllSchedules(user) {
  return userHasPermission(user, PERMISSIONS.EMPLOYEES_EDIT);
}

/** Loads a schedule the caller may act on; another owner's is a 404, not a 403. */
async function loadOwnedSchedule(req) {
  const report = await ScheduledReport.findById(req.params.id);
  const visible = report
    && ((await canManageAllSchedules(req.user)) || String(report.createdBy ?? '') === String(req.user.id));
  if (!visible) throw ApiError.notFound('That scheduled report could not be found.');
  return report;
}

const controller = {
  data: asyncHandler(async (req, res) => {
    const data = await buildBundle(req.query, req);
    return sendSuccess(res, { message: 'Report data assembled.', data });
  }),

  listSaved: asyncHandler(async (req, res) => {
    const docs = await SavedReport.find({ $or: [{ createdBy: req.user.id }, { isShared: true }] })
      .sort({ createdAt: -1 })
      .lean();
    return sendSuccess(res, {
      message: 'Saved reports retrieved.',
      data: docs.map((d) => ({ ...d, id: String(d._id), _id: undefined, __v: undefined })),
    });
  }),

  /*
   * ───────────────────────────────────────────────────────────────────────
   * RECORDS AN EXPORT REQUEST, BEFORE THE FILE IS BUILT.
   *
   * Report files are generated in the browser from an already-fetched
   * bundle, so no server call happened when one was produced and nothing
   * was recorded. The client's `logReportActivity()` looked like it filled
   * that gap and wrote nothing at all.
   *
   * An export leaves the system's access control the moment the file lands
   * — which is why `audit.export` is a separate permission from
   * `audit.view` — and a report carries employee and payroll data, so the
   * same reasoning applies here.
   *
   * BEFORE, not after, and the row says "requested" rather than
   * "exported". If the browser then fails to produce the file, a row
   * claiming an export happened would be false; a row saying one was
   * requested is true either way, and the person still asked for the data.
   * ───────────────────────────────────────────────────────────────────────
   */
  recordExport: asyncHandler(async (req, res) => {
    const { reportType, format, filterSummary } = req.body;

    await audit.record(req, {
      action: 'report.export_requested',
      module: 'Reports',
      page: '/reports',
      description: `Requested a ${format} export of the ${reportType} report`
        + `${filterSummary ? ` (${filterSummary})` : ''}.`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Export recorded.', data: { recorded: true } });
  }),

  createSaved: asyncHandler(async (req, res) => {
    const created = await SavedReport.create({ ...req.body, createdBy: req.user.id, createdByName: req.user.name });

    await audit.record(req, {
      action: 'report.saved_create',
      module: 'Reports',
      entityType: 'SavedReport',
      entityId: String(created._id),
      // `isShared` is the part worth seeing: a shared template is readable by
      // every user who can reach the reports screen, and the sharing decision
      // is made here.
      description: `Saved the report template "${created.name}"`
        + `${created.isShared ? ', shared with all report users' : ' as private'}.`,
      severity: created.isShared ? 'warning' : 'info',
    });

    return sendCreated(res, { ...created.toJSON() }, 'Report template saved.');
  }),

  deleteSaved: asyncHandler(async (req, res) => {
    const report = await SavedReport.findById(req.params.id);
    if (!report) throw ApiError.notFound('That saved report could not be found.');
    if (String(report.createdBy) !== String(req.user.id) && req.user.role !== ROLES.SUPER_ADMIN) {
      throw ApiError.forbidden('You may only delete report templates that you created.');
    }
    await SavedReport.deleteOne({ _id: req.params.id });

    await audit.record(req, {
      action: 'report.saved_delete',
      module: 'Reports',
      entityType: 'SavedReport',
      entityId: req.params.id,
      // Super Admin may delete a template it did not create, so the author is
      // named alongside the actor on the row.
      description: `Deleted the report template "${report.name}", created by ${report.createdByName || 'an unknown user'}.`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Saved report deleted.', data: { id: req.params.id } });
  }),

  listScheduled: asyncHandler(async (req, res) => {
    // Schedules carry recipient addresses: owners see their own, HR sees all.
    const filter = (await canManageAllSchedules(req.user)) ? {} : { createdBy: req.user.id };
    const docs = await ScheduledReport.find(filter).sort({ createdAt: -1 }).lean();
    return sendSuccess(res, {
      message: 'Scheduled reports retrieved.',
      data: docs.map((d) => ({ ...d, id: String(d._id), _id: undefined, __v: undefined })),
    });
  }),

  schedulerStatus: asyncHandler(async (_req, res) => {
    const status = await schedulerStatus();
    return sendSuccess(res, {
      message: status.available ? 'Scheduled reports can be sent.' : 'Scheduled reports cannot be sent on this server.',
      data: status,
    });
  }),

  createScheduled: asyncHandler(async (req, res) => {
    // A schedule that can never be delivered is not created.
    await assertSchedulerAvailable();
    const created = await ScheduledReport.create({
      ...req.body,
      createdBy: req.user.id,
      createdByName: req.user.name,
      nextRunAt: computeNextRun(req.body),
    });

    await audit.record(req, {
      action: 'report.schedule_create',
      module: 'Reports',
      entityType: 'ScheduledReport',
      entityId: String(created._id),
      description: `Scheduled "${created.name}" to run ${created.frequency.toLowerCase()}.`,
    });

    return sendCreated(res, created.toJSON(), 'Report schedule created.');
  }),

  toggleScheduled: asyncHandler(async (req, res) => {
    const report = await loadOwnedSchedule(req);

    const wasActive = report.isActive;
    report.isActive = !report.isActive;
    if (report.isActive) report.nextRunAt = computeNextRun(report);
    await report.save();

    /*
     * A toggle is a two-state change with no request body, so there is nothing
     * to derive a field list from — the change set is written explicitly from
     * the two values the handler already holds. Pausing a schedule silently is
     * how a compliance report stops arriving without anyone noticing.
     */
    await audit.record(req, {
      action: 'report.schedule_toggle',
      module: 'Reports',
      entityType: 'ScheduledReport',
      entityId: String(report._id),
      description: `${report.isActive ? 'Resumed' : 'Paused'} the "${report.name}" report schedule.`,
      severity: 'warning',
      changes: { isActive: { from: wasActive, to: report.isActive } },
    });

    return sendSuccess(res, {
      message: `Schedule ${report.isActive ? 'resumed' : 'paused'}.`,
      data: report.toJSON(),
    });
  }),

  runScheduled: asyncHandler(async (req, res) => {
    const report = await loadOwnedSchedule(req);

    // Stored filters are re-validated: rows written before the strict schema
    // may hold anything.
    const parsedFilters = reportFiltersSchema.safeParse(report.filters ?? {});
    if (!parsedFilters.success) {
      throw ApiError.unprocessable('This schedule has filters that are no longer valid. Recreate it.');
    }
    await assertSchedulerAvailable();

    // Sent by the worker with the schedule OWNER's scope, as a scheduled run
    // would be; the outcome appears on the schedule.
    await enqueueManualRun({ scheduleId: report._id, requestedByName: req.user.name });
    await ScheduledReport.updateOne({ _id: report._id }, { $set: { lastRunStatus: 'Queued', lastError: '' } });
    report.lastRunStatus = 'Queued';
    report.lastError = '';

    await audit.record(req, {
      action: 'report.run',
      module: 'Reports',
      entityType: 'ScheduledReport',
      entityId: String(report._id),
      description: `Requested an immediate send of "${report.name}" to ${report.recipients?.length ?? 0} recipient(s).`,
    });

    return sendSuccess(res, {
      statusCode: 202,
      message: `"${report.name}" is queued and will be emailed to ${report.recipients?.length ?? 0} recipient(s) shortly.`,
      data: { schedule: report.toJSON() },
    });
  }),

  deleteScheduled: asyncHandler(async (req, res) => {
    const deleted = await loadOwnedSchedule(req);
    await ScheduledReport.deleteOne({ _id: deleted._id });

    await audit.record(req, {
      action: 'report.schedule_delete',
      module: 'Reports',
      entityType: 'ScheduledReport',
      entityId: req.params.id,
      description: `Deleted the "${deleted.name}" report schedule`
        + `${deleted.frequency ? ` (${deleted.frequency.toLowerCase()})` : ''}`
        + `${deleted.recipients?.length ? `, which delivered to ${deleted.recipients.length} recipient(s)` : ''}.`,
      severity: 'warning',
    });

    return sendSuccess(res, { message: 'Report schedule deleted.', data: { id: req.params.id } });
  }),
};

const exportRecordSchema = {
  body: z.object({
    reportType: z.string().trim().min(1).max(60),
    format: z.enum(['PDF', 'Excel', 'CSV']),
    // The filter description only. No rows, no figures — this is an audit row,
    // and audit rows in this system never carry payroll values.
    filterSummary: z.string().trim().max(300).optional().default(''),
  }),
};

const router = Router();
// Reports are their own capability; `employees.view` is the staff directory.
const canViewReports = requirePermissions(PERMISSIONS.REPORTS_VIEW);

router.get('/data', canViewReports, validate(dataSchema), controller.data);
router.post('/exports', canViewReports, validate(exportRecordSchema), controller.recordExport);

router.get('/saved', canViewReports, controller.listSaved);
router.post('/saved', canViewReports, validate(savedReportSchema), controller.createSaved);
router.delete('/saved/:id', canViewReports, validate(idParamSchema), controller.deleteSaved);

router.get('/scheduler-status', canViewReports, controller.schedulerStatus);
router.get('/scheduled', canViewReports, controller.listScheduled);
router.post('/scheduled', canViewReports, validate(scheduledReportSchema), controller.createScheduled);
router.patch('/scheduled/:id/toggle', canViewReports, validate(idParamSchema), controller.toggleScheduled);
router.post('/scheduled/:id/run', canViewReports, validate(idParamSchema), controller.runScheduled);
router.delete('/scheduled/:id', canViewReports, validate(idParamSchema), controller.deleteScheduled);

export default router;
