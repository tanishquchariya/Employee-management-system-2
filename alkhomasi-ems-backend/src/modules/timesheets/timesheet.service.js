import crypto from 'crypto';
import { Timesheet, LOCKED_LINE_STATUSES } from '../../models/timesheet.model.js';
import { Project, LOGGABLE_PROJECT_STATUSES } from '../../models/project.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { AttendanceRecord } from '../../models/attendance.model.js';
import { LeaveRequest, LEAVE_GRANTED_STATUSES } from '../../models/leave.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { todayKey, shiftDateKey, eachDateBetween, dayNameOf, displayDate as dd } from '../../utils/dates.js';
import { projectAccess, approvesProject } from '../projects/project.access.js';
import { getSettings } from '../settings/settings.service.js';
import { workingDatesOf } from '../../engines/leave.engine.js';

const round2 = (n) => Math.round(n * 100) / 100;
const nameOf = (e) => (e?.firstName ? `${e.firstName} ${e.lastName}` : '');

/** The Monday (IST) of the week a date falls in. */
export function weekStartOf(dateKey) {
  const offset = { Monday: 0, Tuesday: 1, Wednesday: 2, Thursday: 3, Friday: 4, Saturday: 5, Sunday: 6 }[dayNameOf(dateKey)];
  return shiftDateKey(dateKey, -offset);
}

export const weekEndOf = (weekStart) => shiftDateKey(weekStart, 6);

function requireEmployee(user) {
  if (!user?.employeeId) {
    throw ApiError.forbidden('Your account is not linked to an employee record, so you have no timesheet.');
  }
  return String(user.employeeId);
}

/**
 * Days in the week each assigned project can take hours: the assignment
 * covers the day, the project is Active or Completed and the day has come.
 */
async function assignableProjects(employeeId, weekStart, today = todayKey()) {
  const weekEnd = weekEndOf(weekStart);
  const assignments = await ProjectAssignment.find({ employee: employeeId })
    .populate({ path: 'project', select: 'code name status startDate endDate billingModel client', populate: { path: 'client', select: 'name' } })
    .lean();
  const days = eachDateBetween(weekStart, weekEnd);
  const byProject = new Map();
  for (const a of assignments) {
    const p = a.project;
    if (!p) continue;
    const end = a.endDate ?? p.endDate ?? '9999-12-31';
    if (a.startDate > weekEnd || end < weekStart) continue;
    const key = String(p._id);
    const row = byProject.get(key) ?? {
      projectId: key, code: p.code, name: p.name, status: p.status, clientName: p.client?.name ?? '',
      billingModel: p.billingModel, assignments: [], openDays: new Set(),
    };
    row.assignments.push({ id: String(a._id), role: a.role, allocationPercent: a.allocationPercent, startDate: a.startDate, endDate: a.endDate ?? null });
    if (LOGGABLE_PROJECT_STATUSES.includes(p.status)) {
      for (const d of days) if (d >= a.startDate && d <= end && d <= today) row.openDays.add(d);
    }
    byProject.set(key, row);
  }
  return [...byProject.values()].map((r) => ({ ...r, openDays: [...r.openDays].sort() })).sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Working days in the range the employee was marked Absent or on approved
 * full-day leave. Weekends and holidays inside a leave span are not leave days
 * (they are never charged), so hours logged on them are not warned about.
 */
export async function absenceDays(employeeId, from, to) {
  const out = [];
  const rules = (await getSettings()).attendanceRules ?? {};
  const working = new Set(workingDatesOf({
    startDate: from, endDate: to, weekendDays: rules.weekendDays || ['Saturday', 'Sunday'], holidays: rules.holidays || [],
  }));
  const attendance = await AttendanceRecord.find({ employee: employeeId, date: { $gte: from, $lte: to }, status: 'Absent' }).select('date').lean();
  for (const r of attendance) if (working.has(r.date)) out.push({ date: r.date, kind: 'absent', detail: 'Marked absent in attendance' });
  const leaves = await LeaveRequest.find({ employee: employeeId, status: { $in: LEAVE_GRANTED_STATUSES }, startDate: { $lte: to } })
    .select('startDate endDate leaveType leaveTypeName halfDay').lean();
  for (const l of leaves) {
    if (l.endDate < from || (l.halfDay && l.halfDay !== 'None')) continue;
    for (const d of eachDateBetween(l.startDate < from ? from : l.startDate, l.endDate > to ? to : l.endDate)) {
      if (working.has(d)) out.push({ date: d, kind: 'leave', detail: `On approved ${l.leaveTypeName || l.leaveType} leave` });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function presentSheet(doc, projectsById = new Map()) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    id: String(record._id),
    employeeId: String(record.employee?._id ?? record.employee),
    weekStart: record.weekStart,
    weekEnd: record.weekEnd,
    totalHours: record.totalHours,
    lines: record.lines.map((l) => {
      const p = projectsById.get(String(l.project));
      return {
        ...l,
        project: undefined,
        projectId: String(l.project),
        projectCode: p?.code ?? '',
        projectName: p?.name ?? '',
      };
    }),
    trail: record.trail ?? [],
    updatedAt: record.updatedAt,
  };
}

async function projectMap(ids) {
  if (!ids.length) return new Map();
  const rows = await Project.find({ _id: { $in: ids.map(String) } }).select('code name status projectManager billingModel').lean();
  return new Map(rows.map((p) => [String(p._id), p]));
}

export async function getMine(user, weekStart) {
  const employeeId = requireEmployee(user);
  const weekEnd = weekEndOf(weekStart);
  const today = todayKey();
  const [sheet, projects, warnings] = await Promise.all([
    Timesheet.findOne({ employee: employeeId, weekStart }).lean(),
    assignableProjects(employeeId, weekStart, today),
    absenceDays(employeeId, weekStart, weekEnd),
  ]);
  const ids = [...new Set([...(sheet?.lines ?? []).map((l) => String(l.project)), ...projects.map((p) => p.projectId)])];
  return {
    weekStart, weekEnd, today,
    days: eachDateBetween(weekStart, weekEnd),
    timesheet: presentSheet(sheet, await projectMap(ids)),
    projects,
    warnings,
  };
}

function trail(doc, actor, action, { line = null, from = null, to = null, note = '' } = {}) {
  doc.trail.push({
    action, lineId: line?.id ?? null, project: line ? String(line.project) : null,
    fromStatus: from, toStatus: to, note, by: actor.name, byId: actor.id, at: new Date(),
  });
}

async function saveSheet(doc) {
  try {
    await doc.save();
  } catch (error) {
    if (error?.name === 'VersionError') throw ApiError.conflict('This timesheet was changed elsewhere. Reload it and try again.');
    if (error?.code === 11000) throw ApiError.conflict('A timesheet for this week was just created elsewhere. Reload and try again.');
    throw error;
  }
}

const sameEntries = (a, b) => JSON.stringify((a ?? []).map((e) => [e.date, e.hours, e.note ?? '']).sort())
  === JSON.stringify((b ?? []).map((e) => [e.date, e.hours, e.note ?? '']).sort());

export async function saveMine(user, weekStart, { lines }, actor) {
  const employeeId = requireEmployee(user);
  const employee = await Employee.findById(employeeId).select('status').lean();
  if (!employee || employee.status === SEPARATED) throw ApiError.forbidden('A separated employee cannot record hours.');
  const weekEnd = weekEndOf(weekStart);
  const today = todayKey();
  const projects = await assignableProjects(employeeId, weekStart, today);
  const byProject = new Map(projects.map((p) => [p.projectId, p]));
  const existing = await Timesheet.findOne({ employee: employeeId, weekStart });
  const stored = new Map((existing?.lines ?? []).map((l) => [String(l.project), l]));

  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const seen = new Set();
  const next = [];
  for (const [i, input] of lines.entries()) {
    if (seen.has(input.projectId)) { add(`lines.${i}.projectId`, 'Each project appears once in a week.'); continue; }
    seen.add(input.projectId);
    const entries = input.entries.filter((e) => e.hours > 0);
    const current = stored.get(input.projectId);
    if (current && LOCKED_LINE_STATUSES.includes(current.status)) {
      if (!sameEntries(current.entries, entries)) {
        const p = byProject.get(input.projectId);
        add(`lines.${i}`, current.status === 'Approved'
          ? `Hours on ${p?.code ?? 'this project'} are approved and cannot be edited; ask the project manager to reopen them.`
          : `Hours on ${p?.code ?? 'this project'} are submitted and awaiting approval; they can be edited only if the project manager rejects them.`);
      }
      continue;
    }
    const project = byProject.get(input.projectId);
    if (!project) { add(`lines.${i}.projectId`, 'You are not assigned to that project during this week.'); continue; }
    const dates = new Set();
    for (const e of entries) {
      if (dates.has(e.date)) { add(`lines.${i}.entries`, `${project.code}: ${dd(e.date)} appears twice.`); continue; }
      dates.add(e.date);
      if (e.date < weekStart || e.date > weekEnd) add(`lines.${i}.entries`, `${project.code}: ${dd(e.date)} is outside the week ${dd(weekStart)} to ${dd(weekEnd)}.`);
      else if (e.date > today) add(`lines.${i}.entries`, `${project.code}: ${dd(e.date)} is in the future.`);
      else if (!project.openDays.includes(e.date)) {
        add(`lines.${i}.entries`, LOGGABLE_PROJECT_STATUSES.includes(project.status)
          ? `${project.code}: you are not assigned to the project on ${dd(e.date)}.`
          : `${project.code} is ${project.status}; hours cannot be recorded on it.`);
      }
    }
    next.push({ input, entries, current, project });
  }

  // 24 hours a day across every project, locked lines included.
  const perDay = new Map();
  const tally = (date, hours) => perDay.set(date, (perDay.get(date) ?? 0) + hours);
  for (const { entries } of next) for (const e of entries) tally(e.date, e.hours);
  for (const l of existing?.lines ?? []) if (LOCKED_LINE_STATUSES.includes(l.status)) for (const e of l.entries) tally(e.date, e.hours);
  for (const [date, total] of perDay) if (total > 24) add('lines', `${dd(date)} totals ${round2(total)} hours; a day has at most 24.`);

  if (problems.length) throw ApiError.unprocessable(`The timesheet cannot be saved: ${problems.map((p) => p.message).join(' ')}`, problems);

  const doc = existing ?? new Timesheet({ employee: employeeId, weekStart, weekEnd, lines: [], trail: [], totalHours: 0 });
  const keptLocked = doc.lines.filter((l) => LOCKED_LINE_STATUSES.includes(l.status));
  const rebuilt = [...keptLocked];
  for (const { input, entries, current } of next) {
    if (current && LOCKED_LINE_STATUSES.includes(current.status)) continue;
    if (!entries.length && !current) continue;
    rebuilt.push({
      id: current?.id ?? crypto.randomUUID(),
      project: input.projectId,
      // An edited rejection goes back to Draft for resubmission.
      status: 'Draft',
      entries: entries.map((e) => ({ date: e.date, hours: e.hours, note: e.note })),
      totalHours: 0,
      note: input.note,
      invoicedHours: 0,
      invoiceRef: null,
    });
    if (current?.status === 'Rejected') trail(doc, actor, 'edit_after_rejection', { line: { id: current.id, project: input.projectId }, from: 'Rejected', to: 'Draft' });
  }
  doc.lines = rebuilt.filter((l) => LOCKED_LINE_STATUSES.includes(l.status) || l.entries.length || l.note);
  trail(doc, actor, 'save', { note: `${doc.lines.length} line(s)` });
  await saveSheet(doc);
  return getMine(user, weekStart);
}

export async function submitMine(user, weekStart, { projectIds } = {}, actor) {
  const employeeId = requireEmployee(user);
  const sheet = await Timesheet.findOne({ employee: employeeId, weekStart });
  if (!sheet) throw ApiError.unprocessable('There are no hours recorded for this week to submit.');
  const projects = await assignableProjects(employeeId, weekStart);
  const byProject = new Map(projects.map((p) => [p.projectId, p]));
  const targets = sheet.lines.filter((l) => ['Draft', 'Rejected'].includes(l.status)
    && (!projectIds?.length || projectIds.includes(String(l.project))));
  const submittable = targets.filter((l) => l.totalHours > 0);
  if (!submittable.length) throw ApiError.unprocessable('There are no draft hours to submit for this week.');
  const problems = [];
  for (const l of submittable) {
    const p = byProject.get(String(l.project));
    const off = l.entries.filter((e) => !p?.openDays.includes(e.date)).map((e) => e.date);
    if (off.length) problems.push({ field: 'lines', message: `${p?.code ?? 'A project'}: you are no longer assigned on ${off.map(dd).join(', ')}. Edit the hours first.` });
  }
  if (problems.length) throw ApiError.unprocessable(`The timesheet cannot be submitted: ${problems.map((p) => p.message).join(' ')}`, problems);
  const now = new Date();
  for (const l of submittable) {
    const from = l.status;
    Object.assign(l, { status: 'Submitted', submittedAt: now, decidedBy: null, decidedById: null, decidedAt: null, decisionComment: '' });
    trail(sheet, actor, 'submit', { line: l, from, to: 'Submitted' });
  }
  await saveSheet(sheet);
  const map = await projectMap(submittable.map((l) => l.project));
  return {
    week: await getMine(user, weekStart),
    submitted: submittable.map((l) => ({ projectCode: map.get(String(l.project))?.code ?? '', hours: l.totalHours })),
  };
}

/** This week's status per project, for the dashboard. */
export async function myWeekStatus(user) {
  const employeeId = requireEmployee(user);
  const weekStart = weekStartOf(todayKey());
  const sheet = await Timesheet.findOne({ employee: employeeId, weekStart }).lean();
  const projects = await assignableProjects(employeeId, weekStart);
  const map = await projectMap(projects.map((p) => p.projectId));
  const counts = { Draft: 0, Submitted: 0, Approved: 0, Rejected: 0 };
  for (const l of sheet?.lines ?? []) counts[l.status] += 1;
  return {
    weekStart, weekEnd: weekEndOf(weekStart),
    assignedProjects: projects.length,
    totalHours: sheet?.totalHours ?? 0,
    lines: (sheet?.lines ?? []).map((l) => ({ projectCode: map.get(String(l.project))?.code ?? '', status: l.status, hours: l.totalHours })),
    counts,
  };
}

/* ------------------------------------------------------------- approvals */

async function approvableProjectIds(access) {
  if (access.manageAll) return null;
  if (!access.employeeId) return [];
  const rows = await Project.find({ projectManager: access.employeeId }).select('_id').lean();
  return rows.map((p) => String(p._id));
}

export async function approvals(user, query) {
  const access = await projectAccess(user);
  const scope = await approvableProjectIds(access);
  if (scope !== null && !scope.length) return [];
  const projectFilter = query.projectId ? [query.projectId] : scope;
  if (query.projectId && scope !== null && !scope.includes(query.projectId)) {
    throw ApiError.forbidden('You approve hours only on projects you manage.');
  }
  const filter = { lineStatuses: query.status };
  if (query.weekStart) filter.weekStart = query.weekStart;
  if (projectFilter) filter.$or = projectFilter.map((id) => ({ projects: id }));
  const sheets = await Timesheet.find(filter).populate('employee', 'firstName lastName employeeCode designation').sort({ weekStart: -1 }).lean();
  const ids = [...new Set(sheets.flatMap((s) => s.lines.map((l) => String(l.project))))];
  const projects = await projectMap(ids);
  const rows = [];
  for (const s of sheets) {
    const empId = String(s.employee?._id ?? s.employee);
    // Nobody decides their own hours, so they are not offered to them.
    if (empId === access.employeeId) continue;
    let warnings = null;
    for (const l of s.lines) {
      if (l.status !== query.status) continue;
      if (projectFilter && !projectFilter.includes(String(l.project))) continue;
      warnings ??= await absenceDays(empId, s.weekStart, s.weekEnd);
      const logged = new Set(l.entries.filter((e) => e.hours > 0).map((e) => e.date));
      const p = projects.get(String(l.project));
      rows.push({
        timesheetId: String(s._id), lineId: l.id,
        employeeId: empId, employeeName: nameOf(s.employee), employeeCode: s.employee?.employeeCode ?? '',
        projectId: String(l.project), projectCode: p?.code ?? '', projectName: p?.name ?? '',
        weekStart: s.weekStart, weekEnd: s.weekEnd, status: l.status, entries: l.entries, totalHours: l.totalHours, note: l.note,
        submittedAt: l.submittedAt, decidedBy: l.decidedBy, decidedAt: l.decidedAt, decisionComment: l.decisionComment,
        invoicedHours: l.invoicedHours ?? 0,
        // Hours held by a draft invoice: not invoiced yet, but they cannot be reopened either.
        reservedHours: round2((l.billing ?? []).filter((b) => b.state === 'Reserved').reduce((sum, b) => sum + b.hours, 0)),
        warnings: warnings.filter((w) => logged.has(w.date)),
      });
    }
  }
  return rows;
}

async function loadLine(access, timesheetId, lineId) {
  const sheet = await Timesheet.findById(timesheetId).populate('employee', 'firstName lastName employeeCode');
  if (!sheet) throw ApiError.notFound('That timesheet could not be found.');
  const line = sheet.lines.find((l) => l.id === lineId);
  if (!line) throw ApiError.notFound('That timesheet line could not be found.');
  const project = await Project.findById(line.project).select('code name projectManager').lean();
  if (!project || !approvesProject(access, project)) {
    throw ApiError.forbidden(`Only the project manager of ${project?.code ?? 'this project'} can decide its hours.`);
  }
  const ownerId = String(sheet.employee?._id ?? sheet.employee);
  if (access.employeeId && ownerId === access.employeeId) {
    throw ApiError.forbidden('You cannot approve, reject or reopen your own hours.');
  }
  return { sheet, line, project, label: `${nameOf(sheet.employee)} (${sheet.employee?.employeeCode ?? ''})` };
}

export async function decide(user, timesheetId, lineId, action, body, actor) {
  const access = await projectAccess(user);
  const { sheet, line, project, label } = await loadLine(access, timesheetId, lineId);
  const from = line.status;
  let to;
  if (action === 'approve' || action === 'reject') {
    if (from !== 'Submitted') throw ApiError.conflict(`These hours are ${from}; only submitted hours can be ${action === 'approve' ? 'approved' : 'rejected'}.`);
    to = action === 'approve' ? 'Approved' : 'Rejected';
    Object.assign(line, { status: to, decidedBy: actor.name, decidedById: actor.id, decidedAt: new Date(), decisionComment: body.comment ?? '' });
  } else {
    if (from !== 'Approved') throw ApiError.conflict(`These hours are ${from}; only approved hours can be reopened.`);
    if ((line.invoicedHours ?? 0) > 0) throw ApiError.conflict(`${line.invoicedHours} of these hours are invoiced (${line.invoiceRef ?? 'invoice'}); they cannot be reopened.`);
    const reserved = (line.billing ?? []).filter((b) => b.state === 'Reserved');
    if (reserved.length) {
      const hours = round2(reserved.reduce((sum, b) => sum + b.hours, 0));
      throw ApiError.conflict(`${hours} of these hours are on a draft invoice; they cannot be reopened until the draft is cancelled or the line is removed from it.`);
    }
    to = 'Draft';
    Object.assign(line, { status: to, decidedBy: actor.name, decidedById: actor.id, decidedAt: new Date(), decisionComment: body.reason, submittedAt: null });
  }
  trail(sheet, actor, action, { line, from, to, note: body.comment ?? body.reason ?? '' });
  await saveSheet(sheet);
  return { sheet, line, project, label, from, to };
}

export default { getMine, saveMine, submitMine, myWeekStatus, approvals, decide, weekStartOf, absenceDays };
