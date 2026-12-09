import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  Project, PROJECT_TRANSITIONS, ALLOCATING_PROJECT_STATUSES,
} from '../../models/project.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { Client } from '../../models/client.model.js';
import { Department } from '../../models/department.model.js';
import { Employee, SEPARATED, NOTICE_PERIOD } from '../../models/employee.model.js';
import { Timesheet } from '../../models/timesheet.model.js';
import { AuditLog } from '../../models/auditLog.model.js';
import { nextSequence } from '../../models/counter.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { todayKey, displayDate as dd } from '../../utils/dates.js';
import { EXPORT_CURRENCIES } from '../../config/billing.reference.js';
import { recomputeAllocation, recomputeForProject } from './allocation.js';
import { toMinor, fromMinor } from '../../engines/invoice.engine.js';
import {
  projectAccess, visibleProjectIds, managesProject, approvesProject, assertCanSee, assertCanManage,
  projectManagerProblem, eligibleManagers,
} from './project.access.js';
import { gstStatusOf } from '../clients/client.service.js';

export { projectAccess, eligibleManagers };

const round2 = (n) => Math.round(n * 100) / 100;
const PROJECT_POPULATE = [
  { path: 'client', select: 'name type currency country gstin status paymentTermsDays' },
  { path: 'projectManager', select: 'firstName lastName employeeCode designation' },
  { path: 'department', select: 'name' },
];

function withPopulate(query) {
  return PROJECT_POPULATE.reduce((q, p) => q.populate(p), query);
}

const nameOf = (e) => (e?.firstName ? `${e.firstName} ${e.lastName}` : '');

/** Milestone amount: stated, or its percentage of the contract value. */
export function resolvedMilestoneAmount(milestone, contractValue) {
  if (milestone.amount !== null && milestone.amount !== undefined) return milestone.amount;
  if (milestone.percentage !== null && milestone.percentage !== undefined && contractValue) {
    return fromMinor(toMinor((contractValue * milestone.percentage) / 100));
  }
  return null;
}

/** What still stops the project becoming Active. */
export function activationProblems(project, client) {
  const problems = [];
  if (!client) problems.push('The client no longer exists.');
  else if (client.status !== 'Active') problems.push(`The client ${client.name} is inactive.`);
  if (project.billingModel === 'FixedPrice' && !project.contractValue) problems.push('A fixed-price project needs its contract value.');
  if (project.billingModel === 'Retainer' && !project.retainer) problems.push('A retainer project needs its monthly amount and billing day.');
  if (project.endDate && project.endDate < todayKey()) problems.push(`The end date ${dd(project.endDate)} has passed; extend it first.`);
  return problems;
}

/** What invoicing will refuse on (informational here). */
export function invoicingProblems(project) {
  const problems = [];
  if (!project.sacCode) problems.push('SAC code is not set; invoices need it.');
  return problems;
}

function presentProject(doc, access, extra = {}) {
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const client = record.client && record.client.name ? record.client : null;
  const pm = record.projectManager && record.projectManager.firstName ? record.projectManager : null;
  const money = access.viewAll || managesProject(access, record);
  const out = {
    id: String(record._id),
    code: record.code,
    name: record.name,
    description: record.description ?? '',
    clientId: String(client?._id ?? record.client),
    clientName: client?.name ?? '',
    clientType: client?.type ?? null,
    clientStatus: client?.status ?? null,
    clientGstStatus: client ? gstStatusOf(client) : null,
    billingModel: record.billingModel,
    currency: record.currency,
    startDate: record.startDate,
    endDate: record.endDate ?? null,
    status: record.status,
    allowedTransitions: PROJECT_TRANSITIONS[record.status] ?? [],
    projectManagerId: String(pm?._id ?? record.projectManager),
    projectManagerName: nameOf(pm),
    projectManagerCode: pm?.employeeCode ?? '',
    departmentId: record.department ? String(record.department._id ?? record.department) : null,
    departmentName: record.department?.name ?? null,
    sacCode: record.sacCode ?? null,
    plannedHours: record.plannedHours ?? null,
    notes: record.notes ?? '',
    canManage: managesProject(access, record),
    canApprove: approvesProject(access, record),
    showsFinancials: money,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    activationProblems: record.status === 'Active' ? [] : activationProblems(record, client),
    invoicingProblems: invoicingProblems(record),
    ...extra,
  };
  if (money) {
    out.contractValue = record.contractValue ?? null;
    out.retainer = record.retainer ?? null;
    out.defaultRates = record.defaultRates ?? [];
    out.milestones = (record.milestones ?? []).map((m) => ({ ...m, resolvedAmount: resolvedMilestoneAmount(m, record.contractValue) }));
    out.trail = record.trail ?? [];
  } else {
    // Without the money: names, dates and progress only.
    out.milestones = (record.milestones ?? []).map(({ id, name, description, dueDate, status, completedOn }) => ({ id, name, description, dueDate, status, completedOn }));
  }
  return out;
}

async function loadProject(id) {
  const doc = await Project.findById(id);
  if (!doc) throw ApiError.notFound('That project could not be found.');
  return doc;
}

async function loadPopulated(id) {
  const doc = await withPopulate(Project.findById(id)).lean();
  if (!doc) throw ApiError.notFound('That project could not be found.');
  return doc;
}

async function saveProject(doc) {
  try {
    await doc.save();
  } catch (error) {
    if (error?.name === 'VersionError') throw ApiError.conflict('This project was changed by someone else. Reload it and try again.');
    throw error;
  }
}

function trail(doc, actor, action, { from = null, to = null, note = '' } = {}) {
  doc.trail.push({ action, fromStatus: from, toStatus: to, note, by: actor.name, byId: actor.id, at: new Date() });
}

/* ---------------------------------------------------------------- reads */

export async function list(user, query = {}) {
  const access = await projectAccess(user);
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.billingModel) filter.billingModel = query.billingModel;
  if (query.clientId) filter.client = query.clientId;
  if (query.managerId) filter.projectManager = query.managerId;
  const visible = await visibleProjectIds(access);
  if (visible !== null) filter._id = { $in: visible };
  const search = buildSearchFilter(query.search, ['name', 'code']);
  const finalFilter = search ? { $and: [filter, search] } : filter;

  const [docs, totalItems] = await Promise.all([
    withPopulate(Project.find(finalFilter).sort({ code: 1 }).skip(skip).limit(limit)).lean(),
    Project.countDocuments(finalFilter),
  ]);
  const today = todayKey();
  const assignments = docs.length
    ? await ProjectAssignment.find({ project: { $in: docs.map((d) => d._id) } }).select('project startDate endDate').lean()
    : [];
  const teamSize = (p) => assignments.filter((a) => String(a.project) === String(p._id)
    && a.startDate <= today && (!(a.endDate ?? p.endDate) || (a.endDate ?? p.endDate) >= today)).length;
  return {
    data: docs.map((d) => {
      const row = presentProject(d, access, { teamSize: teamSize(d) });
      delete row.trail;
      return row;
    }),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

export async function getById(user, id) {
  const access = await projectAccess(user);
  const doc = await loadPopulated(id);
  await assertCanSee(access, doc);
  const today = todayKey();
  const assignments = await ProjectAssignment.find({ project: doc._id }).select('startDate endDate').lean();
  return presentProject(doc, access, {
    teamSize: assignments.filter((a) => a.startDate <= today && (!(a.endDate ?? doc.endDate) || (a.endDate ?? doc.endDate) >= today)).length,
  });
}

/* ---------------------------------------------------------------- writes */

async function normalise(payload, { existing = null, access }) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });

  const client = await Client.findById(payload.clientId).lean();
  if (!client) throw ApiError.unprocessable('The selected client does not exist.', [{ field: 'clientId', message: 'Choose a client.' }]);
  if (client.status !== 'Active' && (!existing || String(existing.client) !== String(client._id))) {
    add('clientId', `${client.name} is inactive; reactivate the client first.`);
  }

  let currency = payload.currency;
  if (client.type === 'Domestic') {
    if (currency && currency !== 'INR') add('currency', 'Projects for a domestic client are billed in INR.');
    currency = 'INR';
  } else {
    currency = currency ?? client.currency;
    if (!EXPORT_CURRENCIES.includes(currency)) add('currency', 'An export project is billed in a foreign currency.');
  }

  if (payload.endDate && payload.endDate < payload.startDate) add('endDate', 'The end date cannot fall before the start date.');

  const model = payload.billingModel;
  if (model === 'FixedPrice') {
    if (!payload.contractValue) add('contractValue', 'A fixed-price project needs its contract value.');
  } else if (payload.contractValue !== null) add('contractValue', 'A contract value applies to fixed-price projects only.');
  if (model === 'Retainer') {
    if (!payload.retainer) add('retainer', 'A retainer project needs its monthly amount and billing day.');
  } else if (payload.retainer !== null) add('retainer', 'Retainer terms apply to retainer projects only.');
  if (model !== 'TimeAndMaterials' && payload.defaultRates.length) add('defaultRates', 'Default hourly rates apply to time-and-materials projects only.');
  const designations = payload.defaultRates.map((r) => r.designation.toLowerCase());
  if (new Set(designations).size !== designations.length) add('defaultRates', 'Each designation can have one default rate.');

  if (!access.manageAll && payload.projectManagerId !== access.employeeId) {
    add('projectManagerId', 'You can only create or keep projects that you manage yourself.');
  }
  const pmProblem = await projectManagerProblem(payload.projectManagerId);
  if (pmProblem) add('projectManagerId', pmProblem);

  if (payload.departmentId && !(await Department.exists({ _id: payload.departmentId }))) add('departmentId', 'The selected department does not exist.');

  if (existing) {
    if (existing.billingModel !== model && (existing.status !== 'Draft' || existing.milestones.length)) {
      add('billingModel', 'The billing model can only change while the project is a draft with no milestones.');
    }
    if (existing.currency !== currency && existing.status !== 'Draft') add('currency', 'The currency can only change while the project is a draft.');
    if (model === 'FixedPrice' && payload.contractValue) {
      const allocated = existing.milestones.reduce((s, m) => s + (resolvedMilestoneAmount(m, payload.contractValue) ?? 0), 0);
      if (allocated > payload.contractValue + 0.001) {
        add('contractValue', `Milestones already total ${round2(allocated)}; the contract value cannot be lower.`);
      }
    }
    const outside = await ProjectAssignment.find({ project: existing._id }).populate('employee', 'firstName lastName employeeCode').lean();
    // An open-ended assignment follows the project's end date, so only explicit end dates can fall outside.
    const bad = outside.filter((a) => a.startDate < payload.startDate || (payload.endDate && a.endDate && a.endDate > payload.endDate));
    if (bad.length) {
      add('startDate', `These assignments fall outside the new dates: ${bad.map((a) => `${nameOf(a.employee)} (${dd(a.startDate)} to ${a.endDate ? dd(a.endDate) : 'open'})`).join(', ')}. Adjust them first.`);
    }
    if (payload.endDate) {
      const sheets = await Timesheet.find({ projects: existing._id, weekEnd: { $gt: payload.endDate } }).select('lines').lean();
      const late = sheets.flatMap((s) => s.lines.filter((l) => String(l.project) === String(existing._id))
        .flatMap((l) => l.entries.filter((e) => e.hours > 0 && e.date > payload.endDate).map((e) => e.date)));
      if (late.length) add('endDate', `Hours are already logged after the new end date (${[...new Set(late)].sort().map(dd).join(', ')}).`);
    }
    const early = existing.milestones.filter((m) => m.dueDate < payload.startDate);
    if (early.length) add('startDate', `Milestones are due before the new start date: ${early.map((m) => m.name).join(', ')}.`);
  }

  if (problems.length) {
    throw ApiError.unprocessable(`The project cannot be saved: ${problems.map((p) => p.message).join(' ')}`, problems);
  }

  return {
    name: payload.name,
    client: client._id,
    description: payload.description,
    billingModel: model,
    currency,
    startDate: payload.startDate,
    endDate: payload.endDate,
    projectManager: payload.projectManagerId,
    department: payload.departmentId,
    sacCode: payload.sacCode,
    contractValue: payload.contractValue,
    retainer: payload.retainer,
    defaultRates: payload.defaultRates,
    plannedHours: payload.plannedHours,
    notes: payload.notes,
  };
}

export async function nextProjectCode() {
  const seq = await nextSequence('PRJ');
  return `PRJ-${String(seq).padStart(4, '0')}`;
}

export async function create(user, payload, actor) {
  const access = await projectAccess(user);
  const fields = await normalise(payload, { access });
  const code = await nextProjectCode();
  const doc = new Project({ ...fields, code, status: 'Draft', createdBy: actor.name, createdById: actor.id, trail: [] });
  trail(doc, actor, 'create', { to: 'Draft' });
  await saveProject(doc);
  return getById(user, doc._id);
}

const TRACKED = ['name', 'description', 'billingModel', 'currency', 'startDate', 'endDate', 'projectManager', 'department', 'sacCode', 'contractValue', 'plannedHours', 'notes'];

export async function update(user, id, payload, actor) {
  const access = await projectAccess(user);
  const doc = await loadProject(id);
  assertCanManage(access, doc);
  if (['Completed', 'Cancelled'].includes(doc.status)) throw ApiError.conflict(`${doc.code} is ${doc.status}; it can no longer be edited.`);
  const fields = await normalise(payload, { existing: doc, access });
  const before = doc.toObject();
  const changes = {};
  for (const key of TRACKED) {
    const a = before[key] === undefined ? null : before[key];
    const b = fields[key] === undefined ? null : fields[key];
    if (String(a ?? '') !== String(b ?? '')) changes[key] = { from: a === null ? null : String(a), to: b === null ? null : String(b) };
  }
  if (JSON.stringify(before.retainer ?? null) !== JSON.stringify(fields.retainer ?? null)) changes.retainer = { from: before.retainer ?? null, to: fields.retainer ?? null };
  if (JSON.stringify(before.defaultRates ?? []) !== JSON.stringify(fields.defaultRates ?? [])) changes.defaultRates = { from: before.defaultRates, to: fields.defaultRates };
  if (String(before.client) !== String(fields.client)) changes.client = { from: String(before.client), to: String(fields.client) };
  Object.assign(doc, fields);
  trail(doc, actor, 'update', { note: Object.keys(changes).join(', ') });
  await saveProject(doc);
  await recomputeForProject(doc._id);
  return { project: await getById(user, id), changes };
}

export async function changeStatus(user, id, { status, reason }, actor) {
  const access = await projectAccess(user);
  const doc = await loadProject(id);
  assertCanManage(access, doc);
  const from = doc.status;
  if (from === status) throw ApiError.conflict(`${doc.code} is already ${status}.`);
  const allowed = PROJECT_TRANSITIONS[from] ?? [];
  if (!allowed.includes(status)) {
    throw ApiError.unprocessable(`A project cannot move from ${from} to ${status}.`
      + (allowed.length ? ` Valid next statuses: ${allowed.join(', ')}.` : ' This is a final status.'));
  }
  if (['OnHold', 'Cancelled'].includes(status) && (reason ?? '').trim().length < 3) {
    throw ApiError.unprocessable(`Give a reason for putting ${doc.code} ${status === 'OnHold' ? 'on hold' : 'into Cancelled'}.`, [{ field: 'reason', message: 'A reason is required.' }]);
  }
  if (status === 'Active') {
    const client = await Client.findById(doc.client).lean();
    const problems = activationProblems(doc, client);
    const pmProblem = await projectManagerProblem(doc.projectManager);
    if (pmProblem) problems.push(pmProblem);
    if (problems.length) throw ApiError.unprocessable(`${doc.code} cannot be activated: ${problems.join(' ')}`, problems.map((message) => ({ field: 'status', message })));
  }
  if (status === 'Completed') {
    const pending = await pendingLineCount(doc._id);
    if (pending) {
      throw ApiError.conflict(`${doc.code} has ${pending} timesheet line(s) awaiting approval. Approve or reject them before completing the project.`);
    }
  }
  doc.status = status;
  trail(doc, actor, 'status', { from, to: status, note: reason ?? '' });
  await saveProject(doc);
  const allocation = await recomputeForProject(doc._id);
  return { project: await getById(user, id), from, allocation };
}

async function pendingLineCount(projectId) {
  const sheets = await Timesheet.find({ projects: projectId }).select('lines').lean();
  return sheets.reduce((n, s) => n + s.lines.filter((l) => String(l.project) === String(projectId) && l.status === 'Submitted').length, 0);
}

/* ----------------------------------------------------------- assignments */

function assignmentState(a, project, today = todayKey()) {
  const end = a.endDate ?? project.endDate ?? null;
  if (a.startDate > today) return 'Upcoming';
  if (end && end < today) return 'Ended';
  return 'Active';
}

/** The hourly rate that applies to an assignment, and where it came from. */
export function effectiveRate(assignment, project, designation) {
  if (project.billingModel !== 'TimeAndMaterials' || !assignment.billable) return { rate: null, source: null };
  if (assignment.billingRate) return { rate: assignment.billingRate, source: 'assignment' };
  const fallback = (project.defaultRates ?? []).find((r) => r.designation.toLowerCase() === String(designation ?? '').toLowerCase());
  return fallback ? { rate: fallback.hourlyRate, source: 'designation' } : { rate: null, source: null };
}

async function hoursByEmployee(projectId) {
  const sheets = await Timesheet.find({ projects: projectId }).select('employee lines weekStart').lean();
  const out = new Map();
  for (const s of sheets) {
    for (const l of s.lines) {
      if (String(l.project) !== String(projectId)) continue;
      const key = String(s.employee);
      const row = out.get(key) ?? { logged: 0, approved: 0, entries: [] };
      if (l.status !== 'Rejected') row.logged += l.totalHours;
      if (l.status === 'Approved') row.approved += l.totalHours;
      for (const e of l.entries) row.entries.push({ date: e.date, hours: e.hours, status: l.status });
      out.set(key, row);
    }
  }
  return out;
}

export async function listAssignments(user, projectId) {
  const access = await projectAccess(user);
  const project = await loadPopulated(projectId);
  await assertCanSee(access, project);
  const money = access.viewAll || managesProject(access, project);
  const rows = await ProjectAssignment.find({ project: project._id })
    .populate('employee', 'firstName lastName employeeCode designation status exitDate')
    .sort({ startDate: 1 }).lean();
  const hours = await hoursByEmployee(project._id);
  return rows.map((a) => {
    const h = hours.get(String(a.employee?._id ?? a.employee)) ?? { logged: 0, approved: 0 };
    const rate = effectiveRate(a, project, a.employee?.designation);
    const row = {
      id: String(a._id),
      projectId: String(project._id),
      employeeId: String(a.employee?._id ?? a.employee),
      employeeName: nameOf(a.employee),
      employeeCode: a.employee?.employeeCode ?? '',
      designation: a.employee?.designation ?? '',
      employeeStatus: a.employee?.status ?? null,
      role: a.role,
      allocationPercent: a.allocationPercent,
      startDate: a.startDate,
      endDate: a.endDate ?? null,
      effectiveEndDate: a.endDate ?? project.endDate ?? null,
      billable: a.billable,
      state: assignmentState(a, project),
      loggedHours: round2(h.logged),
      approvedHours: round2(h.approved),
    };
    if (money) {
      row.billingRate = a.billingRate ?? null;
      row.effectiveRate = rate.rate;
      row.rateSource = rate.source;
      row.rateMissing = project.billingModel === 'TimeAndMaterials' && a.billable && rate.rate === null;
    }
    return row;
  });
}

/** Max concurrent allocation of `others` at any day within [start, end]. */
function peakAllocation(others, start, end) {
  const points = new Set([start, ...others.map((o) => o.start).filter((d) => d >= start && (!end || d <= end))]);
  let peak = 0;
  for (const day of points) {
    const sum = others.filter((o) => o.start <= day && (!o.end || o.end >= day)).reduce((s, o) => s + o.percent, 0);
    peak = Math.max(peak, sum);
  }
  return peak;
}

async function validateAssignment({ project, employeeId, body, excludeId = null, session = null }) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const opts = session ? { session } : {};

  if (['Completed', 'Cancelled'].includes(project.status)) throw ApiError.conflict(`${project.code} is ${project.status}; its team can no longer change.`);
  const employee = await Employee.findById(employeeId, null, opts).select('firstName lastName employeeCode designation status joinDate exitDate').lean();
  if (!employee) throw ApiError.unprocessable('The selected employee does not exist.', [{ field: 'employeeId', message: 'Choose an employee.' }]);
  const label = `${employee.firstName} ${employee.lastName} (${employee.employeeCode})`;
  if (employee.status === SEPARATED) throw ApiError.unprocessable(`${label} has left the organisation and cannot be assigned.`, [{ field: 'employeeId', message: 'Separated employees cannot be assigned.' }]);

  const start = body.startDate;
  const end = body.endDate ?? null;
  const effectiveEnd = end ?? project.endDate ?? null;
  if (end && end < start) add('endDate', 'The end date cannot fall before the start date.');
  if (start < project.startDate) add('startDate', `The assignment cannot start before the project starts (${dd(project.startDate)}).`);
  if (project.endDate && end && end > project.endDate) add('endDate', `The assignment cannot run past the project's end date (${dd(project.endDate)}).`);
  if (project.endDate && start > project.endDate) add('startDate', `The project ends on ${dd(project.endDate)}.`);
  if (employee.joinDate && start < employee.joinDate) add('startDate', `${label} joins on ${dd(employee.joinDate)}.`);
  if (employee.status === NOTICE_PERIOD) {
    if (!employee.exitDate) add('endDate', `${label} is serving notice with no last working day recorded.`);
    else if (!end || end > employee.exitDate) add('endDate', `${label} is serving notice; the assignment must end on or before their last working day (${dd(employee.exitDate)}).`);
  }

  if (project.billingModel === 'TimeAndMaterials') {
    if (body.billable && !effectiveRate({ billable: true, billingRate: body.billingRate }, project, employee.designation).rate) {
      add('billingRate', `Set an hourly billing rate (${project.currency}); the project has no default rate for ${employee.designation}.`);
    }
    if (!body.billable && body.billingRate !== null) add('billingRate', 'A non-billable assignment has no billing rate.');
  } else if (body.billingRate !== null) {
    add('billingRate', 'Hourly billing rates apply to time-and-materials projects only.');
  }

  const others = await ProjectAssignment.find({ employee: employee._id }, null, opts).populate('project', 'code name status endDate').lean();
  const relevant = others.filter((o) => String(o._id) !== String(excludeId));
  const samePlace = relevant.filter((o) => String(o.project?._id ?? o.project) === String(project._id)
    && o.startDate <= (effectiveEnd ?? '9999-12-31') && (o.endDate ?? o.project?.endDate ?? '9999-12-31') >= start);
  if (samePlace.length) add('startDate', `${label} already has an overlapping assignment on ${project.code} (${dd(samePlace[0].startDate)} to ${samePlace[0].endDate ? dd(samePlace[0].endDate) : 'open'}).`);

  const overlapping = relevant
    .filter((o) => o.project && ALLOCATING_PROJECT_STATUSES.includes(o.project.status))
    .map((o) => ({ ...o, start: o.startDate, end: o.endDate ?? o.project.endDate ?? null, percent: o.allocationPercent }))
    .filter((o) => o.start <= (effectiveEnd ?? '9999-12-31') && (!o.end || o.end >= start));
  // Date and rate problems first: an allocation conflict on a wrong date range would mislead.
  if (problems.length) throw ApiError.unprocessable(`The assignment cannot be saved: ${problems.map((p) => p.message).join(' ')}`, problems);
  const peak = peakAllocation(overlapping, start, effectiveEnd);
  if (peak + body.allocationPercent > 100) {
    const conflicts = overlapping.map((o) => ({
      projectId: String(o.project._id), projectCode: o.project.code, projectName: o.project.name,
      allocationPercent: o.percent, startDate: o.start, endDate: o.end,
    }));
    throw ApiError.unprocessable(
      `${label} would be allocated ${peak + body.allocationPercent}% (over 100%) between ${dd(start)} and ${effectiveEnd ? dd(effectiveEnd) : 'open-ended'}. `
        + `Overlapping assignments: ${conflicts.map((c) => `${c.projectCode} ${c.projectName} ${c.allocationPercent}% (${dd(c.startDate)} to ${c.endDate ? dd(c.endDate) : 'open'})`).join('; ')}.`,
      conflicts.map((c) => ({ field: 'allocationPercent', message: `${c.projectCode} ${c.projectName}: ${c.allocationPercent}% from ${dd(c.startDate)} to ${c.endDate ? dd(c.endDate) : 'open'}`, conflict: c }))
    );
  }
  return { employee, label };
}

/**
 * Runs an assignment write in a transaction that first bumps the employee's
 * allocation revision, so two concurrent writes for the same employee conflict
 * and the retry re-checks the 100% ceiling against the winner's row.
 */
async function withEmployeeLock(employeeId, fn) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      await Employee.updateOne({ _id: employeeId }, { $inc: { allocationRevision: 1 } }, { session });
      result = await fn(session);
    });
  } finally {
    await session.endSession();
  }
  return result;
}

export async function addAssignment(user, projectId, body, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  const created = await withEmployeeLock(body.employeeId, async (session) => {
    const { label } = await validateAssignment({ project, employeeId: body.employeeId, body, session });
    const [doc] = await ProjectAssignment.create([{
      project: project._id, employee: body.employeeId, role: body.role, allocationPercent: body.allocationPercent,
      startDate: body.startDate, endDate: body.endDate ?? null, billable: body.billable, billingRate: body.billingRate ?? null,
      createdBy: actor.name, createdById: actor.id,
    }], { session });
    return { doc, label };
  });
  const allocation = await recomputeAllocation({ employeeIds: [body.employeeId] });
  return { project, assignment: created.doc, label: created.label, allocation };
}

async function loadAssignment(project, assignmentId) {
  const doc = await ProjectAssignment.findById(assignmentId);
  if (!doc || String(doc.project) !== String(project._id)) throw ApiError.notFound('That assignment could not be found on this project.');
  return doc;
}

async function loggedDates(projectId, employeeId) {
  const sheets = await Timesheet.find({ employee: employeeId, projects: projectId }).select('lines').lean();
  return sheets.flatMap((s) => s.lines.filter((l) => String(l.project) === String(projectId))
    .flatMap((l) => l.entries.filter((e) => e.hours > 0).map((e) => e.date))).sort();
}

export async function updateAssignment(user, projectId, assignmentId, body, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  const existing = await loadAssignment(project, assignmentId);
  const dates = await loggedDates(project._id, existing.employee);
  const outside = dates.filter((d) => d < body.startDate || (body.endDate && d > body.endDate));
  if (outside.length) {
    throw ApiError.conflict(`Hours are already logged on ${[...new Set(outside)].map(dd).join(', ')}, outside the new dates. Keep those days inside the assignment.`);
  }
  const before = existing.toObject();
  const result = await withEmployeeLock(existing.employee, async (session) => {
    const { label } = await validateAssignment({ project, employeeId: existing.employee, body, excludeId: existing._id, session });
    const set = {
      role: body.role, allocationPercent: body.allocationPercent, startDate: body.startDate, endDate: body.endDate ?? null,
      billable: body.billable, billingRate: body.billingRate ?? null, updatedBy: actor.name,
    };
    await ProjectAssignment.updateOne({ _id: existing._id }, { $set: set }, { session });
    return { label, set };
  });
  const changes = {};
  for (const key of ['role', 'allocationPercent', 'startDate', 'endDate', 'billable', 'billingRate']) {
    if ((before[key] ?? null) !== (result.set[key] ?? null)) changes[key] = { from: before[key] ?? null, to: result.set[key] ?? null };
  }
  const allocation = await recomputeAllocation({ employeeIds: [existing.employee] });
  return { project, label: result.label, changes, allocation, assignment: await ProjectAssignment.findById(existing._id).lean() };
}

export async function removeAssignment(user, projectId, assignmentId) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  const existing = await loadAssignment(project, assignmentId);
  const dates = await loggedDates(project._id, existing.employee);
  const inRange = dates.filter((d) => d >= existing.startDate && (!existing.endDate || d <= existing.endDate));
  if (inRange.length) {
    throw ApiError.conflict(`Hours are logged against this assignment (${inRange.length} day(s)); it cannot be removed. End it instead by setting its end date.`);
  }
  const employee = await Employee.findById(existing.employee).select('firstName lastName employeeCode').lean();
  await ProjectAssignment.deleteOne({ _id: existing._id });
  const allocation = await recomputeAllocation({ employeeIds: [existing.employee] });
  return { project, label: `${nameOf(employee)} (${employee?.employeeCode ?? ''})`, allocation, removed: existing.toObject() };
}

/* ------------------------------------------------------------- milestones */

function assertFixedPrice(project) {
  if (project.billingModel !== 'FixedPrice') throw ApiError.unprocessable('Milestones apply to fixed-price projects only.');
  if (['Completed', 'Cancelled'].includes(project.status)) throw ApiError.conflict(`${project.code} is ${project.status}; its milestones can no longer change.`);
}

function assertMilestoneTotals(project, candidate, excludeId = null) {
  const list = [...project.milestones.filter((m) => m.id !== excludeId), candidate];
  const pct = list.reduce((s, m) => s + (m.percentage ?? 0), 0);
  if (pct > 100 + 1e-9) throw ApiError.unprocessable(`Milestone percentages would total ${round2(pct)}%, over 100% of the contract value.`);
  if (!project.contractValue) throw ApiError.unprocessable('Set the contract value before adding milestones.');
  const total = list.reduce((s, m) => s + (resolvedMilestoneAmount(m, project.contractValue) ?? 0), 0);
  if (total > project.contractValue + 0.001) {
    throw ApiError.unprocessable(`Milestones would total ${round2(total)} ${project.currency}, over the contract value of ${project.contractValue} ${project.currency}.`);
  }
}

function findMilestone(project, milestoneId) {
  const m = project.milestones.find((x) => x.id === milestoneId);
  if (!m) throw ApiError.notFound('That milestone could not be found on this project.');
  return m;
}

export async function addMilestone(user, projectId, body, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  assertFixedPrice(project);
  if (body.dueDate < project.startDate) throw ApiError.unprocessable(`The due date cannot fall before the project starts (${dd(project.startDate)}).`);
  const milestone = {
    id: crypto.randomUUID(), name: body.name, description: body.description, dueDate: body.dueDate,
    amount: body.amount, percentage: body.percentage, status: 'Pending',
  };
  assertMilestoneTotals(project, milestone);
  project.milestones.push(milestone);
  trail(project, actor, 'milestone_add', { note: body.name });
  await saveProject(project);
  return { project, milestone };
}

export async function updateMilestone(user, projectId, milestoneId, body, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  assertFixedPrice(project);
  const m = findMilestone(project, milestoneId);
  if (['Completed', 'Invoiced'].includes(m.status)) throw ApiError.conflict(`"${m.name}" is ${m.status}; its terms can no longer change.`);
  if (body.dueDate < project.startDate) throw ApiError.unprocessable(`The due date cannot fall before the project starts (${dd(project.startDate)}).`);
  assertMilestoneTotals(project, { ...body }, milestoneId);
  const before = { name: m.name, dueDate: m.dueDate, amount: m.amount, percentage: m.percentage };
  Object.assign(m, { name: body.name, description: body.description, dueDate: body.dueDate, amount: body.amount, percentage: body.percentage });
  trail(project, actor, 'milestone_update', { note: body.name });
  await saveProject(project);
  return { project, milestone: m, before };
}

const MILESTONE_TRANSITIONS = {
  Pending: ['InProgress', 'Completed'],
  InProgress: ['Pending', 'Completed'],
  Completed: ['InProgress'],
  Invoiced: [],
};

export async function setMilestoneStatus(user, projectId, milestoneId, { status, completedOn }, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  assertFixedPrice(project);
  const m = findMilestone(project, milestoneId);
  if (status === 'Invoiced') throw ApiError.unprocessable('A milestone is marked Invoiced by invoicing, not by hand.');
  if (m.invoiceRef) throw ApiError.conflict(`"${m.name}" is on a draft invoice; cancel the draft or remove the milestone from it first.`);
  const from = m.status;
  if (!(MILESTONE_TRANSITIONS[from] ?? []).includes(status)) {
    throw ApiError.unprocessable(`"${m.name}" cannot move from ${from} to ${status}.`);
  }
  if (status === 'Completed') {
    if (!completedOn) throw ApiError.unprocessable('Record the date the milestone was completed.', [{ field: 'completedOn', message: 'Completion date is required.' }]);
    if (completedOn > todayKey()) throw ApiError.unprocessable('The completion date cannot be in the future.');
    if (completedOn < project.startDate) throw ApiError.unprocessable(`The completion date cannot fall before the project starts (${dd(project.startDate)}).`);
    Object.assign(m, { status, completedOn, completedBy: actor.name, completedById: actor.id });
  } else {
    Object.assign(m, { status, completedOn: null, completedBy: null, completedById: null });
  }
  trail(project, actor, 'milestone_status', { from, to: status, note: m.name });
  await saveProject(project);
  return { project, milestone: m, from };
}

export async function removeMilestone(user, projectId, milestoneId, actor) {
  const access = await projectAccess(user);
  const project = await loadProject(projectId);
  assertCanManage(access, project);
  assertFixedPrice(project);
  const m = findMilestone(project, milestoneId);
  if (['Completed', 'Invoiced'].includes(m.status)) throw ApiError.conflict(`"${m.name}" is ${m.status} and cannot be removed.`);
  project.milestones = project.milestones.filter((x) => x.id !== milestoneId);
  trail(project, actor, 'milestone_remove', { note: m.name });
  await saveProject(project);
  return { project, milestone: m };
}

/* ------------------------------------------------------------------ hours */

export async function hours(user, projectId) {
  const access = await projectAccess(user);
  const project = await loadPopulated(projectId);
  await assertCanSee(access, project);
  const money = access.viewAll || managesProject(access, project);
  const sheets = await Timesheet.find({ projects: project._id }).populate('employee', 'firstName lastName employeeCode designation').lean();
  const assignments = await ProjectAssignment.find({ project: project._id }).lean();
  const people = new Map();
  const weeks = new Map();
  const totals = { logged: 0, submitted: 0, approved: 0, invoiced: 0, draft: 0, rejected: 0 };
  for (const s of sheets) {
    for (const l of s.lines) {
      if (String(l.project) !== String(project._id)) continue;
      const key = String(s.employee?._id ?? s.employee);
      const person = people.get(key) ?? {
        employeeId: key, employeeName: nameOf(s.employee), employeeCode: s.employee?.employeeCode ?? '',
        designation: s.employee?.designation ?? '', logged: 0, submitted: 0, approved: 0, invoiced: 0, weeks: [],
      };
      const h = l.totalHours;
      if (l.status !== 'Rejected') { person.logged += h; totals.logged += h; }
      if (l.status === 'Submitted') { person.submitted += h; totals.submitted += h; }
      if (l.status === 'Approved') { person.approved += h; totals.approved += h; }
      if (l.status === 'Draft') totals.draft += h;
      if (l.status === 'Rejected') totals.rejected += h;
      person.invoiced += l.invoicedHours ?? 0;
      totals.invoiced += l.invoicedHours ?? 0;
      person.weeks.push({ weekStart: s.weekStart, status: l.status, hours: h });
      people.set(key, person);
      const w = weeks.get(s.weekStart) ?? { weekStart: s.weekStart, weekEnd: s.weekEnd, logged: 0, approved: 0 };
      if (l.status !== 'Rejected') w.logged += h;
      if (l.status === 'Approved') w.approved += h;
      weeks.set(s.weekStart, w);
    }
  }
  const issues = [];
  const rows = [...people.values()].map((p) => {
    const row = { ...p, logged: round2(p.logged), submitted: round2(p.submitted), approved: round2(p.approved), invoiced: round2(p.invoiced) };
    row.weeks.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    if (money && project.billingModel === 'TimeAndMaterials' && p.approved > 0) {
      const mine = assignments.filter((a) => String(a.employee) === p.employeeId && a.billable);
      const missing = mine.filter((a) => effectiveRate(a, project, p.designation).rate === null);
      if (missing.length) issues.push(`${p.employeeName} has ${row.approved} approved hour(s) but no billing rate; invoicing will refuse until one is set.`);
    }
    return row;
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  const roundTotals = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, round2(v)]));
  return {
    projectId: String(project._id),
    plannedHours: project.plannedHours ?? null,
    totals: roundTotals,
    // Against planned hours only when they are set; never against an invented budget.
    burnPercent: project.plannedHours ? round2((roundTotals.approved / project.plannedHours) * 100) : null,
    people: rows,
    weeks: [...weeks.values()].map((w) => ({ ...w, logged: round2(w.logged), approved: round2(w.approved) })).sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    issues,
  };
}

export async function activity(user, projectId) {
  const access = await projectAccess(user);
  const project = await loadPopulated(projectId);
  await assertCanSee(access, project);
  if (!(access.viewAll || managesProject(access, project))) {
    throw ApiError.forbidden('The activity log of a project is visible to its manager and to those who can see every project.');
  }
  const rows = await AuditLog.find({ entityType: 'Project', entityId: String(project._id) }).sort({ createdAt: -1 }).limit(200).lean();
  return rows.map((r) => ({
    id: String(r._id), action: r.action, description: r.description, actorName: r.actorName, actorRole: r.actorRole,
    severity: r.severity, createdAt: r.createdAt, changes: r.changes ?? null,
  }));
}

/* ------------------------------------------------- per-employee and summary */

export async function forEmployee(user, employeeId) {
  const access = await projectAccess(user);
  const self = access.employeeId === String(employeeId);
  let allowed = self || access.viewAll || access.viewFull;
  if (!allowed && access.departmentId) {
    const target = await Employee.findById(employeeId).select('department').lean();
    allowed = Boolean(target && String(target.department) === access.departmentId);
  }
  if (!allowed && (access.manage || access.approve) && access.employeeId) {
    const managed = await Project.find({ projectManager: access.employeeId }).select('_id').lean();
    allowed = Boolean(managed.length && await ProjectAssignment.exists({ employee: employeeId, project: { $in: managed.map((p) => p._id) } }));
  }
  if (!allowed) throw ApiError.forbidden('You may not view this employee\'s project assignments.');
  const today = todayKey();
  const rows = await ProjectAssignment.find({ employee: employeeId })
    .populate({ path: 'project', select: 'code name status endDate client', populate: { path: 'client', select: 'name' } })
    .sort({ startDate: -1 }).lean();
  return rows
    .map((a) => ({
      id: String(a._id), projectId: String(a.project?._id ?? a.project), projectCode: a.project?.code ?? '',
      projectName: a.project?.name ?? '', projectStatus: a.project?.status ?? null, clientName: a.project?.client?.name ?? '',
      role: a.role, allocationPercent: a.allocationPercent, startDate: a.startDate, endDate: a.endDate ?? null,
      effectiveEndDate: a.endDate ?? a.project?.endDate ?? null, billable: a.billable,
      state: a.project ? assignmentState(a, a.project, today) : 'Ended',
    }))
    .filter((a) => a.state !== 'Ended');
}

export async function summary(user) {
  const access = await projectAccess(user);
  const out = { managedActive: null, pendingApprovals: null, activeAssignments: null };
  if (access.employeeId) {
    const today = todayKey();
    const mine = await ProjectAssignment.find({ employee: access.employeeId }).populate('project', 'status endDate').lean();
    out.activeAssignments = mine.filter((a) => a.project?.status === 'Active' && assignmentState(a, a.project, today) === 'Active').length;
  }
  if ((access.manage || access.approve) && access.employeeId) {
    const managed = await Project.find({ projectManager: access.employeeId }).select('_id status').lean();
    out.managedActive = managed.filter((p) => p.status === 'Active').length;
    const ids = managed.map((p) => String(p._id));
    let pending = 0;
    if (ids.length) {
      const sheets = await Timesheet.find({ lineStatuses: 'Submitted', $or: ids.map((id) => ({ projects: id })) }).select('employee lines').lean();
      for (const s of sheets) {
        if (String(s.employee) === access.employeeId) continue;
        pending += s.lines.filter((l) => l.status === 'Submitted' && ids.includes(String(l.project))).length;
      }
    }
    out.pendingApprovals = pending;
  }
  return out;
}

export default {
  list, getById, create, update, changeStatus, listAssignments, addAssignment, updateAssignment, removeAssignment,
  addMilestone, updateMilestone, setMilestoneStatus, removeMilestone, hours, activity, forEmployee, summary,
  eligibleManagers, effectiveRate, resolvedMilestoneAmount, activationProblems,
};
