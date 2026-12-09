/**
 * Payment-reminder schedule: pure date arithmetic on IST calendar days.
 *
 * Steps relative to the due date D (configurable in Settings › Invoicing):
 *   before-N   D − N  (courtesy)
 *   overdue-N  D + N
 *   repeat-N   every R days after the last overdue step, up to the stop day
 * Steps on or before the invoice date are dropped (short payment terms).
 *
 * `planReminders` decides what is due on a given day from the invoice, its
 * client, the stored reminder rows and the settings. It never reads the clock.
 */
import { OPEN_RECEIVABLE_STATUSES } from '../../models/invoice.model.js';
import { shiftDateKey, daysBetweenInclusive, instantToDateKey } from '../../utils/dates.js';

const fmt = (d) => (d ? d.split('-').reverse().join('/') : '');
export const manualStep = (day) => `manual-${day}`;

/** Settings › Invoicing → the schedule. */
export function scheduleConfig(invoicing = {}) {
  return {
    before: [...(invoicing.reminderBeforeDueDays ?? [])].map(Number).sort((a, b) => b - a),
    overdue: [...(invoicing.reminderOverdueDays ?? [])].map(Number).sort((a, b) => a - b),
    repeatEvery: Number(invoicing.reminderRepeatEveryDays ?? 0),
    stopAfter: Number(invoicing.reminderStopAfterDays ?? 0),
    sendTime: invoicing.reminderSendTimeIST || '09:00',
    financeEmail: invoicing.financeEmail || '',
  };
}

/** Every step of an invoice, in date order. */
export function reminderSteps({ dueDate, invoiceDate }, cfg) {
  if (!dueDate) return [];
  const steps = [];
  for (const n of cfg.before) steps.push({ step: `before-${n}`, kind: 'before', offsetDays: -n });
  for (const n of cfg.overdue) if (n <= cfg.stopAfter) steps.push({ step: `overdue-${n}`, kind: 'overdue', offsetDays: n });
  if (cfg.repeatEvery > 0) {
    const last = cfg.overdue.length ? Math.max(...cfg.overdue) : 0;
    for (let n = last + cfg.repeatEvery; n <= cfg.stopAfter; n += cfg.repeatEvery) {
      if (!cfg.overdue.includes(n)) steps.push({ step: `repeat-${n}`, kind: 'repeat', offsetDays: n });
    }
  }
  return steps
    .map((s) => ({ ...s, date: shiftDateKey(dueDate, s.offsetDays) }))
    .filter((s) => !invoiceDate || s.date > invoiceDate)
    .sort((a, b) => a.offsetDays - b.offsetDays);
}

/** Days past the due date on `day` (negative before it). */
export const daysPastDue = (dueDate, day) => (day >= dueDate ? daysBetweenInclusive(dueDate, day) - 1 : -(daysBetweenInclusive(day, dueDate) - 1));

/**
 * Why an invoice gets no reminders at all right now, or null.
 * `{ code, reason }`; the reason is shown on the invoice as is.
 */
export function stopReason(invoice, client, cfg, day) {
  if (!OPEN_RECEIVABLE_STATUSES.includes(invoice.status)) {
    const why = { Paid: 'Paid in full.', Cancelled: 'Cancelled (by a full credit note).' }[invoice.status] ?? `The invoice is ${invoice.status}, not issued.`;
    return { code: invoice.status === 'Paid' ? 'PAID' : invoice.status === 'Cancelled' ? 'CANCELLED' : 'NOT_ISSUED', reason: why };
  }
  if (!(Number(invoice.balanceDue) > 0.004)) return { code: 'NOTHING_OUTSTANDING', reason: 'Nothing is outstanding after payments, TDS and credit notes.' };
  if (!invoice.dueDate) return { code: 'NO_DUE_DATE', reason: 'The invoice has no due date.' };
  const pause = invoice.reminderPause;
  if (pause?.paused) return { code: 'PAUSED', reason: `Paused by ${pause.by ?? 'finance'} on ${fmt(pause.at ? instantToDateKey(pause.at) : '')}: ${pause.reason}` };
  if (!client) return { code: 'CLIENT_MISSING', reason: 'The client record no longer exists.' };
  if (client.remindersEnabled === false) return { code: 'CLIENT_OPTED_OUT', reason: `${client.name} has opted out of payment reminders${client.remindersReason ? `: ${client.remindersReason}` : '.'}` };
  if (client.remindersEnabled !== true) return { code: 'CLIENT_PREFERENCE_UNSET', reason: `${client.name}'s payment-reminder preference is not recorded (Clients › edit, or migration 018).` };
  if (daysPastDue(invoice.dueDate, day) > cfg.stopAfter) {
    return { code: 'PAST_STOP', reason: `More than ${cfg.stopAfter} days overdue: automatic reminders stopped after ${fmt(shiftDateKey(invoice.dueDate, cfg.stopAfter))}.` };
  }
  return null;
}

/**
 * What the schedule wants on `day`:
 *   due         the latest step dated on or before `day`, when it has no row
 *               yet or its row is a retryable failure not attempted today
 *   superseded  earlier steps with no row (missed days: recorded as Skipped)
 *   next        the next step still to come (today's pending step included)
 *   stop        why nothing is sent, or null
 */
export function planReminders({ invoice, client, cfg, day, rows = [], retrySameDay = false }) {
  const steps = reminderSteps(invoice, cfg);
  const byStep = new Map(rows.map((r) => [r.step, r]));
  const stop = stopReason(invoice, client, cfg, day);
  const result = { steps, stop, due: null, superseded: [], next: null, sentToday: rows.find((r) => r.status === 'Sent' && r.sentOn === day) ?? null };
  if (stop) return result;

  const past = steps.filter((s) => s.date <= day);
  const latest = past[past.length - 1] ?? null;
  if (latest) {
    const row = byStep.get(latest.step);
    // The schedule retries a failure once a day; "Send now" may retry it at once.
    if (!row || (row.status === 'Failed' && row.retryable && (retrySameDay || row.lastAttemptOn !== day))) {
      result.due = { ...latest, row: row ?? null };
      result.superseded = past.slice(0, -1).filter((s) => !byStep.has(s.step));
    }
  }
  const future = steps.find((s) => s.date > day) ?? null;
  result.next = result.due ? { step: result.due.step, date: day, catchUp: result.due.date < day } : future ? { step: future.step, date: future.date, catchUp: false } : null;
  return result;
}

export default { scheduleConfig, reminderSteps, planReminders, stopReason, daysPastDue, manualStep };
