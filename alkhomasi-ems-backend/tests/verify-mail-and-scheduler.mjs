/**
 * Mail (SMTP), password-reset delivery, Redis wiring, scheduled report sending
 * and the production defaults that go with them.
 *
 * No AWS or Redis is reachable here: mail uses an injected transport that
 * captures what SMTP would receive; Redis is a fake ioredis in a child process;
 * the database is the in-memory layer.
 *
 *   NODE_ENV=test node tests/verify-mail-and-scheduler.mjs
 */
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const SELF = fileURLToPath(import.meta.url);

/* ── Child mode: REDIS_URL set, fake ioredis injected ──────────────────── */

if (process.env.VERIFY_REDIS_CHILD === '1') {
  const calls = [];
  const subscribers = [];
  class FakeRedis {
    constructor(url, options) { this.url = url; this.options = options; this.handlers = {}; this.hashes = new Map(); }
    on(event, fn) { (this.handlers[event] ??= []).push(fn); if (event === 'message') subscribers.push(this); return this; }
    emit(event, ...args) { (this.handlers[event] ?? []).forEach((fn) => fn(...args)); }
    async call(command, ...args) {
      calls.push([command, ...args]);
      if (command === 'SCRIPT') return 'sha-fake';
      if (command === 'EVALSHA') return [1, 60_000];
      return null;
    }
    async ping() { if (globalThis.__redisDown) throw new Error('connect ECONNREFUSED'); return 'PONG'; }
    async subscribe(ch) { calls.push(['SUBSCRIBE', ch]); return 1; }
    async publish(ch, msg) { calls.push(['PUBLISH', ch, msg]); return 1; }
    async del(key) { calls.push(['DEL', key]); this.hashes.delete(key); return 1; }
    async hget(key, field) { return this.hashes.get(key)?.get(field) ?? null; }
    async get() { return null; }
    multi() {
      const ops = [];
      const chain = {
        hset: (k, f, v) => { ops.push(() => { if (!this.hashes.has(k)) this.hashes.set(k, new Map()); this.hashes.get(k).set(f, v); calls.push(['HSET', k, f]); }); return chain; },
        pexpire: (k, ms) => { ops.push(() => calls.push(['PEXPIRE', k, ms])); return chain; },
        exec: async () => { ops.forEach((op) => op()); return []; },
      };
      return chain;
    }
    async quit() {}
  }

  const redis = await import('../src/services/redis.service.js');
  redis.setRedisFactory((url, options) => new FakeRedis(url, options));
  await import('../src/models/index.js');
  const { installMemoryDatabase } = await import('./helpers/memory-db.mjs');
  installMemoryDatabase();
  const { createApp } = await import('../src/app.js');
  const { default: request } = await import('./helpers/test-request.mjs');
  const app = createApp();

  const registry = redis.rateLimitStoreRegistry();
  const stores = Object.fromEntries([...registry].map(([name, store]) => [name, { type: store.constructor.name, prefix: store.prefix }]));
  const { runAuditSelfCheck } = await import('../src/modules/audit/selfCheck.js');
  await runAuditSelfCheck();
  const health = await request(app).get('/health').set('x-health-token', process.env.HEALTH_DETAIL_TOKEN);
  globalThis.__redisDown = true;
  const healthDown = await request(app).get('/health');
  globalThis.__redisDown = false;

  const settings = await import('../src/modules/settings/settings.service.js');
  await settings.getSettings();
  const { cacheInstanceId } = await import('../src/services/cache.service.js');
  const cacheWritten = calls.some(([c, k]) => c === 'HSET' && k === 'ems:cache:settings');
  await settings.invalidateSettingsCache();
  const published = calls.find(([c, ch]) => c === 'PUBLISH' && ch === 'ems:cache:invalidate');
  const deleted = calls.some(([c, k]) => c === 'DEL' && k === 'ems:cache:settings');

  // A message from ANOTHER instance clears this one's local copy.
  const perms = await import('../src/config/permissionCache.js');
  await perms.setCachedPermissions('HR Admin', ['reports.view']);
  const before = perms.permissionCacheStats().size;
  subscribers.forEach((s) => s.emit('message', 'ems:cache:invalidate', JSON.stringify({ ns: 'permissions', origin: 'another-instance' })));
  const afterRemote = perms.permissionCacheStats().size;
  await perms.setCachedPermissions('HR Admin', ['reports.view']);
  subscribers.forEach((s) => s.emit('message', 'ems:cache:invalidate', JSON.stringify({ ns: 'permissions', origin: cacheInstanceId() })));
  const afterOwnEcho = perms.permissionCacheStats().size;

  process.stdout.write(`${JSON.stringify({
    stores,
    evalshaKeys: calls.filter(([c]) => c === 'EVALSHA').map((c) => c[3]),
    scriptLoads: calls.filter(([c]) => c === 'SCRIPT').length,
    healthStatus: health.status,
    healthBody: health.body,
    healthDownStatus: healthDown.status,
    healthDownBody: healthDown.body,
    cacheWritten,
    published: published ? JSON.parse(published[2]) : null,
    deleted,
    subscribed: calls.some(([c, ch]) => c === 'SUBSCRIBE' && ch === 'ems:cache:invalidate'),
    before, afterRemote, afterOwnEcho,
  })}\n`);
  process.exit(0);
}

/* ── Main suite ─────────────────────────────────────────────────────────── */

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    const r = await fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.stack || err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

await import('../src/models/index.js');
const { installMemoryDatabase } = await import('./helpers/memory-db.mjs');
installMemoryDatabase();

const { env } = await import('../src/config/env.js');
const mail = await import('../src/services/mail.service.js');
const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { User, ScheduledReport, AuditLog, Notification, Role } = await import('../src/models/index.js');
const scheduler = await import('../src/modules/reports/scheduler.service.js');
const reportExport = await import('../src/modules/reports/reportExport.js');
const { setSchedulerBackend } = await import('../src/modules/reports/scheduler.queue.js');
const { createRequire } = await import('module');
const ExcelJS = createRequire(import.meta.url)('exceljs');

const sent = [];
mail.setMailTransport({ async send(message) { sent.push(message); return { messageId: `fake-${sent.length}` }; } });
const configureMail = () => { env.mail.from = 'noreply@alkhomasi.example'; env.mail.host = 'smtp.example.test'; };
const unconfigureMail = () => { env.mail.from = ''; env.mail.host = ''; };
unconfigureMail();

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;
const settle = () => new Promise((r) => setTimeout(r, 30));

console.log('\nMIME\n');

const decodeWords = (header) => header.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x10, 0x80]);
const subject = 'Al Khomasi EMS — Payroll ₹ summary for अक्टूबर 2026 with a long tail to force several encoded words';
const raw = mail.buildMimeMessage({
  from: 'noreply@alkhomasi.example', to: ['a@x.example', 'b@x.example'], subject,
  text: 'Namaste\nLine two', html: '<p>Namaste</p>',
  attachments: [{ filename: 'payroll-2026-10-05.xlsx', contentType: reportExport.MIME_TYPES.XLSX, content: xlsxBytes }],
});
const [head, ...rest] = raw.split('\r\n\r\n');
const body = rest.join('\r\n\r\n');

await check('a message with an attachment is multipart/mixed with an alternative body', () => {
  const mixed = /Content-Type: multipart\/mixed; boundary="([^"]+)"/.exec(head)?.[1];
  if (!mixed) return 'no multipart/mixed boundary in the headers';
  if (!body.includes(`--${mixed}--`)) return 'the mixed boundary is never closed';
  return /Content-Type: multipart\/alternative/.test(body) || 'no multipart/alternative body part';
});

await check('the attachment is base64 and decodes to the original bytes', () => {
  const part = body.split(/--=_mixed_[0-9a-f]+/).find((p) => p.includes('Content-Disposition: attachment'));
  if (!part) return 'no attachment part';
  if (!/filename="payroll-2026-10-05\.xlsx"/.test(part)) return 'filename missing';
  if (!/Content-Transfer-Encoding: base64/.test(part)) return 'not base64';
  const data = part.split('\r\n\r\n')[1].replace(/\s+/g, '');
  return Buffer.from(data, 'base64').equals(xlsxBytes) || 'decoded bytes differ';
});

await check('a non-ASCII subject is RFC 2047 encoded and round-trips', () => {
  const line = /^Subject: (.*(?:\r\n .*)*)/m.exec(head)?.[1];
  if (!line) return 'no Subject header';
  if (!line.startsWith('=?UTF-8?B?')) return `subject not encoded: ${line.slice(0, 40)}`;
  if (line.split('\r\n ').some((w) => w.length > 75)) return 'an encoded word exceeds 75 characters';
  return decodeWords(line) === subject || `decoded to "${decodeWords(line)}"`;
});

await check('no line exceeds the 998-character limit and header values cannot inject headers', () => {
  if (raw.split('\r\n').some((l) => l.length > 998)) return 'an over-long line';
  const injected = mail.buildMimeMessage({ from: 'a@x.example', to: 'b@x.example', subject: 'Hi\r\nBcc: evil@x.example', text: 'x' });
  return !/^Bcc:/m.test(injected) || 'a CRLF in the subject produced a Bcc header';
});

console.log('\nMail service\n');

await check('unconfigured mail THROWS a typed error rather than pretending to send', async () => {
  unconfigureMail();
  const before = sent.length;
  try {
    await mail.sendMail({ to: 'a@x.example', subject: 'x', text: 'y' });
    return 'sendMail resolved without mail configured';
  } catch (err) {
    if (!(err instanceof mail.MailNotConfiguredError)) return `threw ${err.name}`;
    if (err.code !== 'MAIL_NOT_CONFIGURED' || err.statusCode !== 503) return `code=${err.code} status=${err.statusCode}`;
    return sent.length === before || 'the transport was still called';
  }
});

await check('configured mail hands the transport the raw MIME and recipients', async () => {
  configureMail();
  const before = sent.length;
  const result = await mail.sendMail({ to: ['a@x.example'], subject: 'Hello', text: 'Body', attachments: [{ filename: 'f.csv', contentType: 'text/csv', content: 'a,b' }] });
  const m = sent[before];
  return (m && m.raw.includes('Content-Disposition: attachment') && m.to[0] === 'a@x.example' && m.from === env.mail.from && Boolean(result.messageId))
    || `captured ${JSON.stringify(m && { to: m.to, from: m.from })}`;
});

await check('invalid recipients are refused before sending', async () => {
  const before = sent.length;
  try { await mail.sendMail({ to: ['not-an-email'], subject: 'x', text: 'y' }); return 'accepted an invalid address'; } catch (err) {
    return (err.statusCode === 400 && sent.length === before) || `status=${err.statusCode}`;
  }
});

/** Loads config/env.js in a fresh process with these variables; returns what it parsed. */
function envWith(vars) {
  const code = "const { env } = await import('./src/config/env.js'); console.log(JSON.stringify({ pass: env.mail.pass, warnings: env.startupWarnings }));";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8',
    env: { PATH: process.env.PATH, NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:27017/x?replicaSet=rs0', ...vars },
  });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: r.stderr.slice(-300) }; }
}

await check('SMTP: a Gmail app password pasted with its spaces works; other providers keep the password exactly', async () => {
  const gmail = envWith({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'a@gmail.com', SMTP_PASS: 'abcd efgh ijkl mnop' });
  const zoho = envWith({ SMTP_HOST: 'smtp.zoho.in', SMTP_USER: 'a@x.in', SMTP_PASS: 'pa ss' });
  return (gmail.pass === 'abcdefghijklmnop' && zoho.pass === 'pa ss') || JSON.stringify({ gmail, zoho });
});

await check('SMTP: a leftover SES_REGION without SMTP settings warns at startup and names what to set', async () => {
  const stale = envWith({ SES_REGION: 'ap-south-1' });
  const migrated = envWith({ SES_REGION: 'ap-south-1', SMTP_HOST: 'smtp.gmail.com' });
  const warned = (stale.warnings ?? []).some((w) => /SES_REGION/.test(w) && /SMTP_HOST/.test(w));
  const quiet = !(migrated.warnings ?? []).some((w) => /SES_REGION/.test(w));
  return (warned && quiet) || JSON.stringify({ stale, migrated });
});

await check('SMTP: STARTTLS is required unless SMTP_SECURE, and messages cannot read files or URLs', async () => {
  const plain = mail.smtpOptions({ host: 'smtp.example.test', port: 587, secure: false, user: 'u', pass: 'p' });
  const tls = mail.smtpOptions({ host: 'smtp.example.test', port: 465, secure: true, user: '', pass: '' });
  return (plain.requireTLS === true && plain.secure === false && plain.auth?.user === 'u'
    && tls.requireTLS === false && tls.secure === true && !('auth' in tls)
    && plain.disableFileAccess === true && plain.disableUrlAccess === true)
    || JSON.stringify({ plain, tls });
});

await check('SMTP: the envelope carries Cc recipients and the bare sender address', async () => {
  const m = mail.toSmtpMessage({ from: 'Al Khomasi EMS <noreply@alkhomasi.example>', to: ['a@x.example'], cc: ['pm@x.example'], raw: 'RAW' });
  return (m.envelope.from === 'noreply@alkhomasi.example' && m.envelope.to.join() === 'a@x.example,pm@x.example' && m.raw === 'RAW')
    || JSON.stringify(m);
});

await check('SMTP: a recipient the server refused fails the send (never recorded as sent)', async () => {
  try { mail.assertAllAccepted({ messageId: 'x', accepted: ['a@x.example'], rejected: ['b@x.example'] }); return 'partial acceptance passed'; } catch (err) {
    return (err instanceof mail.MailDeliveryError && /b@x\.example/.test(err.message)) || err.message;
  }
});

await check('Redis: an evicting maxmemory-policy is reported; noeviction is fine', async () => {
  const redisService = await import('../src/services/redis.service.js');
  const fake = (policy) => ({ info: async () => `# Memory\r\nused_memory:1\r\nmaxmemory_policy:${policy}\r\n` });
  const lru = await redisService.evictionPolicy(fake('allkeys-lru'));
  const ok = await redisService.evictionPolicy(fake('noeviction'));
  return (lru.policy === 'allkeys-lru' && /noeviction/.test(lru.problem ?? '') && ok.policy === 'noeviction' && ok.problem === null)
    || JSON.stringify({ lru, ok });
});

console.log('\nForgot password\n');

const resetMessage = 'Password reset email is not available: the mail service is not configured. Contact your administrator.';

await check('with mail unconfigured: 503 MAIL_NOT_CONFIGURED and the exact message', async () => {
  unconfigureMail();
  const r = await call('POST', '/auth/forgot-password', null, { email: 'david.kim@company.com' });
  return (r.status === 503 && r.body?.code === 'MAIL_NOT_CONFIGURED' && r.body?.message === resetMessage)
    || `status=${r.status} code=${r.body?.code} message=${r.body?.message}`;
});

await check('...and the same 503 for an unknown address (no enumeration)', async () => {
  const r = await call('POST', '/auth/forgot-password', null, { email: 'nobody@nowhere.example' });
  return (r.status === 503 && r.body?.message === resetMessage) || `status=${r.status}`;
});

await check('with mail but no APP_BASE_URL: refused with a clear configuration error', async () => {
  configureMail();
  env.appBaseUrl = '';
  const r = await call('POST', '/auth/forgot-password', null, { email: 'david.kim@company.com' });
  return (r.status === 503 && r.body?.code === 'APP_BASE_URL_NOT_CONFIGURED' && /APP_BASE_URL/.test(r.body?.message))
    || `status=${r.status} code=${r.body?.code}`;
});

const strip = (b) => ({ ...b, timestamp: undefined, message: b?.message?.replace(/for \S+@\S+?,/, 'for <email>,') });

await check('configured: known and unknown addresses get identical responses; only the known one is emailed', async () => {
  configureMail();
  env.appBaseUrl = 'https://ems.alkhomasi.example';
  const before = sent.length;
  const known = await call('POST', '/auth/forgot-password', null, { email: 'david.kim@company.com' });
  const unknown = await call('POST', '/auth/forgot-password', null, { email: 'nobody@nowhere.example' });
  await settle();
  if (known.status !== 200 || unknown.status !== 200) return `statuses ${known.status}/${unknown.status}`;
  if (JSON.stringify(strip(known.body)) !== JSON.stringify(strip(unknown.body))) {
    return `bodies differ: ${JSON.stringify(strip(known.body))} vs ${JSON.stringify(strip(unknown.body))}`;
  }
  const mails = sent.slice(before);
  if (mails.length !== 1) return `${mails.length} emails sent`;
  const m = mails[0];
  if (m.to[0] !== 'david.kim@company.com') return `sent to ${m.to}`;
  if (!/Al Khomasi EMS/.test(m.subject)) return `subject "${m.subject}"`;
  if (!/https:\/\/ems\.alkhomasi\.example\/reset-password\?token=[\w.-]+/.test(m.text)) return 'no reset link built from APP_BASE_URL';
  return /30 minutes/.test(m.text) || 'the link lifetime is not stated';
});

await check('an inactive account is not emailed, and the response is the same', async () => {
  await User.updateOne({ email: 'david.kim@company.com' }, { $set: { isActive: false } });
  const before = sent.length;
  const r = await call('POST', '/auth/forgot-password', null, { email: 'david.kim@company.com' });
  await settle();
  await User.updateOne({ email: 'david.kim@company.com' }, { $set: { isActive: true } });
  return (r.status === 200 && sent.length === before) || `status=${r.status}, ${sent.length - before} email(s)`;
});

console.log('\nScheduler: claiming\n');

const marcus = await User.findOne({ email: 'marcus.sterling@company.com' });
const david = await User.findOne({ email: 'david.kim@company.com' });
const past = new Date(Date.now() - 5 * 60_000).toISOString();

async function makeSchedule(overrides = {}) {
  return ScheduledReport.create({
    name: 'Monthly Payroll Digest (test)', reportType: 'payroll', frequency: 'Monthly', dayOfMonth: 1, timeOfDay: '07:00',
    recipients: ['finance@alkhomasi.example'], format: 'XLSX', filters: {}, isActive: true,
    createdBy: marcus._id, createdByName: marcus.name, nextRunAt: past, ...overrides,
  });
}

await check('two concurrent claims of one due schedule: exactly one wins', async () => {
  await ScheduledReport.updateMany({}, { $set: { isActive: false } });
  const s = await makeSchedule();
  const now = new Date();
  const [a, b] = await Promise.all([scheduler.claimDueSchedules(now), scheduler.claimDueSchedules(now)]);
  const total = a.length + b.length;
  const after = await ScheduledReport.findById(s._id).lean();
  if (total !== 1) return `${total} claims`;
  if (!(after.nextRunAt > now.toISOString())) return `nextRunAt not advanced: ${after.nextRunAt}`;
  return after.lastRunStatus === 'Queued' || `status ${after.lastRunStatus}`;
});

await check('a claimed schedule is not claimed again in the same minute', async () => {
  const again = await scheduler.claimDueSchedules(new Date());
  return again.length === 0 || `${again.length} re-claimed`;
});

console.log('\nScheduler: generation\n');

const sampleBundle = {
  month: '2026-10',
  sections: ['workforce', 'attendance', 'payroll'],
  workforce: { headcount: 3, byDepartment: [{ department: '=HYPERLINK("http://evil.example","x")', count: 2 }, { department: 'Finance', count: 1 }], byEmploymentType: [], byStatus: [], joinsByYear: [] },
  attendance: { byStatus: [], dailyTrend: [{ date: '2026-10-01', present: 2, hours: 16.5 }] },
  payroll: { byCycle: [{ cycle: '2026-09', count: 3, gross: 1234567.5, net: 1000000, tax: 234567.5 }] },
};

await check('XLSX: one sheet per section, bold headers, ₹ format and Indian dates', async () => {
  const out = await reportExport.renderReport({
    format: 'XLSX', name: 'Monthly Payroll Digest', bundle: sampleBundle, sections: ['workforce', 'attendance', 'payroll'],
    ownerName: 'Marcus', now: new Date('2026-10-05T06:00:00Z'),
  });
  if (out.filename !== 'monthly-payroll-digest-2026-10-05.xlsx') return `filename ${out.filename}`;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(out.content);
  const names = wb.worksheets.map((w) => w.name);
  if (names.join('|') !== 'Summary|Workforce|Attendance|Payroll') return `sheets ${names.join(', ')}`;
  const payroll = wb.getWorksheet('Payroll');
  const header = payroll.getRow(2);
  if (header.getCell(3).value !== 'Gross (₹)' || !header.font?.bold && !header.getCell(3).font?.bold) return 'header row missing or not bold';
  const gross = payroll.getRow(3).getCell(3);
  if (gross.value !== 1234567.5) return `gross ${gross.value}`;
  if (gross.numFmt !== '[$₹-4009] #,##,##0.00') return `numFmt ${gross.numFmt}`;
  if (payroll.getRow(3).getCell(1).value !== 'September 2026') return `cycle ${payroll.getRow(3).getCell(1).value}`;
  const dateCell = [...Array(12).keys()].map((i) => wb.getWorksheet('Attendance').getRow(i + 1).getCell(1)).find((c) => c.value instanceof Date);
  if (!dateCell) return 'no date cell in the attendance sheet';
  if (dateCell.numFmt !== 'dd/mm/yyyy') return `date numFmt ${dateCell.numFmt}`;
  const dept = wb.getWorksheet('Workforce').getRow(6).getCell(1);
  return (typeof dept.value === 'string' && !dept.formula) || `department cell became ${JSON.stringify(dept.value)}`;
});

await check('CSV: UTF-8 BOM, formula injection escaped, Indian dates', async () => {
  const out = await reportExport.renderReport({
    format: 'CSV', name: 'Monthly Payroll Digest', bundle: sampleBundle, sections: ['workforce', 'attendance', 'payroll'],
    ownerName: 'Marcus', now: new Date('2026-10-05T06:00:00Z'),
  });
  const text = out.content.toString('utf8');
  if (!text.startsWith('﻿')) return 'no BOM';
  if (out.filename !== 'monthly-payroll-digest-2026-10-05.csv') return `filename ${out.filename}`;
  if (!text.includes('"\'=HYPERLINK(""http://evil.example"",""x"")"')) return 'the formula cell is not escaped';
  if (!text.includes('"01/10/2026"')) return 'date not DD/MM/YYYY';
  return text.includes('1234567.50') || 'INR amount not written with two decimals';
});

await check('PDF is refused as a schedule format', async () => {
  try { await makeSchedule({ format: 'PDF', isActive: false }); return 'the model accepted PDF'; } catch (err) {
    return /format|PDF|enum|validation/i.test(err.message) || err.message;
  }
});

console.log('\nScheduler: execution\n');

await check('a run emails the owner-scoped report as an attachment and records success', async () => {
  configureMail();
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  const before = sent.length;
  const result = await scheduler.executeSchedule(String(s._id), { now: new Date('2026-10-05T06:00:00Z') });
  const after = await ScheduledReport.findById(s._id).lean();
  const m = sent[before];
  if (!result.sent || !m) return `result ${JSON.stringify(result)}`;
  // The report covers the current month (the bundle is built for today), so
  // the period in the subject is today's month, not the run's `now`.
  const period = new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  if (m.subject !== `Al Khomasi EMS — Monthly Payroll Digest (test) (${period})`) return `subject "${m.subject}"`;
  if (m.attachments[0]?.filename !== 'monthly-payroll-digest-test-2026-10-05.xlsx') return `attachment ${m.attachments[0]?.filename}`;
  if (after.lastRunStatus !== 'Succeeded' || after.lastError) return `status ${after.lastRunStatus} ${after.lastError}`;
  const row = await AuditLog.findOne({ action: 'report.schedule_sent', entityId: String(s._id) }).lean();
  return Boolean(row) || 'no audit row';
});

await check('owner without reports.view: failed with the reason, deactivated, owner notified, nothing sent', async () => {
  const s = await makeSchedule({ isActive: true, nextRunAt: null, createdBy: david._id, createdByName: david.name });
  const before = sent.length;
  let error = null;
  try { await scheduler.executeSchedule(String(s._id)); } catch (err) { error = err; }
  if (!error?.permanent || !error?.deactivate) return `error ${error?.message} permanent=${error?.permanent}`;
  await scheduler.recordRunFailure(String(s._id), error, { final: true });
  const after = await ScheduledReport.findById(s._id).lean();
  if (sent.length !== before) return 'an email was sent with the owner lacking permission';
  if (after.isActive !== false || after.lastRunStatus !== 'Failed') return `isActive=${after.isActive} status=${after.lastRunStatus}`;
  if (!/permission to view reports/.test(after.lastError)) return `lastError "${after.lastError}"`;
  const note = await Notification.findOne({ recipient: david._id, title: /Report schedule paused/ }).lean();
  const audited = await AuditLog.findOne({ action: 'report.schedule_failed', entityId: String(s._id) }).lean();
  return (Boolean(note) && Boolean(audited)) || `notification=${Boolean(note)} audit=${Boolean(audited)}`;
});

await check('a permission revoked from the owner\'s ROLE stops the next run', async () => {
  const role = await Role.findOne({ name: marcus.role }).lean();
  if (!role) return `no stored role for ${marcus.role}`;
  await Role.updateOne({ name: marcus.role }, { $set: { permissions: role.permissions.filter((p) => p !== 'reports.view') } });
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  let error = null;
  try { await scheduler.executeSchedule(String(s._id)); } catch (err) { error = err; }
  await Role.updateOne({ name: marcus.role }, { $set: { permissions: role.permissions } });
  return (error?.deactivate && /no longer has permission/.test(error.message)) || `error ${error?.message}`;
});

await check('a deactivated owner is refused', async () => {
  await User.updateOne({ _id: marcus._id }, { $set: { isActive: false } });
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  let error = null;
  try { await scheduler.executeSchedule(String(s._id)); } catch (err) { error = err; }
  await User.updateOne({ _id: marcus._id }, { $set: { isActive: true } });
  return (error?.deactivate && /deactivated/.test(error.message)) || `error ${error?.message}`;
});

await check('mail not configured: the run fails with that reason on the schedule (not silently)', async () => {
  unconfigureMail();
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  let error = null;
  try { await scheduler.executeSchedule(String(s._id)); } catch (err) { error = err; }
  configureMail();
  if (!error?.permanent) return `error ${error?.message}`;
  await scheduler.recordRunFailure(String(s._id), error, { final: true });
  const after = await ScheduledReport.findById(s._id).lean();
  return (after.lastRunStatus === 'Failed' && /not configured/.test(after.lastError) && after.isActive === true)
    || `status=${after.lastRunStatus} active=${after.isActive} error="${after.lastError}"`;
});

await check('a transient failure is recorded as Retrying until the final attempt', async () => {
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  await scheduler.recordRunFailure(String(s._id), new Error('SMTP 421 try again later'), { final: false });
  const after = await ScheduledReport.findById(s._id).lean();
  return (after.lastRunStatus === 'Retrying' && after.lastError === 'SMTP 421 try again later' && after.isActive) || JSON.stringify(after);
});

console.log('\nScheduler: API\n');

const marcusToken = await login('marcus.sterling@company.com');

await check('scheduler-status names what is missing (no Redis here)', async () => {
  unconfigureMail();
  const r = await call('GET', '/reports/scheduler-status', marcusToken);
  configureMail();
  const reasons = (r.body?.data?.reasons ?? []).join(' ');
  return (r.status === 200 && r.body?.data?.available === false && /REDIS_URL/.test(reasons) && /MAIL_FROM/.test(reasons))
    || `status=${r.status} data=${JSON.stringify(r.body?.data)}`;
});

const scheduleBody = { name: 'Weekly attendance', reportType: 'attendance', frequency: 'Weekly', recipients: ['hr@alkhomasi.example'] };

await check('creating a schedule is refused while sending is unavailable', async () => {
  const r = await call('POST', '/reports/scheduled', marcusToken, scheduleBody);
  return (r.status === 503 && r.body?.code === 'SCHEDULER_UNAVAILABLE') || `status=${r.status} code=${r.body?.code}`;
});

const enqueued = [];
setSchedulerBackend({
  status: async () => ({ available: true, reasons: [], workerOnline: true, warnings: [] }),
  enqueue: async (data) => { enqueued.push(data); return { jobId: 'fake' }; },
});

await check('with a working backend: XLSX by default, PDF refused (422)', async () => {
  const ok = await call('POST', '/reports/scheduled', marcusToken, scheduleBody);
  const pdf = await call('POST', '/reports/scheduled', marcusToken, { ...scheduleBody, format: 'PDF' });
  return (ok.status === 201 && ok.body?.data?.format === 'XLSX' && pdf.status === 422) || `create=${ok.status} format=${ok.body?.data?.format} pdf=${pdf.status}`;
});

await check('"run now" queues a send (202) instead of claiming a report was generated', async () => {
  const s = await makeSchedule({ isActive: true, nextRunAt: null });
  const r = await call('POST', `/reports/scheduled/${s._id}/run`, marcusToken);
  return (r.status === 202 && enqueued.at(-1)?.scheduleId === String(s._id) && r.body?.data?.schedule?.lastRunStatus === 'Queued')
    || `status=${r.status} enqueued=${JSON.stringify(enqueued.at(-1))}`;
});
setSchedulerBackend(null);

server.close();

console.log('\nRedis wiring (child process, fake ioredis)\n');

const child = spawnSync(process.execPath, [SELF], {
  env: { ...process.env, NODE_ENV: 'test', VERIFY_REDIS_CHILD: '1', REDIS_URL: 'redis://fake-redis:6379', HEALTH_DETAIL_TOKEN: 'verify-health-token' },
  encoding: 'utf8',
  timeout: 120_000,
});
let wiring = null;
try { wiring = JSON.parse(child.stdout.trim().split('\n').at(-1)); } catch { /* reported below */ }

await check('with REDIS_URL set, every limiter uses a Redis store with its own prefix', () => {
  if (!wiring) return `child failed: ${child.stderr?.slice(-800)}`;
  const s = wiring.stores;
  const want = { global: 'ems:rl:global:', auth: 'ems:rl:auth:', verify: 'ems:rl:verify:' };
  const bad = Object.entries(want).filter(([k, p]) => s[k]?.type !== 'RedisStore' || s[k]?.prefix !== p);
  return bad.length === 0 || `stores ${JSON.stringify(s)}`;
});

await check('a request is counted in Redis under the global prefix', () => {
  if (!wiring) return 'child failed';
  return (wiring.scriptLoads > 0 && wiring.evalshaKeys.some((k) => String(k).startsWith('ems:rl:global:')))
    || `evalsha keys ${JSON.stringify(wiring.evalshaKeys)}`;
});

await check('/health reports Redis in the detail section when configured', () => {
  if (!wiring) return 'child failed';
  return (wiring.healthStatus === 200 && wiring.healthBody?.data?.redis?.status === 'ok' && wiring.healthBody?.data?.mail?.configured === false)
    || `health ${wiring.healthStatus} ${JSON.stringify(wiring.healthBody)}`;
});

await check('public /health degrades (503) when Redis is configured but unreachable', () => {
  if (!wiring) return 'child failed';
  return (wiring.healthDownStatus === 503 && /Redis/.test(wiring.healthDownBody?.message) && !('redis' in (wiring.healthDownBody?.data ?? {})))
    || `health ${wiring.healthDownStatus} ${JSON.stringify(wiring.healthDownBody)}`;
});

await check('caches write to Redis and invalidation deletes + publishes to other instances', () => {
  if (!wiring) return 'child failed';
  return (wiring.cacheWritten && wiring.deleted && wiring.published?.ns === 'settings' && wiring.subscribed)
    || JSON.stringify({ written: wiring.cacheWritten, deleted: wiring.deleted, published: wiring.published, subscribed: wiring.subscribed });
});

await check('an invalidation from another instance clears this one; its own echo is ignored', () => {
  if (!wiring) return 'child failed';
  return (wiring.before === 1 && wiring.afterRemote === 0 && wiring.afterOwnEcho === 1)
    || `sizes ${wiring.before}/${wiring.afterRemote}/${wiring.afterOwnEcho}`;
});

console.log('\nProduction defaults\n');

async function envUnder(vars) {
  const keys = ['NODE_ENV', 'REDIS_URL', 'CSRF_ENFORCE', 'MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JWT_RESET_SECRET', 'APP_BASE_URL'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, { NODE_ENV: 'test' }, vars);
  const realWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = () => true;
  try {
    return { env: (await import(`../src/config/env.js?v=${Math.random()}`)).env };
  } catch (error) {
    return { refused: error };
  } finally {
    process.stderr.write = realWrite;
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const PROD = {
  NODE_ENV: 'production', MONGODB_URI: 'mongodb://db.internal:27017/ems',
  JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), JWT_RESET_SECRET: 'c'.repeat(40),
};

await check('production refuses to boot without REDIS_URL, naming it', async () => {
  const r = await envUnder(PROD);
  return (r.refused && /REDIS_URL is not set/.test(r.refused.message)) || 'production booted without Redis';
});

await check('production enforces CSRF by default', async () => {
  const r = await envUnder({ ...PROD, REDIS_URL: 'redis://cache.internal:6379' });
  return r.env?.security.csrfEnforce === true || `csrfEnforce=${r.env?.security.csrfEnforce} ${r.refused?.message ?? ''}`;
});

await check('an explicit CSRF_ENFORCE=false in production is honoured, with a startup warning', async () => {
  const r = await envUnder({ ...PROD, REDIS_URL: 'redis://cache.internal:6379', CSRF_ENFORCE: 'false' });
  return (r.env?.security.csrfEnforce === false && r.env.startupWarnings.some((w) => /CSRF_ENFORCE/.test(w)))
    || `csrfEnforce=${r.env?.security.csrfEnforce} warnings=${JSON.stringify(r.env?.startupWarnings)}`;
});

await check('development and test default to report-only CSRF and boot without Redis', async () => {
  const dev = await envUnder({ NODE_ENV: 'development' });
  const test = await envUnder({ NODE_ENV: 'test' });
  return (dev.env?.security.csrfEnforce === false && test.env?.security.csrfEnforce === false
    && dev.env.startupWarnings.some((w) => /REDIS_URL/.test(w)))
    || `dev=${dev.env?.security.csrfEnforce} test=${test.env?.security.csrfEnforce} ${dev.refused?.message ?? ''}`;
});

await check('a plain-http APP_BASE_URL is refused in production', async () => {
  const r = await envUnder({ ...PROD, REDIS_URL: 'redis://cache.internal:6379', APP_BASE_URL: 'http://ems.example.com' });
  return (r.refused && /must be https/.test(r.refused.message)) || 'booted with an http reset-link base';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
process.exit(0);
