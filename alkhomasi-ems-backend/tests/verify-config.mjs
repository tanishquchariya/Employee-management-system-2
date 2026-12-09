/**
 * CFG-3: maintenance mode and session idle timeout.
 *
 * The maintenance-mode test that matters is the lockout case. Middleware placed
 * before authentication, or without the Super Admin exemption, makes enabling
 * maintenance mode irreversible from inside the product — the person who turned
 * it on cannot get back in to turn it off. That is tested explicitly here by
 * enabling it and then disabling it through the API.
 */
import '../src/models/index.js';
import { installMemoryDatabase, assertIndexConstraintsVerified } from './helpers/memory-db.mjs';
installMemoryDatabase();

/*
 * Names every declared unique constraint this store cannot enforce, before any
 * assertion runs. A test relying on one of those to refuse a duplicate has not
 * been exercised, and would otherwise report green — which is exactly how
 * PayrollRun's concurrency guard came to pass while refusing nothing.
 *
 * Reports rather than throws: the other assertions here are still worth running.
 */
assertIndexConstraintsVerified();


const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const API = `${BASE}/api/v1`;

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

async function call(method, path, token, body, base = API) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data;

const { Session } = await import('../src/models/session.model.js');
const { SystemSettings } = await import('../src/models/settings.model.js');
const settingsService = await import('../src/modules/settings/settings.service.js');
const jwtLib = (await import('jsonwebtoken')).default;
const jwtDecode = (token) => jwtLib.decode(token);

const eleanor = await login('eleanor.vance@company.com');
const david = await login('david.kim@company.com');

// ------------------------------------------------------- Maintenance mode
section('Maintenance mode');

const generalBefore = (await call('GET', '/settings', eleanor.accessToken)).body?.data?.general;
check('Maintenance mode is off to begin with', generalBefore.maintenanceMode === false);
check('A normal user can work before it is enabled',
  (await call('GET', '/employees?limit=5', david.accessToken)).status === 200);

const MESSAGE = 'Upgrading the payroll engine. Back at 02:00 UTC.';
const enable = await call('PUT', '/settings/general', eleanor.accessToken, {
  ...generalBefore, maintenanceMode: true, maintenanceMessage: MESSAGE,
});
check('Super Admin can enable maintenance mode', enable.status === 200, `got ${enable.status}`);

const blocked = await call('GET', '/employees?limit=5', david.accessToken);
check('A normal user is refused with 503', blocked.status === 503, `got ${blocked.status}`);
check('The configured message is returned', blocked.body?.message === MESSAGE, `got "${blocked.body?.message}"`);
check('The refusal carries a machine-readable code', blocked.body?.code === 'MAINTENANCE_MODE');

/*
 * The lockout case. Each of these is a separate way to make maintenance mode
 * irreversible, so each is asserted separately rather than as one pass.
 */
check('Super Admin can still read data during maintenance',
  (await call('GET', '/employees?limit=5', eleanor.accessToken)).status === 200);
check('Super Admin can still read settings during maintenance',
  (await call('GET', '/settings', eleanor.accessToken)).status === 200);

check('/health still answers during maintenance',
  [200, 503].includes((await call('GET', '/health', null, null, BASE)).status));

// Signing in must work, or an admin who is not already holding a token is locked out.
const freshLogin = await call('POST', '/auth/login', null, {
  email: 'eleanor.vance@company.com', password: 'Password@123',
});
check('A Super Admin can LOG IN while maintenance mode is on',
  freshLogin.status === 200 && !!freshLogin.body?.data?.accessToken,
  `got ${freshLogin.status} — if this fails, enabling maintenance mode is irreversible`);

const disable = await call('PUT', '/settings/general', freshLogin.body.data.accessToken, {
  ...generalBefore, maintenanceMode: false, maintenanceMessage: '',
});
check('A freshly signed-in Super Admin can DISABLE maintenance mode',
  disable.status === 200, `got ${disable.status} — there would be no route back without editing the database`);

check('A normal user works again once it is disabled',
  (await call('GET', '/employees?limit=5', david.accessToken)).status === 200);

/*
 * Fail-closed behaviour when the settings read itself fails.
 *
 * Maintenance mode is typically enabled because something is already wrong, and
 * a failing settings read is exactly the symptom you would expect at that
 * moment — so treating the failure as "maintenance is off" would admit traffic
 * to the system being closed, at the worst possible time. The Super Admin
 * exemption is evaluated from the token before the read, so the outage stays
 * recoverable by the person who has to recover it.
 */
section('Maintenance mode fails closed when settings cannot be read');

// Force the read to throw by breaking the underlying settings document lookup.
const workingFindOne = SystemSettings.findOne;

// Non-vacuity guard: maintenance mode is confirmed OFF immediately before the
// read is broken, so a 503 below can only come from the read failure itself.
const preFailure = await call('GET', '/employees?limit=5', david.accessToken);
check('Maintenance mode is off before the read is broken',
  preFailure.status === 200,
  `got ${preFailure.status}: ${preFailure.body?.message} — already denying, so the fail-closed assertion below would pass for the wrong reason`);

// Only now is the read broken, so any denial below is attributable to it.
SystemSettings.findOne = () => { throw new Error('simulated settings read failure'); };
settingsService.invalidateSettingsCache?.();

const duringFailure = await call('GET', '/employees?limit=5', david.accessToken);
check('A normal user is DENIED when settings cannot be read (fails closed)',
  duringFailure.status === 503,
  `got ${duringFailure.status} — failing open would admit traffic to a system being closed`);

const adminDuringFailure = await call('GET', '/employees?limit=5', eleanor.accessToken);
check('A Super Admin still gets through when settings cannot be read',
  adminDuringFailure.status === 200,
  `got ${adminDuringFailure.status} — the outage would not be recoverable from inside the product`);

SystemSettings.findOne = workingFindOne;
settingsService.invalidateSettingsCache?.();

check('Normal traffic resumes once the settings read recovers',
  (await call('GET', '/employees?limit=5', david.accessToken)).status === 200);

// ------------------------------------------------------- Session timeout
section('Session idle timeout');

const sessionUser = await login('david.kim@company.com');
check('A new session works immediately',
  (await call('GET', '/auth/me', sessionUser.accessToken)).status === 200);

const sessions = await Session.find({}).lean();
check('The session records a last-activity timestamp',
  sessions.length > 0 && sessions.every((s) => s.lastActivityAt),
  'lastActivityAt is unset, so idle time cannot be measured');

const general = (await call('GET', '/settings', eleanor.accessToken)).body?.data?.general;
await call('PUT', '/settings/general', eleanor.accessToken, { ...general, sessionTimeoutMinutes: 5 });

// Backdate the session past the configured idle window.
const sid = jwtDecode(sessionUser.accessToken)?.sid;
check('The access token carries its session id',
  !!sid, 'without a sid the idle timeout cannot be attributed to a session');

await Session.updateOne({ sessionId: sid }, { $set: { lastActivityAt: new Date(Date.now() - 10 * 60_000) } });

const idled = await call('GET', '/auth/me', sessionUser.accessToken);
check('A session idle beyond the configured timeout is refused',
  idled.status === 401, `got ${idled.status}`);
check('The refusal names the timeout',
  String(idled.body?.message ?? '').includes('5 minutes'), `got "${idled.body?.message}"`);

const afterIdle = await Session.findOne({ sessionId: sid }).lean();
check('The idled-out session is revoked, not merely refused',
  !!afterIdle?.revokedAt, 'the session remained active and could be used again');

// A fresh login must work after an idle timeout.
const relogin = await login('david.kim@company.com');
check('The user can sign in again after an idle timeout',
  (await call('GET', '/auth/me', relogin.accessToken)).status === 200);

// Activity must keep a session alive.
await call('GET', '/auth/me', relogin.accessToken);
const touched = await Session.findOne({ sessionId: jwtDecode(relogin.accessToken)?.sid }).lean();
check('Activity refreshes the session timestamp',
  touched && Date.now() - new Date(touched.lastActivityAt).getTime() < 60_000,
  `lastActivityAt is ${touched?.lastActivityAt}`);

await call('PUT', '/settings/general', eleanor.accessToken, { ...general, sessionTimeoutMinutes: general.sessionTimeoutMinutes });

// ---------------------------------------------- Legacy token sid window
section('The sid-less window is bounded by refresh');

/*
 * Access tokens issued before session tracking existed carry no `sid` and are
 * therefore exempt from the idle timeout — deliberately, so deploying this does
 * not sign everyone out. That exemption must be temporary. If the refresh path
 * propagated the sid-less shape, a client that keeps refreshing would never
 * acquire one and would stay exempt from the timeout permanently.
 */
const legacySession = await login('lucas.moreno@company.com');
const { signAccessToken } = await import('../src/utils/jwt.js');
const { User } = await import('../src/models/user.model.js');
const lucasUser = await User.findOne({ email: 'lucas.moreno@company.com' });

// A token in the pre-sid shape: signed with no session id at all.
const legacyAccessToken = signAccessToken(lucasUser);
check('A legacy token carries no sid', !jwtDecode(legacyAccessToken)?.sid);
check('A legacy token still authenticates',
  (await call('GET', '/auth/me', legacyAccessToken)).status === 200,
  'legacy tokens must keep working or deploying this signs everyone out');

// Its session is idled out; the legacy token is unaffected because it cannot be
// attributed to that session.
const legacySid = jwtDecode(legacySession.accessToken)?.sid;
await Session.updateOne({ sessionId: legacySid }, { $set: { lastActivityAt: new Date(Date.now() - 60 * 60_000) } });
check('A legacy token is exempt from the idle timeout (expected, and temporary)',
  (await call('GET', '/auth/me', legacyAccessToken)).status === 200);

// The idle rule binds the refresh path too: an idled session cannot be revived
// by exchanging its refresh token.
const idleRefresh = await call('POST', '/auth/refresh', null, { refreshToken: legacySession.refreshToken });
check('Refresh of an idled-out session is refused',
  idleRefresh.status === 401 && /inactivity/i.test(idleRefresh.body?.message ?? ''),
  `got ${idleRefresh.status}: ${idleRefresh.body?.message}`);

// The bound: refreshing an active session must hand back a sid-bearing token.
const activeLegacy = await login('lucas.moreno@company.com');
const refreshed = await call('POST', '/auth/refresh', null, { refreshToken: activeLegacy.refreshToken });
check('Refresh succeeds', refreshed.status === 200, `got ${refreshed.status}: ${refreshed.body?.message}`);

const refreshedToken = refreshed.body?.data?.accessToken;
check('The refreshed access token CARRIES a sid',
  !!jwtDecode(refreshedToken)?.sid,
  'refresh propagated the sid-less shape — a client that keeps refreshing would never be subject to the timeout');
check('The refreshed token references a different session than the revoked one',
  jwtDecode(refreshedToken)?.sid !== legacySid,
  'refresh reused the rotated-out session id');

const refreshedSession = await Session.findOne({ sessionId: jwtDecode(refreshedToken)?.sid }).lean();
check('The refreshed session is tracked for activity',
  !!refreshedSession?.lastActivityAt,
  'the new session has no lastActivityAt, so it can never idle out');

// ------------------------------------------------ /config rule exposure
section('/config carries the rules a user needs, and nothing privileged');

/*
 * The defect: `/settings` requires settings.manage, so a normal employee got a
 * 403 and the client silently substituted its own shipped defaults. An
 * administrator's configured grace period was therefore invisible to every
 * non-privileged user, who saw a plausible wrong number instead.
 */
const adminRules = (await call('GET', '/settings', eleanor.accessToken)).body?.data;
const originalGrace = adminRules.attendanceRules.gracePeriodMinutes;

await call('PUT', '/settings/attendanceRules', eleanor.accessToken, {
  ...adminRules.attendanceRules, gracePeriodMinutes: 45,
});

check('A non-privileged user still cannot read /settings',
  (await call('GET', '/settings', david.accessToken)).status === 403);

const publicConfig = (await call('GET', '/config', david.accessToken)).body?.data;
check('/config returns the CONFIGURED grace period, not a default',
  publicConfig?.attendanceRules?.gracePeriodMinutes === 45,
  `got ${publicConfig?.attendanceRules?.gracePeriodMinutes} — 15 would mean the shipped default is being served`);

check('/config exposes no attendance overtime multiplier (payroll holds the single one)',
  publicConfig?.attendanceRules && !('overtimeRateMultiplier' in publicConfig.attendanceRules));
for (const field of ['weekendDays', 'shiftStartTime', 'halfDayHoursThreshold', 'standardWorkHoursPerDay']) {
  check(`/config exposes attendanceRules.${field}`,
    publicConfig?.attendanceRules?.[field] !== undefined);
}
// Holiday dates, without the names.
check('/config exposes holiday dates',
  Array.isArray(publicConfig?.attendanceRules?.holidays)
  && publicConfig.attendanceRules.holidays.length > 0
  && publicConfig.attendanceRules.holidays.every((h) => !!h.date),
  JSON.stringify(publicConfig?.attendanceRules?.holidays));
check('/config withholds holiday NAMES',
  (publicConfig?.attendanceRules?.holidays ?? []).every((h) => h.name === undefined),
  `leaked: ${JSON.stringify((publicConfig?.attendanceRules?.holidays ?? []).find((h) => h.name))}`);

/*
 * The reason holiday dates are exposed at all: the leave dialog computes a
 * working-day preview client-side, and the server computes the authoritative
 * count on submit. If the client cannot see holidays, the two disagree — and
 * the user sees the wrong number at the moment they decide whether to submit.
 */
const holidayDate = publicConfig?.attendanceRules?.holidays?.[0]?.date;
if (holidayDate) {
  const { calculateWorkingDays } = await import('../src/engines/leave.engine.js');
  const [y, m, d] = holidayDate.split('-').map(Number);
  const dayBefore = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const dayAfter = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);

  const clientPreview = calculateWorkingDays({
    startDate: dayBefore,
    endDate: dayAfter,
    weekendDays: publicConfig.attendanceRules.weekendDays,
    holidays: publicConfig.attendanceRules.holidays,
  });
  const serverCount = calculateWorkingDays({
    startDate: dayBefore,
    endDate: dayAfter,
    weekendDays: adminRules.attendanceRules.weekendDays,
    holidays: adminRules.attendanceRules.holidays,
  });

  check('A range spanning a holiday counts the same client-side as server-side',
    clientPreview === serverCount,
    `preview ${clientPreview} vs server ${serverCount} for ${dayBefore}..${dayAfter} (holiday ${holidayDate})`);

  // Non-vacuity: the holiday must actually reduce the count, or the assertion
  // above would hold even if holidays were ignored entirely.
  const ignoringHolidays = calculateWorkingDays({
    startDate: dayBefore,
    endDate: dayAfter,
    weekendDays: publicConfig.attendanceRules.weekendDays,
    holidays: [],
  });
  check('The holiday actually changes the count (non-vacuity guard)',
    ignoringHolidays > clientPreview,
    `${ignoringHolidays} vs ${clientPreview} — the chosen date falls on a weekend, so this proves nothing`);
} else {
  check('There is a configured holiday to test against', false, 'no holidays in /config');
}

check('/config exposes leave quotas', Array.isArray(publicConfig?.leaveRules?.leaveTypes)
  && publicConfig.leaveRules.leaveTypes.length > 0);
check('/config exposes the currency symbol and overtime terms',
  !!publicConfig?.payrollRules?.currencySymbol
  && publicConfig?.payrollRules?.overtimeRateMultiplier !== undefined);

// Widening must not have over-widened.
const PRIVILEGED = [
  ['payrollRules', 'taxSlabs'],
  ['payrollRules', 'taxWithholdingPercentage'],
  ['payrollRules', 'socialSecurityTaxRate'],
  ['payrollRules', 'medicareTaxRate'],
  ['payrollRules', 'providentFundRate'],
  ['payrollRules', 'healthInsuranceDeduction'],
  ['leaveRules', 'approvalLevelsRequired'],
  ['general', 'sessionTimeoutMinutes'],
];
for (const [section_, field] of PRIVILEGED) {
  check(`/config withholds ${section_}.${field}`,
    publicConfig?.[section_]?.[field] === undefined,
    `leaked value ${JSON.stringify(publicConfig?.[section_]?.[field])}`);
}
check('/config withholds organisation identity beyond name and logo',
  publicConfig?.organization?.taxId === undefined
  && publicConfig?.organization?.registrationNumber === undefined);
check('/config withholds rolePermissions and emailTemplates',
  publicConfig?.rolePermissions === undefined && publicConfig?.emailTemplates === undefined);

await call('PUT', '/settings/attendanceRules', eleanor.accessToken, {
  ...adminRules.attendanceRules, gracePeriodMinutes: originalGrace,
});

// ------------------------------------------------ Inert controls removed
section('Inert settings have been removed, not left decorative');

const attendanceRules = (await call('GET', '/settings', eleanor.accessToken)).body?.data?.attendanceRules;
for (const key of ['requireGeofencing', 'allowedIpSubnet', 'autoClockOutEnabled', 'autoClockOutTime']) {
  check(`${key} is no longer part of the settings contract`,
    !(key in (attendanceRules ?? {})),
    `still present with value ${JSON.stringify(attendanceRules?.[key])} — an administrator would believe it does something`);
}

const rejected = await call('PUT', '/settings/attendanceRules', eleanor.accessToken, {
  ...attendanceRules, requireGeofencing: true, allowedIpSubnet: '10.0.0.0/8',
});
check('Submitting a removed control does not resurrect it',
  rejected.status !== 200 || !('requireGeofencing' in (rejected.body?.data?.attendanceRules ?? {})),
  'the removed field was persisted again');

// ------------------------------------------------ Authentication hardening
section('Authentication hardening');

async function raw(method, path, { token, body, headers = {}, base = API } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, headers: res.headers };
}
const loginFrom = (ip, email, password) =>
  raw('POST', '/auth/login', { body: { email, password }, headers: { 'X-Forwarded-For': ip } });

{
  const ok = await loginFrom('198.51.100.1', 'ethan.wright@company.com', 'Password@123');
  check('Login returns data.csrfToken, equal to the csrfToken cookie',
    typeof ok.body?.data?.csrfToken === 'string'
      && (ok.headers.get('set-cookie') ?? '').includes(`csrfToken=${ok.body.data.csrfToken}`),
    `body=${ok.body?.data?.csrfToken} cookie=${ok.headers.get('set-cookie')}`);
  check('Seeded accounts are not forced to change password under NODE_ENV=test',
    ok.body?.data?.mustChangePassword === false && ok.body?.data?.user?.mustChangePassword === false);

  // Every failure mode answers identically.
  await User.create({
    name: 'Dormant Account', email: 'dormant@company.com', password: 'Password@123', role: 'Employee', isActive: false,
  });
  const unknown = await loginFrom('198.51.100.2', 'nobody@company.com', 'Password@123');
  const wrong = await loginFrom('198.51.100.2', 'ethan.wright@company.com', 'Wrong-Passw0rd');
  const dormant = await loginFrom('198.51.100.2', 'dormant@company.com', 'Password@123');
  const shapes = [unknown, wrong, dormant].map((r) => `${r.status}|${r.body?.message}|${r.body?.code}`);
  check('Unknown email, wrong password and deactivated account are indistinguishable',
    new Set(shapes).size === 1 && unknown.status === 401, shapes.join(' / '));

  // Lockout is per (account, address).
  for (let i = 0; i < 5; i += 1) await loginFrom('198.51.100.66', 'rachel.green@company.com', 'Wrong-Passw0rd');
  const lockedHere = await loginFrom('198.51.100.66', 'rachel.green@company.com', 'Password@123');
  check('Five failures lock that address out of that account, with the generic 401',
    lockedHere.status === 401 && lockedHere.body?.message === wrong.body?.message,
    `got ${lockedHere.status}: ${lockedHere.body?.message}`);
  const elsewhere = await loginFrom('198.51.100.77', 'rachel.green@company.com', 'Password@123');
  check('The same account still signs in from another address',
    elsewhere.status === 200, `got ${elsewhere.status}: ${elsewhere.body?.message}`);

  // Reset tokens are not echoed without EXPOSE_RESET_TOKEN.
  const forgot = await raw('POST', '/auth/forgot-password', { body: { email: 'ethan.wright@company.com' } });
  // Mail is not configured here, so the request is refused rather than
  // claiming an email was sent (verify-mail-and-scheduler covers the rest).
  check('forgot-password does not echo the reset token by default',
    forgot.status === 503 && forgot.body?.code === 'MAIL_NOT_CONFIGURED' && forgot.body?.data == null,
    `status=${forgot.status} code=${forgot.body?.code} data=${JSON.stringify(forgot.body?.data)}`);

  // A reset link cannot revive a deactivated account.
  const { signResetToken } = await import('../src/utils/jwt.js');
  const dormantUser = await User.findOne({ email: 'dormant@company.com' }).select('+password');
  const revive = await raw('POST', '/auth/reset-password', {
    body: { token: signResetToken(dormantUser), newPassword: 'N3w!Passw0rd-2026' },
  });
  check('resetPassword refuses an inactive account', revive.status === 400, `got ${revive.status}`);

  // No cookie fallback for the access token.
  const cookieOnly = await raw('GET', '/auth/me', { headers: { Cookie: `accessToken=${ok.body?.data?.accessToken}` } });
  check('An accessToken cookie alone does not authenticate', cookieOnly.status === 401, `got ${cookieOnly.status}`);
}

section('mustChangePassword is enforced server-side');
{
  await User.updateOne({ email: 'ethan.wright@company.com' }, { $set: { mustChangePassword: true } });
  const session = (await loginFrom('198.51.100.3', 'ethan.wright@company.com', 'Password@123')).body?.data;
  const blocked = await raw('GET', '/employees?limit=1', { token: session.accessToken });
  check('Ordinary routes refuse 403 PASSWORD_CHANGE_REQUIRED',
    blocked.status === 403 && blocked.body?.code === 'PASSWORD_CHANGE_REQUIRED',
    `got ${blocked.status} ${blocked.body?.code}`);
  check('/auth/me stays reachable', (await raw('GET', '/auth/me', { token: session.accessToken })).status === 200);

  const otherDevice = (await loginFrom('198.51.100.4', 'ethan.wright@company.com', 'Password@123')).body?.data;
  const changed = await raw('POST', '/auth/change-password', {
    token: session.accessToken,
    body: { currentPassword: 'Password@123', newPassword: 'N3w!Passw0rd-2026' },
  });
  check('change-password succeeds and returns replacement tokens',
    changed.status === 200 && !!changed.body?.data?.accessToken && !!changed.body?.data?.csrfToken,
    `got ${changed.status}: ${changed.body?.message}`);
  const after = await raw('GET', '/employees?limit=1', { token: changed.body?.data?.accessToken });
  check('The current device continues on the replacement token, unblocked', after.status === 200, `got ${after.status}`);
  const other = await raw('POST', '/auth/refresh', { body: { refreshToken: otherDevice.refreshToken } });
  check('Other devices are signed out', other.status === 401, `got ${other.status}`);
  await User.updateOne({ email: 'ethan.wright@company.com' }, { $set: { mustChangePassword: false } });
}

section('Platform hardening');
{
  const good = await raw('GET', '/auth/me', { headers: { 'X-Request-Id': 'trace-abc_123.x' } });
  check('A well-formed X-Request-Id is kept', good.headers.get('x-request-id') === 'trace-abc_123.x');
  const bad = await raw('GET', '/auth/me', { headers: { 'X-Request-Id': 'evil id <script>' } });
  check('A malformed X-Request-Id is replaced',
    /^[0-9a-f-]{36}$/.test(bad.headers.get('x-request-id') ?? ''), `got ${bad.headers.get('x-request-id')}`);

  const cors = await raw('GET', '/auth/me', { headers: { Origin: 'https://evil.example' } });
  check('A refused CORS origin is a clean 403, not a 500',
    cors.status === 403 && cors.body?.code === 'CORS_ORIGIN_DENIED' && !cors.body?.stack,
    `got ${cors.status} ${JSON.stringify(cors.body)}`);

  const publicHealth = await raw('GET', '/health', { base: BASE });
  check('Public /health keeps status and database, and nothing operational',
    typeof publicHealth.body?.data?.status === 'string' && typeof publicHealth.body?.data?.database === 'string'
      && !('proxyDepth' in publicHealth.body.data) && !('csrf' in publicHealth.body.data)
      && !('refreshSources' in publicHealth.body.data) && !('auditTrail' in publicHealth.body.data),
    JSON.stringify(publicHealth.body?.data));
  const adminHealth = await raw('GET', '/health', { base: BASE, token: freshLogin.body.data.accessToken });
  check('A Super Admin sees the operational detail on /health',
    !!adminHealth.body?.data?.proxyDepth && !!adminHealth.body?.data?.refreshSources && !!adminHealth.body?.data?.csrf,
    JSON.stringify(adminHealth.body?.data));
  const employeeHealth = await raw('GET', '/health', { base: BASE, token: david.accessToken });
  check('An Employee does not', !('proxyDepth' in (employeeHealth.body?.data ?? {})));
}

section('Privilege ceiling below Super Admin');
{
  const sa = freshLogin.body.data.accessToken;
  const hrRole = (await call('GET', '/roles/HR Admin', sa)).body?.data;
  const hrOriginal = [...(hrRole?.permissions ?? [])];
  const grant = await call('PUT', '/roles/HR Admin/permissions', sa, { permissions: [...hrOriginal, 'roles.manage'] });
  check('Setup: HR Admin is granted roles.manage', grant.status === 200, `got ${grant.status}`);

  const hr = (await loginFrom('198.51.100.5', 'marcus.sterling@company.com', 'Password@123')).body?.data;
  const mint = await call('POST', '/users', hr.accessToken, {
    name: 'Shadow Admin', email: 'shadow.admin@company.com', password: 'N3w!Passw0rd-2026', role: 'Super Admin',
  });
  check('roles.manage below Super Admin cannot create a Super Admin', mint.status === 403, `got ${mint.status}`);

  const saUser = await User.findOne({ email: 'eleanor.vance@company.com' });
  const resetSa = await call('POST', `/users/${saUser._id}/reset-password`, hr.accessToken, { newPassword: 'N3w!Passw0rd-2026' });
  check("...nor reset a Super Admin's password", resetSa.status === 403, `got ${resetSa.status}`);
  const deactivateSa = await call('DELETE', `/users/${saUser._id}`, hr.accessToken);
  check('...nor deactivate a Super Admin', deactivateSa.status === 403, `got ${deactivateSa.status}`);

  const employeeRole = (await call('GET', '/roles/Employee', sa)).body?.data?.permissions ?? [];
  const escalate = await call('PUT', '/roles/Employee/permissions', hr.accessToken, { permissions: [...employeeRole, 'payroll.manage'] });
  check('...nor grant a permission it does not hold', escalate.status === 403, `got ${escalate.status}`);
  const resetMatrix = await call('POST', '/roles/reset', hr.accessToken);
  check('...nor reset the matrix to defaults', resetMatrix.status === 403, `got ${resetMatrix.status}`);

  const restore = await call('PUT', '/roles/HR Admin/permissions', sa, { permissions: hrOriginal });
  check('Teardown: HR Admin permissions restored', restore.status === 200, `got ${restore.status}`);
}

console.log(`\n${'='.repeat(60)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(60));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
