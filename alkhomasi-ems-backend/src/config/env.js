import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, '../..');
dotenv.config({ path: path.resolve(PACKAGE_ROOT, '.env') });

// A launcher (the seed scripts) may name a default for an ENTIRELY unset
// NODE_ENV. A value that is present, even a wrong one, is never overridden.
if (process.env.NODE_ENV === undefined && process.env.NODE_ENV_DEFAULT) {
  process.env.NODE_ENV = process.env.NODE_ENV_DEFAULT;
}

const VALID_ENVIRONMENTS = ['development', 'test', 'production'];

/**
 * Every dev fallback secret, and the variable it belongs to.
 *
 * These values are published in this repository, so anything running on one is
 * trivially forgeable by anyone who can read the source.
 */
const DEV_FALLBACK_SECRETS = {
  JWT_ACCESS_SECRET: 'dev-access-secret-do-not-use-in-production',
  JWT_REFRESH_SECRET: 'dev-refresh-secret-do-not-use-in-production',
  JWT_RESET_SECRET: 'dev-reset-secret-do-not-use-in-production',
};

/** The placeholders in `.env.example` — just as public as the fallbacks above. */
const PUBLISHED_PLACEHOLDER_SECRETS = new Set([
  'change-this-to-a-long-random-string-in-production',
  'change-this-to-a-different-long-random-string',
  'change-this-reset-token-secret',
]);

const MINIMUM_SECRET_LENGTH = 32;

function fatal(lines) {
  const message = ['', 'FATAL: the server cannot start with this configuration.', '', ...lines, ''].join('\n');
  // Written to stderr as well as thrown: the throw may be swallowed by a
  // process manager, and an operator staring at a crash loop needs to see which
  // variable is wrong without attaching a debugger.
  process.stderr.write(message + '\n');
  throw new Error(message);
}

/**
 * Validates NODE_ENV itself.
 *
 * An unset or misspelled value previously fell through to development
 * behaviour: the app booted on the published dev secrets, returned
 * password-reset tokens in API responses, and dropped the `secure` flag on the
 * refresh cookie. Three security failures from one absent variable, none of
 * which logged anything.
 */
function assertValidNodeEnv() {
  const raw = process.env.NODE_ENV;

  if (!raw || raw.trim() === '') {
    fatal([
      '  NODE_ENV is not set.',
      '',
      '  Set it to one of: ' + VALID_ENVIRONMENTS.join(', ') + '.',
      '',
      '    Local development:   NODE_ENV=development npm run dev',
      '    Running the suites:  NODE_ENV=test npm test',
      '    Deployment:          NODE_ENV=production',
      '',
      '  This previously defaulted to development, which meant a deployment',
      '  missing this variable ran on the dev secrets published in this repo.',
    ]);
  }

  if (!VALID_ENVIRONMENTS.includes(raw.trim())) {
    fatal([
      '  NODE_ENV is set to "' + raw + '", which is not a recognised environment.',
      '',
      '  Valid values are: ' + VALID_ENVIRONMENTS.join(', ') + '.',
      '',
      '  A misspelled value is fatal rather than treated as development, because',
      '  "producton" silently behaving as development is exactly the failure this',
      '  check exists to prevent.',
    ]);
  }
}

/**
 * Validates the secrets themselves, INDEPENDENTLY of NODE_ENV.
 *
 * This is the load-bearing check. Every other guard is conditioned on NODE_ENV
 * being correct, which is precisely the thing that may be wrong. The published
 * fallbacks are permitted only in development and test, where they exist to
 * keep local setup frictionless.
 */
function assertSecretsAreReal(nodeEnv) {
  const isLocal = nodeEnv === 'development' || nodeEnv === 'test';
  const problems = [];

  for (const [key, fallback] of Object.entries(DEV_FALLBACK_SECRETS)) {
    const value = process.env[key];

    if (!value || value.trim() === '') {
      if (!isLocal) problems.push('  ' + key + ' is not set. Generate one with:  openssl rand -base64 48');
      continue;
    }
    if (value === fallback || PUBLISHED_PLACEHOLDER_SECRETS.has(value.trim())) {
      problems.push('  ' + key + ' is set to a placeholder or fallback published in this repository.'
        + '\n      Anyone who can read the source can forge tokens signed with it.'
        + '\n      Replace it:  openssl rand -base64 48');
      continue;
    }
    if (value.length < MINIMUM_SECRET_LENGTH) {
      problems.push('  ' + key + ' is ' + value.length + ' characters. At least ' + MINIMUM_SECRET_LENGTH + ' are required.'
        + '\n      Generate one with:  openssl rand -base64 48');
    }
  }

  // Reusing one secret across token types means a leaked reset token can be
  // replayed as an access token.
  const present = Object.keys(DEV_FALLBACK_SECRETS)
    .map((key) => process.env[key])
    .filter((v) => v && v.trim() !== '');
  if (present.length > 1 && new Set(present).size !== present.length) {
    problems.push('  JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and JWT_RESET_SECRET must all differ.');
  }

  if (problems.length) {
    fatal(['  ' + problems.length + ' problem(s) with the configured secrets:', ''].concat(problems));
  }
}

assertValidNodeEnv();

// Every environment flag derives from this trimmed value: `NODE_ENV="production "`
// passed validation but compared unequal to 'production' everywhere else.
const NODE_ENV = process.env.NODE_ENV.trim();
const IS_PRODUCTION = NODE_ENV === 'production';
const IS_TEST = NODE_ENV === 'test';

assertSecretsAreReal(NODE_ENV);

/**
 * Reads a required environment variable. In production a missing value is fatal;
 * in development we fall back to the supplied default so local setup stays frictionless.
 */
function required(key, devFallback) {
  const value = process.env[key];
  if (value && value.trim() !== '') return value;
  if (IS_PRODUCTION) {
    throw new Error(`FATAL: required environment variable "${key}" is not set.`);
  }
  return devFallback;
}

function int(key, fallback) {
  const parsed = Number.parseInt(process.env[key] ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parses a boolean env var.
 *
 * Only the explicit strings count as true. `Boolean(process.env.X)` would make
 * the string "false" truthy, which is the classic way a flag ends up
 * permanently on.
 */
function bool(key, fallback = false) {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function list(key, fallback = []) {
  const raw = process.env[key];
  if (!raw) return fallback;
  return raw.split(',').map((v) => v.trim()).filter(Boolean);
}


/**
 * The refresh-token lifetime, PARSED ONCE, in bare days.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THREE PLACES DERIVED THIS NUMBER AND ONLY ONE OF THEM PARSED IT PROPERLY.
 *
 *   auth.service.refreshExpiryDate()  Number.parseInt(raw, 10) || 7
 *   utils/jwt.signRefreshToken()      passed `raw` to jsonwebtoken
 *   auth.controller cookie maxAge     a 7-day literal, unrelated to either
 *
 * `Number.parseInt('168h', 10)` is 168. jsonwebtoken reads `'168h'` as seven
 * days. So a deployment setting `JWT_REFRESH_EXPIRES_IN=168h` — the same
 * lifetime, spelled in hours — would issue a JWT valid for 7 days against a
 * Session row expiring in 168 DAYS, and a cookie expiring in 7 regardless. The
 * session outlives the token it authenticates by twenty-four times, and nothing
 * anywhere reports it, because each layer is internally consistent.
 *
 * `'1w'` parses as 1 day. `'604800'` parses as 604,800 days. Every one of these
 * is a plausible spelling of the same intended value.
 *
 * So: ONE parse, at boot, refusing anything that is not a bare-day value. The
 * lifetime is then a number of days that every consumer derives from — the
 * Session row, the JWT's `expiresIn` (as seconds, so jsonwebtoken re-parses
 * nothing), and the cookie's `maxAge`.
 *
 * Refused rather than coerced. A lifetime this codebase cannot read exactly is
 * one it must not guess at: both directions of the error are silent, and one of
 * them leaves sessions alive for the better part of a year.
 * ─────────────────────────────────────────────────────────────────────────
 */
const BARE_DAYS = /^([1-9]\d{0,3})d$/;

function refreshLifetimeDays() {
  const raw = (process.env.JWT_REFRESH_EXPIRES_IN ?? '7d').trim();
  const match = BARE_DAYS.exec(raw);

  if (!match) {
    fatal([
      `  JWT_REFRESH_EXPIRES_IN is "${raw}", which this codebase will not interpret.`,
      '',
      '  It must be a bare number of days: 7d, 14d, 30d.',
      '',
      '  Hours, weeks and raw seconds are refused because they are read',
      '  DIFFERENTLY by the two consumers of this value, and neither reports it:',
      '',
      '    168h  -> jsonwebtoken: 7 days.   Number.parseInt: 168 days.',
      '    1w    -> jsonwebtoken: 7 days.   Number.parseInt: 1 day.',
      '    604800 -> jsonwebtoken: 604800 SECONDS. Number.parseInt: 604800 days.',
      '',
      '  A session row that outlives its own token is not a degraded mode.',
    ]);
  }

  return Number(match[1]);
}

const REFRESH_DAYS = refreshLifetimeDays();

/**
 * The access-token lifetime, in a form jsonwebtoken reads unambiguously: a
 * number of seconds, or a number with an s/m/h/d unit. Anything else (`1w`,
 * `1 day`, `ms` values) is refused rather than handed to the library.
 */
const ACCESS_LIFETIME = /^[1-9]\d{0,6}[smhd]?$/;

function accessLifetime() {
  const raw = (process.env.JWT_ACCESS_EXPIRES_IN ?? '').trim() || '1d';
  if (!ACCESS_LIFETIME.test(raw)) {
    fatal([
      `  JWT_ACCESS_EXPIRES_IN is "${raw}", which this codebase will not interpret.`,
      '',
      '  Use a whole number of seconds (3600) or a number with one unit: 15m, 8h, 1d.',
    ]);
  }
  // A bare number is seconds to jsonwebtoken only when it is a NUMBER; the
  // string "3600" would be read as milliseconds.
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

const ACCESS_EXPIRES_IN = accessLifetime();

/*
 * Echoing a password-reset token in the API response makes the flow testable
 * without SMTP — and turns forgot-password into an account takeover anywhere
 * real users exist. Opt-in only, and never in production.
 */
const EXPOSE_RESET_TOKEN = (() => {
  const raw = (process.env.EXPOSE_RESET_TOKEN ?? '').trim().toLowerCase();
  return raw === 'true';
})();

if (EXPOSE_RESET_TOKEN && IS_PRODUCTION) {
  fatal([
    '  EXPOSE_RESET_TOKEN=true is set in production.',
    '',
    '  It returns password-reset tokens in the forgot-password response, which',
    '  lets anyone who knows an email address take over that account. Unset it.',
  ]);
}

/*
 * CSRF enforcement: on by default in production, off by default in
 * development and test. An explicit value always wins.
 */
const CSRF_ENFORCE_RAW = (process.env.CSRF_ENFORCE ?? '').trim();
const CSRF_ENFORCE = CSRF_ENFORCE_RAW === '' ? IS_PRODUCTION : bool('CSRF_ENFORCE', false);

/** Non-fatal configuration problems, logged once by each process at startup. */
const STARTUP_WARNINGS = [];
if (IS_PRODUCTION && CSRF_ENFORCE_RAW !== '' && !CSRF_ENFORCE) {
  STARTUP_WARNINGS.push(
    'CSRF_ENFORCE is explicitly false in production: /auth/refresh only REPORTS missing or '
    + 'mismatched CSRF tokens instead of refusing them. Remove the variable to enforce.'
  );
}

/*
 * Redis: shared rate-limit counters, caches with cross-instance invalidation,
 * and the report-scheduling queue. Required in production; optional locally,
 * where in-memory fallbacks are used.
 */
const REDIS_URL = (process.env.REDIS_URL ?? '').trim();
if (REDIS_URL && !/^rediss?:\/\//i.test(REDIS_URL)) {
  fatal([
    '  REDIS_URL is not a redis:// or rediss:// URL.',
    '',
    '    REDIS_URL=redis://localhost:6379',
    '    REDIS_URL=rediss://user:password@my-cache.example.com:6380',
  ]);
}
if (IS_PRODUCTION && !REDIS_URL) {
  fatal([
    '  REDIS_URL is not set.',
    '',
    '  Production requires Redis: rate-limit counters, the permission, settings and',
    '  dashboard caches (with cross-instance invalidation) and the scheduled-report',
    '  queue are all shared through it. Without it every API instance would keep',
    '  its own counters and caches, and scheduled reports could not be sent.',
    '',
    '    REDIS_URL=redis://localhost:6379',
  ]);
}
if (!IS_PRODUCTION && !IS_TEST && !REDIS_URL) {
  STARTUP_WARNINGS.push(
    'REDIS_URL is not set: rate limits and caches are per process (in memory) and scheduled '
    + 'reports cannot be sent. Fine for one local instance; production requires Redis.'
  );
}

/*
 * SMTP. SMTP_SECURE=true is implicit TLS (usually port 465); otherwise the
 * connection must upgrade with STARTTLS (usually 587). The port defaults to
 * the one that matches SMTP_SECURE.
 */
const SMTP = (() => {
  const host = (process.env.SMTP_HOST ?? '').trim();
  const secureRaw = (process.env.SMTP_SECURE ?? '').trim().toLowerCase();
  if (secureRaw && !['true', 'false'].includes(secureRaw)) {
    fatal(['  SMTP_SECURE must be true or false.', '', '    SMTP_SECURE=false   # STARTTLS on 587', '    SMTP_SECURE=true    # TLS on 465']);
  }
  const secure = secureRaw === 'true';
  const portRaw = (process.env.SMTP_PORT ?? '').trim();
  const port = portRaw ? Number(portRaw) : (secure ? 465 : 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fatal([`  SMTP_PORT is not a valid port: ${portRaw}`]);
  }
  const user = (process.env.SMTP_USER ?? '').trim();
  // Google shows app passwords as four groups ("abcd efgh ijkl mnop"); the spaces are not part of it.
  const rawPass = process.env.SMTP_PASS ?? '';
  const pass = /(^|\.)(gmail|googlemail)\.com$/i.test(host) ? rawPass.replace(/\s+/g, '') : rawPass;
  if (Boolean(user) !== Boolean(pass)) {
    fatal(['  SMTP_USER and SMTP_PASS must be set together (or both left empty for a relay that needs no login).']);
  }
  return { host, port, secure, user, pass };
})();
// Left over from the Amazon SES configuration, which this build no longer reads.
const SES_LEFTOVERS = ['SES_REGION'].filter((k) => (process.env[k] ?? '').trim());
if (SES_LEFTOVERS.length && !SMTP.host) {
  STARTUP_WARNINGS.push(
    `${SES_LEFTOVERS.join(', ')} is set but mail no longer uses Amazon SES: it is sent over SMTP. `
    + 'Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER and SMTP_PASS (see .env.example) and remove SES_REGION.'
  );
}
if (IS_PRODUCTION && !(SMTP.host && (process.env.MAIL_FROM ?? '').trim())) {
  STARTUP_WARNINGS.push(
    'Mail is not configured (MAIL_FROM and SMTP_HOST): password reset, scheduled reports and '
    + 'payment reminders refuse with MAIL_NOT_CONFIGURED until it is.'
  );
}

/*
 * The frontend's public URL, used to build links in emails (password reset).
 * Optional at boot; the features that need it refuse clearly without it.
 */
const APP_BASE_URL = (process.env.APP_BASE_URL ?? '').trim().replace(/\/+$/, '');
if (APP_BASE_URL && !/^https?:\/\/[^\s/]+/i.test(APP_BASE_URL)) {
  fatal([
    `  APP_BASE_URL is "${APP_BASE_URL}", which is not an http(s) URL.`,
    '',
    '  It is the frontend address used in emailed links, e.g.',
    '    APP_BASE_URL=https://ems.example.com',
  ]);
}
if (IS_PRODUCTION && APP_BASE_URL && !/^https:\/\//i.test(APP_BASE_URL)) {
  fatal([
    `  APP_BASE_URL is "${APP_BASE_URL}" in production; it must be https.`,
    '',
    '  Emailed password-reset links would otherwise carry a reset token over plain HTTP.',
  ]);
}

const LOG_DIR = path.resolve(PACKAGE_ROOT, (process.env.LOG_DIR ?? '').trim() || 'logs');
const DAY_MS = 24 * 60 * 60 * 1000;

export const env = {
  nodeEnv: NODE_ENV,
  isProduction: IS_PRODUCTION,
  isTest: IS_TEST,
  port: int('PORT', 5000),
  apiPrefix: process.env.API_PREFIX || '/api/v1',

  mongoUri:
    IS_TEST
      ? process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/workpulse_ems_test'
      : required('MONGODB_URI', 'mongodb://127.0.0.1:27017/workpulse_ems'),

  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET', 'dev-access-secret-do-not-use-in-production'),
    refreshSecret: required('JWT_REFRESH_SECRET', 'dev-refresh-secret-do-not-use-in-production'),
    resetSecret: required('JWT_RESET_SECRET', 'dev-reset-secret-do-not-use-in-production'),
    accessExpiresIn: ACCESS_EXPIRES_IN,
    /*
     * The three shapes every consumer needs, from ONE parse. Nothing downstream
     * re-reads the environment variable or re-interprets the string.
     *
     *   refreshExpiresInDays     the Session row's expiresAt
     *   refreshExpiresInSeconds  jsonwebtoken's `expiresIn` (a number, so it
     *                            parses nothing)
     *   refreshExpiresInMs       the cookie's maxAge
     *
     * `refreshExpiresIn` is kept as the canonical spelling for logs and for the
     * deployment-config guard, and is RECONSTRUCTED from the parsed number
     * rather than passed through — so it cannot disagree with the other three.
     */
    refreshExpiresIn: `${REFRESH_DAYS}d`,
    refreshExpiresInDays: REFRESH_DAYS,
    refreshExpiresInSeconds: REFRESH_DAYS * 24 * 60 * 60,
    refreshExpiresInMs: REFRESH_DAYS * DAY_MS,
    resetExpiresIn: process.env.JWT_RESET_EXPIRES_IN || '30m',
  },

  security: {
    bcryptSaltRounds: int('BCRYPT_SALT_ROUNDS', 12),
    corsOrigins: list('CORS_ORIGINS', ['http://localhost:3000', 'http://localhost:5173']),
    rateLimitWindowMs: int('RATE_LIMIT_WINDOW_MINUTES', 15) * 60 * 1000,
    rateLimitMax: int('RATE_LIMIT_MAX_REQUESTS', 1000),
    authRateLimitMax: int('AUTH_RATE_LIMIT_MAX', 20),
    /*
     * How many reverse proxies sit in front of this process.
     *
     * Express's `trust proxy` decides which entry of `X-Forwarded-For` becomes
     * `req.ip`, and `req.ip` is what every audit row records and what every
     * rate limiter buckets by. Set it too low and both become the address of
     * the nearest proxy — so every request in the system shares one rate-limit
     * bucket, and the login row, which the audit work calls the single most
     * security-relevant event, records a load balancer.
     *
     * It fails in ONE DIRECTION and silently: everything works, the numbers are
     * just wrong. Hence a configured value plus the runtime check in
     * `middleware/proxyDepth.js`, rather than a constant nobody revisits.
     *
     * 1 — a single ALB or a single nginx.
     * 2 — CloudFront in front of an ALB.
     */
    trustProxyHops: int('TRUST_PROXY_HOPS', 1),

    /*
     * Whether the browser reaches the API from a DIFFERENT SITE.
     *
     * One flag, because the two cookie attributes it drives are not
     * independent: `SameSite=None` without `Secure` is invalid and the browser
     * discards the cookie SILENTLY — no console warning the user will see, no
     * error on the server, just a session that never refreshes. Expressing them
     * as two settings is expressing a combination that cannot work.
     *
     * This deployment is Firebase Hosting → EC2, so it is cross-site and the
     * refresh cookie has never reached the API: `sameSite: 'strict'` means the
     * browser does not send it on a cross-site request at all, and every
     * session since launch has run on the localStorage copy instead. Setting
     * this is the first time the cookie works.
     */
    cookieCrossSite: bool('COOKIE_CROSS_SITE', false),

    /*
     * The API's own public origin. Required when the cookie is cross-site, and
     * required to be HTTPS.
     *
     * `Secure` is not advisory: a cookie carrying it is not stored at all over
     * plain HTTP. Firebase Hosting is HTTPS-only, so an HTTPS page calling a
     * plain-HTTP API is blocked as mixed content before any of this matters —
     * but the failure this refusal prevents is the quieter one, where the API
     * is reachable over HTTP and every refresh cookie is dropped on arrival.
     *
     * Stated by the operator rather than inferred, because nothing the process
     * can see at boot distinguishes "behind a TLS-terminating ALB" from "on
     * plain HTTP". `middleware/cookieTransport.js` confirms it against real
     * traffic afterwards.
     */
    apiPublicUrl: process.env.API_PUBLIC_URL || '',

    /*
     * Whether the CSRF check REFUSES or merely reports. Enforcing by default
     * in production (the frontend sends the token from memory); report-only by
     * default elsewhere. An explicit CSRF_ENFORCE=false in production is
     * honoured but warned about at startup.
     */
    csrfEnforce: CSRF_ENFORCE,

    /** Echo reset tokens in the forgot-password response. Never in production. */
    exposeResetToken: EXPOSE_RESET_TOKEN && !IS_PRODUCTION,

    /**
     * Shared secret that unlocks the operational detail on /health for a
     * monitor that does not hold a user session. Empty disables that route.
     */
    healthDetailToken: (process.env.HEALTH_DETAIL_TOKEN ?? '').trim(),
  },

  /** The frontend's public origin, for links in emails. Empty when unset. */
  appBaseUrl: APP_BASE_URL,

  redis: {
    url: REDIS_URL,
    /** Prefix for every key this application stores in Redis. */
    keyPrefix: (process.env.REDIS_KEY_PREFIX ?? '').trim() || 'ems:',
    get isConfigured() {
      return Boolean(this.url);
    },
  },

  /*
   * Outbound email over SMTP (nodemailer). Unset MAIL_FROM or SMTP_HOST means
   * mail is not configured: every send refuses with MAIL_NOT_CONFIGURED.
   */
  mail: {
    /** The sender, e.g. `Al Khomasi EMS <noreply@alkhomasi.in>`; your provider must allow it. */
    from: (process.env.MAIL_FROM ?? '').trim(),
    replyTo: (process.env.MAIL_REPLY_TO ?? '').trim(),
    host: SMTP.host,
    port: SMTP.port,
    secure: SMTP.secure,
    user: SMTP.user,
    pass: SMTP.pass,
    get isConfigured() {
      return Boolean(this.from && this.host);
    },
  },

  /** Non-fatal configuration problems; each process logs these at startup. */
  startupWarnings: STARTUP_WARNINGS,

  logging: {
    level: process.env.LOG_LEVEL || 'info',
    // Absolute, relative to the backend package root: a relative path followed
    // the process cwd and scattered log folders across the source tree.
    dir: LOG_DIR,
  },

  seed: {
    // The published demo password exists only for local development and the
    // test suites. Anywhere else the operator must choose one.
    defaultPassword: process.env.SEED_DEFAULT_PASSWORD
      || (NODE_ENV === 'development' || IS_TEST ? 'Password@123' : null),
  },

  /*
   * Object storage for trainee documents (offer letters, completion
   * certificates). Optional by design.
   *
   * Nothing here is `required()`. The application must boot, and every other
   * feature must work, on an installation that has not configured storage —
   * document upload then refuses with a clear message rather than the whole
   * server failing to start. `isConfigured` is what the storage module checks.
   *
   * Credentials are deliberately absent: the SDK resolves them from the
   * standard chain (IAM role, then environment, then profile). Putting an
   * access key in this config invites committing one.
   */
  storage: {
    bucket: process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || process.env.AWS_REGION || '',
    /** Set only for S3-compatible providers (MinIO, R2, Wasabi). */
    endpoint: process.env.S3_ENDPOINT || '',
    /** Path-style addressing, which most S3-compatible providers need. */
    forcePathStyle: bool('S3_FORCE_PATH_STYLE', false),
    /** Presigned URL lifetimes, in seconds. Short on purpose. */
    uploadUrlTtlSeconds: int('S3_UPLOAD_URL_TTL_SECONDS', 300),
    downloadUrlTtlSeconds: int('S3_DOWNLOAD_URL_TTL_SECONDS', 120),
    maxUploadBytes: int('S3_MAX_UPLOAD_BYTES', 10 * 1024 * 1024),
    get isConfigured() {
      return Boolean(this.bucket && this.region);
    },
  },
};

/**
 * `SameSite=None` without HTTPS is a cookie the browser never stores.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A BOOT REFUSAL AND NOT A WARNING.
 *
 * The combination is not a degraded mode. A `Secure` cookie sent over plain
 * HTTP is discarded on arrival, with no console error the user will see and
 * nothing at all on the server. The application keeps working — on the
 * localStorage copy, which is the thing FE-2 exists to remove — right up until
 * the body path goes away, and then every session in the system stops
 * refreshing at once.
 *
 * Refusing at boot converts that into a deploy that does not start.
 * ─────────────────────────────────────────────────────────────────────────
 */
if (env.security.cookieCrossSite) {
  const url = env.security.apiPublicUrl.trim();

  if (!url) {
    fatal([
      '  COOKIE_CROSS_SITE is set, and API_PUBLIC_URL is not.',
      '',
      '  A cross-site refresh cookie is issued with SameSite=None, which is only',
      '  valid alongside Secure — and a Secure cookie is not stored at all over',
      '  plain HTTP. Nothing this process can see at boot distinguishes "behind a',
      '  TLS-terminating load balancer" from "on plain HTTP", so it has to be',
      '  stated.',
      '',
      '    API_PUBLIC_URL=https://api.example.com',
    ]);
  }

  if (!/^https:\/\//i.test(url)) {
    fatal([
      `  COOKIE_CROSS_SITE is set and API_PUBLIC_URL is "${url}".`,
      '',
      '  It must be https. A SameSite=None cookie requires Secure, and a Secure',
      '  cookie sent over http is discarded by the browser silently — no error',
      '  anywhere, and every session falls back to the localStorage copy until',
      '  that is removed, at which point they all stop refreshing together.',
    ]);
  }
}

export default env;
