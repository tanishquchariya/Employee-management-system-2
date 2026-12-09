import crypto from 'crypto';
import { FnfSettlement } from '../../models/fnf.model.js';
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { SalaryStructure, PayrollRecord, BonusDeduction } from '../../models/payroll.model.js';
import { LeaveRequest, LeaveOpeningBalance } from '../../models/leave.model.js';
import { PayrollRun } from '../../models/payrollRun.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta } from '../../utils/pagination.js';
import { todayKey } from '../../utils/dates.js';
import { amountInWords } from '../../utils/amountInWords.js';
import { getSettings } from '../settings/settings.service.js';
import { DEFAULT_SETTINGS } from '../settings/settings.defaults.js';
import { collectInputs } from '../payroll/payroll.service.js';
import * as engine from '../../engines/fnf.engine.js';
import { FNF_BLOCKS, FNF_BLOCK_LABELS } from '../../config/fnf.india.js';

const EMPLOYEE_FIELDS = 'firstName lastName employeeCode designation department joinDate exitDate status separationReason resignationDate noticePeriodDays';
const CLOSED = ['Paid', 'Cancelled'];

/** Settings with F&F rules filled from defaults for documents written before the section existed. */
async function fnfSettings() {
  const settings = await getSettings();
  return { ...settings, fnfRules: { ...DEFAULT_SETTINGS.fnfRules, ...(settings.fnfRules ?? {}) } };
}

function present(doc, today = todayKey()) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const employee = record.employee;
  const totals = record.computation?.totals ?? null;
  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    employeeId: employee ? String(employee._id ?? employee) : null,
    employeeName: employee?.firstName ? `${employee.firstName} ${employee.lastName}` : '',
    employeeCode: employee?.employeeCode ?? '',
    designation: employee?.designation ?? '',
    departmentName: employee?.department?.name ?? '',
    joinDate: employee?.joinDate ?? null,
    overdue: engine.isOverdue(record, today),
    amountInWords: totals ? amountInWords(totals.direction === 'RECOVERABLE' ? totals.netRecoverable : totals.netPayable) : '',
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  return shaped;
}

async function loadDoc(id) {
  const doc = await FnfSettlement.findById(id);
  if (!doc) throw ApiError.notFound('That Full & Final settlement could not be found.');
  return doc;
}

async function presentById(id) {
  const doc = await FnfSettlement.findById(id)
    .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
    .lean();
  if (!doc) throw ApiError.notFound('That Full & Final settlement could not be found.');
  return present(doc);
}

/** Why an employee cannot have an F&F created now, or null when they can. */
export async function creationProblem(employee, today = todayKey()) {
  if (!employee.exitDate) return `${employee.employeeCode} has no last working day recorded.`;
  if (employee.status === SEPARATED) return null;
  if (employee.exitDate < today) return null;
  const closed = await PayrollRun.exists({ cycleKey: employee.exitDate.slice(0, 7), operation: 'process', status: 'completed' });
  if (closed) return null;
  return `${employee.employeeCode} is ${employee.status} with last working day ${employee.exitDate}, which has not passed. `
    + 'Mark the employee Separated, or wait until the last working day.';
}

/** Recomputes the statement from current data and settings onto `doc` (not saved). */
async function computeOnto(doc) {
  const employee = await Employee.findById(doc.employee).lean();
  if (!employee) throw ApiError.notFound('The employee for this settlement no longer exists.');
  if (!employee.exitDate) throw ApiError.unprocessable(`${employee.employeeCode} no longer has a last working day recorded.`);
  const settings = await fnfSettings();
  const cycleKey = employee.exitDate.slice(0, 7);
  const [structure, exitPayslip, leaveRequests, openingBalances, adjustments, pendingAdjustments] = await Promise.all([
    SalaryStructure.findOne({ employee: employee._id }).lean(),
    PayrollRecord.findOne({ employee: employee._id, cycleKey }).select('grossSalary netSalary status').lean(),
    LeaveRequest.find({ employee: employee._id }).lean(),
    LeaveOpeningBalance.find({ employee: employee._id }).lean(),
    BonusDeduction.find({ employee: employee._id, status: 'Approved' }).lean(),
    BonusDeduction.countDocuments({ employee: employee._id, status: 'Pending' }),
  ]);
  const salaryInputs = !exitPayslip && structure ? await collectInputs(employee, cycleKey) : null;

  doc.computation = engine.computeSettlement({
    employee, structure, settings, salaryInputs, exitPayslip, leaveRequests, openingBalances, pendingAdjustments,
    adjustments: adjustments.map((a) => ({
      id: String(a._id), type: a.type, amount: a.amount, category: a.category, payrollCycle: a.payrollCycle, reason: a.reason,
    })),
    settlement: { manualLines: doc.manualLines, noticeWaiver: doc.noticeWaiver, gratuityForfeiture: doc.gratuityForfeiture },
  });
  doc.separationReason = employee.separationReason ?? null;
  doc.lastWorkingDay = employee.exitDate;
  doc.dueDate = engine.fnfDueDate(employee.exitDate, settings.fnfRules, settings.attendanceRules);
  return { employee, settings };
}

function trail(doc, actor, action, { from = null, to = null, note = '' } = {}) {
  doc.trail.push({ action, fromStatus: from, toStatus: to, note, by: actor.name, byId: actor.id, at: new Date() });
}

async function save(doc) {
  try {
    await doc.save();
  } catch (error) {
    if (error?.name === 'VersionError') {
      throw ApiError.conflict('This settlement was changed by someone else. Reload it and try again.');
    }
    throw error;
  }
  return presentById(doc._id);
}

function assertStatus(doc, allowed, what) {
  if (!allowed.includes(doc.status)) {
    throw ApiError.conflict(`${what} is only possible while the settlement is ${allowed.join(' or ')}; it is ${doc.status}.`);
  }
}

// ------------------------------------------------------------------ reads

export async function list(query = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const today = todayKey();
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.reason) filter.separationReason = query.reason;
  if (query.employeeId) filter.employee = query.employeeId;
  if (query.overdue === 'true' || query.overdue === true) {
    filter.dueDate = { $lt: today };
    // A paid or cancelled settlement is never overdue, so asking for one matches nothing.
    filter.status = query.status ? (CLOSED.includes(query.status) ? { $in: [] } : query.status) : { $nin: CLOSED };
  }
  const [docs, totalItems] = await Promise.all([
    FnfSettlement.find(filter)
      .populate({ path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    FnfSettlement.countDocuments(filter),
  ]);
  // Rows carry totals only; the statement and trail are on the detail read.
  const rows = docs.map((d) => {
    const row = present(d, today);
    if (row.computation) row.computation = { totals: row.computation.totals, computedAt: row.computation.computedAt };
    delete row.trail;
    return row;
  });
  return { data: rows, meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export const getById = presentById;

/** Counts for the list header and the dashboard. */
export async function summary() {
  const today = todayKey();
  const rows = await FnfSettlement.find({ isActive: true }).select('status dueDate').lean();
  const byStatus = Object.fromEntries(['Draft', 'Submitted', 'Approved', 'Paid', 'OnHold'].map((s) => [s, 0]));
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  return {
    byStatus,
    open: rows.filter((r) => !CLOSED.includes(r.status)).length,
    overdue: rows.filter((r) => engine.isOverdue(r, today)).length,
    awaitingApproval: byStatus.Submitted,
  };
}

/** Leavers with no active settlement who can have one created now. */
export async function eligible() {
  const today = todayKey();
  const active = new Set((await FnfSettlement.find({ isActive: true }).select('employee').lean()).map((r) => String(r.employee)));
  const candidates = await Employee.find({ exitDate: { $nin: [null, ''] } })
    .select(EMPLOYEE_FIELDS).populate('department', 'name').lean();
  const out = [];
  for (const e of candidates) {
    if (active.has(String(e._id))) continue;
    if (await creationProblem(e, today)) continue;
    out.push({
      employeeId: String(e._id), employeeCode: e.employeeCode, employeeName: `${e.firstName} ${e.lastName}`,
      departmentName: e.department?.name ?? '', status: e.status, separationReason: e.separationReason ?? null, exitDate: e.exitDate,
    });
  }
  return out.sort((a, b) => b.exitDate.localeCompare(a.exitDate));
}

/** What finance and administrators still have to set before any F&F can be finalised. */
export async function configStatus() {
  const settings = await fnfSettings();
  return {
    problems: engine.finaliseGateProblems(settings.fnfRules),
    settings: settings.fnfRules,
    blocks: Object.fromEntries(Object.entries(FNF_BLOCKS).map(([name, block]) => [name, { label: FNF_BLOCK_LABELS[name], ...block }])),
  };
}

// ------------------------------------------------------------------ writes

export async function create({ employeeId }, actor) {
  const employee = await Employee.findById(employeeId).lean();
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  const problem = await creationProblem(employee);
  if (problem) throw ApiError.unprocessable(`A Full & Final settlement cannot be created: ${problem}`, [{ field: 'employeeId', message: problem }]);
  const existing = await FnfSettlement.findOne({ employee: employee._id, isActive: true }).lean();
  if (existing) {
    throw ApiError.conflict(`${employee.employeeCode} already has a Full & Final settlement (${existing.status}). Cancel it before creating another.`);
  }

  const absconded = employee.separationReason === 'Absconded';
  const doc = new FnfSettlement({
    employee: employee._id,
    status: absconded ? 'OnHold' : 'Draft',
    isActive: true,
    lastWorkingDay: employee.exitDate,
    preparedBy: actor.name,
    preparedById: actor.id,
    hold: absconded ? { reason: 'Absconded: the whole settlement is on hold until HR releases it.', placedAt: new Date() } : null,
  });
  await computeOnto(doc);
  trail(doc, actor, 'Created', { to: doc.status, note: absconded ? 'Created on hold (absconded).' : '' });
  try {
    await doc.save();
  } catch (error) {
    if (error?.code === 11000) throw ApiError.conflict(`${employee.employeeCode} already has a Full & Final settlement.`);
    throw error;
  }
  return presentById(doc._id);
}

export async function recompute(id, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Recomputing');
  await computeOnto(doc);
  trail(doc, actor, 'Recomputed', { from: 'Draft', to: 'Draft' });
  return save(doc);
}

export async function addLine(id, { kind, type, amount, description, reference = '' }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Adding a line');
  const line = { id: crypto.randomUUID(), kind, type, amount, description, reference, by: actor.name, byId: actor.id, at: new Date() };
  doc.manualLines.push(line);
  await computeOnto(doc);
  trail(doc, actor, 'LineAdded', { from: 'Draft', to: 'Draft', note: `${kind} ${type} ${amount}: ${description}` });
  return { settlement: await save(doc), line };
}

export async function removeLine(id, lineId, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Removing a line');
  const line = doc.manualLines.find((l) => l.id === lineId);
  if (!line) throw ApiError.notFound('That line is not on this settlement.');
  doc.manualLines = doc.manualLines.filter((l) => l.id !== lineId);
  await computeOnto(doc);
  trail(doc, actor, 'LineRemoved', { from: 'Draft', to: 'Draft', note: `${line.kind} ${line.type} ${line.amount}: ${line.description}` });
  return { settlement: await save(doc), line: line.toObject ? line.toObject() : line };
}

export async function waiveNotice(id, { reason }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Waiving notice recovery');
  if (doc.noticeWaiver) throw ApiError.conflict('Notice recovery is already waived on this settlement.');
  if (!doc.separationReason || doc.separationReason === 'Retired') {
    throw ApiError.unprocessable('Notice recovery does not apply to this settlement, so there is nothing to waive.');
  }
  doc.noticeWaiver = { by: actor.name, byId: actor.id, at: new Date(), reason };
  await computeOnto(doc);
  trail(doc, actor, 'NoticeRecoveryWaived', { from: 'Draft', to: 'Draft', note: reason });
  return save(doc);
}

export async function forfeitGratuity(id, { reason }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Forfeiting gratuity');
  if (doc.separationReason !== 'Terminated') {
    throw ApiError.unprocessable('Gratuity can be forfeited only when the separation reason is Terminated.');
  }
  if (doc.gratuityForfeiture) throw ApiError.conflict('Gratuity is already forfeited on this settlement.');
  doc.gratuityForfeiture = { by: actor.name, byId: actor.id, at: new Date(), reason };
  await computeOnto(doc);
  trail(doc, actor, 'GratuityForfeited', { from: 'Draft', to: 'Draft', note: reason });
  return save(doc);
}

const describeDecision = (d) => `${d.by} on ${new Date(d.at).toISOString().slice(0, 10)}: ${d.reason}`;

/*
 * Revoking a waiver or forfeiture (Draft only). The decision is cleared so the
 * line recomputes; the original stays on the trail and in the audit log.
 */
async function revokeDecision(id, { reason }, actor, { field, what, action }) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], `Revoking the ${what}`);
  const original = doc[field]?.toObject?.() ?? doc[field];
  if (!original) throw ApiError.conflict(`There is no ${what} on this settlement to revoke.`);
  doc[field] = null;
  await computeOnto(doc);
  trail(doc, actor, action, { from: 'Draft', to: 'Draft', note: `${reason} (revoked ${what} by ${describeDecision(original)})` });
  return { settlement: await save(doc), revoked: original };
}

export function revokeNoticeWaiver(id, body, actor) {
  return revokeDecision(id, body, actor, { field: 'noticeWaiver', what: 'notice recovery waiver', action: 'NoticeWaiverRevoked' });
}

export function revokeGratuityForfeiture(id, body, actor) {
  return revokeDecision(id, body, actor, { field: 'gratuityForfeiture', what: 'gratuity forfeiture', action: 'GratuityForfeitureRevoked' });
}

export async function releaseHold(id, { reason }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['OnHold'], 'Releasing the hold');
  doc.hold = { ...(doc.hold?.toObject?.() ?? doc.hold ?? {}), releasedBy: actor.name, releasedById: actor.id, releasedAt: new Date(), releaseReason: reason };
  doc.status = 'Draft';
  await computeOnto(doc);
  trail(doc, actor, 'HoldReleased', { from: 'OnHold', to: 'Draft', note: reason });
  return save(doc);
}

/** Every reason the settlement cannot be finalised: config/settings gates plus blocked lines. */
function finaliseProblems(doc, settings) {
  const problems = engine.finaliseGateProblems(settings.fnfRules);
  for (const l of doc.computation?.lines ?? []) {
    for (const r of l.blockedReasons ?? []) problems.push({ field: `${l.key}:${r.field}`, message: `${l.label}: ${r.message}` });
  }
  if (!doc.dueDate) problems.push({ field: 'dueDate', message: 'The due date cannot be set: the due-date rule is not configured.' });
  const seen = new Set();
  return problems.filter((p) => (seen.has(p.message) ? false : seen.add(p.message)));
}

function refuseFinalise(problems, verb) {
  throw new ApiError(422, `This settlement cannot be ${verb}: ${problems.length} item(s) are missing or unconfirmed.`, {
    code: 'FNF_NOT_FINALISABLE',
    errors: problems,
  });
}

export async function submit(id, { note = '' }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft'], 'Submitting');
  const { settings } = await computeOnto(doc);
  const problems = finaliseProblems(doc, settings);
  if (problems.length) {
    await save(doc);
    refuseFinalise(problems, 'submitted');
  }
  doc.status = 'Submitted';
  doc.submittedBy = actor.name;
  doc.submittedById = actor.id;
  doc.submittedAt = new Date();
  trail(doc, actor, 'Submitted', { from: 'Draft', to: 'Submitted', note });
  return save(doc);
}

function assertDifferentPerson(doc, actor, verb) {
  if (actor.id === doc.preparedById || actor.id === doc.submittedById) {
    throw ApiError.forbidden(`You prepared or submitted this settlement, so a different person must ${verb} it.`);
  }
}

export async function approve(id, { note = '' }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Submitted'], 'Approving');
  assertDifferentPerson(doc, actor, 'approve');
  const settings = await fnfSettings();
  const problems = finaliseProblems(doc, settings);
  if (problems.length) refuseFinalise(problems, 'approved');
  doc.status = 'Approved';
  doc.approvedBy = actor.name;
  doc.approvedById = actor.id;
  doc.approvedAt = new Date();
  trail(doc, actor, 'Approved', { from: 'Submitted', to: 'Approved', note });
  return save(doc);
}

export async function returnToDraft(id, { reason }, actor, { canApprove }) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Submitted', 'Approved'], 'Returning to draft');
  if (doc.status === 'Approved' && !canApprove) {
    throw ApiError.forbidden('Only finance (fnf.approve) can return an approved settlement to draft.');
  }
  const from = doc.status;
  doc.status = 'Draft';
  doc.submittedBy = null; doc.submittedById = null; doc.submittedAt = null;
  doc.approvedBy = null; doc.approvedById = null; doc.approvedAt = null;
  await computeOnto(doc);
  trail(doc, actor, 'ReturnedToDraft', { from, to: 'Draft', note: reason });
  return save(doc);
}

export async function markPaid(id, { paymentDate, paymentReference, note = '' }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Approved'], 'Marking paid');
  assertDifferentPerson(doc, actor, 'mark paid');
  // A payment is recorded once it has happened; a future date would show money as paid that has not gone out.
  if (paymentDate > todayKey()) {
    throw ApiError.unprocessable('The payment date cannot be in the future. Record the payment once it has been made.', [
      { field: 'paymentDate', message: `Choose ${todayKey()} or an earlier date.` },
    ]);
  }
  doc.status = 'Paid';
  doc.paymentDate = paymentDate;
  doc.paymentReference = paymentReference;
  doc.paidBy = actor.name;
  doc.paidById = actor.id;
  trail(doc, actor, 'Paid', { from: 'Approved', to: 'Paid', note: `${paymentDate} ref ${paymentReference}${note ? ` — ${note}` : ''}` });
  const result = await save(doc);
  // The adjustments this statement settled are now applied; the monthly run will not see them again.
  const adjustmentIds = (doc.computation?.lines ?? []).filter((l) => l.category === 'adjustment').map((l) => l.key.split('.')[1]);
  if (adjustmentIds.length) {
    await BonusDeduction.updateMany({ _id: { $in: adjustmentIds }, status: 'Approved' }, { $set: { status: 'Applied' } });
  }
  return result;
}

export async function cancel(id, { reason }, actor) {
  const doc = await loadDoc(id);
  assertStatus(doc, ['Draft', 'Submitted', 'OnHold'], 'Cancelling');
  const from = doc.status;
  doc.status = 'Cancelled';
  doc.isActive = false;
  doc.cancelReason = reason;
  trail(doc, actor, 'Cancelled', { from, to: 'Cancelled', note: reason });
  return save(doc);
}

export default {
  list, getById, summary, eligible, configStatus, create, recompute, addLine, removeLine,
  waiveNotice, forfeitGratuity, revokeNoticeWaiver, revokeGratuityForfeiture, releaseHold, submit, approve, returnToDraft, markPaid, cancel, creationProblem,
};
