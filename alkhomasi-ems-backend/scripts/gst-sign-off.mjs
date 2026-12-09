/**
 * Records finance's sign-off of the GST rates on services (see
 * config/gst.india.js). Until a sign-off exists, domestic invoices compute
 * as drafts with "rate not confirmed" and issuing refuses.
 *
 * Every SAC in the table must be given a rate in the same run, with the
 * notification it comes from; a sign-off is a new row (the latest applies)
 * and an audit entry.
 *
 * Usage
 * -----
 *   node scripts/gst-sign-off.mjs --rate 998313=18 --rate 998314=18 ... \
 *     --source "Notification No. 11/2017-Central Tax (Rate), as amended" --by "Name, Finance" --dry-run
 *   (same without --dry-run to record; production also needs --confirm-production)
 */
import { GstSignOff } from '../src/models/gstSignOff.model.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { logger } from '../src/config/logger.js';
import { SAC_DESCRIPTIONS } from '../src/config/gst.india.js';
import * as audit from '../src/modules/audit/audit.service.js';
import { assertProductionConfirmed } from '../src/db/guards.js';

/** Parses `--rate SAC=PERCENT` pairs; every SAC in the table must be present exactly once. */
export function parseRates(args) {
  const rates = {};
  const problems = [];
  args.forEach((arg, i) => {
    if (arg !== '--rate') return;
    const [sac, value] = String(args[i + 1] ?? '').split('=');
    const rate = Number(value);
    if (!SAC_DESCRIPTIONS[sac]) problems.push(`SAC ${sac || '(missing)'} is not in config/gst.india.js.`);
    else if (!Number.isFinite(rate) || rate < 0 || rate > 100 || value === '') problems.push(`SAC ${sac}: "${value ?? ''}" is not a rate in percent.`);
    else if (rates[sac] !== undefined) problems.push(`SAC ${sac} is given twice.`);
    else rates[sac] = rate;
  });
  for (const sac of Object.keys(SAC_DESCRIPTIONS)) if (rates[sac] === undefined && !problems.some((p) => p.includes(sac))) problems.push(`SAC ${sac} (${SAC_DESCRIPTIONS[sac]}) has no rate.`);
  return { rates, problems };
}

export async function signOff({ rates, source, by, dryRun = false }) {
  const problems = [];
  if (!source || source.trim().length < 5) problems.push('Give the source of the rates (--source, the notification).');
  if (!by || by.trim().length < 3) problems.push('Give the name of the person signing off (--by).');
  if (problems.length) return { recorded: false, problems };
  const row = { confirmed: true, source: source.trim(), rates: Object.entries(rates).map(([sacCode, ratePercent]) => ({ sacCode, ratePercent })), confirmedBy: by.trim(), confirmedAt: new Date() };
  if (dryRun) return { recorded: false, problems: [], row };
  const doc = await GstSignOff.create(row);
  await audit.record(null, {
    action: 'invoicing.gst_sign_off',
    module: 'Invoicing',
    entityType: 'GstSignOff',
    entityId: String(doc._id),
    description: `GST rates signed off by ${row.confirmedBy} (${row.source}).`,
    severity: 'critical',
    changes: Object.fromEntries(row.rates.map((r) => [`rate ${r.sacCode}`, { from: null, to: r.ratePercent }])),
    actor: { id: null, name: row.confirmedBy, role: 'Finance (sign-off script)' },
  });
  return { recorded: true, problems: [], row };
}

async function run() {
  assertProductionConfirmed('gst:sign-off');
  const args = process.argv.slice(2);
  const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const { rates, problems } = parseRates(args);
  if (problems.length) {
    problems.forEach((p) => logger.error(`  ${p}`));
    process.exitCode = 2;
    return;
  }
  await connectDatabase();
  const result = await signOff({ rates, source: value('--source'), by: value('--by'), dryRun: args.includes('--dry-run') });
  if (result.problems.length) {
    result.problems.forEach((p) => logger.error(`  ${p}`));
    process.exitCode = 2;
  } else {
    for (const r of result.row.rates) logger.info(`  ${r.sacCode}  ${String(r.ratePercent).padStart(5)}%  ${SAC_DESCRIPTIONS[r.sacCode]}`);
    logger.info(result.recorded ? `Recorded: signed off by ${result.row.confirmedBy}.` : 'Dry run: nothing recorded.');
  }
  await disconnectDatabase();
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('/gst-sign-off.mjs');
if (invokedDirectly) {
  run()
    .then(() => process.exit(process.exitCode ?? 0))
    .catch(async (error) => {
      logger.error(`GST sign-off failed: ${error.stack || error.message}`);
      await disconnectDatabase().catch(() => {});
      process.exit(1);
    });
}
