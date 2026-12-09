/**
 * Credit notes: the only correction to an issued invoice.
 *
 * Raised by finance (credit_notes.issue) as PendingApproval, approved and
 * issued by a different member of finance (invoices.approve). The figures are
 * computed when raised and re-checked at issue; issue assigns the next credit
 * note number and applies it to the invoice in one transaction. A full credit
 * note cancels the invoice and releases its hours, milestones and retainer
 * month so they can be invoiced again.
 */
import { CreditNote } from '../../models/creditNote.model.js';
import { Invoice, ISSUED_STATUSES } from '../../models/invoice.model.js';
import { Project } from '../../models/project.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta, escapeRegex } from '../../utils/pagination.js';
import { todayKey } from '../../utils/dates.js';
import { amountInWordsIn } from '../../utils/amountInWords.js';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency.js';
import { computeCreditNote, toInr, financialYearOf } from '../../engines/invoice.engine.js';
import { invoiceAccess, visibleProjectIds, assertCanSee, assertNotSelf } from './invoice.access.js';
import { invoicingSettings } from './invoice.config.js';
import * as sources from './invoice.sources.js';
import { inTransaction, ensureCounter, nextNumberInSession } from './invoice.service.js';

const round2 = (n) => Math.round(Number((n * 100).toPrecision(15))) / 100;
const opts = (session) => (session ? { session } : {});
const stamp = (actor) => ({ by: actor.name, byId: actor.id, at: new Date() });
const label = (note) => note.number ?? `Credit note on ${note.invoiceNumber}`;

function trail(doc, actor, action, { from = null, to = null, note = '' } = {}) {
  doc.trail.push({ action, fromStatus: from, toStatus: to, note, by: actor.name, byId: actor.id, at: new Date() });
}

export function presentCreditNote(doc, access) {
  const r = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const mine = r.created?.byId === access.userId;
  const out = {
    ...r,
    id: String(r._id ?? r.id),
    invoiceId: String(r.invoice),
    projectId: String(r.project),
    clientId: String(r.client),
    invoice: undefined,
    project: undefined,
    client: undefined,
    amountInWords: amountInWordsIn(r.totals?.total ?? 0, r.currency),
    can: {
      approve: r.status === 'PendingApproval' && access.approve && !mine,
      issue: r.status === 'Approved' && access.approve && !mine,
      cancel: ['PendingApproval', 'Approved'].includes(r.status) && (access.approve || (access.creditNotes && mine)),
    },
  };
  delete out._id;
  delete out.__v;
  return out;
}

/** The figures a credit note would carry against the invoice as it stands now. */
function figures(invoice, { type, credits }) {
  const result = computeCreditNote({
    invoiceLines: invoice.lines, invoiceTotals: invoice.totals, creditedRoundOff: invoice.creditedRoundOff,
    type, credits, currency: invoice.currency,
  });
  const problems = [...result.problems];
  if (type === 'Full' && (invoice.amountPaid > 0 || invoice.tdsTotal > 0)) {
    problems.push(`${invoice.number} has payments or TDS recorded (${formatInvoiceAmount(invoice.amountPaid + invoice.tdsTotal, invoice.currency)}); a full credit note would leave money received against a cancelled invoice. Raise a partial credit note for the unpaid part instead.`);
  }
  if (type === 'Partial' && result.totals.total > round2(invoice.balanceDue) + 0.004) {
    problems.push(`The credit (${formatInvoiceAmount(result.totals.total, invoice.currency)}) exceeds the balance due (${formatInvoiceAmount(invoice.balanceDue, invoice.currency)}); refunds are not handled here.`);
  }
  return { ...result, problems };
}

async function loadInvoice(id, session = null) {
  const inv = await Invoice.findById(id, null, opts(session));
  if (!inv) throw ApiError.notFound('That invoice could not be found.');
  return inv;
}

export async function create(user, invoiceId, body, actor) {
  const access = await invoiceAccess(user);
  const invoice = await loadInvoice(invoiceId);
  await assertCanSee(access, invoice);
  if (!ISSUED_STATUSES.includes(invoice.status)) throw ApiError.conflict(`Only an issued invoice takes a credit note; this one is ${invoice.status}.`);
  if (await CreditNote.exists({ invoice: invoice._id, status: { $in: ['PendingApproval', 'Approved'] } })) {
    throw ApiError.conflict(`${invoice.number} already has a credit note awaiting approval or issue; finish or cancel it first.`);
  }
  const result = figures(invoice, body);
  if (result.problems.length) throw ApiError.unprocessable(`The credit note cannot be raised: ${result.problems.join(' ')}`, result.problems.map((message) => ({ field: 'lines', message })));
  const doc = await CreditNote.create({
    status: 'PendingApproval', type: body.type, invoice: invoice._id, invoiceNumber: invoice.number, invoiceDate: invoice.invoiceDate,
    project: invoice.project, client: invoice.client, projectManager: invoice.projectManager, clientName: invoice.recipient?.name ?? '',
    projectCode: invoice.projectCode, currency: invoice.currency, taxRegime: invoice.taxRegime, reason: body.reason,
    lines: result.lines, totals: { ...result.totals, totalInr: invoice.currency === 'INR' ? result.totals.total : toInr(result.totals.total, invoice.exchangeRate?.rate) },
    created: stamp(actor), trail: [],
  });
  trail(doc, actor, 'create', { to: 'PendingApproval', note: body.reason });
  await doc.save();
  return { creditNote: presentCreditNote(doc, access), invoice };
}

async function loadVisible(user, id) {
  const access = await invoiceAccess(user);
  const doc = await CreditNote.findById(id);
  if (!doc) throw ApiError.notFound('That credit note could not be found.');
  await assertCanSee(access, doc);
  return { access, doc };
}

export async function list(user, query = {}) {
  const access = await invoiceAccess(user);
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = {};
  const visible = await visibleProjectIds(access);
  if (visible !== null) filter.project = { $in: visible };
  if (query.status) filter.status = query.status;
  if (query.invoiceId) filter.invoice = query.invoiceId;
  if (query.fy) filter.financialYear = query.fy;
  const and = [filter];
  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), 'i');
    and.push({ $or: [{ number: re }, { invoiceNumber: re }, { clientName: re }, { projectCode: re }] });
  }
  const finalFilter = and.length > 1 ? { $and: and } : filter;
  const [docs, totalItems] = await Promise.all([
    CreditNote.find(finalFilter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    CreditNote.countDocuments(finalFilter),
  ]);
  return { data: docs.map((d) => presentCreditNote(d, access)), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function getById(user, id) {
  const { access, doc } = await loadVisible(user, id);
  return presentCreditNote(doc, access);
}

export async function approve(user, id, body, actor) {
  const { access, doc } = await loadVisible(user, id);
  if (doc.status !== 'PendingApproval') throw ApiError.conflict(`${label(doc)} is ${doc.status}; only a credit note awaiting approval can be approved.`);
  assertNotSelf(access, doc.created?.byId, 'credit note');
  doc.status = 'Approved';
  doc.approved = stamp(actor);
  trail(doc, actor, 'approve', { from: 'PendingApproval', to: 'Approved', note: body.note ?? '' });
  await doc.save();
  return { creditNote: presentCreditNote(doc, access), from: 'PendingApproval' };
}

export async function cancel(user, id, body, actor) {
  const { access, doc } = await loadVisible(user, id);
  if (!['PendingApproval', 'Approved'].includes(doc.status)) throw ApiError.conflict(`${label(doc)} is ${doc.status}; an issued credit note cannot be cancelled.`);
  if (!access.approve && doc.created?.byId !== access.userId) throw ApiError.forbidden('Only finance or the person who raised it can cancel this credit note.');
  const from = doc.status;
  doc.status = 'Cancelled';
  doc.cancelled = stamp(actor);
  doc.cancelReason = body.reason;
  trail(doc, actor, 'cancel', { from, to: 'Cancelled', note: body.reason });
  await doc.save();
  return { creditNote: presentCreditNote(doc, access), from };
}

/** Issues an approved credit note and applies it to its invoice. */
export async function issue(user, id, body, actor) {
  const { access, doc: first } = await loadVisible(user, id);
  if (first.status !== 'Approved') throw ApiError.conflict(`${label(first)} is ${first.status}; only an approved credit note can be issued.`);
  assertNotSelf(access, first.created?.byId, 'credit note');
  const { invoicing } = await invoicingSettings();
  const today = todayKey();
  const fy = financialYearOf(today);
  await ensureCounter(`CN-${fy}`);
  const out = await inTransaction(async (session) => {
    const note = await CreditNote.findById(id, null, opts(session));
    if (note.status !== 'Approved') throw ApiError.conflict(`${label(note)} is ${note.status}; only an approved credit note can be issued.`);
    const invoice = await loadInvoice(note.invoice, session);
    const credits = note.lines.map((l) => ({ lineId: l.invoiceLineId, amount: l.amount }));
    const result = figures(invoice, { type: note.type, credits });
    if (result.problems.length || Math.abs(result.totals.total - note.totals.total) > 0.004) {
      throw ApiError.conflict(`The invoice changed since this credit note was raised; cancel it and raise a new one. ${result.problems.join(' ')}`);
    }
    const { number, sequence } = await nextNumberInSession('CN', invoicing.creditNotePrefix, fy, session);
    Object.assign(note, { number, sequence, financialYear: fy, status: 'Issued', creditNoteDate: today, issued: stamp(actor) });
    trail(note, actor, 'issue', { from: 'Approved', to: 'Issued', note: number });
    await note.save();

    for (const l of note.lines) {
      const line = invoice.lines.find((x) => x.id === l.invoiceLineId);
      line.credited = {
        taxable: round2((line.credited?.taxable ?? 0) + l.amount), cgst: round2((line.credited?.cgst ?? 0) + l.cgst),
        sgst: round2((line.credited?.sgst ?? 0) + l.sgst), igst: round2((line.credited?.igst ?? 0) + l.igst),
      };
    }
    invoice.creditedTotal = round2(invoice.creditedTotal + note.totals.total);
    invoice.creditedRoundOff = round2(invoice.creditedRoundOff + note.totals.roundOff);
    invoice.balanceDue = round2(invoice.totals.total - invoice.creditedTotal - invoice.amountPaid - invoice.tdsTotal);
    const from = invoice.status;
    if (note.type === 'Full') {
      invoice.status = 'Cancelled';
      invoice.cancelled = stamp(actor);
      invoice.cancelReason = `Credit note ${number}: ${note.reason}`;
      invoice.retainerKey = null;
      // Releases the billed hours, milestones and retainer month for re-invoicing.
      const hourLines = invoice.lines.filter((l) => l.kind === 'Hours');
      if (hourLines.length) for (const sheet of await sources.releaseHours(invoice._id, hourLines, session)) await sheet.save();
      const milestoneIds = invoice.lines.filter((l) => l.kind === 'Milestone').map((l) => l.milestoneId);
      if (milestoneIds.length) {
        const project = await Project.findById(invoice.project, null, opts(session));
        for (const m of project.milestones) {
          if (!milestoneIds.includes(m.id)) continue;
          Object.assign(m, { status: 'Completed', invoiceRef: null, invoicedAt: null });
        }
        project.trail.push({ action: 'milestone_status', fromStatus: 'Invoiced', toStatus: 'Completed', note: `Released by credit note ${number}`, by: actor.name, byId: actor.id, at: new Date() });
        await project.save();
      }
    } else if (invoice.balanceDue <= 0.004) {
      // Payments, TDS and credits cover the total: nothing is left to collect.
      invoice.status = 'Paid';
    }
    invoice.trail.push({
      action: 'credit_note', fromStatus: from, toStatus: invoice.status,
      note: `${number} (${note.type.toLowerCase()}, ${formatInvoiceAmount(note.totals.total, invoice.currency)}): ${note.reason}`,
      by: actor.name, byId: actor.id, at: new Date(),
    });
    await invoice.save();
    return { note, invoice, from };
  }).catch((error) => {
    if (error?.name === 'VersionError') throw ApiError.conflict('The invoice changed while the credit note was being issued. Reload and try again.');
    throw error;
  });
  return { creditNote: presentCreditNote(out.note, access), invoice: out.invoice, invoiceFrom: out.from };
}

export default { create, list, getById, approve, cancel, issue, presentCreditNote };
