/**
 * Payment reminders: claiming due steps, delivering one, recording failures,
 * and the finance controls (pause / resume / send now).
 *
 * Queue-agnostic (BullMQ wiring is in reminder.queue.js) so the suites drive
 * it directly. A claim is the insert of the (invoice, step) row — unique in
 * the database — so a step is sent at most once however many workers tick.
 * Nothing is ever recorded as Sent unless the SMTP server (or the injected transport)
 * accepted the message with its PDF attached.
 */
import crypto from 'crypto';
import { Invoice, OPEN_RECEIVABLE_STATUSES } from '../../models/invoice.model.js';
import { InvoiceReminder } from '../../models/invoiceReminder.model.js';
import { Client } from '../../models/client.model.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { logger } from '../../config/logger.js';
import { instantToDateKey, nowTimeString, parseTimeToMinutes, shiftDateKey } from '../../utils/dates.js';
import { formatInvoiceAmount } from '../../utils/invoiceCurrency.js';
import { sendMail, isValidEmail, isMailConfigured, mailStatus, MailNotConfiguredError } from '../../services/mail.service.js';
import * as audit from '../audit/audit.service.js';
import { invoicingSettings } from './invoice.config.js';
import { invoiceAccess, assertCanSee } from './invoice.access.js';
import { getInvoicePdf } from './reminder.pdf.js';
import { buildReminderEmail, bankProblems } from './reminder.email.js';
import { scheduleConfig, planReminders, reminderSteps, manualStep, daysPastDue } from './reminder.schedule.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

export const REMINDER_ACTOR = Object.freeze({ id: null, name: 'Payment reminders', role: 'System', employeeId: '' });
export const STALE_CLAIM_MS = 6 * 60 * 60 * 1000;
export const REMINDER_ALREADY_SENT_TODAY = 'REMINDER_ALREADY_SENT_TODAY';
const fmt = (d) => (d ? d.split('-').reverse().join('/') : '');
const PAGE = '/billing/invoices';

/** A delivery failure. `permanent` skips the queue's retries; `retryable` lets a later day try again. */
export class ReminderError extends Error {
  constructor(message, { code = 'DELIVERY_FAILED', permanent = false, retryable = true, statusCode = 502 } = {}) {
    super(message);
    this.name = 'ReminderError';
    this.code = code;
    this.permanent = permanent;
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

export async function reminderSettings() {
  const { invoicing, organization } = await invoicingSettings();
  return { cfg: scheduleConfig(invoicing), organizationName: organization.legalName || organization.companyName || '' };
}

/* ------------------------------------------------------------ helpers */

async function auditReminder(req, invoice, action, description, { severity = 'info', actor = null, changes = null, failed = false } = {}) {
  await audit.record(req, {
    action: `invoice.${action}`,
    module: 'Invoicing',
    page: `${PAGE}/${invoice._id ?? invoice.id}`,
    entityType: 'Invoice',
    entityId: String(invoice._id ?? invoice.id),
    description: `${invoice.number}: ${description}`,
    severity,
    changes,
    ...(failed ? { status: 'Failure', failureReason: description.slice(0, 200) } : {}),
    ...(actor ? { actor } : {}),
  });
}

/** To the client's billing contact; CC the project manager and the finance mailbox. Problems are reported, never guessed around. */
export async function recipientsFor(invoice, client, cfg) {
  const notes = [];
  const contact = String(client?.contactEmail ?? '').trim();
  let problem = null;
  if (!contact) problem = { code: 'NO_CONTACT_EMAIL', reason: 'Client has no billing contact email' };
  else if (!isValidEmail(contact)) problem = { code: 'INVALID_CONTACT_EMAIL', reason: `The client's billing contact email "${contact}" is not a valid address` };
  const cc = [];
  const pm = invoice.projectManager ? await Employee.findById(invoice.projectManager).select('email firstName lastName').lean() : null;
  if (pm?.email && isValidEmail(pm.email)) cc.push(pm.email.toLowerCase());
  else notes.push('The project manager has no valid work email; not copied.');
  if (cfg.financeEmail && isValidEmail(cfg.financeEmail)) cc.push(cfg.financeEmail);
  else notes.push('The finance mailbox is not set (Settings › Invoicing); copied to the project manager only.');
  return { to: problem ? [] : [contact.toLowerCase()], cc: [...new Set(cc)].filter((x) => x !== contact.toLowerCase()), notes, problem };
}

const newToken = () => crypto.randomUUID();

/** Claims one step: insert for a new step, compare-and-swap for a retry. Null when someone else holds it. */
async function claimStep(invoice, step, { day, now, triggeredBy, actor = null, retryRow = null }) {
  const token = newToken();
  const who = { triggeredBy, requestedBy: actor?.name ?? null, requestedById: actor?.id ?? null };
  if (retryRow) {
    const won = await InvoiceReminder.findOneAndUpdate(
      { _id: retryRow._id, status: 'Failed', lastAttemptOn: retryRow.lastAttemptOn },
      { $set: { status: 'Claimed', claimToken: token, claimedAt: now, lastAttemptOn: day, code: null, ...who }, $inc: { attemptCount: 1 } },
      { new: true }
    ).lean();
    return won ? { reminderId: String(won._id), token } : null;
  }
  try {
    const row = await InvoiceReminder.create({
      invoice: invoice._id, invoiceNumber: invoice.number, step: step.step, kind: step.kind, offsetDays: step.offsetDays ?? null,
      scheduledFor: step.date, status: 'Claimed', claimToken: token, claimedAt: now, lastAttemptOn: day, attemptCount: 1, ...who,
    });
    return { reminderId: String(row._id), token };
  } catch (error) {
    if (error?.code === 11000) return null;
    throw error;
  }
}

/** Records steps missed while no worker ran as Skipped "superseded": the catch-up sends only the latest. */
async function supersede(invoice, steps, latest, { now, req = null }) {
  for (const s of steps) {
    try {
      await InvoiceReminder.create({
        invoice: invoice._id, invoiceNumber: invoice.number, step: s.step, kind: s.kind, offsetDays: s.offsetDays, scheduledFor: s.date,
        status: 'Skipped', code: 'SUPERSEDED', reason: `Superseded by ${latest.step}: missed on ${fmt(s.date)} (no reminder run that day); only the latest step is sent.`,
        triggeredBy: 'schedule', finishedAt: now, attempts: [{ at: now, outcome: 'Skipped', reason: 'superseded', triggeredBy: 'schedule' }],
      });
      await auditReminder(req, invoice, 'reminder_skipped', `Reminder ${s.step} (due ${fmt(s.date)}) skipped: superseded by ${latest.step}.`, { actor: req ? null : REMINDER_ACTOR, severity: 'warning' });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
}

/* --------------------------------------------------------------- tick */

/**
 * Claims every step due today (IST) once the configured send time has passed.
 * Returns `[{ reminderId, token }]`, one delivery each. Stale claims (a
 * worker that died mid-send) are released as retryable failures first.
 */
export async function claimDueReminders(now = new Date(), { limit = 500 } = {}) {
  const { cfg } = await reminderSettings();
  const day = instantToDateKey(now);
  await releaseStaleClaims(now);
  if (parseTimeToMinutes(nowTimeString(now)) < parseTimeToMinutes(cfg.sendTime)) return [];

  const latestBefore = cfg.before.length ? Math.max(...cfg.before) : 0;
  const invoices = await Invoice.find({
    status: { $in: OPEN_RECEIVABLE_STATUSES },
    dueDate: { $gte: shiftDateKey(day, -cfg.stopAfter), $lte: shiftDateKey(day, latestBefore) },
  }).sort({ dueDate: 1 }).limit(limit).lean();
  if (!invoices.length) return [];
  const clients = new Map((await Client.find({ _id: { $in: [...new Set(invoices.map((i) => String(i.client)))] } }).lean()).map((c) => [String(c._id), c]));
  const rows = await InvoiceReminder.find({ invoice: { $in: invoices.map((i) => i._id) } }).lean();
  const rowsOf = (id) => rows.filter((r) => String(r.invoice) === String(id));

  const claimed = [];
  for (const invoice of invoices) {
    const plan = planReminders({ invoice, client: clients.get(String(invoice.client)), cfg, day, rows: rowsOf(invoice._id) });
    if (!plan.due || plan.sentToday) continue;
    if (rowsOf(invoice._id).some((r) => r.status === 'Claimed')) continue;
    if (plan.superseded.length) await supersede(invoice, plan.superseded, plan.due, { now });
    const won = await claimStep(invoice, plan.due, { day, now, triggeredBy: 'schedule', retryRow: plan.due.row });
    if (won) claimed.push(won);
  }
  return claimed;
}

/** A claim older than STALE_CLAIM_MS belongs to a worker that stopped; free it for a later attempt. */
export async function releaseStaleClaims(now = new Date()) {
  const stale = await InvoiceReminder.find({ status: 'Claimed', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }).lean();
  for (const row of stale) {
    const reason = 'The reminder worker stopped before this reminder was sent; it will be retried.';
    const done = await InvoiceReminder.findOneAndUpdate(
      { _id: row._id, status: 'Claimed', claimToken: row.claimToken },
      { $set: { status: 'Failed', code: 'WORKER_STOPPED', reason, retryable: true, claimToken: null, finishedAt: now },
        $push: { attempts: { at: now, outcome: 'Failed', reason, triggeredBy: row.triggeredBy } } },
      { new: true }
    ).lean();
    if (done) {
      const invoice = await Invoice.findById(row.invoice).lean();
      if (invoice) await auditReminder(null, invoice, 'reminder_failed', `Reminder ${row.step} failed: ${reason}`, { actor: REMINDER_ACTOR, severity: 'warning', failed: true });
    }
  }
  return stale.length;
}

/* ------------------------------------------------------------ deliver */

async function finish(row, token, set, attempt) {
  return InvoiceReminder.findOneAndUpdate(
    { _id: row._id, status: 'Claimed', claimToken: token },
    { $set: { ...set, claimToken: null, finishedAt: attempt.at }, $push: { attempts: attempt } },
    { new: true }
  ).lean();
}

/**
 * Sends one claimed reminder. Resolves `{ status: 'Sent' | 'Skipped' }`;
 * throws ReminderError (or a transient error) for a failure, which the caller
 * records with `recordReminderFailure`.
 */
export async function deliverReminder(reminderId, { token, now = new Date(), req = null } = {}) {
  const row = await InvoiceReminder.findById(reminderId).lean();
  if (!row || row.status !== 'Claimed' || row.claimToken !== token) return { status: 'Stale' };
  const actor = row.triggeredBy === 'user' ? null : REMINDER_ACTOR;
  const day = instantToDateKey(now);
  const invoice = await Invoice.findById(row.invoice).lean();
  const skip = async (code, reason, retryable = false) => {
    const done = await finish(row, token, { status: 'Skipped', code, reason, retryable }, { at: now, outcome: 'Skipped', reason, triggeredBy: row.triggeredBy, by: row.requestedBy });
    if (done && invoice) await auditReminder(req, invoice, 'reminder_skipped', `Reminder ${row.step} skipped: ${reason}.`, { actor, severity: 'warning' });
    return { status: 'Skipped', code, reason };
  };
  if (!invoice) return skip('INVOICE_MISSING', 'The invoice no longer exists');

  const { cfg, organizationName } = await reminderSettings();
  const client = await Client.findById(invoice.client).lean();
  // Re-checked at send time: a payment, credit note, pause or opt-out since the claim stops it.
  const plan = planReminders({ invoice, client, cfg, day, rows: [] });
  if (plan.stop && !(row.triggeredBy === 'user' && plan.stop.code === 'PAST_STOP')) return skip(plan.stop.code, plan.stop.reason.replace(/\.$/, ''));

  const recipients = await recipientsFor(invoice, client, cfg);
  await InvoiceReminder.updateOne({ _id: row._id }, { $set: { recipients: { to: recipients.to, cc: recipients.cc, notes: recipients.notes } } });
  if (recipients.problem) return skip(recipients.problem.code, recipients.problem.reason);

  if (!isMailConfigured()) {
    throw new ReminderError(new MailNotConfiguredError().message, { code: 'MAIL_NOT_CONFIGURED', permanent: true, statusCode: 503 });
  }
  const missingBank = bankProblems(invoice);
  if (missingBank.length) {
    // Issue snapshots the bank account, so this is a broken record, not a configuration gap.
    throw new ReminderError(`The invoice's snapshotted remittance details are incomplete (${missingBank.join(', ')}); the reminder was not sent.`,
      { code: 'BANK_DETAILS_MISSING', permanent: true, retryable: false, statusCode: 422 });
  }
  let pdf;
  try {
    pdf = await getInvoicePdf(invoice);
  } catch (error) {
    throw new ReminderError(`The invoice PDF could not be produced (${error.message}); the reminder was not sent without it.`,
      { code: 'PDF_UNAVAILABLE', permanent: true, statusCode: 503 });
  }
  const email = buildReminderEmail({ invoice, day, organizationName, financeEmail: cfg.financeEmail, attachmentName: pdf.filename });
  let result;
  try {
    result = await sendMail({
      to: recipients.to, cc: recipients.cc, replyTo: cfg.financeEmail || '', subject: email.subject, text: email.text, html: email.html,
      attachments: [{ filename: pdf.filename, contentType: 'application/pdf', content: pdf.buffer }],
    });
  } catch (error) {
    if (error instanceof MailNotConfiguredError) throw new ReminderError(error.message, { code: 'MAIL_NOT_CONFIGURED', permanent: true, statusCode: 503 });
    if (error instanceof ApiError && error.statusCode === 400) throw new ReminderError(error.message, { code: 'INVALID_RECIPIENT', permanent: true, retryable: false, statusCode: 422 });
    throw error;
  }
  const done = await finish(row, token, {
    status: 'Sent', code: null, reason: '', retryable: false, subject: email.subject, messageId: result.messageId ?? null, sentAt: now, sentOn: day,
  }, { at: now, outcome: 'Sent', reason: '', triggeredBy: row.triggeredBy, by: row.requestedBy });
  if (!done) {
    // The claim was released (stale) while sending: the mail went out, so say so on the row.
    await InvoiceReminder.updateOne({ _id: row._id }, { $set: { status: 'Sent', subject: email.subject, messageId: result.messageId ?? null, sentAt: now, sentOn: day, retryable: false } });
  }
  const late = daysPastDue(invoice.dueDate, day);
  await auditReminder(req, invoice, 'reminder_sent',
    `Payment reminder ${row.step} (${late > 0 ? `${late} day(s) overdue` : 'before due'}, ${formatInvoiceAmount(invoice.balanceDue, invoice.currency)} outstanding) emailed to ${recipients.to.join(', ')}`
    + `${recipients.cc.length ? `, cc ${recipients.cc.join(', ')}` : ''}${row.triggeredBy === 'user' ? `, sent now by ${row.requestedBy}` : ''}.`,
    { actor, changes: { reminder: { from: null, to: row.step } } });
  return { status: 'Sent', messageId: result.messageId ?? null, step: row.step };
}

/**
 * Records a failed attempt. Not final: the row stays claimed and shows the
 * error while the queue retries. Final: Failed with the reason, audited.
 */
export async function recordReminderFailure(reminderId, token, error, { final = true, now = new Date(), req = null } = {}) {
  const message = String(error?.message ?? error ?? 'Unknown error').slice(0, 2000);
  const row = await InvoiceReminder.findById(reminderId).lean();
  if (!row || row.status !== 'Claimed' || row.claimToken !== token) return null;
  const attempt = { at: now, outcome: final ? 'Failed' : 'Retrying', reason: message, triggeredBy: row.triggeredBy, by: row.requestedBy };
  if (!final) {
    await InvoiceReminder.updateOne({ _id: row._id }, { $set: { reason: `Retrying: ${message}` }, $push: { attempts: attempt } });
    return { final: false };
  }
  const code = error?.code && typeof error.code === 'string' ? error.code : 'DELIVERY_FAILED';
  const retryable = error instanceof ReminderError ? error.retryable : true;
  await finish(row, token, { status: 'Failed', code, reason: message, retryable }, attempt);
  const invoice = await Invoice.findById(row.invoice).lean();
  if (invoice) {
    await auditReminder(req, invoice, 'reminder_failed', `Reminder ${row.step} was not sent: ${message}`,
      { actor: row.triggeredBy === 'user' ? null : REMINDER_ACTOR, severity: 'warning', failed: true });
  }
  return { final: true };
}

/* ------------------------------------------------------------ controls */

async function loadForUser(user, id) {
  const access = await invoiceAccess(user);
  const invoice = await Invoice.findById(id).lean();
  if (!invoice) throw ApiError.notFound('That invoice could not be found.');
  await assertCanSee(access, invoice);
  return { access, invoice };
}

const canManage = (user) => userHasPermission(user, PERMISSIONS.INVOICES_MANAGE_REMINDERS);

/** Sends the appropriate reminder now. Once per IST day per invoice; failures are recorded and returned as errors. */
export async function sendNow(user, id, actor, { now = new Date(), req = null } = {}) {
  const { invoice } = await loadForUser(user, id);
  const { cfg } = await reminderSettings();
  const day = instantToDateKey(now);
  const client = await Client.findById(invoice.client).lean();
  const rows = await InvoiceReminder.find({ invoice: invoice._id }).lean();
  const plan = planReminders({ invoice, client, cfg, day, rows, retrySameDay: true });
  if (plan.stop && plan.stop.code !== 'PAST_STOP') throw ApiError.conflict(`No reminder can be sent: ${plan.stop.reason}`);
  if (plan.sentToday) {
    const at = plan.sentToday.sentAt ? nowTimeString(new Date(plan.sentToday.sentAt)) : '';
    throw new ApiError(409, `A reminder for ${invoice.number} was already sent today (${fmt(day)}${at ? ` at ${at} IST` : ''}, ${plan.sentToday.step}). Only one reminder goes out per day.`,
      { code: REMINDER_ALREADY_SENT_TODAY, errors: [{ field: 'sentAt', message: String(plan.sentToday.sentAt ?? '') }] });
  }
  if (rows.some((r) => r.status === 'Claimed')) throw ApiError.conflict('A reminder for this invoice is being sent right now. Reload in a minute.');

  let step = plan.due;
  if (step && plan.superseded.length) await supersede(invoice, plan.superseded, step, { now, req });
  if (!step) {
    const offset = daysPastDue(invoice.dueDate, day);
    // Today's manual reminder may be retried after a retryable failure (e.g. mail was just configured).
    const earlier = rows.find((r) => r.step === manualStep(day)) ?? null;
    if (earlier && !(earlier.status === 'Failed' && earlier.retryable)) {
      throw ApiError.conflict(`A reminder for ${invoice.number} was already attempted today (${earlier.status}${earlier.reason ? `: ${earlier.reason}` : ''}). Try again tomorrow.`);
    }
    step = { step: manualStep(day), kind: 'manual', offsetDays: offset, date: day, row: earlier };
  }
  const won = await claimStep(invoice, step, { day, now, triggeredBy: 'user', actor, retryRow: step.row });
  if (!won) throw ApiError.conflict('Another reminder for this invoice was claimed at the same moment. Reload to see it.');
  let result;
  try {
    result = await deliverReminder(won.reminderId, { token: won.token, now, req });
  } catch (error) {
    await recordReminderFailure(won.reminderId, won.token, error, { final: true, now, req });
    if (error instanceof ReminderError) throw new ApiError(error.statusCode, `The reminder was not sent: ${error.message}`, { code: error.code });
    throw new ApiError(502, `The reminder was not sent: ${error.message}`, { code: 'DELIVERY_FAILED' });
  }
  if (result.status === 'Skipped') {
    throw new ApiError(422, `The reminder was skipped: ${result.reason}.`, { code: result.code, errors: [{ field: 'reminder', message: result.reason }] });
  }
  return { reminder: presentRow(await InvoiceReminder.findById(won.reminderId).lean()), invoiceNumber: invoice.number };
}

export async function pause(user, id, reason, actor, { req = null } = {}) {
  const { invoice } = await loadForUser(user, id);
  if (!OPEN_RECEIVABLE_STATUSES.includes(invoice.status)) throw ApiError.conflict(`${invoice.number ?? 'This invoice'} is ${invoice.status}; reminders apply only to an issued invoice with a balance due.`);
  if (invoice.reminderPause?.paused) throw ApiError.conflict(`Reminders on ${invoice.number} are already paused (by ${invoice.reminderPause.by}: ${invoice.reminderPause.reason}).`);
  const at = new Date();
  const updated = await Invoice.findOneAndUpdate(
    { _id: invoice._id, 'reminderPause.paused': { $ne: true } },
    {
      $set: { reminderPause: { paused: true, reason, by: actor.name, byId: actor.id, at, resumedBy: null, resumedAt: null, resumeReason: null } },
      $push: { trail: { action: 'reminders_paused', fromStatus: null, toStatus: null, note: reason, by: actor.name, byId: actor.id, at } },
    },
    { new: true }
  ).lean();
  if (!updated) throw ApiError.conflict('Reminders were paused by someone else just now. Reload to see who.');
  await auditReminder(req, invoice, 'reminders_paused', `Payment reminders paused: ${reason}`, { severity: 'warning', changes: { remindersPaused: { from: false, to: true } } });
  return updated;
}

export async function resume(user, id, reason, actor, { req = null } = {}) {
  const { invoice } = await loadForUser(user, id);
  if (!invoice.reminderPause?.paused) throw ApiError.conflict(`Reminders on ${invoice.number} are not paused.`);
  const at = new Date();
  const updated = await Invoice.findOneAndUpdate(
    { _id: invoice._id, 'reminderPause.paused': true },
    {
      $set: { reminderPause: { ...invoice.reminderPause, paused: false, resumedBy: actor.name, resumedAt: at, resumeReason: reason } },
      $push: { trail: { action: 'reminders_resumed', fromStatus: null, toStatus: null, note: reason, by: actor.name, byId: actor.id, at } },
    },
    { new: true }
  ).lean();
  if (!updated) throw ApiError.conflict('Reminders were resumed by someone else just now.');
  await auditReminder(req, invoice, 'reminders_resumed', `Payment reminders resumed: ${reason}`, { severity: 'warning', changes: { remindersPaused: { from: true, to: false } } });
  return updated;
}

/* ------------------------------------------------------------ reads */

export function presentRow(r) {
  if (!r) return null;
  return {
    id: String(r._id ?? r.id), step: r.step, kind: r.kind, offsetDays: r.offsetDays, scheduledFor: r.scheduledFor, status: r.status,
    code: r.code, reason: r.reason, retryable: r.retryable, triggeredBy: r.triggeredBy, requestedBy: r.requestedBy,
    recipients: r.recipients ?? { to: [], cc: [], notes: [] }, subject: r.subject, messageId: r.messageId,
    sentAt: r.sentAt, sentOn: r.sentOn, attemptCount: r.attemptCount, attempts: r.attempts ?? [], createdAt: r.createdAt, finishedAt: r.finishedAt,
  };
}

/** The Reminders panel: schedule, next step or why none, recipients, history and what the caller may do. */
export async function overview(user, id, { now = new Date() } = {}) {
  const { invoice } = await loadForUser(user, id);
  const { cfg } = await reminderSettings();
  const day = instantToDateKey(now);
  const client = await Client.findById(invoice.client).lean();
  const rows = await InvoiceReminder.find({ invoice: invoice._id }).sort({ createdAt: -1 }).lean();
  const plan = planReminders({ invoice, client, cfg, day, rows });
  const byStep = new Map(rows.map((r) => [r.step, r]));
  const recipients = await recipientsFor(invoice, client, cfg);
  const manage = await canManage(user);
  const inFlight = rows.some((r) => r.status === 'Claimed');
  let blocked = null;
  if (!manage) blocked = 'Only finance (Manage Payment Reminders) can send a reminder.';
  else if (plan.stop && plan.stop.code !== 'PAST_STOP') blocked = plan.stop.reason;
  else if (plan.sentToday) blocked = `Already sent today${plan.sentToday.sentAt ? ` at ${nowTimeString(new Date(plan.sentToday.sentAt))} IST` : ''} (${plan.sentToday.step}); one reminder a day.`;
  else if (inFlight) blocked = 'A reminder is being sent right now.';
  else if (recipients.problem) blocked = `${recipients.problem.reason}; add it on the client record.`;
  const open = OPEN_RECEIVABLE_STATUSES.includes(invoice.status);
  return {
    invoiceId: String(invoice._id), number: invoice.number, dueDate: invoice.dueDate, today: day, sendTimeIST: cfg.sendTime,
    schedule: reminderSteps(invoice, cfg).map((s) => ({ ...s, status: byStep.get(s.step)?.status ?? null })),
    next: plan.next, stop: plan.stop,
    pause: invoice.reminderPause ?? { paused: false },
    client: client ? { id: String(client._id), name: client.name, remindersEnabled: client.remindersEnabled ?? null, remindersReason: client.remindersReason ?? '', contactEmail: client.contactEmail ?? '' } : null,
    recipients,
    history: rows.map(presentRow),
    delivery: { mail: mailStatus() },
    can: {
      manage,
      pause: manage && open && !invoice.reminderPause?.paused,
      resume: manage && Boolean(invoice.reminderPause?.paused),
      sendNow: !blocked,
      sendNowBlockedReason: blocked,
    },
  };
}

/** Flags for the invoice list and receivables: paused, no contact email, client opted out. */
export async function flagsFor(invoices) {
  const ids = [...new Set(invoices.map((i) => String(i.client?._id ?? i.client)))];
  const clients = new Map((await Client.find({ _id: { $in: ids } }).select('name contactEmail remindersEnabled').lean()).map((c) => [String(c._id), c]));
  return (invoice) => {
    const c = clients.get(String(invoice.client?._id ?? invoice.client));
    return {
      paused: Boolean(invoice.reminderPause?.paused),
      noContactEmail: !c || !isValidEmail(String(c.contactEmail ?? '')),
      clientOptedOut: c?.remindersEnabled === false,
      clientPreferenceUnset: Boolean(c) && c.remindersEnabled !== true && c.remindersEnabled !== false,
    };
  };
}

export function logDelivery(result, reminderId) {
  logger.info(`Payment reminder ${reminderId}: ${result.status}${result.reason ? ` (${result.reason})` : ''}`);
}

export default {
  claimDueReminders, deliverReminder, recordReminderFailure, releaseStaleClaims, sendNow, pause, resume, overview, flagsFor, recipientsFor,
  reminderSettings, ReminderError, REMINDER_ACTOR,
};
