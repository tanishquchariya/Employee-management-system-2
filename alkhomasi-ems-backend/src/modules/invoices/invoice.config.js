/**
 * What an invoice needs from configuration — the GST rates, the supplier's
 * own registration, the LUT and the remittance bank account — and every
 * reason an invoice cannot yet be issued. Nothing here falls back to a
 * default: a missing value is reported by name.
 */
import { GST_RATES, SAC_DESCRIPTIONS, gstRateProblems } from '../../config/gst.india.js';
import { GstSignOff } from '../../models/gstSignOff.model.js';
import { getSettings } from '../settings/settings.service.js';
import { DEFAULT_SETTINGS } from '../settings/settings.defaults.js';
import { gstCodeOfState, gstinProblems, INDIAN_STATES } from '../../config/billing.reference.js';
import { prefixProblem } from '../../engines/invoice.engine.js';
import { isEInvoicingConfigured } from '../../services/eInvoice.service.js';
import { todayKey, displayDate } from '../../utils/dates.js';
import { reminderDeliveryStatus } from './reminder.queue.js';

/** The GST block in force: confirmed in code, else the latest recorded sign-off, else the unconfirmed code block. */
export async function effectiveGstConfig() {
  if (GST_RATES.confirmed === true) return { ...GST_RATES, origin: 'config/gst.india.js', signedOffBy: null, signedOffAt: null };
  const signOff = await GstSignOff.findOne({}).sort({ confirmedAt: -1 }).lean();
  if (signOff?.confirmed) {
    return {
      confirmed: true,
      source: signOff.source,
      rates: Object.fromEntries(signOff.rates.map((r) => [r.sacCode, r.ratePercent])),
      origin: 'GST sign-off',
      signedOffBy: signOff.confirmedBy,
      signedOffAt: signOff.confirmedAt,
    };
  }
  return { ...GST_RATES, origin: 'config/gst.india.js', signedOffBy: null, signedOffAt: null };
}

export const rateLookup = (gst) => (sac) => (gst.confirmed === true && Number.isFinite(gst.rates?.[sac]) ? gst.rates[sac] : null);

export async function invoicingSettings() {
  const settings = await getSettings();
  return { invoicing: { ...DEFAULT_SETTINGS.invoicing, ...(settings.invoicing ?? {}) }, organization: settings.organization ?? {} };
}

const stateName = (code) => INDIAN_STATES.find((s) => s.gstCode === code)?.name ?? null;

/** The supplier as printed on the invoice, from Settings › Organisation (GSTIN from ORG_GSTIN when seeded). */
export function supplierParty(organization) {
  const gstin = organization.gstin ? String(organization.gstin).toUpperCase() : null;
  const stateCode = gstin ? gstin.slice(0, 2) : gstCodeOfState(organization.state);
  return {
    name: organization.companyName ?? '',
    legalName: organization.legalName || organization.companyName || '',
    gstin,
    pan: organization.taxId ? String(organization.taxId).toUpperCase() : null,
    address: {
      line1: organization.address ?? '', line2: '', city: organization.city ?? '', state: organization.state ?? null,
      stateCode, postalCode: organization.zipCode ?? '', country: organization.country ?? '',
    },
    contactName: '',
    contactEmail: organization.primaryEmail ?? '',
    type: 'Supplier',
  };
}

export function supplierProblems(organization) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  if (!organization.legalName && !organization.companyName) add('organization.legalName', 'The organisation\'s legal name is not set (Settings › Organisation).');
  if (!organization.gstin) add('organization.gstin', 'The organisation\'s GSTIN is not set (ORG_GSTIN or Settings › Organisation).');
  else {
    for (const message of gstinProblems(organization.gstin, organization.state || null)) add('organization.gstin', `Organisation GSTIN: ${message}`);
  }
  if (!organization.address || !organization.city || !organization.state || !organization.zipCode) {
    add('organization.address', 'The organisation\'s address, city, state and PIN code must all be set (Settings › Organisation).');
  }
  return problems;
}

export function lutProblems(invoicing, onDate) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  if (!invoicing.lutArn) add('invoicing.lutArn', 'The Letter of Undertaking ARN is not set (Settings › Invoicing).');
  if (!invoicing.lutValidFrom || !invoicing.lutValidTo) add('invoicing.lutValidTo', 'The LUT validity (from and to dates) is not set (Settings › Invoicing).');
  else if (onDate && (onDate < invoicing.lutValidFrom || onDate > invoicing.lutValidTo)) {
    add('invoicing.lutValidTo', `The LUT is valid from ${displayDate(invoicing.lutValidFrom)} to ${displayDate(invoicing.lutValidTo)}; it does not cover ${displayDate(onDate)}. File the new LUT and record it.`);
  }
  return problems;
}

const BANK_FIELDS = [
  ['bankAccountName', 'account name'], ['bankName', 'name'], ['bankAccountNumber', 'account number'], ['bankIfsc', 'IFSC'],
];

export function bankProblems(invoicing, { exportInvoice = false } = {}) {
  const fields = exportInvoice ? [...BANK_FIELDS, ['bankSwift', 'SWIFT/BIC code']] : BANK_FIELDS;
  return fields.filter(([key]) => !invoicing[key])
    .map(([key, label]) => ({ field: `invoicing.${key}`, message: `The remittance bank ${label} is not set (Settings › Invoicing).` }));
}

export function prefixProblems(invoicing) {
  return [['invoicePrefix', 'Invoice'], ['creditNotePrefix', 'Credit note']]
    .map(([key, label]) => [key, label, prefixProblem(invoicing[key])])
    .filter(([, , problem]) => problem)
    .map(([key, label, problem]) => ({ field: `invoicing.${key}`, message: `${label} prefix: ${problem}` }));
}

/**
 * Every reason this invoice cannot be issued today, as `{ field, message }`.
 * Used to refuse issue and shown on drafts as the gate.
 */
export function issueProblems(invoice, { gst, invoicing, organization, today }) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const exportInvoice = invoice.kind === 'ExportInvoice';
  if (!invoice.lines.length) add('lines', 'The invoice has no lines.');
  if (invoice.lines.some((l) => !l.sacCode)) add('lines.sacCode', 'Every line needs a SAC code.');
  if (invoice.totals?.taxable !== undefined && invoice.totals.taxable <= 0) add('lines', 'The invoice total must be greater than zero.');
  problems.push(...supplierProblems(organization));
  problems.push(...prefixProblems(invoicing));
  problems.push(...bankProblems(invoicing, { exportInvoice }));
  if (exportInvoice) {
    problems.push(...lutProblems(invoicing, today));
    const rate = invoice.exchangeRate ?? {};
    if (!rate.rate || !rate.source || !rate.asOf) {
      add('exchangeRate', `The ${invoice.currency} to INR exchange rate, its source and its date must be recorded by finance.`);
    }
  } else {
    problems.push(...gstRateProblems(gst, invoice.lines.map((l) => l.sacCode)));
    if (!invoice.placeOfSupply?.stateCode) add('placeOfSupply', 'The place of supply is not known: the client has neither a GSTIN nor a billing state.');
    if (invoice.supplyType === 'B2B' && invoice.recipient?.gstin) {
      for (const message of gstinProblems(invoice.recipient.gstin)) add('recipient.gstin', `Client GSTIN: ${message}`);
    }
  }
  return problems;
}

/** The status block for Settings and the invoice screens. */
export async function configStatus() {
  const gst = await effectiveGstConfig();
  const { invoicing, organization } = await invoicingSettings();
  const today = todayKey();
  return {
    gst: {
      confirmed: gst.confirmed === true,
      source: gst.source,
      origin: gst.origin,
      signedOffBy: gst.signedOffBy ?? null,
      signedOffAt: gst.signedOffAt ?? null,
      rates: Object.keys(SAC_DESCRIPTIONS).map((sac) => ({
        sacCode: sac, description: SAC_DESCRIPTIONS[sac], ratePercent: Number.isFinite(gst.rates?.[sac]) ? gst.rates[sac] : null,
      })),
      problems: gstRateProblems(gst, []),
    },
    supplier: { ...supplierParty(organization), stateName: stateName(supplierParty(organization).address.stateCode), problems: supplierProblems(organization) },
    prefixes: { invoicePrefix: invoicing.invoicePrefix, creditNotePrefix: invoicing.creditNotePrefix, problems: prefixProblems(invoicing) },
    lut: { arn: invoicing.lutArn || null, validFrom: invoicing.lutValidFrom || null, validTo: invoicing.lutValidTo || null, problems: lutProblems(invoicing, today) },
    bank: {
      problems: bankProblems(invoicing),
      exportProblems: bankProblems(invoicing, { exportInvoice: true }),
    },
    eInvoicing: { configured: isEInvoicingConfigured() },
    reminders: {
      financeEmail: invoicing.financeEmail || null,
      problems: invoicing.financeEmail ? [] : [{ field: 'invoicing.financeEmail', message: 'The finance mailbox is not set: reminders are copied to the project manager only and name no contact for queries.' }],
      delivery: await reminderDeliveryStatus(),
    },
  };
}

export { stateName };

export default { effectiveGstConfig, rateLookup, invoicingSettings, supplierParty, issueProblems, configStatus, stateName };
