/**
 * GST on services invoiced by the organisation — rates finance must sign off.
 *
 * Same pattern as config/statutory.india.fy2026-27.js and config/fnf.india.js:
 * `confirmed: false` and every rate `null` until finance records it. Drafts
 * still compute (tax lines show "rate not confirmed"); issuing a domestic
 * invoice refuses until the block is confirmed and every SAC on it has a rate.
 *
 * Sign-off without a code change: `scripts/gst-sign-off.mjs` records the
 * confirmed rates (with their source) in the GstSignOff collection, audited.
 * The effective block is this one when it is confirmed here, otherwise the
 * latest recorded sign-off, otherwise this unconfirmed block
 * (modules/invoices/invoice.config.js).
 *
 * Export invoices are zero-rated under a Letter of Undertaking; the LUT
 * itself (ARN and validity) is organisation data in Settings › Invoicing.
 */
export const GST_RATES = {
  confirmed: false,
  source: 'CGST/IGST rate notifications for services (heading 9983) — to be confirmed by finance',
  /** Total GST rate in percent per SAC, split CGST + SGST intra-state or IGST inter-state. */
  rates: {
    998311: null, // Management consulting and management services
    998313: null, // IT consulting and support services
    998314: null, // IT design and development services
    998315: null, // Hosting and IT infrastructure provisioning
    998316: null, // IT infrastructure and network management
    998319: null, // Other information technology services
  },
};

/** The SACs the table covers, with a description for screens and the sign-off script. */
export const SAC_DESCRIPTIONS = Object.freeze({
  998311: 'Management consulting and management services',
  998313: 'IT consulting and support services',
  998314: 'IT design and development services',
  998315: 'Hosting and IT infrastructure provisioning services',
  998316: 'IT infrastructure and network management services',
  998319: 'Other information technology services',
});

/** Wording printed on a zero-rated export invoice. */
export const EXPORT_LUT_DECLARATION = 'Supply meant for export under Letter of Undertaking without payment of integrated tax (IGST).';

/** Problems with a GST block for the given SACs, as `{ field, message }`. */
export function gstRateProblems(block, sacCodes = []) {
  const problems = [];
  if (!block || block.confirmed !== true) {
    problems.push({ field: 'GST_RATES.confirmed', message: 'GST rates are not signed off by finance (config/gst.india.js or scripts/gst-sign-off.mjs).' });
  }
  for (const sac of [...new Set(sacCodes.filter(Boolean))]) {
    const rate = block?.rates?.[sac];
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      problems.push({ field: `GST_RATES.rates.${sac}`, message: `No GST rate is recorded for SAC ${sac}.` });
    }
  }
  return problems;
}

export default GST_RATES;
