import mongoose from 'mongoose';
import { Router } from 'express';
import { LeaveRequest, LEAVE_GRANTED_STATUSES, LEAVE_MANAGER_APPROVED } from '../../models/leave.model.js';
import { Employee } from '../../models/employee.model.js';
import { Department } from '../../models/department.model.js';
import { AttendanceRecord } from '../../models/attendance.model.js';
import { PayrollRecord } from '../../models/payroll.model.js';
import { PerformanceReview, PerformanceGoal } from '../../models/performance.model.js';
import { AuditLog } from '../../models/auditLog.model.js';
import { Notification } from '../../models/notification.model.js';
import { getSettings } from '../settings/settings.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import {
  todayKey, currentMonthKey, shiftDateKey, shiftMonthKey, monthEndKey,
  dayNameOf, daysBetweenInclusive, dateKeyToUtcDate, isValidDateKey, monthLabel,
} from '../../utils/dates.js';
import { userHasPermission, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { resolveDataScope, applyScopeToFilter } from '../../middleware/scope.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { summary as fnfSummary } from '../fnf/fnf.service.js';
import * as attendanceService from '../attendance/attendance.service.js';
import * as leaveService from '../leave/leave.service.js';
import { formatCurrency, APP_LOCALE } from '../../utils/currency.js';
import { createCache } from '../../services/cache.service.js';
import { resolveBudgetAccess, budgetUtilisation } from '../departments/department.budget.js';

/**
 * The dashboard endpoint returns exactly the slice of data the caller's role is
 * entitled to see. Rather than shipping everything and hiding it client-side,
 * each block is gated on a permission check, so a lower-privileged role never
 * receives figures it should not have.
 */

/*
 * Short cache for the expensive blocks. Keys name the block AND the scope it
 * was computed for, so a department-scoped figure is never served to another
 * department. Shared across instances through Redis when it is configured.
 * Disabled under NODE_ENV=test so suites observe their own writes.
 */
const DEFAULT_CACHE_TTL_MS = 60_000;
const cacheTtlMs = () => {
  const configured = Number.parseInt(process.env.DASHBOARD_CACHE_TTL_MS ?? '', 10);
  if (Number.isFinite(configured) && configured >= 0) return configured;
  return String(process.env.NODE_ENV ?? '').trim() === 'test' ? 0 : DEFAULT_CACHE_TTL_MS;
};
const blockCache = createCache({ namespace: 'dashboard', ttlMs: cacheTtlMs });

export async function cachedBlock(key, build, ttlMs = cacheTtlMs()) {
  if (ttlMs <= 0) return build();
  const hit = await blockCache.get(key);
  if (hit !== undefined) return hit;
  return blockCache.set(key, await build(), ttlMs);
}

/** Cache-key prefix for a resolved data scope: `org`, `dept:<id>` or `self:<id>`. */
export function scopeCacheKey(scope) {
  if (scope.kind === 'all') return 'org';
  if (scope.kind === 'department') return `dept:${scope.departmentId}`;
  return `self:${scope.employeeId}`;
}

export function clearDashboardCache() {
  return blockCache.invalidate();
}

async function buildOrganisationBlock() {
  const [headcount, byStatus, byDepartment, newJoiners, locations, departmentCount] = await Promise.all([
    Employee.countDocuments({ status: { $ne: 'Separated' } }),
    Employee.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Employee.aggregate([
      { $match: { status: { $ne: 'Separated' } } },
      { $lookup: { from: 'departments', localField: 'department', foreignField: '_id', as: 'department' } },
      { $unwind: { path: '$department', preserveNullAndEmptyArrays: true } },
      { $group: { _id: '$department.name', count: { $sum: 1 } } },
      { $project: { _id: 0, department: { $ifNull: ['$_id', 'Unassigned'] }, count: 1 } },
      { $sort: { count: -1 } },
    ]),
    Employee.countDocuments({ joinDate: { $regex: `^${currentMonthKey()}` } }),
    // Backs the "regional hubs" figure: distinct non-empty active department locations.
    Department.distinct('location', { status: 'Active', location: { $nin: [null, ''] } }),
    Department.countDocuments({ status: 'Active' }),
  ]);

  return {
    headcount,
    newJoinersThisMonth: newJoiners,
    departmentCount,
    locationCount: locations.length,
    statusBreakdown: byStatus.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {}),
    headcountByDepartment: byDepartment,
  };
}

async function buildPersonalBlock(employeeId) {
  if (!employeeId) return null;

  const monthKey = currentMonthKey();
  const [todayStatus, balances, pendingLeave, recentAttendance, latestReview, latestPayslip, monthRecords] = await Promise.all([
    attendanceService.getTodayStatus(employeeId),
    leaveService.getBalances(employeeId),
    LeaveRequest.countDocuments({ employee: employeeId, status: { $in: ['Pending', 'Manager Approved'] } }),
    AttendanceRecord.find({ employee: employeeId }).sort({ date: -1 }).limit(7).lean(),
    PerformanceReview.findOne({ employee: employeeId }).sort({ reviewDate: -1 }).lean(),
    /*
     * The employee dashboard's "Latest Monthly Payslip" card was entirely
     * static: a fixed net pay, basic salary, deduction total, cycle label and a
     * masked account number, shown identically to every employee. This is the
     * real record so the card can show the owner's own figures, or nothing.
     */
    PayrollRecord.findOne({ employee: employeeId }).sort({ cycleKey: -1, createdAt: -1 }).lean(),
    AttendanceRecord.find({ employee: employeeId, date: { $regex: `^${monthKey}` } })
      .select('workHours overtimeHours status').lean(),
  ]);

  return {
    today: todayStatus,
    leaveBalances: balances,
    pendingLeaveRequests: pendingLeave,
    monthSummary: {
      daysLogged: monthRecords.length,
      totalHours: Math.round(monthRecords.reduce((sum, r) => sum + (r.workHours || 0), 0) * 100) / 100,
      overtimeHours: Math.round(monthRecords.reduce((sum, r) => sum + (r.overtimeHours || 0), 0) * 100) / 100,
      lateDays: monthRecords.filter((r) => r.status === 'Late').length,
    },
    recentAttendance: recentAttendance.map((record) => ({
      id: String(record._id),
      date: record.date,
      checkIn: record.checkIn,
      checkOut: record.checkOut,
      workHours: record.workHours,
      status: record.status,
    })),
    latestReview: latestReview
      ? { id: String(latestReview._id), cycleName: latestReview.cycleName, rating: latestReview.rating, status: latestReview.status }
      : null,
    latestPayslip: latestPayslip
      ? {
          id: String(latestPayslip._id),
          payrollCycle: latestPayslip.payrollCycle,
          cycleKey: latestPayslip.cycleKey,
          status: latestPayslip.status,
          paymentDate: latestPayslip.paymentDate ?? '',
          baseSalary: latestPayslip.baseSalary ?? 0,
          grossSalary: latestPayslip.grossSalary ?? 0,
          netSalary: latestPayslip.netSalary ?? 0,
          totalDeductions: latestPayslip.deductions?.totalDeductions ?? 0,
        }
      : null,
  };
}


/**
 * Monthly headcount movement, derived from joinDate and exitDate.
 *
 * Counted in the database, one indexed-or-scanned count per figure, run in
 * parallel — nothing is loaded into the process. Dates are YYYY-MM-DD strings,
 * so range comparisons on them are exact. Month keys come from key arithmetic
 * in the app zone, never from the server clock.
 */
async function buildGrowthTrend(months = 6) {
  const thisMonth = currentMonthKey();
  const keys = [];
  for (let offset = months - 1; offset >= 0; offset -= 1) keys.push(shiftMonthKey(thisMonth, -offset));

  const rows = await Promise.all(keys.map(async (key) => {
    const monthStart = `${key}-01`;
    const monthEnd = monthEndKey(key);
    const [headcount, hires, departures] = await Promise.all([
      Employee.countDocuments({
        joinDate: { $gt: '', $lte: monthEnd },
        $or: [{ exitDate: null }, { exitDate: '' }, { exitDate: { $gt: monthEnd } }],
      }),
      Employee.countDocuments({ joinDate: { $gte: monthStart, $lte: monthEnd } }),
      Employee.countDocuments({ exitDate: { $gte: monthStart, $lte: monthEnd } }),
    ]);
    return {
      month: monthLabel(key).split(' ')[0].slice(0, 3),
      monthKey: key,
      headcount,
      hires,
      departures,
    };
  }));
  return rows;
}

/** Attendance for the last seven days, split by work location and leave. */
async function buildAttendanceTrend(scope = null) {
  const days = [];
  const today = todayKey();
  for (let offset = 6; offset >= 0; offset -= 1) {
    // Keys shifted on the key itself, in the app zone.
    const key = shiftDateKey(today, -offset);
    days.push({ key, label: dayNameOf(key).slice(0, 3) });
  }

  const dayFilter = { date: { $in: days.map((x) => x.key) } };
  const filter = scope ? await applyScopeToFilter(dayFilter, scope, { employeeField: 'employee' }) : dayFilter;
  const records = await AttendanceRecord.find(filter)
    .select('date status workLocation')
    .lean();

  // Remote is an attendance STATUS; the record has no workLocation field.
  const isRemote = (r) => r.status === 'Remote' || r.workLocation === 'Remote';
  return days.map(({ key, label }) => {
    const forDay = records.filter((r) => r.date === key);
    return {
      day: label,
      date: key,
      present: forDay.filter((r) => ['Present', 'Late', 'Half Day'].includes(r.status) && !isRemote(r)).length,
      remote: forDay.filter(isRemote).length,
      leave: forDay.filter((r) => r.status === 'On Leave').length,
      absent: forDay.filter((r) => r.status === 'Absent').length,
    };
  });
}

/**
 * Pie rows from per-type day totals. Matched on CODE, which is what leave
 * requests store; the label is the configured display name. Pure, so the
 * matching rule can be checked without a database.
 */
export function leaveStatsFromTotals(leaveTypes = [], totals = []) {
  const palette = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9', '#ec4899'];
  const daysByCode = new Map(totals.map((row) => [row._id, row.days ?? 0]));
  return leaveTypes.map((type, index) => ({
    name: type.name,
    value: daysByCode.get(type.code) ?? 0,
    color: palette[index % palette.length],
  })).filter((entry) => entry.value > 0);
}

/** Approved leave days grouped by type within the caller's leave scope, summed in the database. */
async function buildLeaveStats(scope) {
  const match = await applyScopeToFilter({ status: { $in: LEAVE_GRANTED_STATUSES } }, scope);
  // Aggregation does not cast: a self scope carries the id as a string.
  if (typeof match.employee === 'string') match.employee = new mongoose.Types.ObjectId(match.employee);
  const [settings, totals] = await Promise.all([
    getSettings(),
    LeaveRequest.aggregate([
      { $match: match },
      { $group: { _id: '$leaveType', days: { $sum: '$totalDays' } } },
    ]),
  ]);
  return leaveStatsFromTotals(settings.leaveRules.leaveTypes ?? [], totals);
}

/** Per-department headcount and budget utilisation. */
async function buildDepartmentAnalytics() {
  const [settings, departments] = await Promise.all([
    getSettings(),
    Department.find({ status: 'Active' }).lean(),
  ]);
  // The schema default supplies the currency symbol from the settings defaults.
  const symbol = settings.payrollRules.currencySymbol;

  // One counted query per department on the {department, status} index.
  const counts = await Promise.all(departments.map((dept) => (
    Employee.countDocuments({ department: dept._id, status: { $ne: 'Separated' } })
  )));

  return departments.map((dept, index) => {
    const count = counts[index];
    // No budget or spend recorded means no utilisation figure, not 0%.
    const utilisation = budgetUtilisation(dept.annualBudget, dept.spentBudget);
    return {
      id: String(dept._id),
      name: dept.name,
      // Lets the caller-specific filter keep a head's own row; removed before sending.
      headId: dept.head ? String(dept.head) : null,
      count,
      // Explicit locale via formatCurrency, never the server's; '—' when not recorded.
      budget: formatCurrency(dept.annualBudget, symbol),
      spent: formatCurrency(dept.spentBudget, symbol),
      utilization: utilisation === null ? '—' : `${utilisation}%`,
      status: utilisation === null ? 'Not set' : utilisation > 95 ? 'Critical' : utilisation > 85 ? 'Warning' : 'Optimal',
    };
  }).sort((a, b) => b.count - a.count);
}

/** Recent audit entries, rendered as the activity feed. */
async function buildRecentActivity(limit = 8) {
  const entries = await AuditLog.find().sort({ createdAt: -1 }).limit(limit).lean();

  const relativeTime = (date) => {
    const mins = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  };

  return entries.map((entry) => ({
    id: String(entry._id),
    user: entry.actorName || 'System',
    role: entry.actorRole || '',
    action: entry.description || entry.action,
    time: relativeTime(entry.createdAt),
    type: (entry.module || 'general').toLowerCase(),
    severity: entry.severity ?? 'info',
  }));
}

/** Configured holidays that have not yet passed. */
async function buildUpcomingHolidays(limit = 5) {
  const settings = await getSettings();
  const today = todayKey();
  return (settings.attendanceRules.holidays ?? [])
    .filter((h) => h.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, limit)
    .map((h) => {
      // Formatted from the key in the app zone; `daysAway` is exact key
      // arithmetic rather than a millisecond division between two local
      // midnights, which is off by one across a DST boundary.
      const d = dateKeyToUtcDate(h.date);
      return {
        id: h.id,
        name: h.name,
        date: h.date,
        label: new Intl.DateTimeFormat(APP_LOCALE, { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(d),
        weekday: dayNameOf(h.date),
        daysAway: daysBetweenInclusive(today, h.date) - 1,
        duration: '1 Day',
      };
    });
}

/** Birthdays and work anniversaries falling in the next 30 days. */
async function buildCelebrations(limit = 6) {
  const today = todayKey();
  const thisYear = Number(today.slice(0, 4));

  // Only rows whose birthday or join anniversary falls in a month the 30-day
  // window touches, instead of every active employee.
  const months = new Set();
  for (let offset = 0; offset <= 30; offset += 1) months.add(shiftDateKey(today, offset).slice(5, 7));
  const inWindowMonths = new RegExp(`^\\d{4}-(${[...months].join('|')})-`);
  const employees = await Employee.find({
    status: { $ne: 'Separated' },
    $or: [{ dateOfBirth: inWindowMonths }, { joinDate: inWindowMonths }],
  })
    .select('firstName lastName avatarKey designation dateOfBirth joinDate department')
    .populate('department', 'name')
    .lean();

  /*
   * Rewritten, and it fixed a defect that had nothing to do with timezones: a
   * birthday falling TODAY was reported as 365 days away and excluded.
   *
   * `next` was local MIDNIGHT today while `today` was NOW, so `next < today`
   * was true for every hour after 00:00 and the date rolled to next year.
   * Measured: an employee whose date of birth is today's month and day scored
   * daysAway 365, failed the `<= 30` window, and never appeared on the
   * dashboard — on their birthday, which is the one day the card exists for.
   *
   * Date keys compare and subtract exactly, so there is no midnight-versus-now
   * asymmetry left to get wrong.
   */
  const withinWindow = (monthDay) => {
    if (!monthDay) return null;
    const suffix = String(monthDay).slice(5); // 'MM-DD'
    if (!/^\d{2}-\d{2}$/.test(suffix)) return null;
    let next = `${thisYear}-${suffix}`;
    // 29 February in a non-leap year has no occurrence this year.
    if (!isValidDateKey(next)) next = `${thisYear + 1}-${suffix}`;
    if (next < today) {
      next = `${thisYear + 1}-${suffix}`;
      if (!isValidDateKey(next)) return null;
    }
    const days = daysBetweenInclusive(today, next) - 1;
    return days <= 30 ? days : null;
  };

  const out = [];
  for (const e of employees) {
    const name = `${e.firstName} ${e.lastName}`;
    const birthdayIn = withinWindow(e.dateOfBirth);
    if (birthdayIn !== null) {
      out.push({ id: `bday-${e._id}`, name, hasPhoto: Boolean(e.avatarKey), designation: e.designation, department: e.department?.name ?? '', type: 'Birthday', date: e.dateOfBirth, occursOn: shiftDateKey(today, birthdayIn), daysAway: birthdayIn });
    }
    const anniversaryIn = withinWindow(e.joinDate);
    if (anniversaryIn !== null && e.joinDate) {
      const years = thisYear - Number(e.joinDate.slice(0, 4));
      if (years > 0) {
        out.push({ id: `anniv-${e._id}`, name, hasPhoto: Boolean(e.avatarKey), designation: e.designation, department: e.department?.name ?? '', type: 'Work Anniversary', date: e.joinDate, years, daysAway: anniversaryIn });
      }
    }
  }
  return out.sort((a, b) => a.daysAway - b.daysAway).slice(0, limit);
}

/**
 * A date of birth (with its year) is a full-record field. Directory-level
 * viewers get the birthday's upcoming occurrence instead; same shape.
 */
export function celebrationsFor(celebrations, { fullRecords }) {
  return celebrations.map(({ occursOn, ...entry }) => (
    entry.type === 'Birthday' && !fullRecords ? { ...entry, date: occursOn } : entry
  ));
}


/**
 * The caller's direct team: members, today's attendance, and goal progress.
 * Used by the manager dashboard and the team page, both of which previously
 * rendered a fixed list of invented people.
 */
async function buildTeamBlock(user) {
  if (!user.employeeId) return null;

  /* Confirms the account is linked to a live employee record; the department
   * is no longer read, because the team is no longer derived from it. */
  const self = await Employee.findById(user.employeeId).select('_id').lean();
  if (!self) return null;

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * DIRECT REPORTS ONLY. THE DEPARTMENT FALLBACK WAS AN EXPOSURE.
   *
   * This read "direct reports where they exist, otherwise the whole
   * department" — and `GET /dashboard/team` carried no permission middleware
   * at all. So any signed-in account linked to an employee record, including a
   * plain Employee with no reports, could pull a roster of every colleague in
   * their department together with today's attendance status, goal progress
   * and a pending-leave flag per person.
   *
   * That contradicts the posture the rest of the application enforces and
   * `tests/verify-authz.mjs` asserts: an Employee is refused a colleague's leave
   * request, a colleague's leave balances and a colleague's attendance
   * calendar. The team block handed over a department-wide summary of the same
   * facts through an ungated route.
   *
   * A manager with no direct reports now sees an empty team rather than their
   * department. That is a deliberate change in what existing managers see, and
   * it is the honest answer to "who reports to me".
   * ─────────────────────────────────────────────────────────────────────────
   */
  const members = await Employee.find({ manager: user.employeeId, status: { $ne: 'Separated' } })
    .select('firstName lastName employeeCode email avatarKey designation department')
    .populate('department', 'name')
    .lean();

  const ids = members.map((m) => m._id);
  const today = todayKey();

  const [todayRecords, goals, pendingLeave, approvedToday] = await Promise.all([
    AttendanceRecord.find({ employee: { $in: ids }, date: today }).select('employee status workLocation checkIn workHours').lean(),
    PerformanceGoal.find({ employee: { $in: ids } }).select('employee progress').lean(),
    LeaveRequest.find({ employee: { $in: ids }, status: { $in: ['Pending', 'Manager Approved'] } }).select('employee').lean(),
    LeaveRequest.find({ employee: { $in: ids }, status: { $in: LEAVE_GRANTED_STATUSES }, startDate: { $lte: today }, endDate: { $gte: today } })
      .select('employee').lean(),
  ]);

  /** Maps an attendance record onto the four presence labels the UI renders. */
  const presenceOf = (record, onLeave) => {
    if (onLeave) return 'On Leave';
    if (!record) return 'Out of Office';
    if (record.status === 'On Leave') return 'On Leave';
    if (record.status === 'Absent') return 'Out of Office';
    return record.status === 'Remote' || record.workLocation === 'Remote' ? 'Remote' : 'In Office';
  };

  // Indexed by employee once, instead of a scan of every list per member.
  const groupBy = (rows) => rows.reduce((map, row) => {
    const k = String(row.employee);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
    return map;
  }, new Map());
  const recordsBy = groupBy(todayRecords);
  const goalsBy = groupBy(goals);
  const pendingBy = groupBy(pendingLeave);
  const onLeaveIds = new Set(approvedToday.map((l) => String(l.employee)));

  return members.map((m) => {
    const key = String(m._id);
    const record = recordsBy.get(key)?.[0];
    const own = goalsBy.get(key) ?? [];
    const progress = own.length ? Math.round(own.reduce((sum, g) => sum + (g.progress ?? 0), 0) / own.length) : 0;
    const onLeaveToday = onLeaveIds.has(key);
    const pendingCount = pendingBy.get(key)?.length ?? 0;

    return {
      id: String(m._id),
      name: `${m.firstName} ${m.lastName}`,
      employeeCode: m.employeeCode,
      email: m.email,
      hasPhoto: Boolean(m.avatarKey),
      designation: m.designation,
      role: m.designation,
      departmentName: m.department?.name ?? '',
      // `presence` is the four-way label the team board renders; `status` keeps
      // the raw attendance status for other consumers.
      presence: presenceOf(record, onLeaveToday),
      status: record?.status ?? 'Not Clocked In',
      workLocation: record?.workLocation ?? '',
      checkIn: record?.checkIn ?? '',
      clockIn: record?.checkIn ?? '—',
      clockInTime: record?.checkIn ?? '',
      pendingLeaveRequests: pendingCount,
      workHours: record?.workHours ?? 0,
      goalCount: own.length,
      okrProgress: progress,
    };
  });
}


/** Employees who joined recently, as the onboarding card renders them. */
async function buildNewJoiners(limit = 5) {
  const employees = await Employee.find({ status: { $ne: 'Separated' } })
    .select('firstName lastName avatarKey designation status isProbation joinDate department')
    .populate('department', 'name')
    .sort({ joinDate: -1 })
    .limit(limit)
    .lean();

  return employees.map((e) => ({
    id: String(e._id),
    name: `${e.firstName} ${e.lastName}`,
    hasPhoto: Boolean(e.avatarKey),
    role: e.designation,
    department: e.department?.name ?? '',
    status: e.status,
    isProbation: e.isProbation === true,
    startDate: e.joinDate,
  }));
}

/** Published announcements, newest first. */
async function buildAnnouncements(limit = 4) {
  const items = await Notification.find({ category: 'announcement' })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return items.map((n) => ({
    id: String(n._id),
    title: n.title,
    category: n.priority === 'urgent' || n.priority === 'high' ? 'Important' : 'General',
    date: new Date(n.createdAt).toISOString().split('T')[0],
    author: n.sender?.name ?? 'System',
    message: n.message,
  }));
}

/**
 * The approver's queue. Scoped: a department approver counts and sees their
 * department only. Not cached — it changes with every decision.
 */
async function buildLeaveApprovalBlock(req) {
  const leaveScope = await resolveDataScope(req, 'leave');
  const pendingFilter = await applyScopeToFilter(
    { status: { $in: ['Pending', LEAVE_MANAGER_APPROVED] } }, leaveScope, { employeeField: 'employee' }
  );
  const upcomingFilter = await applyScopeToFilter(
    { status: { $in: LEAVE_GRANTED_STATUSES }, startDate: { $gte: todayKey() } }, leaveScope, { employeeField: 'employee' }
  );

  const [pending, upcoming, queue] = await Promise.all([
    LeaveRequest.countDocuments(pendingFilter),
    LeaveRequest.countDocuments(upcomingFilter),
    LeaveRequest.find(pendingFilter)
      .populate({ path: 'employee', select: 'firstName lastName avatarKey designation department', populate: { path: 'department', select: 'name' } })
      .sort({ appliedDate: -1 })
      .limit(10)
      .lean(),
  ]);

  return {
    leaveQueue: { pendingApprovals: pending, upcomingApprovedLeave: upcoming },
    pendingLeaveRequests: queue.map((r) => ({
      id: String(r._id),
      employeeId: r.employee ? String(r.employee._id) : null,
      // `employee`, `department` and `dates` are the names the approval cards
      // render; `name` and `details` are kept for other consumers.
      employee: r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : '',
      name: r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : '',
      hasPhoto: Boolean(r.employee?.avatarKey),
      department: r.employee?.department?.name ?? r.employee?.designation ?? '',
      designation: r.employee?.designation ?? '',
      type: r.leaveType,
      startDate: r.startDate,
      endDate: r.endDate,
      days: r.totalDays,
      dates: `${r.startDate} → ${r.endDate}`,
      details: `${r.startDate} to ${r.endDate} (${r.totalDays} day${r.totalDays === 1 ? '' : 's'})`,
      reason: r.reason,
      status: r.status,
      // Back-dated requests are flagged to the approver with the notice rule they skipped.
      backDated: Boolean(r.backDated),
      noticeRule: r.noticeRule ?? null,
    })),
  };
}

/** This cycle's payroll totals. */
async function buildPayrollSummary() {
  const cycle = currentMonthKey();
  const [summary] = await PayrollRecord.aggregate([
    { $match: { cycleKey: cycle } },
    {
      $group: {
        _id: null,
        totalNet: { $sum: '$netSalary' },
        totalGross: { $sum: '$grossSalary' },
        count: { $sum: 1 },
        paid: { $sum: { $cond: [{ $eq: ['$status', 'Paid'] }, 1, 0] } },
      },
    },
  ]);
  return {
    cycle,
    payslipCount: summary?.count ?? 0,
    paidCount: summary?.paid ?? 0,
    totalNet: Math.round((summary?.totalNet ?? 0) * 100) / 100,
    totalGross: Math.round((summary?.totalGross ?? 0) * 100) / 100,
  };
}

/** Rating summary plus the upcoming review list. */
async function buildPerformanceBlock() {
  const [[avg], pendingReviews, upcoming] = await Promise.all([
    PerformanceReview.aggregate([
      { $match: { rating: { $gt: 0 } } },
      { $group: { _id: null, avgRating: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]),
    PerformanceReview.countDocuments({ status: { $in: ['Pending Review', 'Self Review Pending'] } }),
    PerformanceReview.find({ status: { $in: ['Scheduled', 'Pending Review', 'Self Review Pending'] } })
      .populate({ path: 'employee', select: 'firstName lastName avatarKey designation' })
      .sort({ nextReviewDate: 1, reviewDate: 1 })
      .limit(8)
      .lean(),
  ]);

  return {
    performance: {
      averageRating: Math.round((avg?.avgRating ?? 0) * 100) / 100,
      reviewCount: avg?.count ?? 0,
      pendingReviews,
    },
    upcomingReviews: upcoming.map((r) => ({
      id: String(r._id),
      name: r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : '',
      hasPhoto: Boolean(r.employee?.avatarKey),
      designation: r.employee?.designation ?? '',
      cycleName: r.cycleName,
      reviewType: r.cycleName,
      date: r.nextReviewDate || r.reviewDate,
      status: r.status,
    })),
  };
}

const controller = {
  get: asyncHandler(async (req, res) => {
    const data = { role: req.user.role, generatedAt: new Date().toISOString() };

    const [
      canViewEmployees, canViewFullRecords, canManageDepartments, canViewAttendance, canViewDeptAttendance,
      canApproveLeave, canApproveDeptLeave, canManageRoles, canManageSettings, canViewPayroll, canViewPerformance,
      canViewFnf,
    ] = await Promise.all([
      userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW),
      userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_FULL),
      userHasPermission(req.user, PERMISSIONS.DEPARTMENTS_MANAGE),
      userHasPermission(req.user, PERMISSIONS.ATTENDANCE_VIEW),
      userHasPermission(req.user, PERMISSIONS.ATTENDANCE_VIEW_DEPT),
      userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE),
      userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE_DEPT),
      userHasPermission(req.user, PERMISSIONS.ROLES_MANAGE),
      userHasPermission(req.user, PERMISSIONS.SETTINGS_MANAGE),
      userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW),
      userHasPermission(req.user, PERMISSIONS.PERFORMANCE_VIEW),
      userHasPermission(req.user, PERMISSIONS.FNF_VIEW),
    ]);

    // Independent blocks run concurrently; organisation-wide ones are cached
    // under an `org:` key because they do not vary by caller.
    const tasks = {
      // Everyone gets their own self-service block, always fresh.
      personal: buildPersonalBlock(req.user.employeeId),
      // Holidays come from settings and are safe for every signed-in user.
      upcomingHolidays: cachedBlock('org:holidays', () => buildUpcomingHolidays()),
    };

    if (canViewEmployees) {
      tasks.organisation = cachedBlock('org:organisation', buildOrganisationBlock);
      tasks.celebrations = cachedBlock('org:celebrations', () => buildCelebrations())
        .then((rows) => celebrationsFor(rows, { fullRecords: canViewFullRecords }));
      tasks.newJoiners = cachedBlock('org:newJoiners', () => buildNewJoiners());
      tasks.announcements = cachedBlock('org:announcements', () => buildAnnouncements());
    }

    /*
     * Department analytics carry budget and spend figures, and the growth trend
     * exposes hiring and attrition. `employees.view` (held by every employee)
     * is too broad a gate for these, so they require the permission that
     * actually governs department budgets.
     */
    if (canManageDepartments) {
      tasks.growthTrend = cachedBlock('org:growthTrend', () => buildGrowthTrend());
    }
    // Budget rows follow the department budget rule: all for budget viewers,
    // a head's own department(s) otherwise, and no block for anyone else.
    const budgetAccess = await resolveBudgetAccess(req.user);
    if (budgetAccess.all || budgetAccess.employeeId) {
      tasks.departmentAnalytics = cachedBlock('org:departmentAnalytics', buildDepartmentAnalytics)
        .then((rows) => rows
          .filter((row) => budgetAccess.all || row.headId === budgetAccess.employeeId)
          .map(({ headId: _headId, ...row }) => row))
        .then((rows) => (rows.length || budgetAccess.all ? rows : undefined));
    }

    if (req.user.employeeId) tasks.team = buildTeamBlock(req.user);

    if (canViewAttendance || canViewDeptAttendance) {
      // Same scope the attendance endpoints apply: a department viewer sees
      // their department's figures, never the organisation's.
      // An unlinked or department-less account simply gets no attendance block.
      const attendanceScope = await resolveDataScope(req, 'attendance').catch((err) => {
        if (err?.statusCode === 403) return null;
        throw err;
      });
      if (attendanceScope) {
        const scopeKey = scopeCacheKey(attendanceScope);
        tasks.attendanceToday = cachedBlock(`${scopeKey}:attendanceToday`,
          () => attendanceService.getDailySummary(todayKey(), attendanceScope));
        tasks.attendanceTrend = cachedBlock(`${scopeKey}:attendanceTrend`, () => buildAttendanceTrend(attendanceScope));
      }
    }

    if (canApproveLeave || canApproveDeptLeave) {
      tasks.leaveBlock = buildLeaveApprovalBlock(req);
      // Department approvers see their department's leave mix, not the organisation's.
      const leaveScope = await resolveDataScope(req, 'leave').catch((err) => {
        if (err?.statusCode === 403) return null;
        throw err;
      });
      if (leaveScope) {
        tasks.leaveStats = cachedBlock(`${scopeCacheKey(leaveScope)}:leaveStats`, () => buildLeaveStats(leaveScope));
      }
    }

    if (canManageRoles || canManageSettings) tasks.recentActivity = buildRecentActivity();
    if (canViewPayroll) tasks.payroll = cachedBlock(`org:payroll:${currentMonthKey()}`, buildPayrollSummary);
    // Open and overdue Full & Final settlements, for HR and finance.
    if (canViewFnf) tasks.fnf = fnfSummary();
    if (canViewPerformance) tasks.performanceBlock = cachedBlock('org:performance', buildPerformanceBlock);

    const names = Object.keys(tasks);
    const results = await Promise.all(Object.values(tasks));
    const resolved = Object.fromEntries(names.map((name, i) => [name, results[i]]));

    const { leaveBlock, performanceBlock, ...blocks } = resolved;
    Object.assign(data, blocks);
    if (leaveBlock) Object.assign(data, leaveBlock);
    if (performanceBlock) Object.assign(data, performanceBlock);

    if (req.user.employeeId) {
      // The OKR pie renders {name, value, color}; derive it from goal progress.
      const palette = ['#22c55e', '#3b82f6', '#f59e0b', '#ef4444'];
      const buckets = [
        { name: 'On Track', test: (p) => p >= 70 },
        { name: 'In Progress', test: (p) => p >= 40 && p < 70 },
        { name: 'At Risk', test: (p) => p > 0 && p < 40 },
        { name: 'Not Started', test: (p) => p === 0 },
      ];
      const team = data.team ?? [];
      data.teamOkr = buckets.map((b, i) => ({
        name: b.name,
        value: team.length ? Math.round((team.filter((m) => b.test(m.okrProgress)).length / team.length) * 100) : 0,
        color: palette[i],
      })).filter((b) => b.value > 0);
    }

    return sendSuccess(res, { message: 'Dashboard data assembled.', data });
  }),

  team: asyncHandler(async (req, res) => {
    const data = await buildTeamBlock(req.user);
    return sendSuccess(res, { message: 'Team retrieved.', data: data ?? [] });
  }),

  /** Cross-module search backing the global search modal. */
  search: asyncHandler(async (req, res) => {
    const term = String(req.query.q || '').trim();
    if (term.length < 2) {
      return sendSuccess(res, { message: 'Enter at least two characters to search.', data: { employees: [], departments: [] } });
    }

    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');

    const canViewEmployees = await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW);
    const canViewDepartments = await userHasPermission(req.user, PERMISSIONS.DEPARTMENTS_VIEW);

    const [employees, departments] = await Promise.all([
      canViewEmployees
        ? Employee.find({ $or: [{ firstName: regex }, { lastName: regex }, { email: regex }, { employeeCode: regex }] })
            .select('firstName lastName email employeeCode avatarKey designation')
            .limit(8)
            .lean()
        : [],
      canViewDepartments
        ? Department.find({ $or: [{ name: regex }, { code: regex }] }).select('name code employeeCount').limit(5).lean()
        : [],
    ]);

    return sendSuccess(res, {
      message: 'Search results retrieved.',
      data: {
        employees: employees.map((e) => ({
          id: String(e._id),
          fullName: `${e.firstName} ${e.lastName}`,
          email: e.email,
          employeeCode: e.employeeCode,
          hasPhoto: Boolean(e.avatarKey),
          designation: e.designation,
        })),
        departments: departments.map((d) => ({
          id: String(d._id), name: d.name, code: d.code, employeeCount: d.employeeCount,
        })),
      },
    });
  }),
};

const router = Router();
router.get('/', controller.get);
/*
 * GATED, to match the sidebar entry that leads here.
 *
 * `My Team` is gated on `attendance.view_dept` in the navigation, and this
 * route carried no permission middleware — so the nav hid a page whose data
 * anyone could fetch directly. Aligning the two by OPENING the nav would have
 * been aligning to the hole; the endpoint is what was wrong.
 *
 * ANY of the three, because each is a legitimate reason to see a team: the
 * department-scoped attendance view, the department-scoped leave approver, and
 * the department-scoped performance manager.
 */
router.get(
  '/team',
  requireAnyPermission([
    PERMISSIONS.ATTENDANCE_VIEW_DEPT,
    PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
  ]),
  controller.team
);
router.get('/search', controller.search);

export default router;
