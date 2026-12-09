/**
 * Payment reminders: the schedule (courtesy, overdue steps, repeats, stop),
 * IST day boundaries, missed-day catch-up, recipients, mail and PDF failures,
 * Send now, pause / resume, client opt-out, settings validation, audit rows
 * and migration 018 — against the real app on the in-memory store.
 *
 *   NODE_ENV=test node tests/verify-invoice-reminders.mjs
 *
 * Two workers racing on a real replica set and the unique index are in
 * verify-realdb.mjs.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { AuditLog, Project, Invoice, InvoiceReminder, SystemSettings, Client } = await import('../src/models/index.js');
const { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ROLES, PERMISSION_CATALOG } = await import('../src/config/permissions.js');
const { SAC_DESCRIPTIONS } = await import('../src/config/gst.india.js');
const { gstinCheckDigit } = await import('../src/config/billing.reference.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
const dates = await import('../src/utils/dates.js');
const gstScript = await import('../scripts/gst-sign-off.mjs');


const mail = await import('../src/services/mail.service.js');
const { invoicePdfFileName } = await import('../src/modules/invoices/invoice.pdf.js');
const schedule = await import('../src/modules/invoices/reminder.schedule.js');
const reminders = await import('../src/modules/invoices/reminder.service.js');
const { env } = await import('../src/config/env.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const show = (v) => JSON.stringify(v)?.slice(0, 700);
const shift = dates.shiftDateKey;
const at = (day, time = '09:30') => dates.appZoneInstant(day, time);

/* ================================================================ */
section('Schedule computation (pure)');
const cfg = schedule.scheduleConfig(DEFAULT_SETTINGS.invoicing);
const due = '2031-03-15';
const steps = schedule.reminderSteps({ dueDate: due, invoiceDate: '2031-02-13' }, cfg);
record('Default schedule: 3 days before, 1/7/15/30 overdue, then every 15 days to 90',
  steps.map((s) => `${s.step}@${s.date}`).join(' ') === [
    'before-3@2031-03-12', 'overdue-1@2031-03-16', 'overdue-7@2031-03-22', 'overdue-15@2031-03-30', 'overdue-30@2031-04-14',
    'repeat-45@2031-04-29', 'repeat-60@2031-05-14', 'repeat-75@2031-05-29', 'repeat-90@2031-06-13',
  ].join(' '), show(steps.map((s) => `${s.step}@${s.date}`)));
record('A step on or before the invoice date is dropped (two-day terms: no before-3)',
  schedule.reminderSteps({ dueDate: due, invoiceDate: '2031-03-13' }, cfg)[0].step === 'overdue-1');
const openInv = { status: 'Issued', balanceDue: 1000, dueDate: due, invoiceDate: '2031-02-13', reminderPause: { paused: false } };
const yesClient = { name: 'C', remindersEnabled: true };
const plan = (day, over = {}, rows = [], client = yesClient) => schedule.planReminders({ invoice: { ...openInv, ...over }, client, cfg, day, rows });
let p = plan('2031-03-11');
record('Before the courtesy day nothing is due; next is before-3', !p.due && p.next?.step === 'before-3' && p.next.date === '2031-03-12', show(p));
p = plan('2031-03-12');
record('On D−3 the courtesy reminder is due', p.due?.step === 'before-3' && !p.superseded.length);
const sentRow = (step, day) => ({ step, status: 'Sent', sentOn: day });
p = plan('2031-03-16', {}, [sentRow('before-3', '2031-03-12')]);
record('On D+1 overdue-1 is due', p.due?.step === 'overdue-1');
for (const [day, step] of [['2031-03-22', 'overdue-7'], ['2031-03-30', 'overdue-15'], ['2031-04-14', 'overdue-30'], ['2031-04-29', 'repeat-45'], ['2031-06-13', 'repeat-90']]) {
  const earlier = steps.filter((s) => s.date < day).map((s) => sentRow(s.step, s.date));
  p = plan(day, {}, earlier);
  record(`On ${day} ${step} is due`, p.due?.step === step && !p.superseded.length, show(p.due));
}
p = plan('2031-06-14', {}, steps.map((s) => sentRow(s.step, s.date)));
record('After 90 days overdue reminders stop', p.stop?.code === 'PAST_STOP' && !p.due && !p.next, show(p.stop));
p = plan('2031-03-17', {}, [sentRow('before-3', '2031-03-12'), sentRow('overdue-1', '2031-03-16')]);
record('Between steps nothing is due and the next is shown', !p.due && p.next?.step === 'overdue-7' && p.next.date === '2031-03-22');
p = plan('2031-04-20');
record('Missed days: only the latest step is due, the earlier ones are superseded',
  p.due?.step === 'overdue-30' && p.superseded.map((s) => s.step).join() === 'before-3,overdue-1,overdue-7,overdue-15', show({ due: p.due?.step, sup: p.superseded.map((s) => s.step) }));
const stopCase = (name, over, code, client = yesClient) => {
  const r = plan('2031-03-22', over, [], client);
  record(`Stops: ${name}`, r.stop?.code === code && !r.due && !r.next, show(r.stop));
};
stopCase('Paid', { status: 'Paid', balanceDue: 0 }, 'PAID');
stopCase('Cancelled (full credit note)', { status: 'Cancelled', balanceDue: 0 }, 'CANCELLED');
stopCase('credited or settled to zero while still open', { balanceDue: 0 }, 'NOTHING_OUTSTANDING');
stopCase('paused', { reminderPause: { paused: true, reason: 'Disputed hours', by: 'Rachel Green', at: new Date('2031-03-20T06:00:00Z') } }, 'PAUSED');
stopCase('client opted out', {}, 'CLIENT_OPTED_OUT', { name: 'C', remindersEnabled: false, remindersReason: 'Pays on a fixed cycle' });
stopCase('client preference never recorded', {}, 'CLIENT_PREFERENCE_UNSET', { name: 'C' });
const failedToday = { step: 'overdue-7', status: 'Failed', retryable: true, lastAttemptOn: '2031-03-22' };
record('A retryable failure is retried on a later day, not again the same day',
  !plan('2031-03-22', {}, [failedToday]).due && plan('2031-03-23', {}, [failedToday]).due?.row?.step === 'overdue-7');
record('A skipped step (no contact email) is not retried',
  !plan('2031-03-23', {}, [{ step: 'overdue-7', status: 'Skipped', retryable: false }]).due);

/* ================================================================ */
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;
async function call(method, urlPath, token, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsedBody = null;
  try { parsedBody = text ? JSON.parse(text) : null; } catch { parsedBody = text; }
  return { status: res.status, body: parsedBody };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;
const SUPER = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const PAY = await login('rachel.green@company.com');
const PM = await login('priya.nair@company.com');
const today = dates.todayKey();

section('Permissions');
const holds = (role, key) => (DEFAULT_ROLE_PERMISSIONS[role] ?? []).includes(key);
record('invoices.manage_reminders is in the Billing catalogue, held by Super Admin and Payroll Manager only',
  PERMISSION_CATALOG.some((c) => c.key === 'invoices.manage_reminders' && c.category === 'Billing')
  && holds(ROLES.SUPER_ADMIN, PERMISSIONS.INVOICES_MANAGE_REMINDERS) && holds(ROLES.PAYROLL_MANAGER, PERMISSIONS.INVOICES_MANAGE_REMINDERS)
  && Object.keys(DEFAULT_ROLE_PERMISSIONS).filter((r) => holds(r, PERMISSIONS.INVOICES_MANAGE_REMINDERS)).length === 2);

/* ── issue two invoices to work with ─────────────────────────────── */
await gstScript.signOff({ rates: Object.fromEntries(Object.keys(SAC_DESCRIPTIONS).map((s) => [s, 18])), source: 'Test sign-off for the reminder suite', by: 'Test Finance' });
const settingsDoc = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { organization: { ...settingsDoc.organization, gstin: `23AAKCA4321B1Z${gstinCheckDigit('23AAKCA4321B1Z')}` } } });
await invalidateSettingsCache();
const invoicingBody = { ...settingsDoc.invoicing, bankAccountName: 'AL KHOMASI SOFTWARE PRIVATE LIMITED', bankName: 'Test Bank', bankAccountNumber: '123456789012', bankIfsc: 'TEST0001234', bankBranch: 'Gwalior' };
delete invoicingBody._id;

section('Settings › Invoicing: reminder fields are validated');
const bad = async (name, over, pattern) => {
  const r = await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, ...over });
  record(`Refused: ${name}`, r.status === 422 && pattern.test(JSON.stringify(r.body)), `${r.status} ${show(r.body?.errors)}`);
};
await bad('a duplicate overdue day', { reminderOverdueDays: [1, 7, 7, 30] }, /listed twice/);
await bad('a fractional day', { reminderOverdueDays: [1, 7.5] }, /whole number/);
await bad('a courtesy reminder 45 days before', { reminderBeforeDueDays: [45] }, /at most 30/);
await bad('an overdue step after the stop day', { reminderOverdueDays: [1, 120], reminderStopAfterDays: 90 }, /after the day reminders stop/);
await bad('repeating every 2 days', { reminderRepeatEveryDays: 2 }, /5 to 90 days/);
await bad('a malformed finance mailbox', { financeEmail: 'accounts@' }, /finance mailbox/);
await bad('a send time of 25:00', { reminderSendTimeIST: '25:00' }, /24-hour/);
let r = await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, financeEmail: 'Accounts@AlKhomasi.example' });
record('The schedule and the finance mailbox save (lower-cased) and are audited', r.status === 200 && r.body.data.invoicing.financeEmail === 'accounts@alkhomasi.example'
  && r.body.data.invoicing.reminderOverdueDays.join() === '1,7,15,30' && await AuditLog.exists({ action: 'settings.update', entityId: 'invoicing', description: /financeEmail/ }), show(r.body?.data?.invoicing));
invoicingBody.financeEmail = 'accounts@alkhomasi.example';
r = await call('GET', '/invoices/config', PAY);
record('Config status reports reminder delivery honestly: mail and worker not available here', r.status === 200
  && r.body.data.reminders.financeEmail === 'accounts@alkhomasi.example' && r.body.data.reminders.delivery.available === false
  && r.body.data.reminders.delivery.reasons.some((x) => /Email is not configured/.test(x)) && r.body.data.reminders.delivery.reasons.some((x) => /Redis/.test(x)), show(r.body?.data?.reminders));

const drafts = (await call('GET', '/invoices?status=Draft&limit=50', PAY)).body.data;
const P1 = await Project.findOne({ name: 'Narmada ERP Rollout' }).lean();
const tmDraft = drafts.find((d) => d.projectId === String(P1._id));
await call('POST', `/invoices/${tmDraft.id}/submit`, PM, {});
await call('POST', `/invoices/${tmDraft.id}/approve`, PAY, {});
r = await call('POST', `/invoices/${tmDraft.id}/issue`, PAY, {});
const issued = r.body?.data;
record('Setup: a T&M invoice is issued with its bank snapshot', r.status === 200 && issued.bank.ifsc === 'TEST0001234', `${r.status} ${r.body?.message}`);
const base = await Invoice.findById(issued.id).lean();
const narmada = await Client.findById(base.client).lean();

let seq = 0;
/** An issued invoice like the real one, with its own number and dates. */
async function makeInvoice(over = {}) {
  const { _id, __v, createdAt, updatedAt, ...rest } = base;
  void _id; void __v; void createdAt; void updatedAt;
  seq += 1;
  const doc = await Invoice.create({
    ...rest, number: `AK/RT/${String(seq).padStart(4, '0')}`, trail: [], payments: [], tds: [], amountPaid: 0, tdsTotal: 0, creditedTotal: 0,
    status: 'Issued', balanceDue: rest.totals.total, reminderPause: { paused: false }, emails: [], ...over,
  });
  return Invoice.findById(doc._id).lean();
}
const sent = [];
const fakeTransport = { async send(message) { sent.push(message); message.messageId = `ses-${sent.length}`; return { messageId: message.messageId }; } };
function mailOn() { env.mail.from = 'billing@alkhomasi.example'; env.mail.host = 'smtp.example.test'; mail.setMailTransport(fakeTransport); }
function mailOff() { env.mail.from = ''; env.mail.host = ''; mail.setMailTransport(null); }
const rowsOf = async (id) => InvoiceReminder.find({ invoice: id }).lean();
const rowOf = async (id, step) => InvoiceReminder.findOne({ invoice: id, step }).lean();

/** One worker tick at `now`: claim, deliver each claim, record failures as final (the queue's last attempt). */
async function tick(now) {
  const claimed = await reminders.claimDueReminders(now);
  const out = [];
  for (const c of claimed) {
    try { out.push({ ...c, ...(await reminders.deliverReminder(c.reminderId, { token: c.token, now })) }); } catch (error) {
      await reminders.recordReminderFailure(c.reminderId, c.token, error, { final: true, now });
      out.push({ ...c, status: 'Failed', error });
    }
  }
  return out;
}

/* ================================================================ */
section('Delivery: mail not configured, then sent with the real invoice PDF');
mailOff();
const A = await makeInvoice({ invoiceDate: '2030-01-01', dueDate: '2030-01-31' });
let out = await tick(at('2030-02-01'));
let row = await rowOf(A._id, 'overdue-1');
record('Mail unconfigured: the due step is recorded Failed with the reason, never Sent', row?.status === 'Failed' && row.code === 'MAIL_NOT_CONFIGURED'
  && /mail service is not configured/.test(row.reason) && row.retryable === true && !sent.length && out.length === 1, show(row));
record('…with the recipients it would have used', row.recipients.to[0] === narmada.contactEmail && row.recipients.cc.includes('accounts@alkhomasi.example'), show(row.recipients));
record('…and audited as a failure', await AuditLog.exists({ action: 'invoice.reminder_failed', entityId: String(A._id), status: 'Failure' }));
out = await tick(at('2030-02-01', '15:00'));
record('The same day it is not retried', !out.length && (await rowOf(A._id, 'overdue-1')).attemptCount === 1);
mailOn();
out = await tick(at('2030-02-03'));
row = await rowOf(A._id, 'overdue-1');
const msg = sent.find((m) => m.subject.includes(A.number));
record('Next day it is sent: Sent, with the SMTP message id and the IST day', row?.status === 'Sent' && row.messageId === msg?.messageId && row.sentOn === '2030-02-03' && row.attemptCount === 2, show(row));
record('To the client billing contact; CC the project manager and the finance mailbox', msg?.to.join() === narmada.contactEmail
  && msg.cc.includes('priya.nair@company.com') && msg.cc.includes('accounts@alkhomasi.example') && /\r\nCc: /.test(msg.raw) && msg.replyTo === 'accounts@alkhomasi.example', show({ to: msg?.to, cc: msg?.cc, replyTo: msg?.replyTo }));
const fmtD = (d) => d.split('-').reverse().join('/');
record('Overdue subject: number, outstanding in ₹ (en-IN), due date DD/MM/YYYY and days overdue',
  msg.subject === `Payment overdue: Invoice ${A.number} — ₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(A.balanceDue)} was due 31/01/2030 (3 days overdue)`, msg.subject);
const pdfName = invoicePdfFileName(A);
record('The real invoice PDF (the GET /invoices/:id/pdf renderer) is attached as an application/pdf MIME part', msg.attachments.length === 1
  && msg.attachments[0].contentType === 'application/pdf' && msg.attachments[0].filename === pdfName && msg.raw.includes(`Content-Type: application/pdf; name="${pdfName}"`)
  && msg.attachments[0].content.subarray(0, 5).toString() === '%PDF-' && msg.attachments[0].content.length > 2000, `${pdfName} ${msg.attachments[0]?.content?.length}`);
record('Plain-text and HTML parts, with the figures and the snapshotted bank details', /text\/plain/.test(msg.raw) && /text\/html/.test(msg.raw)
  && msg.text.includes(`Invoice date: ${fmtD(A.invoiceDate)}`) && msg.text.includes('TDS recorded: ₹0.00') && msg.text.includes('IFSC: TEST0001234')
  && msg.text.includes('Account number: 123456789012') && msg.text.includes('accounts@alkhomasi.example') && msg.html.includes('TEST0001234') && !/undefined|null|NaN/.test(msg.text), msg.text);
record('Sending is audited with the step and recipients', await AuditLog.exists({ action: 'invoice.reminder_sent', entityId: String(A._id), description: /overdue-1/ }));

section('Courtesy reminder before the due date');
const B = await makeInvoice({ invoiceDate: '2030-05-01', dueDate: '2030-05-31' });
await tick(at('2030-05-28'));
const courtesy = sent.find((m) => m.subject.includes(B.number));
record('D−3: courtesy wording "Payment reminder … due DD/MM/YYYY"', (await rowOf(B._id, 'before-3'))?.status === 'Sent'
  && /^Payment reminder: Invoice AK\/RT\/0002 — ₹[\d,]+\.\d{2} due 31\/05\/2030$/.test(courtesy?.subject) && /falls due for payment on 31\/05\/2030, in 3 days/.test(courtesy.text), courtesy?.subject);

section('IST day boundaries');
await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, reminderSendTimeIST: '00:15' });
const C = await makeInvoice({ invoiceDate: '2026-10-01', dueDate: '2026-10-31' });
out = await tick(new Date('2026-10-31T18:40:00Z'));
record('00:10 IST on 01/11 (before the 00:15 send time): nothing is claimed', !(await rowsOf(C._id)).some((x) => x.step === 'overdue-1'));
out = await tick(new Date('2026-10-31T18:50:00Z'));
row = await rowOf(C._id, 'overdue-1');
record('Due 31/10: overdue-1 goes on 01/11 IST at 00:20 although the UTC date is still 31/10', row?.status === 'Sent' && row.scheduledFor === '2026-11-01' && row.sentOn === '2026-11-01', show(row));
const D = await makeInvoice({ invoiceDate: '2027-01-01', dueDate: '2027-01-31' });
out = await tick(new Date('2027-01-31T18:00:00Z'));
record('…and 23:30 IST on the due day itself is not yet overdue', !(await rowsOf(D._id)).some((x) => x.step === 'overdue-1') && (await rowsOf(D._id)).length === 1);
await call('PUT', '/settings/invoicing', SUPER, invoicingBody);
out = await tick(at('2027-02-01', '08:59'));
record('Before the 09:00 IST send time nothing goes out', !out.length && !(await rowsOf(D._id)).some((x) => x.step === 'overdue-1'));

section('Missed days: catch-up sends only the latest step');
const E = await makeInvoice({ invoiceDate: '2029-01-01', dueDate: '2029-01-31' });
const before = sent.length;
out = await tick(at('2029-03-12'));
const eRows = await rowsOf(E._id);
const stepStatus = Object.fromEntries(eRows.map((x) => [x.step, x.status]));
record('40 days overdue after the worker was down: overdue-30 sent once, the four earlier steps Skipped "superseded"',
  stepStatus['overdue-30'] === 'Sent' && ['before-3', 'overdue-1', 'overdue-7', 'overdue-15'].every((s) => stepStatus[s] === 'Skipped')
  && eRows.filter((x) => x.code === 'SUPERSEDED').every((x) => /Superseded by overdue-30/.test(x.reason)) && sent.length - before === 1
  && /40 days overdue/.test(sent[sent.length - 1].subject), show(stepStatus));
out = await tick(at('2029-03-12', '18:00'));
record('A second tick the same day sends nothing more', (await rowsOf(E._id)).length === 5 && sent.length - before === 1);
record('Skipped steps are audited', (await AuditLog.countDocuments({ action: 'invoice.reminder_skipped', entityId: String(E._id) })) === 4);
const raceInv = await makeInvoice({ invoiceDate: '2028-01-01', dueDate: '2028-01-31' });
const [c1, c2, c3] = await Promise.all([1, 2, 3].map(() => reminders.claimDueReminders(at('2028-02-08'))));
const raceClaims = [...c1, ...c2, ...c3];
record('Three ticks at once claim overdue-7 once (the (invoice, step) row is the claim)', raceClaims.length === 1
  && (await InvoiceReminder.countDocuments({ invoice: raceInv._id, step: 'overdue-7' })) === 1, show(raceClaims));
for (const c of raceClaims) await reminders.deliverReminder(c.reminderId, { token: c.token, now: at('2028-02-08') });
let dup = null;
try { await InvoiceReminder.create({ invoice: raceInv._id, invoiceNumber: raceInv.number, step: 'overdue-7', kind: 'overdue', scheduledFor: '2028-02-07', status: 'Claimed', triggeredBy: 'schedule' }); } catch (e) { dup = e; }
record('…and a second row for the same step is refused by the unique index', dup?.code === 11000);

section('Recipients');
const noMail = await Client.create({
  ...Object.fromEntries(Object.entries(narmada).filter(([k]) => !['_id', '__v', 'createdAt', 'updatedAt'].includes(k))),
  name: 'Reminder Test Client', nameKey: 'reminder test client', contactEmail: 'pending@reminder.example',
});
await Client.updateOne({ _id: noMail._id }, { $set: { contactEmail: '' } });
const F = await makeInvoice({ client: noMail._id, invoiceDate: '2032-01-01', dueDate: '2032-01-31' });
const sentBeforeF = sent.length;
await tick(at('2032-02-01'));
row = await rowOf(F._id, 'overdue-1');
record('No billing contact email: Skipped with "Client has no billing contact email", nothing sent', row?.status === 'Skipped' && row.reason === 'Client has no billing contact email'
  && row.code === 'NO_CONTACT_EMAIL' && sent.length === sentBeforeF, show(row));
r = await call('GET', '/invoices/receivables', PAY);
const fRow = r.body?.data?.invoices?.find((i) => i.id === String(F._id));
record('…flagged on the receivables list', fRow?.reminderFlags?.noContactEmail === true, show(fRow?.reminderFlags));
r = await call('GET', `/invoices/${F._id}`, PAY);
record('…and on the invoice', r.body?.data?.reminderFlags?.noContactEmail === true);
r = await call('GET', `/invoices/${F._id}/reminders`, PAY);
record('…the panel says why Send now is disabled', r.status === 200 && r.body.data.can.sendNow === false && /no billing contact email/.test(r.body.data.can.sendNowBlockedReason), show(r.body?.data?.can));
await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, financeEmail: '' });
const G = await makeInvoice({ invoiceDate: '2033-01-01', dueDate: '2033-01-31' });
await tick(at('2033-02-01'));
row = await rowOf(G._id, 'overdue-1');
const gMsg = sent.find((m) => m.subject.includes(G.number));
record('Finance mailbox unset: CC the project manager only, and the row says so', row?.status === 'Sent' && gMsg.cc.join() === 'priya.nair@company.com'
  && row.recipients.notes.some((n) => /finance mailbox is not set/.test(n)) && /please reply to this email/.test(gMsg.text), show(row?.recipients));
await call('PUT', '/settings/invoicing', SUPER, invoicingBody);

section('Stop conditions at send time');
const H = await makeInvoice({ invoiceDate: '2034-01-01', dueDate: '2034-01-31' });
const [claimH] = (await reminders.claimDueReminders(at('2034-02-01'))).filter(async () => true);
await Invoice.updateOne({ _id: H._id }, { $set: { status: 'Paid', balanceDue: 0 } });
const resH = await reminders.deliverReminder(claimH.reminderId, { token: claimH.token, now: at('2034-02-01') });
record('Paid between claim and send: Skipped "Paid in full", not sent', resH.status === 'Skipped' && (await rowOf(H._id, 'overdue-1')).reason === 'Paid in full', show(resH));

/* ================================================================ */
section('Send now (finance, over HTTP, real today)');
mailOff();
const N = await makeInvoice({ invoiceDate: shift(today, -40), dueDate: shift(today, -10) });
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, PM);
record('A project manager cannot send a reminder', r.status === 403);
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, HR);
record('HR Admin (read-only invoices) cannot either', r.status === 403);
r = await call('GET', `/invoices/${N._id}/reminders`, HR);
record('…the panel shows HR why the button is disabled', r.status === 200 && r.body.data.can.sendNow === false && /Only finance/.test(r.body.data.can.sendNowBlockedReason));
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, PAY);
let nRows = await rowsOf(N._id);
record('Mail unconfigured: a clear 503 and the attempt is in the history as Failed', r.status === 503 && r.body?.code === 'MAIL_NOT_CONFIGURED' && /not sent/.test(r.body.message)
  && nRows.some((x) => x.step === 'overdue-7' && x.status === 'Failed' && x.triggeredBy === 'user' && x.requestedBy === 'Rachel Green'), `${r.status} ${show(r.body)} ${show(nRows.map((x) => [x.step, x.status]))}`);
record('…earlier missed steps are recorded as superseded', ['before-3', 'overdue-1'].every((s) => nRows.find((x) => x.step === s)?.code === 'SUPERSEDED'));
mailOn();
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, PAY);
nRows = await rowsOf(N._id);
record('Configured: Send now retries the failed step and sends it', r.status === 200 && r.body.data.step === 'overdue-7' && r.body.data.status === 'Sent'
  && nRows.filter((x) => x.status === 'Sent').length === 1, `${r.status} ${show(r.body)}`);
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, PAY);
record('A second Send now the same IST day: 409 with when it was sent', r.status === 409 && r.body?.code === 'REMINDER_ALREADY_SENT_TODAY' && /already sent today/.test(r.body.message) && / IST/.test(r.body.message), show(r.body));
r = await call('GET', `/invoices/${N._id}/reminders`, PAY);
record('The panel: history, next step and the disabled reason', r.status === 200 && r.body.data.history.length === 3 && r.body.data.next?.step === 'overdue-15'
  && r.body.data.can.sendNow === false && /Already sent today/.test(r.body.data.can.sendNowBlockedReason), show({ next: r.body?.data?.next, can: r.body?.data?.can }));
// A manual reminder that failed (mail unconfigured) can be retried the same day once mail works.
const M0 = await makeInvoice({ invoiceDate: shift(today, -2), dueDate: shift(today, 28) });
mailOff();
r = await call('POST', `/invoices/${M0._id}/reminders/send-now`, PAY);
record('Manual Send now without mail: 503, recorded Failed', r.status === 503 && (await rowsOf(M0._id)).some((x) => x.step === `manual-${today}` && x.status === 'Failed'), `${r.status} ${show(r.body)}`);
r = await call('POST', `/invoices/${M0._id}/reminders/send-now`, PAY);
record('…a second try while mail is still off fails the same way (not "claimed at the same moment")', r.status === 503 && !/same moment/.test(r.body?.message), `${r.status} ${show(r.body)}`);
mailOn();
r = await call('POST', `/invoices/${M0._id}/reminders/send-now`, PAY);
const m0Rows = await rowsOf(M0._id);
record('…and once mail works the same manual row is retried and Sent', r.status === 200 && r.body.data.status === 'Sent' && m0Rows.length === 1 && m0Rows[0].status === 'Sent', `${r.status} ${show(r.body)} ${show(m0Rows.map((x) => [x.step, x.status]))}`);
const M = await makeInvoice({ invoiceDate: shift(today, -5), dueDate: shift(today, 25) });
r = await call('POST', `/invoices/${M._id}/reminders/send-now`, SUPER);
record('With no step due yet, Send now sends a manual reminder for today', r.status === 200 && r.body.data.step === `manual-${today}` && r.body.data.kind === 'manual', show(r.body));
record('…audited with who sent it', await AuditLog.exists({ action: 'invoice.reminder_sent', entityId: String(M._id), actorName: 'Eleanor Vance' }));

section('Pause and resume');
r = await call('POST', `/invoices/${N._id}/reminders/pause`, PAY, {});
record('Pausing needs a reason', r.status === 422);
r = await call('POST', `/invoices/${N._id}/reminders/pause`, PM, { reason: 'Client disputes two days of hours' });
record('A project manager cannot pause', r.status === 403);
r = await call('POST', `/invoices/${N._id}/reminders/pause`, PAY, { reason: 'Client disputes two days of hours' });
record('Finance pauses with a reason; the panel shows who, when and why', r.status === 200 && r.body.data.pause.paused === true && r.body.data.pause.by === 'Rachel Green'
  && r.body.data.stop?.code === 'PAUSED' && /Client disputes two days of hours/.test(r.body.data.stop.reason) && r.body.data.can.sendNow === false, show(r.body?.data?.stop));
const paused = await makeInvoice({ invoiceDate: '2035-01-01', dueDate: '2035-01-31', reminderPause: { paused: true, reason: 'Payment promised by 10/02', by: 'Rachel Green', at: new Date() } });
await tick(at('2035-02-01'));
record('A paused invoice gets no scheduled reminder', (await rowsOf(paused._id)).length === 0);
r = await call('POST', `/invoices/${N._id}/reminders/send-now`, PAY);
record('…nor a Send now', r.status === 409 && /Paused/.test(r.body?.message));
r = await call('GET', '/invoices/receivables', PAY);
record('The receivables list flags it "paused"', r.body?.data?.invoices?.find((i) => i.id === String(N._id))?.reminderFlags?.paused === true);
r = await call('POST', `/invoices/${N._id}/reminders/resume`, PAY, { reason: 'Dispute resolved on a call with the client' });
record('Resume (with a reason) lifts it', r.status === 200 && r.body.data.pause.paused === false && r.body.data.pause.resumedBy === 'Rachel Green' && !r.body.data.stop);
record('Pause and resume are audited and on the invoice trail', await AuditLog.exists({ action: 'invoice.reminders_paused', entityId: String(N._id) })
  && await AuditLog.exists({ action: 'invoice.reminders_resumed', entityId: String(N._id) })
  && (await Invoice.findById(N._id).lean()).trail.some((t) => t.action === 'reminders_paused' && t.note === 'Client disputes two days of hours'));

section('Client opt-out');
const clientBody = (c, over) => ({
  name: c.name, legalName: c.legalName, type: c.type, gstin: c.gstin, pan: c.pan, billingAddress: { ...c.billingAddress, stateCode: undefined },
  country: c.country, currency: c.currency, contactName: c.contactName, contactEmail: c.contactEmail, contactPhone: c.contactPhone, paymentTermsDays: c.paymentTermsDays, ...over,
});
r = await call('PUT', `/clients/${narmada._id}`, PAY, clientBody(narmada, { remindersEnabled: false }));
record('Turning reminders off needs a reason', r.status === 422 && /reason/.test(r.body?.message), show(r.body));
r = await call('PUT', `/clients/${narmada._id}`, PM, clientBody(narmada, { remindersEnabled: false, remindersReason: 'x' }));
record('A project manager cannot change it (clients.manage)', r.status === 403);
r = await call('PUT', `/clients/${narmada._id}`, PAY, clientBody(narmada, { remindersEnabled: false, remindersReason: 'Pays on a fixed monthly cycle; reminders upset their AP team' }));
record('Finance opts the client out with a reason, stamped with who', r.status === 200 && r.body.data.remindersEnabled === false && r.body.data.remindersChangedBy === 'Rachel Green', show(r.body?.data));
record('…audited as its own row', await AuditLog.exists({ action: 'client.reminders_off', entityId: String(narmada._id), description: /fixed monthly cycle/ }));
const optedInv = await makeInvoice({ invoiceDate: '2036-01-01', dueDate: '2036-01-31' });
await tick(at('2036-02-01'));
record('An opted-out client\'s invoice gets no reminder', (await rowsOf(optedInv._id)).length === 0);
r = await call('GET', `/invoices/${N._id}/reminders`, PAY);
record('…the panel says the client opted out, with the reason', r.body?.data?.stop?.code === 'CLIENT_OPTED_OUT' && /fixed monthly cycle/.test(r.body.data.stop.reason));
r = await call('GET', '/invoices/receivables', PAY);
record('…and the receivables list flags it', r.body?.data?.invoices?.find((i) => i.id === String(N._id))?.reminderFlags?.clientOptedOut === true);
r = await call('PUT', `/clients/${narmada._id}`, PAY, clientBody(narmada, {}));
record('An edit that does not mention reminders keeps the choice', r.status === 200 && r.body.data.remindersEnabled === false);
r = await call('PUT', `/clients/${narmada._id}`, PAY, clientBody(narmada, { remindersEnabled: true, remindersReason: 'Agreed with their AP team' }));
record('Back on, audited', r.status === 200 && r.body.data.remindersEnabled === true && await AuditLog.exists({ action: 'client.reminders_on', entityId: String(narmada._id) }));

section('Paid through payments and TDS stops reminders');
const pt = await makeInvoice({ invoiceDate: shift(today, -40), dueDate: shift(today, -10) });
const half = Math.round(pt.totals.total / 2);
const tdsAmt = Math.round(pt.totals.taxable * 0.1);
await call('POST', `/invoices/${pt._id}/payments`, PAY, { date: today, amount: half, mode: 'NEFT', reference: 'UTR-REM-1' });
await call('POST', `/invoices/${pt._id}/tds`, PAY, { section: '194J', ratePercent: 10, amount: tdsAmt, deductedOn: today, certificateStatus: 'Pending' });
r = await call('GET', `/invoices/${pt._id}/reminders`, PAY);
record('Partly paid: reminders continue on the balance', r.body?.data?.stop === null && r.body.data.can.sendNow === true, show(r.body?.data?.stop));
const rest = (await Invoice.findById(pt._id).lean()).balanceDue;
await call('POST', `/invoices/${pt._id}/payments`, PAY, { date: today, amount: rest, mode: 'RTGS', reference: 'UTR-REM-2' });
r = await call('GET', `/invoices/${pt._id}/reminders`, PAY);
record('Payments + TDS settle it: Paid, no next reminder, Send now refused', r.body?.data?.stop?.code === 'PAID' && r.body.data.next === null && r.body.data.can.sendNow === false, show(r.body?.data?.stop));
r = await call('POST', `/invoices/${pt._id}/reminders/send-now`, PAY);
record('…the API refuses it too', r.status === 409);

section('Audit');
const actions = new Set((await AuditLog.find({ action: /reminder/ }).lean()).map((a) => a.action));
record('Every send, skip, failure, pause, resume and opt-out is audited',
  ['invoice.reminder_sent', 'invoice.reminder_failed', 'invoice.reminder_skipped', 'invoice.reminders_paused', 'invoice.reminders_resumed', 'client.reminders_off', 'client.reminders_on'].every((a) => actions.has(a)), show([...actions]));
const sysRow = await AuditLog.findOne({ action: 'invoice.reminder_sent', entityId: String(A._id) }).lean();
record('…scheduled sends under the "Payment reminders" system actor', sysRow?.actorName === 'Payment reminders' && sysRow.actorRole === 'System', show(sysRow));
record('Nothing is ever recorded Sent without a message accepted by the transport',
  (await InvoiceReminder.find({ status: 'Sent' }).lean()).every((x) => sent.some((m) => m.messageId === x.messageId)));

/* ================================================================ */
section('An undecided client preference');
await Client.updateMany({}, { $unset: { remindersEnabled: '', remindersChangedBy: '', remindersChangedAt: '' } });
r = await call('GET', `/invoices/${N._id}/reminders`, PAY);
record('A client whose reminder preference is not recorded gets nothing sent', r.body?.data?.stop?.code === 'CLIENT_PREFERENCE_UNSET', show(r.body?.data?.stop));
r = await call('GET', '/clients?limit=50', PAY);
record('The API never shows an internal marker field', r.status === 200 && r.body.data.every((c) => !('remindersMigrationBackup' in c)));

mailOff();
console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
await new Promise((res2) => server.close(res2));
realExit(failed ? 1 : 0);
