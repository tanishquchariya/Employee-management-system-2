import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import mongoSanitize from 'express-mongo-sanitize';
import hpp from 'hpp';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import crypto from 'crypto';

import { env } from './config/env.js';
import { warnOnProxyDepthMismatch, proxyDepthState } from './middleware/proxyDepth.js';
import { refreshSourceCounts } from './modules/auth/refreshSource.js';
import { csrfReportState } from './middleware/csrf.middleware.js';
import { getAuditSelfCheckState } from './modules/audit/selfCheck.js';
import { morganStream } from './config/logger.js';
import routes from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { requestContext } from './middleware/requestContext.middleware.js';
import { getPermissionsForRole } from './middleware/auth.middleware.js';
import { User } from './models/user.model.js';
import { verifyAccessToken } from './utils/jwt.js';
import { ApiError } from './utils/ApiError.js';
import { PERMISSIONS, ROLES } from './config/permissions.js';
import { rateLimitStore, redisHealth } from './services/redis.service.js';
import { mailStatus } from './services/mail.service.js';
import { API_BUILD } from './config/buildInfo.js';

const HEALTH_TOKEN_HEADER = 'x-health-token';

function sameSecret(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/**
 * Whether this /health caller may see the operational detail: a monitor
 * holding HEALTH_DETAIL_TOKEN, or a signed-in Super Admin / settings manager.
 * Any failure answers "no"; the public verdict is unaffected either way.
 */
async function canSeeHealthDetail(req) {
  const configured = env.security.healthDetailToken;
  if (configured && sameSecret(req.get(HEALTH_TOKEN_HEADER), configured)) return true;

  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return false;
  try {
    const payload = verifyAccessToken(header.slice(7).trim());
    const user = await User.findById(payload.sub);
    if (!user?.isActive || (user.tokenVersion ?? 0) !== (payload.tokenVersion ?? 0)) return false;
    if (user.role === ROLES.SUPER_ADMIN) return true;
    return (await getPermissionsForRole(user.role)).includes(PERMISSIONS.SETTINGS_MANAGE);
  } catch {
    return false;
  }
}

export function createApp() {
  const app = express();

  /*
   * Behind a load balancer or reverse proxy, this is what makes req.ip (and
   * therefore rate limiting, and every audit row's ipAddress) reflect the real
   * client rather than the proxy.
   *
   * It was the literal `1`, which is correct for exactly one hop. The
   * deployment is Firebase Hosting to an API on EC2, and how many proxies sit
   * in front of that API — an ALB alone, or CloudFront in front of an ALB — is
   * not something this repository knows. Guessing costs the real client IP on
   * every audit row and collapses every rate limiter into a single bucket, with
   * nothing failing to indicate it.
   */
  app.set('trust proxy', env.security.trustProxyHops);
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin and server-to-server calls arrive with no Origin header.
        if (!origin) return callback(null, true);
        if (env.security.corsOrigins.includes(origin)) return callback(null, true);
        // A refusal, not a fault: 403 with the standard envelope, logged at warn.
        return callback(new ApiError(403, 'This origin is not permitted by the CORS policy.', { code: 'CORS_ORIGIN_DENIED' }));
      },
      credentials: true,
      /*
       * A custom response header the browser is not told to expose is
       * INVISIBLE to fetch() cross-origin — `headers.get()` returns null with
       * no error anywhere. The audit export reports how many rows matched
       * versus how many it returned; without these two the client reads 0/0,
       * reports "exported 0 rows", and never warns that a capped export
       * arrived short. Every custom `X-` header the API sets belongs here —
       * `tests/verify-audit.mjs` asserts the two lists agree. Content-Disposition
       * carries the invoice PDF's file name.
       */
      exposedHeaders: ['X-Request-Id', 'X-Audit-Export-Matching', 'X-Audit-Export-Returned', 'Content-Disposition'],
    })
  );

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(cookieParser());
  app.use(compression());

  // Strip Mongo operators from user input, then collapse duplicated query
  // parameters so `?role=Employee&role=Super Admin` cannot smuggle an array
  // past a scalar validator.
  app.use(mongoSanitize({ replaceWith: '_' }));
  app.use(hpp({ whitelist: ['targetRoles', 'recipients', 'employeeIds', 'skills', 'columns'] }));

  app.use(requestContext);
  app.use(warnOnProxyDepthMismatch);
  if (!env.isTest) {
    app.use(morgan(env.isProduction ? 'combined' : 'dev', { stream: morganStream }));
  }

  app.use(
    rateLimit({
      windowMs: env.security.rateLimitWindowMs,
      max: env.security.rateLimitMax,
      // Shared across instances when Redis is configured. A Redis outage lets
      // traffic through here (the auth limiter still refuses) and fails /health.
      store: rateLimitStore('global'),
      passOnStoreError: true,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        message: 'Too many requests from this address. Please wait a moment and try again.',
      },
    })
  );

  app.get('/health', async (req, res) => {
    const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
    const dbState = states[mongoose.connection.readyState] ?? 'unknown';
    const databaseOk = dbState === 'connected';

    /*
     * The audit trail is a health COMPONENT, not a footnote.
     *
     * `audit.record` swallows its own failures, so a broken trail is invisible
     * everywhere else in the system. The boot self-check is the one place that
     * knows, and this is where it becomes actionable: a failing trail returns
     * 503 and names itself, so whatever watches /health notices instead of
     * nobody noticing for a quarter.
     */
    const auditCheck = getAuditSelfCheckState();
    const auditOk = auditCheck.status === 'ok';

    // Redis is a component only when configured; configured but unreachable
    // means shared rate limits and cache invalidation are not working.
    const redis = await redisHealth();
    const redisOk = redis.status !== 'unreachable';

    const healthy = databaseOk && auditOk && redisOk;
    const message = !databaseOk
      ? 'Database connection is not ready.'
      : !auditOk
        ? 'Audit trail is not recording.'
        : !redisOk
          ? 'Redis is configured but not reachable.'
          : 'Service is healthy.';

    const publicData = { status: healthy ? 'ok' : 'degraded', database: dbState, build: API_BUILD.commit };

    /*
     * Everything below is operational detail: useful to whoever runs the
     * service, and a map of its internals to anyone else. Public callers get
     * the verdict only.
     */
    if (!(await canSeeHealthDetail(req))) {
      return res.status(healthy ? 200 : 503).json({
        success: healthy,
        message,
        data: publicData,
        timestamp: new Date().toISOString(),
      });
    }

    return res.status(healthy ? 200 : 503).json({
      success: healthy,
      message: auditOk || !databaseOk ? message : `Audit trail is not recording: ${auditCheck.detail}`,
      data: {
        ...publicData,
        auditTrail: {
          status: auditCheck.status,
          checkedAt: auditCheck.checkedAt,
          detail: auditCheck.detail,
        },
        /*
         * What the proxy-depth check currently knows.
         *
         * On /health rather than only in the logs, because reading a log line on
         * an EC2 instance behind a balancer is materially harder than curling an
         * endpoint — and this is a value an operator has to compare against their
         * own topology on the day they deploy. `pending` is an honest answer: it
         * means no request carrying proxy headers has arrived yet, which on a
         * freshly started instance is the normal state for a few seconds.
         *
         * It does NOT affect the health verdict. A wrong hop count degrades the
         * audit trail and the rate limiters; it does not make the service
         * unfit to receive traffic, and failing health on it would take an
         * instance out of rotation for a configuration problem.
         */
        proxyDepth: proxyDepthState(),
        /*
         * FE-2's soak instrument, readable without log access. `bodyOnly` is
         * the count that must be zero before step 6 removes the body path; it
         * is PER PROCESS, so behind a balancer every instance must be read.
         */
        refreshSources: refreshSourceCounts(),
        /*
         * The second of the two FE-2 step-5 gates. `missing` and `mismatched`
         * falling to zero says every live client is sending a CSRF header;
         * `enforcing` says whether the check is still report-only. Beside the
         * refresh-source counts because the soak is decided on both together.
         */
        csrf: csrfReportState(),
        redis,
        mail: mailStatus(),
        uptimeSeconds: Math.round(process.uptime()),
        environment: env.nodeEnv,
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.use(env.apiPrefix, routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
