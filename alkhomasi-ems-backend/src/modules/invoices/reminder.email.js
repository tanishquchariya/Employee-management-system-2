/**
 * The payment-reminder email: subject, plain text and HTML, built only from
 * what is recorded on the invoice (its snapshotted parties and bank account,
 * its payments, TDS and credit notes). Amounts are in the invoice currency;
 * an export reminder adds the INR equivalent at the invoice's recorded rate.
 */
import { formatInvoiceAmount, formatExchangeRate } from '../../utils/invoiceCurrency.js';
import { toInr } from '../../engines/invoice.engine.js';
import { escapeHtml as e } from './invoice.document.js';
import { daysPastDue } from './reminder.schedule.js';

const fmt = (d) => (d ? d.split('-').reverse().join('/') : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Bank fields every issued invoice must carry; missing ones are a refusal, never a blank line. */
export function bankProblems(invoice) {
  const b = invoice.bank ?? {};
  const required = [['accountName', 'account name'], ['bankName', 'bank name'], ['accountNumber', 'account number'], ['ifsc', 'IFSC']];
  if (invoice.kind === 'ExportInvoice') required.push(['swift', 'SWIFT/BIC code']);
  return required.filter(([k]) => !b[k]).map(([, label]) => label);
}

/**
 * `{ subject, text, html }` for one reminder of `invoice` on IST day `day`.
 * `organizationName` signs it; `financeEmail` is the contact for queries.
 */
export function buildReminderEmail({ invoice, day, organizationName, financeEmail, attachmentName }) {
  const c = invoice.currency;
  const money = (n) => formatInvoiceAmount(n, c);
  const late = daysPastDue(invoice.dueDate, day);
  const overdue = late > 0;
  const supplier = invoice.supplier?.legalName || invoice.supplier?.name || organizationName;
  const signer = organizationName || supplier;
  const outstanding = money(invoice.balanceDue);

  const subject = overdue
    ? `Payment overdue: Invoice ${invoice.number} — ${outstanding} was due ${fmt(invoice.dueDate)} (${plural(late, 'day')} overdue)`
    : `Payment reminder: Invoice ${invoice.number} — ${outstanding} due ${fmt(invoice.dueDate)}`;

  const until = -late;
  const opening = overdue
    ? `Our records show that invoice ${invoice.number} dated ${fmt(invoice.invoiceDate)} was due for payment on ${fmt(invoice.dueDate)} and is now ${plural(late, 'day')} overdue. We would be grateful if you could arrange payment of the outstanding amount at the earliest.`
    : `This is a courtesy reminder that invoice ${invoice.number} dated ${fmt(invoice.invoiceDate)} falls due for payment on ${fmt(invoice.dueDate)}${until === 0 ? ', today' : `, in ${plural(until, 'day')}`}.`;

  const figures = [
    ['Invoice number', invoice.number],
    ['Invoice date', fmt(invoice.invoiceDate)],
    ['Due date', fmt(invoice.dueDate)],
    ['Invoice total', money(invoice.totals?.total)],
    ...(invoice.creditedTotal > 0 ? [['Credit notes', money(invoice.creditedTotal)]] : []),
    ['Received so far', money(invoice.amountPaid ?? 0)],
    ...(invoice.kind === 'TaxInvoice' ? [['TDS recorded', money(invoice.tdsTotal ?? 0)]] : []),
    ['Outstanding', outstanding],
  ];
  let inrNote = null;
  if (c !== 'INR') {
    const rate = invoice.exchangeRate ?? {};
    const inr = toInr(invoice.balanceDue, rate.rate);
    inrNote = inr === null
      ? null
      : `For reference, the outstanding amount is ${formatInvoiceAmount(inr, 'INR')} at the rate recorded on the invoice (1 ${c} = ${formatExchangeRate(rate.rate)}, ${rate.source}, ${fmt(rate.asOf)}). Please pay in ${c}.`;
  }

  const b = invoice.bank ?? {};
  const bank = [
    ['Account name', b.accountName], ['Bank', b.bankName], ...(b.branch ? [['Branch', b.branch]] : []),
    ['Account number', b.accountNumber], ['IFSC', b.ifsc], ...(b.swift ? [['SWIFT/BIC', b.swift]] : []),
  ];
  const contact = financeEmail
    ? `For any queries about this invoice, please write to ${financeEmail}.`
    : 'For any queries about this invoice, please reply to this email.';
  const paidNote = 'If you have already made the payment, please ignore this reminder and share the remittance details (UTR or SWIFT reference) so that we can reconcile it.';

  const text = [
    `Dear ${invoice.recipient?.contactName || invoice.recipient?.name || 'Sir/Madam'},`,
    '',
    opening,
    '',
    ...figures.map(([k, v]) => `${k}: ${v}`),
    ...(inrNote ? ['', inrNote] : []),
    '',
    `Please remit to ${supplier}:`,
    ...bank.map(([k, v]) => `${k}: ${v}`),
    `Please quote ${invoice.number} as the payment reference.`,
    '',
    `The invoice is attached as a PDF (${attachmentName}).`,
    paidNote,
    contact,
    '',
    'Regards,',
    'Accounts',
    signer,
  ].join('\n');

  const rows = (list) => list.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${e(k)}</td><td style="padding:2px 0"><strong>${e(v)}</strong></td></tr>`).join('');
  const html = `<!doctype html><html lang="en-IN"><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222">
<p>Dear ${e(invoice.recipient?.contactName || invoice.recipient?.name || 'Sir/Madam')},</p>
<p>${e(opening)}</p>
<table>${rows(figures)}</table>
${inrNote ? `<p>${e(inrNote)}</p>` : ''}
<p>Please remit to ${e(supplier)}:</p>
<table>${rows(bank)}</table>
<p>Please quote <strong>${e(invoice.number)}</strong> as the payment reference.</p>
<p>The invoice is attached as a PDF (${e(attachmentName)}).</p>
<p>${e(paidNote)}</p>
<p>${e(contact)}</p>
<p>Regards,<br>Accounts<br>${e(signer)}</p>
</body></html>`;

  return { subject, text, html };
}

export default { buildReminderEmail, bankProblems };
