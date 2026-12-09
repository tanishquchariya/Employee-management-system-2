import { z } from 'zod';
import { Router } from 'express';
import { AuditLog } from '../../models/auditLog.model.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendPaginated, sendSuccess } from '../../utils/ApiResponse.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import * as settingsService from '../settings/settings.service.js';
import { summariseRetention } from './retention.js';
import { AGE_BUCKETS } from '../../config/auditRetention.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { recordSensitiveRead } from './sensitiveRead.js';
import * as audit from './audit.service.js';
import { once } from 'node:events';
import { csvHeaderLine, csvRow, describeFilter } from './auditCsv.js';
import { ApiError } from '../../utils/ApiError.js';
import { APP_TIME_ZONE, todayKey, shiftDateKey, appZoneInstant } from '../../utils/dates.js';

/*
 * The filter shape, shared by the list and the export.
 *
 * `status` was missing entirely. The page offered a status filter and the
 * server had no parameter for it, so selecting one narrowed nothing — a
 * control that looked like it worked. Its values are the STORED ones
 * (`Success` / `Failure`), which is what the presenter maps for display; the
 * filter and the column now speak the same vocabulary.
 *
 * `from` and `to` accept a plain date as well as a full timestamp, because the
 * quick date filters send `YYYY-MM-DD`.
 */
const dateish = z.string().regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/, 'Use YYYY-MM-DD or an ISO timestamp.');

const filterFields = {
  search: z.string().max(200).optional(),
  module: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  severity: z.enum(['info', 'warning', 'critical']).optional(),
  status: z.enum(['Success', 'Failure']).optional(),
  actorId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  from: dateish.optional(),
  to: dateish.optional(),
};

const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    ...filterFields,
  }),
};

/*
 * The export takes the same filters and NO pagination.
 *
 * That is the defect it fixes: the old export was client-side and serialised
 * whatever rows the table had loaded, so "export" meant "export page 1 of 40"
 * while the user believed they had exported their filtered search. A row cap
 * bounds the response instead, and the response says when it was reached
 * rather than truncating silently.
 */
const exportSchema = {
  query: z.object({
    ...filterFields,
    /* Recorded on the export's own audit row. Required when settings say so. */
    reason: z.string().trim().max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50_000).optional().default(50_000),
  }),
};

const EXPORT_HARD_CAP = 50_000;

/*
 * One timezone constant. Day and month buckets must agree about where a day
 * starts, or the daily series and the monthly growth figure would disagree
 * about which rows belong to the 1st.
 */
const IST = APP_TIME_ZONE;

/* Stats take the same filters, plus the trend window. */
const statsSchema = {
  query: z.object({
    ...filterFields,
    days: z.coerce.number().int().min(7).max(90).optional().default(30),
  }),
};

/**
 * One filter builder for the list and the export.
 *
 * Two builders is how "export the filtered set" drifts back into "export
 * something else": the list would narrow by status and the export would not,
 * and the CSV would quietly contain rows the screen never showed.
 *
 * A bare `to` date means the END of that day. `new Date('2026-09-12')` is
 * midnight UTC, so `$lte` against it excludes everything that happened on the
 * 12th — a range of "the 1st to the 12th" that silently omits the last day.
 */
export function buildAuditFilter(query = {}) {
  const filter = {};
  if (query.module) filter.module = query.module;
  if (query.action) filter.action = query.action;
  if (query.severity) filter.severity = query.severity;
  if (query.status) filter.status = query.status;
  if (query.actorId) filter.actor = query.actorId;

  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) filter.createdAt.$gte = new Date(query.from);
    if (query.to) {
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(query.to));
      filter.createdAt.$lte = isDateOnly
        ? new Date(`${query.to}T23:59:59.999Z`)
        : new Date(query.to);
    }
  }

  const search = buildSearchFilter(query.search, ['description', 'actorName', 'action', 'entityId']);
  return search ? { $and: [filter, search] } : filter;
}

/** The audit trail is append-only: this module exposes reads and nothing else. */
const controller = {
  list: asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPaginationParams(req.query, { defaultLimit: 50 });

    const finalFilter = buildAuditFilter(req.query);

    const [docs, totalItems] = await Promise.all([
      AuditLog.find(finalFilter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(finalFilter),
    ]);

    /*
     * Reading the trail is itself recorded — and this is the one read that can
     * amplify, because the row it writes is visible in the next read.
     *
     * Three things keep that bounded, and all three are needed:
     *
     *   1. Only THIS handler logs. `/filters` and `/stats` return vocabularies
     *      and counts rather than anyone's records, so reading them is not
     *      reading data. Opening the audit screen issues two requests today and
     *      three after Phase 3; without this, each view would write a row per
     *      endpoint.
     *   2. Repeats are coalesced per actor for fifteen minutes, so paging and
     *      re-filtering produce one row rather than one per request.
     *   3. The row is written AFTER the query, so it never appears in the
     *      result set it is recording. A row that included itself would be the
     *      trail reporting a read that had not finished happening.
     *
     * The result is one row per access, which is what makes the next read's
     * own row a single entry rather than the start of a series.
     */
    await recordSensitiveRead(req, {
      action: 'audit.trail_read',
      module: 'Audit',
      entityType: 'AuditLog',
      // No `fields`: an audit row is not an employee record, and naming
      // `baseSalary` here to satisfy the field filter would have the row claim
      // a field was read that the response never contained. The description
      // carries what was read; `recordSensitiveRead` accepts one without the
      // other for exactly this case.
      description: `Read the activity log (page ${page} of ${totalItems} matching entries`
        + `${req.query.module ? `, module "${req.query.module}"` : ''}`
        + `${req.query.severity ? `, severity "${req.query.severity}"` : ''}`
        + `${req.query.actorId ? ', filtered by actor' : ''}).`,
      coalesceKey: `audit-read:${req.user?.id ?? 'anonymous'}`,
    });

    return sendPaginated(res, {
      data: docs.map((doc) => ({ ...doc, id: String(doc._id), _id: undefined, __v: undefined })),
      meta: buildPaginationMeta({ page, limit, totalItems }),
      message: 'Audit log entries retrieved.',
    });
  }),

  /** Distinct values, so the UI filter dropdowns reflect what is really there. */
  filters: asyncHandler(async (_req, res) => {
    const [modules, actions] = await Promise.all([
      AuditLog.distinct('module'),
      AuditLog.distinct('action'),
    ]);
    return sendSuccess(res, {
      message: 'Audit filter options retrieved.',
      data: { modules: modules.sort(), actions: actions.sort(), severities: ['info', 'warning', 'critical'] },
    });
  }),

  /**
   * Everything the summary cards and the four charts need, in one request.
   *
   * Honours the SAME filters as the list, so the cards describe the rows on
   * screen rather than the whole collection. A card reading "1,284 events"
   * beside a table showing 30 filtered rows is a number nobody can act on.
   *
   * The four series are the ones the brief settled on, and the two that were
   * dropped are worth restating: "activities by user" as a chart is closer to a
   * staff-surveillance dashboard than an operational tool, and "by action" is
   * better served by sorting the table.
   */
  stats: asyncHandler(async (req, res) => {
    const filter = buildAuditFilter(req.query);
    const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 90);
    // Days are app-zone days, matching the buckets below; UTC days dropped the
    // first 5.5 hours of the window and, late in the evening, all of today.
    const firstDay = shiftDateKey(todayKey(), -(days - 1));
    const since = appZoneInstant(firstDay, '00:00');

    /*
     * The trend windows are constrained to `since` ON TOP of the caller's
     * filter, not instead of it. Replacing the filter would make the charts
     * describe a different population from the cards beside them.
     */
    const trendFilter = { $and: [filter, { createdAt: { $gte: since } }] };
    const dayBucket = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: IST } };

    /*
     * The three whole-filter figures share one pass over the matched rows,
     * reading only the fields they need; the trend series use the createdAt
     * index on their own.
     */
    const [[facets = {}], activityTrend, failedLoginTrend, criticalTrend] = await Promise.all([
      AuditLog.aggregate([
        { $match: filter },
        { $project: { _id: 0, status: 1, severity: 1, module: 1, actor: 1 } },
        {
          $facet: {
            totals: [{
              $group: {
                _id: null,
                total: { $sum: 1 },
                failures: { $sum: { $cond: [{ $eq: ['$status', 'Failure'] }, 1, 0] } },
                critical: { $sum: { $cond: [{ $eq: ['$severity', 'critical'] }, 1, 0] } },
                actors: { $addToSet: '$actor' },
              },
            }],
            bySeverity: [{ $group: { _id: '$severity', count: { $sum: 1 } } }],
            byModule: [{ $group: { _id: '$module', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }],
          },
        },
      ]),
      // 1. Activities over time — spot spikes.
      AuditLog.aggregate([
        { $match: trendFilter },
        { $group: { _id: dayBucket, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      /*
       * 2. Failed sign-ins over time — the series with genuine security value.
       *
       * The two counts are kept DISJOINT: `count` is failed attempts only and
       * `lockouts` is lockouts only. A first version counted both actions into
       * `count` and reported lockouts as a subset of it, which stacks to a
       * total that double-counts every lockout — a chart that overstates the
       * thing it exists to measure. Disjoint series stack honestly.
       */
      AuditLog.aggregate([
        { $match: { $and: [trendFilter, { action: { $in: ['auth.login_failed', 'auth.account_locked'] } }] } },
        {
          $group: {
            _id: dayBucket,
            count: { $sum: { $cond: [{ $eq: ['$action', 'auth.login_failed'] }, 1, 0] } },
            lockouts: { $sum: { $cond: [{ $eq: ['$action', 'auth.account_locked'] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      // 4. Critical activity over time.
      AuditLog.aggregate([
        { $match: { $and: [trendFilter, { severity: 'critical' }] } },
        { $group: { _id: dayBucket, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const totals = facets.totals ?? [];
    const bySeverity = facets.bySeverity ?? [];
    const byModule = facets.byModule ?? [];
    const summary = totals[0] ?? { total: 0, failures: 0, critical: 0, actors: [] };

    /*
     * Every day in the window is emitted, including the empty ones.
     *
     * A chart built from only the days that have rows draws a straight line
     * between a busy Friday and a busy Monday and hides a silent weekend — the
     * gap is the signal when what you are looking for is a system that stopped
     * recording.
     */
    const dayKeys = [];
    for (let i = 0; i < days; i += 1) dayKeys.push(shiftDateKey(firstDay, i));
    const series = (rows, extra = null) => {
      const byDay = new Map(rows.map((r) => [r._id, r]));
      return dayKeys.map((day) => ({
        day,
        count: byDay.get(day)?.count ?? 0,
        ...(extra ? { [extra]: byDay.get(day)?.[extra] ?? 0 } : {}),
      }));
    };

    return sendSuccess(res, {
      message: 'Audit statistics computed.',
      data: {
        windowDays: days,
        cards: {
          total: summary.total,
          failures: summary.failures,
          critical: summary.critical,
          // `actors` can contain null for System-authored rows; those are not a
          // person and must not inflate a "distinct users" card.
          distinctActors: (summary.actors ?? []).filter(Boolean).length,
        },
        bySeverity: bySeverity.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {}),
        byModule: byModule.map((row) => ({ module: row._id ?? 'Unknown', count: row.count })),
        charts: {
          activityOverTime: series(activityTrend),
          failedSignIns: series(failedLoginTrend, 'lockouts'),
          criticalOverTime: series(criticalTrend),
        },
      },
    });
  }),

  /**
   * What a retention policy WOULD affect. Reports; changes nothing.
   *
   * Deliberately not a count. "You have 1,284,902 audit rows" answers no
   * question an administrator actually has. The three things that decide a
   * retention period are:
   *
   *   - WHAT KIND of rows they are. A failed sign-in and a payroll approval do
   *     not have the same useful life or the same statutory floor, so the
   *     breakdown is by retention category.
   *   - HOW OLD they are. A period of 365 days is a different decision when the
   *     oldest row is 400 days old than when it is six years old.
   *   - HOW FAST they arrive. A collection growing by 40,000 rows a month and
   *     one growing by 400 need different answers to the same question.
   *
   * Two properties worth naming:
   *
   *   - modules are enumerated FROM THE DATA and folded into categories here,
   *     so a module this build does not recognise lands in `uncategorised` and
   *     is visible, rather than inheriting a period chosen for something else;
   *   - rows under legal hold are counted and reported SEPARATELY, and excluded
   *     from every "would be affected" figure.
   */
  retentionPreview: asyncHandler(async (req, res) => {
    const settings = await settingsService.getSettings();
    const auditRetention = settings.auditRetention ?? {};

    /*
     * Arithmetic rather than `$dateDiff`, which needs MongoDB 5.0. `$$NOW` is
     * 4.2+, so this runs on anything this application supports — one fewer
     * thing for a deployment to discover at runtime.
     */
    const ageInDays = { $divide: [{ $subtract: ['$$NOW', '$createdAt'] }, 86_400_000] };
    const bucketOf = {
      $switch: {
        branches: AGE_BUCKETS.map((b) => ({
          case: b.maxDays === null
            ? { $gte: [ageInDays, b.minDays] }
            : { $and: [{ $gte: [ageInDays, b.minDays] }, { $lt: [ageInDays, b.maxDays + 1] }] },
          then: b.id,
        })),
        default: 'unknown',
      },
    };

    const [byModuleAge, monthly, heldCount] = await Promise.all([
      /*
       * ONE pass gives both halves of the report: grouped by (module, age
       * bucket), the category totals and the age distribution are both sums
       * over the same rows. Two pipelines over the same collection could
       * disagree if a row were written between them — and an audit collection
       * has rows written into it constantly, including by this request.
       */
      AuditLog.aggregate([
        {
          $group: {
            _id: { module: '$module', bucket: bucketOf },
            count: { $sum: 1 },
            held: { $sum: { $cond: [{ $eq: ['$legalHold', true] }, 1, 0] } },
            oldest: { $min: '$createdAt' },
            newest: { $max: '$createdAt' },
          },
        },
      ]),
      AuditLog.aggregate([
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: IST } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      AuditLog.countDocuments({ legalHold: true }),
    ]);

    /* Every judgement the report makes is in summariseRetention, which is pure
     * and is exercised directly by the guard suite. */
    const data = summariseRetention({ byModuleAge, monthly, heldCount, auditRetention });

    await audit.record(req, {
      action: 'audit.retention_preview',
      module: 'Audit',
      entityType: 'SystemSettings',
      description: 'Previewed the effect of the audit retention policy. Nothing was removed.',
      severity: 'info',
    });

    return sendSuccess(res, {
      message: 'Retention preview generated. No audit rows were removed.',
      data,
    });
  }),

  /**
   * Server-side CSV of the FILTERED SET.
   *
   * The defect this replaces: the export was built in the browser from the rows
   * the table had loaded, so it exported one page while the user believed they
   * had exported their search. Nothing said otherwise.
   *
   * Three properties worth naming:
   *
   *   - it applies `buildAuditFilter`, the same builder the list uses, so the
   *     CSV and the screen cannot disagree about what "filtered" means;
   *   - it renders through `config/auditVocabulary.js`, the one definition the
   *     frontend presenter is asserted against, so a status reads identically
   *     in both;
   *   - it WRITES ITS OWN AUDIT ROW, because an export leaves the system. The
   *     row records how many rows left and under what filter, which is the
   *     question asked afterwards.
   */
  exportCsv: asyncHandler(async (req, res) => {
    const filter = buildAuditFilter(req.query);

    /*
     * The two export settings are ENFORCED HERE, not merely stored.
     *
     * This matters because of what Phase 4 found one screen away:
     * `general.auditLogLevel` had an enum, a form control, validation on both
     * sides — and no consumer anywhere. Setting it to "Detailed" changed
     * nothing and nothing said so. It has since been removed. Adding two more
     * controls of that kind while reporting the first one as a defect would be
     * indefensible, so both of these do what they say.
     */
    const retention = (await settingsService.getSettings()).auditRetention ?? {};
    const reason = String(req.query.reason ?? '').trim();
    if (retention.exportRequiresReason === true && reason.length < 4) {
      throw ApiError.unprocessable(
        'A reason is required for audit exports in this organisation\'s settings. Nothing was exported.',
        [{ field: 'reason', message: 'State why the audit trail is being exported.' }]
      );
    }

    const configuredMax = Number(retention.exportMaxRows) || 0;
    const ceiling = configuredMax ? Math.min(configuredMax, EXPORT_HARD_CAP) : EXPORT_HARD_CAP;
    const limit = Math.min(Number(req.query.limit) || ceiling, ceiling);

    // Counted first so the headers and the export's own audit row can state
    // the totals before a single row is streamed.
    const matching = await AuditLog.countDocuments(filter);
    const returned = Math.min(matching, limit);
    const truncated = matching > returned;

    await audit.record(req, {
      action: 'audit.export',
      module: 'Audit',
      entityType: 'AuditLog',
      description: `Exported ${returned} audit row(s) as CSV`
        + `${truncated ? ` (capped at ${limit} of ${matching} matching)` : ''}`
        + `${describeFilter(req.query)}.`
        + `${reason ? ` Reason given: "${reason}".` : ''}`,
      // An export removes rows from the system's access control entirely.
      severity: 'warning',
    });

    const filename = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    // Tells the client when it received fewer rows than matched, rather than
    // leaving a silently short file.
    res.setHeader('X-Audit-Export-Matching', String(matching));
    res.setHeader('X-Audit-Export-Returned', String(returned));

    // Streamed from a cursor with backpressure: the file is never held in
    // memory, however large the configured cap.
    const cursor = AuditLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean().cursor();
    try {
      res.write(csvHeaderLine());
      for await (const row of cursor) {
        if (res.destroyed) break;
        if (!res.write(`\r\n${csvRow(row)}`)) await once(res, 'drain');
      }
      res.end();
    } catch (error) {
      // Headers are gone; a truncated file must not look complete.
      res.destroy(error);
    } finally {
      await cursor.close().catch(() => {});
    }
    return undefined;
  }),
};

const router = Router();

/*
 * `requireAnyPermission(ROLES_MANAGE, SETTINGS_MANAGE)` gated these routes,
 * which meant reading the activity log required the right to rewrite the
 * permission matrix or reconfigure the organisation — so only Super Admin
 * could read it, and nobody could be given read access without being given
 * those powers too. `audit.view` is the permission that actually describes the
 * capability, and it is granted to Super Admin by default, so no role's access
 * changes on deployment.
 */
const canAudit = requirePermissions(PERMISSIONS.AUDIT_VIEW);

/*
 * Export is gated on AUDIT_EXPORT, not AUDIT_VIEW.
 *
 * Reading the trail and taking a copy of it out of the system are different
 * capabilities: the exported file stops being subject to any access control the
 * moment it lands in someone's downloads folder.
 */
const canExport = requirePermissions(PERMISSIONS.AUDIT_EXPORT);

/*
 * The retention preview reads the trail's shape AND lives on the settings
 * screen, so it needs both capabilities. AND semantics, per requirePermissions.
 */
const canManageRetention = requirePermissions(PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.AUDIT_VIEW);

router.get('/retention-preview', canManageRetention, controller.retentionPreview);
router.get('/filters', canAudit, controller.filters);
router.get('/stats', canAudit, validate(statsSchema), controller.stats);
router.get('/export', canExport, validate(exportSchema), controller.exportCsv);
router.get('/', canAudit, validate(listSchema), controller.list);

export default router;
