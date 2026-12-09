import {
  RETENTION_CATEGORIES, RETENTION_CATEGORY_KEYS, UNCATEGORISED, AGE_BUCKETS, categoryForModule,
} from '../../config/auditRetention.js';

/**
 * Audit retention: the policy is RECORDED. Nothing is deleted.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * Why there is no default period, following `pfContributionBasis`
 *
 * A default of, say, 365 days would be a plausible-looking number with no
 * authority behind it. The moment anyone implements the purge, that default
 * silently destroys every audit row older than a year — including the payroll
 * and permission history an audit exists to preserve — and the first sign of
 * it is that the rows are gone. There is no safe default, so there is none:
 * the period is unset and every gate below refuses until an administrator
 * sets it deliberately.
 *
 * The PF precedent is exact. Contribution above the wage ceiling is voluntary,
 * the two choices give materially different money, so the engine refuses per
 * employee rather than guessing. Same shape, higher stakes: a wrong PF basis
 * produces a wrong number somebody can recompute, and a wrong retention period
 * produces an absence nobody can reconstruct.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * Deletion is refused at THREE independent layers
 *
 *   1. No purge exists. Nothing in this codebase deletes an AuditLog row.
 *   2. `assertPurgeAllowed()` below — the single gate any future purge must
 *      call — refuses while the policy is incomplete, while a legal hold is
 *      active, and for any category whose statutory floor is unknown.
 *   3. `models/auditImmutability.js` registers `pre('deleteOne')` and
 *      `pre('deleteMany')` on the schema and they refuse UNCONDITIONALLY.
 *
 * Layer 3 is the one that matters, because it does not consult this file.
 * Turning retention on later is not a settings change: it requires a
 * deliberate edit to the immutability hooks, which is a decision for a person,
 * not a checkbox. That is stated in the runbook.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Thrown by the gates below. Carries the reasons, so the UI can list them. */
export class RetentionRefusal extends Error {
  constructor(message, reasons = []) {
    super(message);
    this.name = 'RetentionRefusal';
    this.reasons = reasons;
  }
}

export const ARCHIVE_POLICIES = Object.freeze([
  'RETAIN_INDEFINITELY',
  'ARCHIVE_THEN_DELETE',
  'DELETE_AFTER_PERIOD',
]);

/** Archive policies that would remove rows if a purge existed. */
const DESTRUCTIVE_POLICIES = Object.freeze(['ARCHIVE_THEN_DELETE', 'DELETE_AFTER_PERIOD']);

/**
 * Categories whose statutory minimum retention is a LEGAL question.
 *
 * Deliberately not answered here. Indian payroll, TDS and provident-fund
 * record-keeping obligations run to several years and vary by statute and by
 * state shops-and-establishments rules; picking a number would be inventing
 * law, which this project does not do. `statutoryFloorDays` is therefore unset
 * for these categories and `assertPurgeAllowed` refuses to purge them until a
 * floor is recorded by someone qualified to record it.
 */
export const STATUTORY_FLOOR_REQUIRED = Object.freeze(['payroll', 'peopleData', 'workTime']);

/** The shape the frontend and the gates both read. Never throws. */
export function resolveRetentionPolicy(auditRetention = {}) {
  const periodDays = Number(auditRetention.retentionPeriodDays) || 0;
  const archivePolicy = String(auditRetention.archivePolicy ?? '');
  const overrides = Array.isArray(auditRetention.categoryOverrides) ? auditRetention.categoryOverrides : [];

  const byCategory = {};
  for (const key of RETENTION_CATEGORY_KEYS) {
    const override = overrides.find((o) => o && o.category === key) ?? {};
    const ownPeriod = Number(override.retentionPeriodDays) || 0;
    byCategory[key] = {
      label: RETENTION_CATEGORIES[key].label,
      /* An explicit per-category period wins; otherwise the organisation period. */
      retentionPeriodDays: ownPeriod || periodDays,
      /* Retain-forever is a positive choice and overrides any period. */
      retainIndefinitely: override.retainIndefinitely === true,
      statutoryFloorDays: Number(override.statutoryFloorDays) || 0,
      /*
       * Carried through, so every surface quoting the number can say who
       * determined it. A floor recorded by the operator pending their
       * accountant's confirmation is a different claim from a statutory
       * citation, and the two must not render identically.
       */
      floorSource: String(override.floorSource ?? ''),
      floorRequired: STATUTORY_FLOOR_REQUIRED.includes(key),
    };
  }

  /*
   * Uncategorised rows are never governed by a period. They are reported and
   * kept. A module this build does not recognise must not inherit a period
   * chosen for a category it may have nothing to do with.
   */
  byCategory[UNCATEGORISED] = {
    label: 'Uncategorised (module not recognised by this build)',
    retentionPeriodDays: 0,
    retainIndefinitely: true,
    statutoryFloorDays: 0,
    floorSource: '',
    floorRequired: false,
  };

  /*
   * CLAMP A PERIOD UP TO ITS STATUTORY FLOOR, and refuse.
   *
   * The zod refinement on the settings section already rejects saving a period
   * shorter than a floor somebody has recorded. That covers the save path and
   * not the compute path, and a settings document can arrive by other routes: a
   * `settings.import`, a direct edit in Atlas, or a document written by a build
   * from before the floor existed. In that state the first draft of this
   * function computed a removal set using the SHORTER number — a purge deleting
   * payroll records the organisation is legally obliged to keep, derived from a
   * policy no administrator could have saved.
   *
   * So the floor wins arithmetically, AND the disagreement is a refusal reason
   * rather than a silent correction. Quietly fixing it would leave a settings
   * screen showing 365 days and an engine using 2,920 with nothing to explain
   * the gap.
   */
  const floorViolations = [];
  for (const [key, rule] of Object.entries(byCategory)) {
    if (!rule.statutoryFloorDays || rule.retainIndefinitely) continue;
    if (rule.retentionPeriodDays && rule.retentionPeriodDays < rule.statutoryFloorDays) {
      floorViolations.push(
        `"${rule.label}" has a retention period of ${rule.retentionPeriodDays} day(s) but a recorded `
        + `statutory minimum of ${rule.statutoryFloorDays}. The minimum is being applied instead.`
      );
      byCategory[key] = { ...rule, retentionPeriodDays: rule.statutoryFloorDays, belowStatutoryFloor: true };
    }
  }

  const reasons = [...floorViolations];
  if (!periodDays) reasons.push('No organisation-wide retention period has been set.');
  if (!archivePolicy) reasons.push('No archive policy has been chosen.');
  if (archivePolicy === 'ARCHIVE_THEN_DELETE' && !String(auditRetention.archiveDestination ?? '')) {
    reasons.push('The archive policy is "archive then delete" but no archive destination is recorded.');
  }
  if (auditRetention.legalHoldActive === true) {
    reasons.push('A legal hold is active. No audit row may be removed while it stands.');
  }
  for (const key of STATUTORY_FLOOR_REQUIRED) {
    if (!byCategory[key].statutoryFloorDays) {
      reasons.push(`No statutory minimum retention is recorded for "${RETENTION_CATEGORIES[key].label}". `
        + 'That is a legal determination, not a default.');
    }
  }

  /*
   * A FLOOR WITH NO RECORDED SOURCE DOES NOT GOVERN A DELETION.
   *
   * Every category's floor is a number some person put there. Once it is in the
   * settings document it looks identical whether it came from a statute, from
   * an accountant, or from somebody filling in a form — and the whole design of
   * this module is that the difference must stay visible. An unattributed floor
   * is refused rather than trusted: the cost of asking is a sentence, and the
   * cost of being wrong is records the organisation was obliged to keep.
   */
  for (const rule of Object.values(byCategory)) {
    if (rule.statutoryFloorDays && !rule.floorSource.trim()) {
      reasons.push(`The statutory minimum recorded for "${rule.label}" (${rule.statutoryFloorDays} days) `
        + 'names nobody as having determined it. Record who set it and on what basis.');
    }
  }

  return {
    configured: reasons.length === 0,
    periodDays,
    archivePolicy,
    archiveDestination: String(auditRetention.archiveDestination ?? ''),
    destructive: DESTRUCTIVE_POLICIES.includes(archivePolicy),
    legalHoldActive: auditRetention.legalHoldActive === true,
    legalHoldReason: String(auditRetention.legalHoldReason ?? ''),
    byCategory,
    reasons,
  };
}

/**
 * The reason `assertPurgeAllowed` can NEVER currently pass.
 *
 * Exported as a named constant on purpose. No purge exists, so the gate must
 * not return success to a caller who would then delete rows; and the way to
 * proceed has to be a DELIBERATE, REVIEWABLE act rather than a configuration
 * change. An implementer has to remove this line, which is searchable, appears
 * in a diff, and is named in the runbook.
 */
export const PURGE_NOT_IMPLEMENTED =
  'No audit purge is implemented, and models/auditImmutability.js refuses deleteOne and deleteMany '
  + 'unconditionally. Removing audit rows requires editing those hooks — a decision for a person, '
  + 'not a settings change. Search for PURGE_NOT_IMPLEMENTED.';

/**
 * The single gate a purge must pass. It refuses, always, today.
 *
 * Two results from the first draft were wrong in the dangerous direction and
 * are fixed here:
 *
 *   - A complete `RETAIN_INDEFINITELY` policy returned SUCCESS. A purge calling
 *     this gate would have been told it may proceed by a policy whose entire
 *     content is "keep everything". A policy that asks for nothing to be
 *     removed is not a licence to remove.
 *   - A complete `DELETE_AFTER_PERIOD` policy returned success while no purge
 *     exists and the model hooks refuse regardless, so this layer was answering
 *     a question it is not the authority on.
 *
 * It refuses on the UNION of every reason, not the first, so a caller is told
 * everything that must be settled rather than discovering them one deployment
 * at a time.
 */
export function assertPurgeAllowed(auditRetention = {}) {
  const policy = resolveRetentionPolicy(auditRetention);
  const reasons = [...policy.reasons];

  if (!policy.destructive) {
    reasons.push(policy.archivePolicy
      ? `The archive policy is "${policy.archivePolicy}", which does not ask for any row to be removed.`
      : 'No archive policy asks for any row to be removed.');
  }

  /*
   * Even a fully-configured destructive policy cannot be honoured: nothing in
   * this codebase writes an archive, so "archive then delete" would delete
   * without archiving. Stated as a refusal rather than left as an assumption.
   */
  if (policy.archivePolicy === 'ARCHIVE_THEN_DELETE') {
    reasons.push('Archiving is not implemented. "Archive then delete" would delete without archiving.');
  }

  reasons.push(PURGE_NOT_IMPLEMENTED);

  throw new RetentionRefusal(
    'Audit retention cannot be applied. The policy is recorded but nothing will be removed.',
    reasons
  );
}

/**
 * The refusal reasons, WITHOUT throwing — for the screen that has to display
 * them.
 *
 * Derived by calling the gate and catching it, never by a second list. A
 * hand-written copy of the reasons for the UI is how a screen comes to say the
 * policy is in force while the gate refuses it.
 */
export function purgeRefusalReasons(auditRetention = {}) {
  try {
    assertPurgeAllowed(auditRetention);
    return { refused: false, reasons: [] };
  } catch (err) {
    if (!(err instanceof RetentionRefusal)) throw err;
    return { refused: true, message: err.message, reasons: err.reasons };
  }
}

/** Does this policy say anything should eventually leave the system. */
export function isDestructive(auditRetention = {}) {
  return resolveRetentionPolicy(auditRetention).destructive;
}

export { RETENTION_CATEGORIES, RETENTION_CATEGORY_KEYS, UNCATEGORISED, AGE_BUCKETS, categoryForModule };

/**
 * Folds raw aggregation output into the preview report.
 *
 * Extracted from the route handler for the reason `auditCsv.js` was: this is
 * the part that can be WRONG — module-to-category folding, age sums, the
 * month-gap fill, the would-be-removed arithmetic — and inside an
 * asyncHandler none of it can be executed without express, mongoose and a
 * database. A pure function over the aggregation's own output can be, and is,
 * in `tests/verify-audit-record.mjs`.
 *
 * `now` is a parameter, not `Date.now()`, so the tests are not time-dependent.
 */
export function summariseRetention({
  byModuleAge = [], monthly = [], heldCount = 0, auditRetention = {}, now = Date.now(),
} = {}) {
  const policy = resolveRetentionPolicy(auditRetention);

  const blank = (category, label) => ({
    category,
    label,
    rows: 0,
    rowsUnderLegalHold: 0,
    modules: [],
    ageDistribution: Object.fromEntries(AGE_BUCKETS.map((b) => [b.id, 0])),
    oldest: null,
    newest: null,
  });

  const categories = {};
  for (const key of RETENTION_CATEGORY_KEYS) {
    categories[key] = blank(key, RETENTION_CATEGORIES[key].label);
  }

  const unrecognisedModules = new Set();
  for (const row of byModuleAge) {
    const mod = row?._id?.module;
    const key = categoryForModule(mod);
    if (key === UNCATEGORISED) {
      unrecognisedModules.add(String(mod ?? ''));
      if (!categories[UNCATEGORISED]) {
        categories[UNCATEGORISED] = blank(UNCATEGORISED, policy.byCategory[UNCATEGORISED].label);
      }
    }
    const entry = categories[key];
    const count = Number(row.count) || 0;
    entry.rows += count;
    entry.rowsUnderLegalHold += Number(row.held) || 0;
    /*
     * A bucket id the aggregation produced but this build does not know is
     * added to the category total and NOT silently dropped into a known
     * bucket. The distribution then sums to less than `rows`, which the UI
     * shows as an explicit remainder rather than a tidy lie.
     */
    if (row._id.bucket in entry.ageDistribution) entry.ageDistribution[row._id.bucket] += count;
    if (mod && !entry.modules.includes(mod)) entry.modules.push(mod);
    if (row.oldest && (!entry.oldest || row.oldest < entry.oldest)) entry.oldest = row.oldest;
    if (row.newest && (!entry.newest || row.newest > entry.newest)) entry.newest = row.newest;
  }

  for (const entry of Object.values(categories)) {
    const rule = policy.byCategory[entry.category] ?? policy.byCategory[UNCATEGORISED];
    /*
     * `null` when the category is retained indefinitely. Reporting "365 days"
     * beside "retained indefinitely" gives a reader two answers and lets them
     * pick the wrong one; there is no period, so there is no number.
     */
    entry.retentionPeriodDays = rule.retainIndefinitely ? null : rule.retentionPeriodDays;
    entry.retainIndefinitely = rule.retainIndefinitely;
    entry.statutoryFloorDays = rule.statutoryFloorDays;

    if (!policy.configured || rule.retainIndefinitely || !rule.retentionPeriodDays) {
      /*
       * `null`, not 0. "Nothing would be removed" and "we have not worked out
       * what would be removed" are different answers, and a 0 standing for the
       * second is exactly the reassuring wrong number this project keeps
       * finding. The UI renders null as "not determined".
       */
      entry.wouldBeRemoved = null;
      entry.wouldBeRemovedIsLowerBound = false;
      entry.cutoffDate = null;
      entry.notDeterminedBecause = rule.retainIndefinitely
        ? 'This category is set to be retained indefinitely.'
        : 'No retention period applies to this category yet.';
      continue;
    }

    /*
     * Only buckets ENTIRELY older than the period are counted, so the figure is
     * a LOWER BOUND rather than an estimate. A bucket straddling the cutoff
     * would need a second query to split; claiming a precise number from a
     * bucket boundary would be inventing precision, and a retention preview is
     * the last place to do that.
     */
    entry.wouldBeRemoved = Math.max(0, AGE_BUCKETS.reduce(
      (sum, b) => (b.minDays > rule.retentionPeriodDays ? sum + entry.ageDistribution[b.id] : sum),
      0
    ) - entry.rowsUnderLegalHold);
    entry.wouldBeRemovedIsLowerBound = true;
    entry.cutoffDate = new Date(now - rule.retentionPeriodDays * 86_400_000);
    entry.notDeterminedBecause = '';
  }

  return {
    policy,
    ageBuckets: AGE_BUCKETS,
    categories: Object.values(categories).sort((a, b) => b.rows - a.rows),
    growth: summariseGrowth(monthly, now),
    totals: {
      /*
       * Summed from the categories, not counted separately. A total that does
       * not equal the sum of its parts makes a reader distrust both numbers,
       * and `estimatedDocumentCount()` is allowed to disagree with a count.
       */
      rows: Object.values(categories).reduce((sum, c) => sum + c.rows, 0),
      rowsUnderLegalHold: heldCount,
      /* Named so an empty list does not read as "no modules were checked". */
      unrecognisedModules: [...unrecognisedModules],
    },
    purgeRefusal: purgeRefusalReasons(auditRetention),
  };
}

/** Monthly rows, with EVERY month present so a gap is visible as a gap. */
export function summariseGrowth(monthly = [], now = Date.now()) {
  const months = [];
  const rows = monthly.filter((m) => m && typeof m._id === 'string' && /^\d{4}-\d{2}$/.test(m._id))
    .sort((a, b) => (a._id < b._id ? -1 : 1));

  if (rows.length) {
    const counts = new Map(rows.map((m) => [m._id, Number(m.count) || 0]));
    const [firstY, firstM] = rows[0]._id.split('-').map(Number);
    const last = rows[rows.length - 1]._id;
    const cursor = new Date(Date.UTC(firstY, firstM - 1, 1));
    /* Bounded: a corrupt date could otherwise spin here forever. 50 years. */
    for (let guard = 0; guard < 600; guard += 1) {
      const key = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`;
      months.push({ month: key, rows: counts.get(key) ?? 0 });
      if (key === last) break;
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }

  /*
   * The average uses the last three COMPLETE months. Including the current one
   * makes growth appear to collapse on the first of every month, and somebody
   * reads that as the collection having stopped growing.
   */
  const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' })
    .format(new Date(now)).slice(0, 7);
  const recent = months.filter((m) => m.month < thisMonth).slice(-3);

  return {
    months,
    completeMonthsUsed: recent.map((m) => m.month),
    averageRowsPerMonth: recent.length
      ? Math.round(recent.reduce((s, m) => s + m.rows, 0) / recent.length)
      : null,
    currentMonthPartial: months.length > 0 && months[months.length - 1].month === thisMonth,
  };
}

export default {
  RetentionRefusal, ARCHIVE_POLICIES, STATUTORY_FLOOR_REQUIRED, PURGE_NOT_IMPLEMENTED,
  resolveRetentionPolicy, assertPurgeAllowed, purgeRefusalReasons, isDestructive,
  summariseRetention, summariseGrowth,
};
