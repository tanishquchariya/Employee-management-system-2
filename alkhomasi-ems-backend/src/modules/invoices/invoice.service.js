import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  Invoice, UNISSUED_STATUSES, OPEN_RECEIVABLE_STATUSES, ISSUED_STATUSES,
} from '../../models/invoice.model.js';
import { CreditNote } from '../../models/creditNote.model.js';
import { Project } from '../../models/project.model.js';
import { Client } from '../../models/client.model.js';
import { Counter } from '../../models/counter.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta, escapeRegex } from '../../utils/pagination.js';
import { todayKey, shiftDateKey, daysBetweenInclusive, monthLabel } from '../../utils/dates.js';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency.js';
import { amountInWordsIn } from '../../utils/amountInWords.js';
import {
  computeInvoice, lineAmount, taxRegimeFor, toInr, financialYearOf, formatDocumentNumber, MAX_DOCUMENT_NUMBER_LENGTH,
  ageingBucket, AGE_BUCKETS,
} from '../../engines/invoice.engine.js';
import { SAC_DESCRIPTIONS } from '../../config/gst.india.js';
import { resolvedMilestoneAmount } from '../projects/project.service.js';
import {
  invoiceAccess, visibleProjectIds, assertCanSee, canDraftFor, assertCanDraftFor, assertNotSelf,
} from './invoice.access.js';
import {
  effectiveGstConfig, rateLookup, invoicingSettings, supplierParty, issueProblems, stateName,
} from './invoice.config.js';
import * as sources from './invoice.sources.js';
import { initialEInvoiceStatus } from '../../services/eInvoice.service.js';
import { flagsFor as reminderFlagsFor } from './reminder.service.js';

export const INVOICE_NOT_ISSUABLE = 'INVOICE_NOT_ISSUABLE';
const round2 = (n) => Math.round(Number((n * 100).toPrecision(15))) / 100;
const fmtDate = (d) => (d ? d.split('-').reverse().join('/') : '');
const opts = (session) => (session ? { session } : {});

/* ------------------------------------------------------------ helpers */

/** Runs `fn(session)` in a transaction; retried by the driver on transient conflicts. */
export async function inTransaction(fn) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => { result = await fn(session); });
  } finally {
    await session.endSession();
  }
  return result;
}

async function save(doc, what = 'invoice') {
  try {
    await doc.save();
  } catch (error) {
    if (error?.name === 'VersionError') throw ApiError.conflict(`This ${what} was changed by someone else. Reload it and try again.`);
    throw error;
  }
}

function trail(doc, actor, action, { from = null, to = null, note = '' } = {}) {
  doc.trail.push({ action, fromStatus: from, toStatus: to, note, by: actor.name, byId: actor.id, at: new Date() });
}

const stamp = (actor) => ({ by: actor.name, byId: actor.id, at: new Date() });

function recipientParty(client) {
  return {
    name: client.name,
    legalName: client.legalName,
    gstin: client.gstin ?? null,
    pan: client.pan ?? null,
    address: { ...(client.billingAddress ?? {}), country: client.country },
    contactName: client.contactName,
    contactEmail: client.contactEmail,
    type: client.type,
  };
}

/** Domestic place of supply: the GSTIN's state code, else the billing state's. */
export function placeOfSupplyFor(client) {
  if (client.type === 'Export') return { stateCode: null, stateName: null, country: client.country };
  const code = client.gstin ? String(client.gstin).slice(0, 2) : (client.billingAddress?.stateCode ?? null);
  return { stateCode: code, stateName: code ? stateName(code) : null, country: 'IN' };
}

const supplyTypeOf = (client) => (client.type === 'Export' ? 'Export' : client.gstin ? 'B2B' : 'B2C');

function basisText(line, currency) {
  if (line.kind === 'Hours') return `${Number(line.quantity.toFixed(2))} h × ${formatInvoiceAmount(line.rate, currency)}`;
  if (line.kind === 'Manual') return `${Number(line.quantity.toFixed(2))} ${line.unit} × ${formatInvoiceAmount(line.rate, currency)}`;
  return line.basis || `${line.quantity} ${line.unit} × ${formatInvoiceAmount(line.rate, currency)}`;
}

/** Refreshes parties, place of supply and tax on an unissued invoice. Line rates are never touched. */
async function recalculate(doc, { client, gst, organization }) {
  doc.recipient = recipientParty(client);
  doc.paymentTermsDays = client.paymentTermsDays;
  doc.supplier = supplierParty(organization);
  doc.placeOfSupply = placeOfSupplyFor(client);
  doc.supplyType = supplyTypeOf(client);
  doc.kind = client.type === 'Export' ? 'ExportInvoice' : 'TaxInvoice';
  doc.taxRegime = taxRegimeFor({
    clientType: client.type, supplierStateCode: doc.supplier.address.stateCode, placeOfSupplyStateCode: doc.placeOfSupply.stateCode,
  });
  for (const l of doc.lines) {
    l.amount = lineAmount(l.quantity, l.rate, doc.currency);
    l.basis = basisText(l, doc.currency);
  }
  const plain = doc.lines.map((l) => ({ id: l.id, amount: l.amount, sacCode: l.sacCode }));
  const result = computeInvoice({ lines: plain, regime: doc.taxRegime, rateFor: rateLookup(gst), currency: doc.currency });
  result.lines.forEach((r, i) => Object.assign(doc.lines[i], {
    taxRate: r.taxRate, cgst: r.cgst, sgst: r.sgst, igst: r.igst, taxBlocked: r.taxBlocked,
  }));
  doc.taxComplete = result.taxComplete;
  doc.totals = { ...result.totals, totalInr: doc.kind === 'ExportInvoice' ? toInr(result.totals.total, doc.exchangeRate?.rate) : result.totals.total };
}

async function context() {
  const [gst, { invoicing, organization }] = await Promise.all([effectiveGstConfig(), invoicingSettings()]);
  return { gst, invoicing, organization };
}

/* ------------------------------------------------------------ presenter */

function isOverdue(record, today = todayKey()) {
  return OPEN_RECEIVABLE_STATUSES.includes(record.status) && Boolean(record.dueDate) && record.dueDate < today;
}

export function presentInvoice(doc, access, { ctx = null, creditNotes = null, today = todayKey(), reminderFlags = null } = {}) {
  const r = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const unissued = UNISSUED_STATUSES.includes(r.status);
  const drafterIsMe = r.drafted?.byId === access.userId;
  const draftScope = access.draft && (access.viewAll || access.viewOwn);
  const overdue = isOverdue(r, today);
  const out = {
    ...r,
    id: String(r._id ?? r.id),
    project: undefined,
    client: undefined,
    projectId: String(r.project?._id ?? r.project),
    clientId: String(r.client?._id ?? r.client),
    projectManagerId: String(r.projectManager),
    overdue,
    daysOverdue: overdue ? daysBetweenInclusive(r.dueDate, today) - 1 : 0,
    amountInWords: r.totals?.total === null || r.totals?.total === undefined ? null : amountInWordsIn(r.totals.total, r.currency),
    balanceInWords: r.balanceDue === null || r.balanceDue === undefined ? null : amountInWordsIn(r.balanceDue, r.currency),
    can: {
      edit: r.status === 'Draft' && draftScope,
      submit: r.status === 'Draft' && draftScope,
      returnToDraft: ['PendingApproval', 'Approved'].includes(r.status) && (access.approve || (draftScope && drafterIsMe)),
      approve: r.status === 'PendingApproval' && access.approve && !drafterIsMe,
      issue: r.status === 'Approved' && access.approve && !drafterIsMe,
      cancel: unissued && (draftScope || access.approve),
      setExchangeRate: unissued && r.kind === 'ExportInvoice' && access.approve,
      recordPayment: OPEN_RECEIVABLE_STATUSES.includes(r.status) && access.recordPayment,
      recordTds: OPEN_RECEIVABLE_STATUSES.includes(r.status) && access.recordPayment && r.kind === 'TaxInvoice',
      creditNote: ISSUED_STATUSES.includes(r.status) && access.creditNotes,
      email: ISSUED_STATUSES.includes(r.status) && (access.approve || access.recordPayment),
      manageReminders: OPEN_RECEIVABLE_STATUSES.includes(r.status) && Boolean(access.manageReminders),
    },
  };
  if (reminderFlags) out.reminderFlags = reminderFlags(r);
  delete out._id;
  delete out.__v;
  if (ctx && unissued) {
    out.issueBlockers = issueProblems(r, { ...ctx, today });
  }
  if (creditNotes) out.creditNotes = creditNotes;
  return out;
}

async function loadDoc(id, session = null) {
  const doc = await Invoice.findById(id, null, opts(session));
  if (!doc) throw ApiError.notFound('That invoice could not be found.');
  return doc;
}

async function loadVisible(user, id) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  return { access, doc };
}

async function loadProjectAndClient(projectId, session = null) {
  const project = await Project.findById(projectId, null, opts(session));
  if (!project) throw ApiError.notFound('That project could not be found.');
  const client = await Client.findById(project.client, null, opts(session)).lean();
  if (!client) throw ApiError.unprocessable(`${project.code}'s client no longer exists.`);
  return { project, client };
}

/* ---------------------------------------------------------------- reads */

export async function list(user, query = {}) {
  const access = await invoiceAccess(user);
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = {};
  const visible = await visibleProjectIds(access);
  if (visible !== null) filter.project = { $in: visible };
  if (query.status) filter.status = query.status;
  if (query.clientId) filter.client = query.clientId;
  if (query.projectId) {
    if (visible !== null && !visible.includes(query.projectId)) throw ApiError.forbidden('You may only view invoices of the projects you manage.');
    filter.project = query.projectId;
  }
  if (query.fy) filter.financialYear = query.fy;
  const today = todayKey();
  if (query.overdue === 'true') {
    filter.status = { $in: OPEN_RECEIVABLE_STATUSES };
    filter.dueDate = { $lt: today };
  }
  const and = [filter];
  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), 'i');
    and.push({ $or: [{ number: re }, { projectCode: re }, { projectName: re }, { 'recipient.name': re }] });
  }
  const finalFilter = and.length > 1 ? { $and: and } : filter;
  // Totals read only the fields they sum; full documents are read for the page alone.
  const [all, pageRows] = await Promise.all([
    Invoice.find(finalFilter).select('currency status totals.total creditedTotal balanceDue exchangeRate.rate dueDate').lean(),
    Invoice.find(finalFilter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
  ]);
  const totals = summariseTotals(all, today);
  const reminderFlags = await reminderFlagsFor(pageRows);
  const rows = pageRows.map((d) => {
    const row = presentInvoice(d, access, { today, reminderFlags });
    delete row.trail; delete row.lines; delete row.payments; delete row.tds; delete row.emails;
    row.lineCount = d.lines.length;
    return row;
  });
  return { data: rows, meta: { ...buildPaginationMeta({ page, limit, totalItems: all.length }), totals } };
}

function summariseTotals(rows, today) {
  const byCurrency = {};
  let outstandingInr = 0;
  let outstandingInrComplete = true;
  let overdueCount = 0;
  for (const r of rows) {
    const c = (byCurrency[r.currency] ??= { currency: r.currency, count: 0, invoiced: 0, outstanding: 0 });
    c.count += 1;
    if (ISSUED_STATUSES.includes(r.status)) c.invoiced = round2(c.invoiced + (r.totals?.total ?? 0) - (r.creditedTotal ?? 0));
    if (OPEN_RECEIVABLE_STATUSES.includes(r.status)) {
      c.outstanding = round2(c.outstanding + (r.balanceDue ?? 0));
      const inr = r.currency === 'INR' ? r.balanceDue : toInr(r.balanceDue, r.exchangeRate?.rate);
      if (inr === null) outstandingInrComplete = false; else outstandingInr = round2(outstandingInr + inr);
      if (isOverdue(r, today)) overdueCount += 1;
    }
  }
  return { count: rows.length, byCurrency: Object.values(byCurrency), outstandingInr, outstandingInrComplete, overdueCount };
}

export async function getById(user, id) {
  const { access, doc } = await loadVisible(user, id);
  const notes = await CreditNote.find({ invoice: doc._id }).sort({ createdAt: 1 }).lean();
  const ctx = UNISSUED_STATUSES.includes(doc.status) ? await context() : null;
  return presentInvoice(doc, access, {
    ctx,
    reminderFlags: await reminderFlagsFor([doc]),
    creditNotes: notes.map((n) => ({
      id: String(n._id), number: n.number, status: n.status, type: n.type, reason: n.reason, total: n.totals.total, creditNoteDate: n.creditNoteDate,
    })),
  });
}

/** Unbilled hours, milestones and retainer months on a project. */
export async function unbilledFor(user, projectId) {
  const access = await invoiceAccess(user);
  const { project } = await loadProjectAndClient(projectId);
  const visible = await visibleProjectIds(access);
  if (visible !== null && !visible.includes(String(project._id)) && !canDraftFor(access, project)) {
    throw ApiError.forbidden('You may only see unbilled work on the projects you manage.');
  }
  return sources.unbilled(project);
}

/* ---------------------------------------------------------------- drafts */

function manualLine(input, currency) {
  const line = {
    id: crypto.randomUUID(), kind: 'Manual', description: input.description, sacCode: input.sacCode,
    quantity: input.quantity, unit: input.unit, rate: input.rate, rateSource: 'manual', manualReason: input.reason,
    amount: lineAmount(input.quantity, input.rate, currency), basis: '', credited: {},
  };
  line.basis = basisText(line, currency);
  return line;
}

/**
 * Builds a draft from one billing source (plus optional manual lines) and
 * claims what it bills, in one transaction: concurrent drafts from the same
 * hours or milestone cannot both succeed.
 */
export async function createDraft(user, body, actor) {
  const access = await invoiceAccess(user);
  const preview = await loadProjectAndClient(body.projectId);
  assertCanDraftFor(access, preview.project);
  const ctx = await context();
  const today = todayKey();

  const created = await inTransaction(async (session) => {
    const { project, client } = await loadProjectAndClient(body.projectId, session);
    if (project.status === 'Draft') throw ApiError.unprocessable(`${project.code} is still a draft project; activate it before invoicing.`);
    if (body.source !== 'Manual' && !project.sacCode) {
      throw ApiError.unprocessable(`${project.code} has no SAC code; set it on the project before invoicing.`, [{ field: 'sacCode', message: 'SAC code is required.' }]);
    }
    const allowed = { TimeAndMaterials: 'Hours', FixedPrice: 'Milestones', Retainer: 'Retainer' }[project.billingModel];
    if (body.source !== 'Manual' && body.source !== allowed) {
      throw ApiError.unprocessable(`${project.code} is billed ${project.billingModel}; draft it from ${allowed.toLowerCase()} (or manual lines).`);
    }

    const invoiceId = new mongoose.Types.ObjectId();
    const lines = [];
    const touchedSheets = [];
    let periodFrom = null;
    let periodTo = null;
    let retainerPeriod = null;

    if (body.source === 'Hours') {
      periodFrom = body.periodFrom;
      periodTo = body.periodTo;
      if (periodTo > today) throw ApiError.unprocessable('The billing period cannot end in the future.');
      const hours = await sources.collectHours(project, { from: periodFrom, to: periodTo, session });
      if (hours.missingRates.length) {
        throw ApiError.unprocessable(
          `These people have approved billable hours but no billing rate: ${hours.missingRates.map((m) => `${m.employeeName} (${m.hours} h)`).join(', ')}. `
          + 'Set their assignment rate (or a designation default rate) on the project first.',
          hours.missingRates.map((m) => ({ field: 'billingRate', message: `${m.employeeName}: ${m.hours} h without a rate` }))
        );
      }
      if (!hours.groups.length) throw ApiError.unprocessable(`There are no approved, unbilled hours on ${project.code} between ${fmtDate(periodFrom)} and ${fmtDate(periodTo)}.`);
      for (const g of hours.groups) {
        const line = {
          id: crypto.randomUUID(), kind: 'Hours',
          description: `${SAC_DESCRIPTIONS[project.sacCode] ?? 'Professional services'} — ${g.employeeName}${g.designation ? ` (${g.designation})` : ''}, ${fmtDate(g.firstDate)} to ${fmtDate(g.lastDate)}`,
          sacCode: project.sacCode, quantity: g.hours, unit: 'hours', rate: g.rate, rateSource: g.rateSource,
          amount: 0, employee: g.employeeId, employeeName: g.employeeName, hoursSources: g.sources, credited: {},
        };
        lines.push(line);
      }
      try {
        touchedSheets.push(...sources.reserveHours(hours.sheets, hours.groups.flatMap((g) => g.sources), invoiceId));
      } catch (error) {
        if (error.code === 'HOURS_CLAIMED') throw ApiError.conflict('Some of these hours were just claimed by another invoice. Reload and try again.');
        throw error;
      }
    }

    if (body.source === 'Milestones') {
      const ids = [...new Set(body.milestoneIds ?? [])];
      if (!ids.length) throw ApiError.unprocessable('Choose at least one completed milestone.');
      for (const id of ids) {
        const m = project.milestones.find((x) => x.id === id);
        if (!m) throw ApiError.unprocessable('A chosen milestone is not on this project.');
        if (m.status !== 'Completed') throw ApiError.unprocessable(`"${m.name}" is ${m.status}; only completed milestones can be invoiced.`);
        if (m.invoiceRef) throw ApiError.conflict(`"${m.name}" is already on an invoice.`);
        const amount = resolvedMilestoneAmount(m, project.contractValue);
        if (amount === null) throw ApiError.unprocessable(`"${m.name}" has no amount: set the contract value or the milestone amount.`);
        m.invoiceRef = String(invoiceId);
        lines.push({
          id: crypto.randomUUID(), kind: 'Milestone', description: `Milestone: ${m.name}${m.completedOn ? ` (completed ${fmtDate(m.completedOn)})` : ''}`,
          sacCode: project.sacCode, quantity: 1, unit: 'milestone', rate: amount, rateSource: m.amount !== null ? 'milestone' : 'percentage',
          amount: 0, milestoneId: m.id, credited: {},
          basis: m.amount !== null && m.amount !== undefined ? 'Fixed milestone amount'
            : `${m.percentage}% of contract value ${formatInvoiceAmount(project.contractValue, project.currency)}`,
        });
      }
    }

    if (body.source === 'Retainer') {
      retainerPeriod = body.retainerPeriod;
      const periods = await sources.retainerPeriods(project, { today, session });
      const p = periods.find((x) => x.period === retainerPeriod);
      if (!p) throw ApiError.unprocessable(`${monthLabel(retainerPeriod)} is not a billable retainer month for ${project.code} (outside the project, or its billing day has not come).`);
      if (p.invoiced) throw ApiError.conflict(`${monthLabel(retainerPeriod)} is already invoiced for ${project.code}${p.invoiceNumber ? ` (${p.invoiceNumber})` : ' on a draft'}.`);
      lines.push({
        id: crypto.randomUUID(), kind: 'Retainer', description: `Monthly retainer — ${monthLabel(retainerPeriod)}`,
        sacCode: project.sacCode, quantity: 1, unit: 'month', rate: project.retainer.monthlyAmount, rateSource: 'retainer',
        amount: 0, retainerPeriod, basis: `Monthly retainer of ${formatInvoiceAmount(project.retainer.monthlyAmount, project.currency)}`, credited: {},
      });
    }

    for (const m of body.manualLines ?? []) lines.push(manualLine(m, project.currency));
    if (!lines.length) throw ApiError.unprocessable('The draft has no lines.');

    const [doc] = await Invoice.create([{
      _id: invoiceId, status: 'Draft', kind: client.type === 'Export' ? 'ExportInvoice' : 'TaxInvoice', supplyType: supplyTypeOf(client),
      project: project._id, client: client._id, projectCode: project.code, projectName: project.name, billingModel: project.billingModel,
      projectManager: project.projectManager, currency: project.currency, periodFrom, periodTo, retainerPeriod,
      retainerKey: retainerPeriod ? `${project._id}:${retainerPeriod}` : null,
      lines, notes: body.notes ?? '', drafted: stamp(actor), trail: [],
      eInvoice: { status: 'NotApplicable' },
    }], { session });
    await recalculate(doc, { client, ...ctx });
    trail(doc, actor, 'draft', { to: 'Draft', note: `${body.source} — ${lines.length} line(s)` });
    await doc.save();
    for (const sheet of touchedSheets) await sheet.save();
    if (body.source === 'Milestones') await project.save();
    return doc;
  }).catch((error) => {
    if (error?.code === 11000 && /retainer/.test(error.message)) {
      throw ApiError.conflict('That retainer month was just invoiced by someone else. Reload and choose another month.');
    }
    if (error?.name === 'VersionError') throw ApiError.conflict('The project or its timesheets changed while drafting. Reload and try again.');
    throw error;
  });
  return { invoice: presentInvoice(created, access, { ctx }), lineCount: created.lines.length };
}

function assertDraft(doc) {
  if (doc.status !== 'Draft') throw ApiError.conflict(`${label(doc)} is ${doc.status}; only a draft can be edited. Return it to draft first.`);
}

export const label = (doc) => doc.number ?? `Draft invoice for ${doc.projectCode}`;

async function draftAccess(user, id) {
  const { access, doc } = await loadVisible(user, id);
  const project = await Project.findById(doc.project).lean();
  if (!project) throw ApiError.unprocessable('The project of this invoice no longer exists.');
  assertCanDraftFor(access, project);
  return { access, doc, project };
}

export async function recompute(user, id, actor) {
  const { access, doc } = await draftAccess(user, id);
  if (!UNISSUED_STATUSES.includes(doc.status)) throw ApiError.conflict(`${label(doc)} is issued; an issued invoice is never recomputed.`);
  const ctx = await context();
  const client = await Client.findById(doc.client).lean();
  const before = doc.totals?.total ?? null;
  await recalculate(doc, { client, ...ctx });
  trail(doc, actor, 'recompute', { note: '' });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx }), before, after: doc.totals.total };
}

export async function updateDetails(user, id, body, actor) {
  const { access, doc } = await draftAccess(user, id);
  assertDraft(doc);
  const before = doc.notes;
  doc.notes = body.notes;
  trail(doc, actor, 'notes');
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx: await context() }), changes: before === body.notes ? null : { notes: { from: before, to: body.notes } } };
}

export async function addLine(user, id, body, actor) {
  const { access, doc } = await draftAccess(user, id);
  assertDraft(doc);
  const ctx = await context();
  const line = manualLine(body, doc.currency);
  doc.lines.push(line);
  await recalculate(doc, { client: await Client.findById(doc.client).lean(), ...ctx });
  trail(doc, actor, 'line_add', { note: `${line.description}: ${body.reason}` });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx }), line };
}

/** Edits a line: description on any line; quantity, rate and SAC on manual lines only (source lines follow their source). */
export async function updateLine(user, id, lineId, body, actor) {
  const { access, doc } = await draftAccess(user, id);
  assertDraft(doc);
  const line = doc.lines.find((l) => l.id === lineId);
  if (!line) throw ApiError.notFound('That line is not on this invoice.');
  const changes = {};
  if (body.description !== undefined && body.description !== line.description) {
    changes.description = { from: line.description, to: body.description };
    line.description = body.description;
  }
  for (const key of ['quantity', 'rate', 'sacCode', 'unit']) {
    if (body[key] === undefined || body[key] === line[key]) continue;
    if (line.kind !== 'Manual') {
      throw ApiError.unprocessable(`The ${key} of a ${line.kind.toLowerCase()} line comes from its source and cannot be edited; remove the line and add a manual one with a reason instead.`);
    }
    changes[key] = { from: line[key], to: body[key] };
    line[key] = body[key];
  }
  if (line.kind === 'Manual' && Object.keys(changes).some((k) => k !== 'description')) {
    if (!body.reason) throw ApiError.unprocessable('Give a reason for changing a manual line.', [{ field: 'reason', message: 'A reason is required.' }]);
    line.manualReason = body.reason;
  }
  const ctx = await context();
  await recalculate(doc, { client: await Client.findById(doc.client).lean(), ...ctx });
  trail(doc, actor, 'line_update', { note: `${line.description}${body.reason ? `: ${body.reason}` : ''}` });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx }), line, changes };
}

/** Removes a line and releases what it billed (its hours, milestone or retainer month). */
export async function removeLine(user, id, lineId, body, actor) {
  const { access } = await draftAccess(user, id);
  const ctx = await context();
  const result = await inTransaction(async (session) => {
    const doc = await loadDoc(id, session);
    assertDraft(doc);
    const line = doc.lines.find((l) => l.id === lineId);
    if (!line) throw ApiError.notFound('That line is not on this invoice.');
    if (doc.lines.length === 1) throw ApiError.unprocessable('This is the only line; cancel the draft instead.');
    await releaseSources(doc, [line], session);
    doc.lines = doc.lines.filter((l) => l.id !== lineId);
    if (line.kind === 'Retainer') doc.retainerKey = null;
    await recalculate(doc, { client: await Client.findById(doc.client, null, opts(session)).lean(), ...ctx });
    trail(doc, actor, 'line_remove', { note: `${line.description}: ${body.reason}` });
    await doc.save();
    return { doc, line };
  });
  return { invoice: presentInvoice(result.doc, access, { ctx }), line: result.line };
}

/** Releases what the given lines billed: hours claims, milestone reservations (or Invoiced status). */
async function releaseSources(doc, lines, session) {
  const hourLines = lines.filter((l) => l.kind === 'Hours');
  if (hourLines.length) for (const sheet of await sources.releaseHours(doc._id, hourLines, session)) await sheet.save();
  const milestoneIds = lines.filter((l) => l.kind === 'Milestone').map((l) => l.milestoneId);
  if (milestoneIds.length) {
    const project = await Project.findById(doc.project, null, opts(session));
    for (const m of project.milestones) {
      if (!milestoneIds.includes(m.id)) continue;
      if (m.status === 'Invoiced') m.status = 'Completed';
      m.invoiceRef = null;
      m.invoicedAt = null;
    }
    project.trail.push({ action: 'milestone_released', fromStatus: null, toStatus: null, note: `Released from ${label(doc)}`, by: 'Invoicing', byId: 'invoicing', at: new Date() });
    await project.save();
  }
}

export async function setExchangeRate(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  if (!UNISSUED_STATUSES.includes(doc.status)) throw ApiError.conflict(`${label(doc)} is issued; its exchange rate is fixed.`);
  if (doc.kind !== 'ExportInvoice') throw ApiError.unprocessable('Only an export invoice carries an exchange rate.');
  if (body.asOf > todayKey()) throw ApiError.unprocessable('The exchange rate date cannot be in the future.');
  const before = doc.exchangeRate?.rate ?? null;
  doc.exchangeRate = { rate: body.rate, source: body.source, asOf: body.asOf, enteredBy: actor.name, enteredAt: new Date() };
  const ctx = await context();
  await recalculate(doc, { client: await Client.findById(doc.client).lean(), ...ctx });
  trail(doc, actor, 'exchange_rate', { note: `1 ${doc.currency} = ₹${body.rate} (${body.source}, ${body.asOf})` });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx }), changes: { exchangeRate: { from: before, to: body.rate } } };
}

/* ------------------------------------------------------------- workflow */

export async function submit(user, id, body, actor) {
  const { access, doc } = await draftAccess(user, id);
  assertDraft(doc);
  if (!doc.lines.length) throw ApiError.unprocessable('The invoice has no lines.');
  doc.status = 'PendingApproval';
  doc.submitted = stamp(actor);
  trail(doc, actor, 'submit', { from: 'Draft', to: 'PendingApproval', note: body.note ?? '' });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx: await context() }), from: 'Draft' };
}

export async function returnToDraft(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  if (!['PendingApproval', 'Approved'].includes(doc.status)) throw ApiError.conflict(`${label(doc)} is ${doc.status}; only an invoice awaiting approval or issue can go back to draft.`);
  if (!access.approve && doc.drafted?.byId !== access.userId) throw ApiError.forbidden('Only finance or the person who drafted it can return this invoice to draft.');
  const from = doc.status;
  doc.status = 'Draft';
  doc.approved = {};
  trail(doc, actor, 'return_to_draft', { from, to: 'Draft', note: body.reason });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx: await context() }), from };
}

export async function approve(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  if (doc.status !== 'PendingApproval') throw ApiError.conflict(`${label(doc)} is ${doc.status}; only an invoice awaiting approval can be approved.`);
  assertNotSelf(access, doc.drafted?.byId, 'invoice');
  doc.status = 'Approved';
  doc.approved = stamp(actor);
  trail(doc, actor, 'approve', { from: 'PendingApproval', to: 'Approved', note: body.note ?? '' });
  await save(doc);
  return { invoice: presentInvoice(doc, access, { ctx: await context() }), from: 'PendingApproval' };
}

/** Makes sure the FY counter exists before a transaction increments it (an upsert race inside one is not retried). */
export async function ensureCounter(key) {
  try {
    await Counter.findOneAndUpdate({ prefix: key }, { $setOnInsert: { seq: 0 } }, { upsert: true, new: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

export async function nextNumberInSession(kind, prefix, fy, session) {
  const key = `${kind}-${fy}`;
  const counter = await Counter.findOneAndUpdate({ prefix: key }, { $inc: { seq: 1 } }, { new: true, ...opts(session) });
  if (!counter) throw new Error(`Counter ${key} was not initialised.`);
  const number = formatDocumentNumber(prefix, fy, counter.seq);
  if (number.length > MAX_DOCUMENT_NUMBER_LENGTH) {
    throw ApiError.unprocessable(`The next number would be ${number}, over the ${MAX_DOCUMENT_NUMBER_LENGTH} characters GST allows. Shorten the prefix in Settings › Invoicing.`);
  }
  return { number, sequence: counter.seq };
}

/**
 * Issues an approved invoice: final tax with the confirmed rates, the gate,
 * the next number of the financial year, and the sources locked — all in one
 * transaction, so a refused or failed issue consumes no number.
 */
export async function issue(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const first = await loadDoc(id);
  await assertCanSee(access, first);
  if (first.status !== 'Approved') throw ApiError.conflict(`${label(first)} is ${first.status}; only an approved invoice can be issued.`);
  assertNotSelf(access, first.drafted?.byId, 'invoice');

  const ctx = await context();
  const today = todayKey();
  const fy = financialYearOf(today);
  await ensureCounter(`INV-${fy}`);

  const doc = await inTransaction(async (session) => {
    const inv = await loadDoc(id, session);
    if (inv.status !== 'Approved') throw ApiError.conflict(`${label(inv)} is ${inv.status}; only an approved invoice can be issued.`);
    const client = await Client.findById(inv.client, null, opts(session)).lean();
    await recalculate(inv, { client, ...ctx });
    const problems = issueProblems(inv, { ...ctx, today });
    if (!inv.taxComplete && !problems.length) problems.push({ field: 'tax', message: 'The tax on this invoice could not be computed.' });
    if (problems.length) {
      throw new ApiError(422, `${label(inv)} cannot be issued: ${problems.length} item(s) are missing or unconfirmed. ${problems.map((p) => p.message).join(' ')}`,
        { errors: problems, code: INVOICE_NOT_ISSUABLE });
    }
    const { number, sequence } = await nextNumberInSession('INV', ctx.invoicing.invoicePrefix, fy, session);
    Object.assign(inv, {
      number, sequence, financialYear: fy, status: 'Issued', invoiceDate: today,
      dueDate: shiftDateKey(today, client.paymentTermsDays), paymentTermsDays: client.paymentTermsDays,
      issued: stamp(actor), balanceDue: inv.totals.total,
      lut: inv.kind === 'ExportInvoice' ? { arn: ctx.invoicing.lutArn, validFrom: ctx.invoicing.lutValidFrom, validTo: ctx.invoicing.lutValidTo } : {},
      bank: {
        accountName: ctx.invoicing.bankAccountName, bankName: ctx.invoicing.bankName, accountNumber: ctx.invoicing.bankAccountNumber,
        ifsc: ctx.invoicing.bankIfsc, branch: ctx.invoicing.bankBranch || null, swift: ctx.invoicing.bankSwift || null,
      },
    });
    inv.eInvoice = { status: initialEInvoiceStatus(inv) };
    trail(inv, actor, 'issue', { from: 'Approved', to: 'Issued', note: number });
    await inv.save();
    const hourLines = inv.lines.filter((l) => l.kind === 'Hours');
    if (hourLines.length) for (const sheet of await sources.lockHours(inv._id, number, hourLines, session)) await sheet.save();
    const milestoneIds = inv.lines.filter((l) => l.kind === 'Milestone').map((l) => l.milestoneId);
    if (milestoneIds.length) {
      const project = await Project.findById(inv.project, null, opts(session));
      for (const m of project.milestones) {
        if (!milestoneIds.includes(m.id)) continue;
        Object.assign(m, { status: 'Invoiced', invoiceRef: number, invoicedAt: new Date() });
      }
      project.trail.push({ action: 'milestone_status', fromStatus: 'Completed', toStatus: 'Invoiced', note: `Invoiced on ${number}`, by: actor.name, byId: actor.id, at: new Date() });
      await project.save();
    }
    return inv;
  }).catch((error) => {
    if (error?.name === 'VersionError') throw ApiError.conflict('The invoice or its sources changed while issuing. Reload and try again.');
    if (error?.code === 11000) throw ApiError.conflict('An invoice number collided; nothing was issued. Try again.');
    throw error;
  });
  return { invoice: presentInvoice(doc, access), from: 'Approved' };
}

export async function cancel(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const first = await loadDoc(id);
  await assertCanSee(access, first);
  if (!UNISSUED_STATUSES.includes(first.status)) {
    throw ApiError.conflict(`${label(first)} is issued; an issued invoice can only be cancelled by a full credit note.`);
  }
  if (!access.approve) {
    const project = await Project.findById(first.project).lean();
    assertCanDraftFor(access, project);
  }
  let from = first.status;
  const doc = await inTransaction(async (session) => {
    const inv = await loadDoc(id, session);
    if (!UNISSUED_STATUSES.includes(inv.status)) throw ApiError.conflict(`${label(inv)} is ${inv.status}; it can no longer be cancelled as a draft.`);
    await releaseSources(inv, inv.lines, session);
    from = inv.status;
    inv.status = 'Cancelled';
    inv.retainerKey = null;
    inv.cancelled = stamp(actor);
    inv.cancelReason = body.reason;
    trail(inv, actor, 'cancel', { from, to: 'Cancelled', note: body.reason });
    await inv.save();
    return inv;
  });
  return { invoice: presentInvoice(doc, access), from };
}

/* ------------------------------------------------------- payments & TDS */

function refreshReceivable(doc) {
  doc.amountPaid = round2(doc.payments.reduce((s, p) => s + p.amount, 0));
  doc.tdsTotal = round2(doc.tds.reduce((s, t) => s + t.amount, 0));
  doc.balanceDue = round2((doc.totals.total ?? 0) - doc.creditedTotal - doc.amountPaid - doc.tdsTotal);
  if (doc.status === 'Cancelled') return;
  if (doc.balanceDue <= 0.004) doc.status = 'Paid';
  else if (doc.amountPaid + doc.tdsTotal > 0) doc.status = 'PartiallyPaid';
  else doc.status = 'Issued';
}

function assertReceivable(doc) {
  if (!OPEN_RECEIVABLE_STATUSES.includes(doc.status)) {
    throw ApiError.conflict(`${label(doc)} is ${doc.status}; payments are recorded only against an issued invoice with a balance due.`);
  }
}

export async function recordPayment(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  assertReceivable(doc);
  const problems = [];
  if (body.date < doc.invoiceDate) problems.push({ field: 'date', message: `The payment date cannot be before the invoice date (${fmtDate(doc.invoiceDate)}).` });
  if (body.date > todayKey()) problems.push({ field: 'date', message: 'The payment date cannot be in the future.' });
  if (round2(body.amount) > round2(doc.balanceDue) + 0.004) {
    problems.push({ field: 'amount', message: `The balance due is ${formatInvoiceAmount(doc.balanceDue, doc.currency)}; a payment cannot exceed it.` });
  }
  if (doc.kind === 'TaxInvoice' && (body.bankCharges !== null || body.inrRealised !== null)) {
    problems.push({ field: 'bankCharges', message: 'Bank charges and INR realised apply to export invoices only.' });
  }
  if (problems.length) throw ApiError.unprocessable(`The payment cannot be recorded: ${problems.map((p) => p.message).join(' ')}`, problems);
  const from = doc.status;
  const payment = {
    id: crypto.randomUUID(), date: body.date, amount: round2(body.amount), mode: body.mode, reference: body.reference,
    bankCharges: body.bankCharges ?? null, inrRealised: body.inrRealised ?? null, note: body.note ?? '',
    recordedBy: actor.name, recordedById: actor.id, recordedAt: new Date(),
  };
  doc.payments.push(payment);
  refreshReceivable(doc);
  trail(doc, actor, 'payment', { from, to: doc.status, note: `${formatInvoiceAmount(payment.amount, doc.currency)} by ${payment.mode} (${payment.reference})` });
  await save(doc);
  return { invoice: presentInvoice(doc, access), payment, from };
}

export async function recordTds(user, id, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  assertReceivable(doc);
  if (doc.kind !== 'TaxInvoice') throw ApiError.unprocessable('TDS is deducted by Indian clients; it does not apply to an export invoice.');
  const problems = [];
  if (round2(body.amount) > round2(doc.balanceDue) + 0.004) {
    problems.push({ field: 'amount', message: `The balance due is ${formatInvoiceAmount(doc.balanceDue, doc.currency)}; TDS cannot exceed it.` });
  }
  if (body.deductedOn < doc.invoiceDate || body.deductedOn > todayKey()) problems.push({ field: 'deductedOn', message: 'The deduction date must fall between the invoice date and today.' });
  if (body.certificateStatus === 'Received' && !body.quarter) problems.push({ field: 'quarter', message: 'Record the quarter of a received TDS certificate.' });
  if (problems.length) throw ApiError.unprocessable(`The TDS cannot be recorded: ${problems.map((p) => p.message).join(' ')}`, problems);
  const from = doc.status;
  const entry = {
    id: crypto.randomUUID(), section: body.section, ratePercent: body.ratePercent, amount: round2(body.amount), deductedOn: body.deductedOn,
    certificateStatus: body.certificateStatus, quarter: body.quarter ?? null,
    certificateReceivedOn: body.certificateStatus === 'Received' ? (body.certificateReceivedOn ?? todayKey()) : null,
    note: body.note ?? '', recordedBy: actor.name, recordedById: actor.id, recordedAt: new Date(),
  };
  doc.tds.push(entry);
  refreshReceivable(doc);
  trail(doc, actor, 'tds', { from, to: doc.status, note: `${formatInvoiceAmount(entry.amount, doc.currency)} under ${entry.section} at ${entry.ratePercent}%` });
  await save(doc);
  return { invoice: presentInvoice(doc, access), tds: entry, from };
}

/** Updates a TDS entry's certificate (Pending → Received, with its quarter). Issued invoices keep their figures. */
export async function updateTdsCertificate(user, id, tdsId, body, actor) {
  const access = await invoiceAccess(user);
  const doc = await loadDoc(id);
  await assertCanSee(access, doc);
  const entry = doc.tds.find((t) => t.id === tdsId);
  if (!entry) throw ApiError.notFound('That TDS entry is not on this invoice.');
  if (body.certificateStatus === 'Received' && !body.quarter) throw ApiError.unprocessable('Record the quarter of the TDS certificate.', [{ field: 'quarter', message: 'Quarter is required.' }]);
  const before = { certificateStatus: entry.certificateStatus, quarter: entry.quarter };
  entry.certificateStatus = body.certificateStatus;
  entry.quarter = body.quarter ?? entry.quarter ?? null;
  entry.certificateReceivedOn = body.certificateStatus === 'Received' ? (body.certificateReceivedOn ?? todayKey()) : null;
  trail(doc, actor, 'tds_certificate', { note: `${entry.section}: certificate ${entry.certificateStatus}${entry.quarter ? ` (${entry.quarter})` : ''}` });
  await save(doc);
  return {
    invoice: presentInvoice(doc, access), tds: entry,
    changes: { certificateStatus: { from: before.certificateStatus, to: entry.certificateStatus }, quarter: { from: before.quarter, to: entry.quarter } },
  };
}

/* ------------------------------------------------------- receivables */

/** Open invoices aged by days since the invoice date, in INR (export at the invoice's recorded rate). */
export async function receivables(user) {
  const access = await invoiceAccess(user);
  const visible = await visibleProjectIds(access);
  const filter = { status: { $in: OPEN_RECEIVABLE_STATUSES } };
  if (visible !== null) filter.project = { $in: visible };
  const rows = await Invoice.find(filter).sort({ invoiceDate: 1 }).lean();
  const today = todayKey();
  const buckets = AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label, count: 0, amountInr: 0 }));
  const clients = new Map();
  const invoices = [];
  let totalInr = 0;
  let overdueInr = 0;
  let overdueCount = 0;
  const unconverted = [];
  const reminderFlags = await reminderFlagsFor(rows);
  for (const r of rows) {
    const days = daysBetweenInclusive(r.invoiceDate, today) - 1;
    const bucket = ageingBucket(days);
    const inr = r.currency === 'INR' ? r.balanceDue : toInr(r.balanceDue, r.exchangeRate?.rate);
    const overdue = isOverdue(r, today);
    invoices.push({
      id: String(r._id ?? r.id), number: r.number, clientId: String(r.client), clientName: r.recipient?.name ?? '', projectCode: r.projectCode,
      invoiceDate: r.invoiceDate, dueDate: r.dueDate, currency: r.currency, total: r.totals.total, balanceDue: r.balanceDue,
      balanceInr: inr, ageDays: days, bucket, overdue, daysOverdue: overdue ? daysBetweenInclusive(r.dueDate, today) - 1 : 0, status: r.status,
      reminderFlags: reminderFlags(r),
    });
    if (inr === null) { unconverted.push(r.number); continue; }
    const b = buckets.find((x) => x.key === bucket);
    b.count += 1;
    b.amountInr = round2(b.amountInr + inr);
    totalInr = round2(totalInr + inr);
    if (overdue) { overdueInr = round2(overdueInr + inr); overdueCount += 1; }
    const c = clients.get(String(r.client)) ?? { clientId: String(r.client), clientName: r.recipient?.name ?? '', totalInr: 0, buckets: Object.fromEntries(AGE_BUCKETS.map((x) => [x.key, 0])) };
    c.totalInr = round2(c.totalInr + inr);
    c.buckets[bucket] = round2(c.buckets[bucket] + inr);
    clients.set(String(r.client), c);
  }
  return {
    asOf: today, totalInr, overdueInr, overdueCount, buckets, invoices,
    clients: [...clients.values()].sort((a, b) => b.totalInr - a.totalInr),
    unconverted,
  };
}

/** Dashboard figures: receivables for finance, unbilled work for a PM's own projects. */
export async function summary(user) {
  const access = await invoiceAccess(user);
  const out = { finance: null, projectManager: null };
  if (access.viewAll) {
    const all = await Invoice.find({}).select('status dueDate balanceDue currency exchangeRate').lean();
    const today = todayKey();
    const open = all.filter((r) => OPEN_RECEIVABLE_STATUSES.includes(r.status));
    let outstandingInr = 0;
    const unconverted = [];
    for (const r of open) {
      const inr = r.currency === 'INR' ? r.balanceDue : toInr(r.balanceDue, r.exchangeRate?.rate);
      if (inr === null) unconverted.push(String(r._id)); else outstandingInr = round2(outstandingInr + inr);
    }
    out.finance = {
      outstandingInr, openCount: open.length, overdueCount: open.filter((r) => isOverdue(r, today)).length,
      pendingApprovalCount: all.filter((r) => r.status === 'PendingApproval').length,
      awaitingIssueCount: all.filter((r) => r.status === 'Approved').length,
      draftCount: all.filter((r) => r.status === 'Draft').length,
      unconvertedCount: unconverted.length,
    };
  }
  if (access.draft && access.viewOwn && !access.viewAll && access.employeeId) {
    const projects = await Project.find({ projectManager: access.employeeId, status: { $in: ['Active', 'OnHold', 'Completed'] } });
    const byCurrency = new Map();
    let hours = 0;
    let missingRateHours = 0;
    let milestones = 0;
    let retainerMonths = 0;
    for (const p of projects) {
      const u = await sources.unbilled(p);
      const cur = byCurrency.get(p.currency) ?? { currency: p.currency, value: 0 };
      if (u.hours) {
        hours = round2(hours + u.hours.totalHours);
        missingRateHours = round2(missingRateHours + u.hours.missingRates.reduce((s, m) => s + m.hours, 0));
        cur.value = round2(cur.value + u.hours.people.reduce((s, g) => s + g.amount, 0));
      }
      if (u.milestones) {
        milestones += u.milestones.length;
        cur.value = round2(cur.value + u.milestones.reduce((s, m) => s + (m.amount ?? 0), 0));
      }
      if (u.retainerPeriods) {
        const open = u.retainerPeriods.filter((x) => !x.invoiced);
        retainerMonths += open.length;
        cur.value = round2(cur.value + open.reduce((s, x) => s + x.amount, 0));
      }
      byCurrency.set(p.currency, cur);
    }
    const drafts = await Invoice.countDocuments({ project: { $in: projects.map((p) => p._id) }, status: 'Draft' });
    out.projectManager = {
      projects: projects.length, unbilledHours: hours, missingRateHours, completedMilestones: milestones, retainerMonths,
      unbilledValue: [...byCurrency.values()].filter((c) => c.value > 0), draftCount: drafts,
    };
  }
  return out;
}

export default {
  list, getById, unbilledFor, createDraft, recompute, updateDetails, addLine, updateLine, removeLine, setExchangeRate,
  submit, returnToDraft, approve, issue, cancel, recordPayment, recordTds, updateTdsCertificate, receivables, summary,
  presentInvoice, placeOfSupplyFor, inTransaction, ensureCounter, nextNumberInSession, label,
};

