/**
 * Guards for credential issuance and the public verification surface.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT IS AT STAKE HERE
 *
 * `GET /verify/:token` is the only unauthenticated endpoint in this application
 * that takes an identifier from a stranger and reads the database with it. Three
 * things must hold, and none of them is checkable by reading the route in
 * isolation:
 *
 *   1. It publishes exactly four facts about a person and nothing else. The
 *      guard against "and nothing else" is that the payload is FROZEN on the
 *      certificate at issue time and the route never loads the subject record —
 *      so it is checked by proving the absence of those joins, not by listing
 *      the fields it happens to send today.
 *   2. It cannot be walked. `certificateNumber` is sequential by design, so
 *      accepting one here would hand over the register to anyone holding one
 *      certificate.
 *   3. There is no second route that lists, searches or counts.
 *
 * Plus the issuance side: an offer letter may only be issued to a trainee, a
 * completion certificate never expires, and the two placeholder vocabularies do
 * not get quietly merged.
 *
 *     npm test -- verify-verification
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { register } from 'node:module';
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readIfPresent = (f) => { try { return read(f); } catch { return null; } };
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function block(src, from) {
  const open = src.indexOf('{', from);
  if (open === -1) return '';
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(open, i + 1); }
  }
  return '';
}

/** Body of a named function, const or `name: asyncHandler(` method. */
function fnBody(src, name) {
  const forms = [
    new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`),
    new RegExp(`(?:export\\s+)?const\\s+${name}\\s*=`),
    new RegExp(`\\n\\s{2}${name}\\s*:\\s*asyncHandler\\(`),
  ];
  for (const re of forms) {
    const m = src.match(re);
    if (!m) continue;
    let from = m.index + m[0].length;
    /*
     * ─────────────────────────────────────────────────────────────────
     * `m[0].endsWith('(')` WAS THE TEST HERE, AND IT IS TRUE OF BOTH FORMS.
     *
     * For `function name(` the trailing paren opens the PARAMETER LIST, which
     * must be skipped before the body. For `name: asyncHandler(` it opens the
     * handler itself — so skipping to its matching `)` walks past the entire
     * function, and `block()` then returns the NEXT handler's body. Ten checks
     * failed at once, each reporting that a control was missing from a
     * function they had never read a line of: "the issue path does not call
     * it", of a path that calls it on the line after the template lookup.
     *
     * Third time this exact shape has appeared. The tell is always the same —
     * a cluster of failures on code that is fine.
     * ─────────────────────────────────────────────────────────────────
     */
    if (/\bfunction\b/.test(m[0])) {
      let depth = 1;
      while (from < src.length && depth > 0) {
        if (src[from] === '(') depth += 1;
        else if (src[from] === ')') depth -= 1;
        from += 1;
      }
    }
    const body = block(src, from);
    if (body) return body;
  }
  return '';
}

const PUBLIC = strip(read('src/modules/certificates/verification.public.js'));
const CERT = strip(read('src/modules/certificates/certificate.module.js'));
const MODEL = strip(read('src/models/certificate.model.js'));
const ROUTES = strip(read('src/routes/index.js'));

/* ================================================================== *
 * 1. The public route cannot leak what it never loads
 * ================================================================== */
console.log('\nThe public verification route');

check('the public module imports no subject model at all', () => {
  /*
   * The strongest available guarantee that a phone number or an Aadhaar
   * fragment cannot reach this page, and it is stronger than checking the
   * fields it sends: those can be added to. A module that does not import
   * Employee or Trainee cannot publish a field from either, this year or after
   * somebody edits the presenter in three years.
   */
  const imports = [...PUBLIC.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  const forbidden = imports.filter((i) => /employee\.model|trainee\.model|user\.model|payroll\.model/.test(i));
  return forbidden.length === 0
    || `it imports ${forbidden.join(', ')} — one join away from publishing the whole record`;
});

check('the public handler queries exactly one collection', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  if (!body) return 'verifyHandler not found';
  const models = [...body.matchAll(/\b([A-Z]\w+)\.(find|findOne|findById|aggregate|countDocuments)\b/g)]
    .map((m) => m[1]);
  const distinct = [...new Set(models)];
  if (!distinct.length) return 'the handler reads nothing — it cannot be verifying anything';
  return (distinct.length === 1 && distinct[0] === 'CertificateLog')
    || `it reads ${distinct.join(', ')}`;
});

check('the public handler projects named fields rather than the whole document', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  const select = body.match(/\.select\('([^']*)'\)/);
  if (!select) return 'no projection — a spread of the document would publish renderedBody and every internal id';
  const fields = select[1].split(/\s+/).filter(Boolean);
  const leaks = fields.filter((f) => /renderedBody|verificationToken|subjectId|employee|template$/.test(f));
  return leaks.length === 0 || `the projection includes ${leaks.join(', ')}`;
});

check('the response body names its fields and does not spread the document', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  return !/data:\s*\{\s*\.\.\./.test(body)
    || 'the response spreads the document — every field added to the model becomes public by default';
});

check('the four published facts come from the FROZEN block, not a live join', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  const fromFrozen = ['name', 'programme', 'duration', 'organisation']
    .filter((f) => new RegExp(`${f}:\\s*doc\\.publicRecord`).test(body));
  return fromFrozen.length === 4
    || `only ${fromFrozen.join(', ') || 'none'} read from publicRecord — the rest are live values and change under an already-issued credential`;
});

check('the frozen block is declared on the model before anything writes it', () => {
  /*
   * `strict: true` silently drops an undeclared path. For this field that drop
   * is not merely invisible: a certificate issued with an empty publicRecord
   * verifies as a blank credential, and nothing would say why.
   */
  return /publicRecord:\s*\{/.test(MODEL) || 'publicRecord is not a declared schema path';
});

check('the route accepts ONLY the token shape, checked before the database', () => {
  const schema = block(PUBLIC, PUBLIC.indexOf('verifySchema'));
  if (!/regex\(/.test(schema)) return 'the token parameter is not shape-checked';
  const routeLine = PUBLIC.split('\n').find((l) => /router\.get\(/.test(l)) ?? '';
  return /validate\(verifySchema\)/.test(routeLine) || `the route does not validate: ${routeLine.trim()}`;
});

check('the token pattern matches what the generator produces', () => {
  /*
   * Derived, not asserted against the number 22. Both sides move together or
   * the route rejects every real token — which is the failure mode that would
   * be found in production by a person holding a certificate.
   */
  const pattern = PUBLIC.match(/const TOKEN_PATTERN = (\/.*\/);/)?.[1];
  if (!pattern) return 'no token pattern found';
  const gen = fnBody(CERT, 'newVerificationToken');
  const bytes = Number(gen.match(/randomBytes\((\d+)\)/)?.[1]);
  const encoding = gen.match(/toString\('(\w+)'\)/)?.[1];
  if (!Number.isFinite(bytes)) return 'the generator does not use randomBytes';
  if (encoding !== 'base64url') return `the generator encodes as ${encoding}, which the pattern does not describe`;
  const expectedLength = Math.ceil((bytes * 8) / 6);
   
  const re = eval(pattern);
  const sample = Buffer.from(Array.from({ length: bytes }, (_, i) => (i * 37 + 11) % 256)).toString('base64url');
  if (sample.length !== expectedLength) return `unexpected encoded length ${sample.length}`;
  if (!re.test(sample)) return `the pattern rejects a real ${bytes}-byte token ("${sample}")`;
  return !re.test(`${sample}x`) || 'the pattern accepts a longer string — it is not pinned to the token length';
});

check('the route is rate limited, and more tightly than the global limiter', () => {
  const limiter = block(PUBLIC, PUBLIC.indexOf('verifyRateLimiter'));
  const max = Number(limiter.match(/max:\s*(\d+)/)?.[1]);
  if (!Number.isFinite(max)) return 'no max on the verification limiter';
  const app = strip(read('src/app.js'));
  const globalUsesEnv = /max:\s*env\.security\.rateLimitMax/.test(app);
  if (!globalUsesEnv) return 'the global limiter no longer reads env.security.rateLimitMax — this comparison is stale';
  const envSrc = strip(read('src/config/env.js'));
  const globalMax = Number(envSrc.match(/RATE_LIMIT_MAX[^\n]*?\|\|\s*'?(\d+)/)?.[1]
    ?? envSrc.match(/rateLimitMax[^\n]*?(\d{2,})/)?.[1]);
  if (!Number.isFinite(globalMax)) return `could not read the global default to compare against (verification max is ${max})`;
  return max < globalMax || `the verification limiter allows ${max}, the global default allows ${globalMax}`;
});

check('the limiter is applied to the route, not merely declared', () => {
  const routeLine = PUBLIC.split('\n').find((l) => /router\.get\(/.test(l)) ?? '';
  return /verifyRateLimiter/.test(routeLine) || `declared but unused: ${routeLine.trim()}`;
});

check('an unknown token gets one fixed message that reveals nothing', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  const notFound = body.slice(body.indexOf('if (!doc)'), body.indexOf('if (!doc)') + 400);
  if (!/status\(404\)/.test(notFound)) return 'an unknown token does not answer 404';
  const interpolated = /message:\s*[`'"][^`'"]*\$\{/.test(notFound);
  return !interpolated || 'the not-found message interpolates something — it should say the same thing every time';
});

check('a revoked credential is REPORTED, not hidden behind not-found', () => {
  const body = fnBody(PUBLIC, 'verifyHandler');
  /* Hiding it would be the intuitive "leak nothing" move and it is wrong:
   * somebody holding a withdrawn document must be told it was withdrawn. */
  if (/status !== 'Valid'[\s\S]{0,120}404/.test(body)) return 'a non-valid certificate answers 404';
  /*
   * `/status:\s*status/` was the test, and it failed on `status,` — the ES6
   * shorthand for exactly that. Rule 7a in its least defensible form: matching
   * a spelling of a thing rather than the thing. What matters is that the value
   * the route computed is the value it sends, so: the derivation runs, and its
   * result appears as a key in the payload, in either spelling.
   */
  if (!/const status = derivedStatus\(doc\)/.test(body)) return 'the status is never derived';
  const data = body.slice(body.indexOf('data: {'));
  return /(^|[\s{,])status\s*(,|:)/.test(data) || 'the derived status does not reach the response body';
});

check('expiry is derived in the public route too, not read from the stored status', () => {
  const derived = fnBody(PUBLIC, 'derivedStatus');
  if (!derived) return 'the public route has no derived status — a lapsed offer letter would verify as Valid';
  return /validUntil/.test(derived) || 'the derivation ignores validUntil';
});

/* ================================================================== *
 * 2. Nothing enumerates
 * ================================================================== */
console.log('\nEnumeration');

check('the public router exposes exactly one route', () => {
  const routes = [...PUBLIC.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)];
  if (routes.length !== 1) {
    return `${routes.length} routes: ${routes.map((r) => `${r[1].toUpperCase()} ${r[2]}`).join(', ')} — one of them is a directory`;
  }
  return routes[0][2] === '/:token' || `the single route is ${routes[0][2]}`;
});

check('the public route never looks a certificate up by its sequential number', () => {
  /*
   * `certificateNumber` is CERT-2026-00042 and sequential on purpose, because
   * people quote it. Accepting it here hands over the whole register to anyone
   * holding one certificate.
   */
  return !/certificateNumber:\s*req\.params|findOne\(\{\s*certificateNumber/.test(PUBLIC)
    || 'the public route accepts a certificate number';
});

check('no route outside authentication reads a collection except this one', () => {
  const publicSection = ROUTES.slice(0, ROUTES.indexOf('router.use(authenticate)'));
  const mounted = [...publicSection.matchAll(/router\.(use|get|post)\(\s*'([^']*)'/g)].map((m) => m[2]);
  // /meta reads no collection: the build id and the route table only (checked below).
  const expected = ['/auth', '/config', '/meta', '/verify'];
  const unexpected = mounted.filter((m) => !expected.includes(m));
  return unexpected.length === 0
    || `${unexpected.join(', ')} is mounted before authenticate — every public route is a route that needs this file's scrutiny`;
});

check('the public /meta module reads no stored data (no model, no service)', () => {
  const meta = strip(read('src/modules/meta/meta.module.js'));
  return !/from '\.\.\/\.\.\/models|from '\.\.\/\.\.\/services|mongoose/.test(meta) || 'meta.module.js imports a model, a service or mongoose';
});

check('the verification token is never sent in a list response', () => {
  const body = fnBody(CERT, 'listIssued');
  if (!body) return 'listIssued not found';
  if (/\.\.\.doc\b/.test(body)) return 'the list spreads the document, so it sends the token and the rendered body on every row';
  return !/verificationToken/.test(body) || 'the list names verificationToken explicitly';
});

/* ================================================================== *
 * 3. Issuance: the per-kind rules
 * ================================================================== */
console.log('\nIssuance rules');

const certModule = await import('../src/modules/certificates/certificate.module.js').catch(() => null);
void certModule;

check('an offer letter may be issued to a trainee and refused to an employee', () => {
  const table = block(CERT, CERT.indexOf('TEMPLATE_TYPE_SUBJECTS'));
  if (!/'Internship Offer'/.test(table)) return 'Internship Offer is not constrained at all';
  const entry = table.match(/'Internship Offer':\s*Object\.freeze\(\[([^\]]*)\]\)/)?.[1] ?? '';
  const subjects = entry.split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  return (subjects.length === 1 && subjects[0] === 'Trainee')
    || `it permits ${subjects.join(', ') || 'nothing'}`;
});

check('the subject rule is enforced on both the issue and the preview paths', () => {
  const missing = ['issue', 'preview'].filter((name) => !/assertSubjectPermitted\(/.test(fnBody(CERT, name)));
  return missing.length === 0
    || `${missing.join(', ')} does not check — a preview that renders what an issue would refuse is its own confusion`;
});

check('a validity date is refused on a document that does not expire', () => {
  const body = fnBody(CERT, 'assertValidUntilPermitted');
  if (!body) return 'assertValidUntilPermitted not found';
  if (!/throw/.test(body)) return 'it never refuses anything';
  return /Internship Offer/.test(body) && /issue/.test(fnBody(CERT, 'issue')) && /assertValidUntilPermitted\(/.test(fnBody(CERT, 'issue'))
    || 'the issue path does not call it';
});

check('the trainee and employee placeholder vocabularies stay separate', () => {
  /*
   * Rule 9. The tempting shortcut is `employeeCode: trainee._id` so one
   * template serves both — every placeholder resolves, and an offer letter goes
   * out reading "Employee Code: 66f2a1...". The check is that the trainee
   * builder does not emit the employee-shaped names at all, so a mismatched
   * template fails loudly at issue with every unfilled placeholder named.
   */
  const trainee = fnBody(CERT, 'buildTraineeValues');
  if (!trainee) return 'buildTraineeValues not found';
  const borrowed = ['employeeName', 'employeeCode', 'designation', 'employmentType']
    .filter((k) => new RegExp(`\\b${k}\\s*:`).test(trainee));
  return borrowed.length === 0
    || `it emits ${borrowed.join(', ')} — an employee template would render against a trainee and look correct`;
});

check('an unresolved placeholder refuses the issue rather than printing braces', () => {
  const body = fnBody(CERT, 'issue');
  return /if \(unresolved\.length\)[\s\S]{0,200}throw/.test(body)
    || 'an unfilled placeholder does not stop the issue';
});

check('a duration is empty rather than guessed when a date is missing', () => {
  const body = fnBody(CERT, 'describeDuration');
  if (!body) return 'describeDuration not found';
  return /if \(!startKey \|\| !endKey\) return '';/.test(body)
    || 'it produces a value from an incomplete range — an offer letter promising a duration nobody stated';
});

check('a signed copy upload accepts PDF only, by the same per-kind filter', () => {
  const parser = CERT.match(/documentBodyParser\s*=\s*express\.raw\(([\s\S]*?)\);/)?.[1];
  if (!parser) return 'no document body parser';
  return /acceptedContentTypesFor\('INTERNSHIP_OFFER'\)/.test(parser)
    || 'the parser does not derive its types from the kind — an offer letter accepting a PNG fails the same way the avatar accepting a PDF did';
});

check('a signed copy cannot be attached to a revoked or invalid certificate', () => {
  const body = fnBody(CERT, 'attachDocument');
  return /status !== 'Valid'[\s\S]{0,200}throw/.test(body)
    || 'a withdrawn certificate still accepts an attachment';
});

check('the signed-copy URL response is not cacheable', () => {
  const body = fnBody(CERT, 'getDocumentUrl');
  return /Cache-Control['"\s,]+.{0,8}private, no-store/.test(body)
    || 'the body contains a presigned URL — a credential — and is cacheable';
});

/* ================================================================== *
 * 4. Status changes
 * ================================================================== */
console.log('\nStatus changes');

check('every status the model declares is reachable through the API', () => {
  const declared = MODEL.match(/CERTIFICATE_STATUSES = \[([^\]]*)\]/)?.[1] ?? '';
  const modelStatuses = declared.split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  const schema = block(CERT, CERT.indexOf('statusSchema'));
  const apiStatuses = (schema.match(/status:\s*z\.enum\(\[([^\]]*)\]\)/)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  const unreachable = modelStatuses.filter((s) => !apiStatuses.includes(s));
  return unreachable.length === 0
    || `${unreachable.join(', ')} can be stored but not set — the only way to reach it is editing the database`;
});

check('the audit row records the status the certificate was actually in', () => {
  const body = fnBody(CERT, 'setStatus');
  if (!body) return 'setStatus not found';
  if (/from:\s*'/.test(body)) return 'the from-status is a literal — the old handler recorded a state the system cannot be in';
  const captureAt = body.indexOf('const previousStatus');
  const writeAt = body.indexOf("certificate.status = ");
  if (captureAt === -1) return 'the previous status is never captured';
  return captureAt < writeAt || 'the previous status is read after the write, so it records the new value twice';
});

check('a reason is required for every transition, reinstatement included', () => {
  const schema = block(CERT, CERT.indexOf('statusSchema'));
  return /reason:\s*z\.string\(\)[\s\S]{0,120}min\(/.test(schema)
    || 'a status change can be made with no reason';
});

check('reinstating clears the withdrawal reason rather than leaving it stale', () => {
  const body = fnBody(CERT, 'setStatus');
  return /revokedReason\s*=\s*nextStatus === 'Valid' \? '' :/.test(body)
    || 'a reinstated certificate keeps the reason it was withdrawn for';
});

check('the ownership gate cannot be passed by two absent ids', () => {
  /*
   * `String(doc.employee?._id) !== String(req.user.employeeId)` compared
   * "undefined" with "undefined" and found them equal, so any account without a
   * linked employee record could read any trainee certificate in full. It could
   * not fire before trainee certificates existed.
   */
  // The gate lives in one helper shared by get and document-url.
  const getter = fnBody(CERT, 'getIssued');
  const body = fnBody(CERT, 'assertCertificateVisible');
  if (!getter || !body) return 'getIssued or assertCertificateVisible not found';
  if (!/assertCertificateVisible\(req\.user, doc\)/.test(getter)) return 'getIssued no longer applies the ownership gate';
  if (/String\(doc\.employee\?\._id\)\s*!==\s*String\(req\.user\.employeeId\)/.test(body)) {
    return 'the String() comparison is back — two absent ids compare equal and the gate opens';
  }
  return /!ownEmployeeId \|\| !subjectEmployeeId/.test(body)
    || 'the gate does not require both ids to be present';
});

/* ================================================================== *
 * 4b. Anything that writes a certificate writes its public record
 * ================================================================== */
console.log('\nDirect writers');

check('every CertificateLog.create in the codebase fills publicRecord', () => {
  /*
   * ─────────────────────────────────────────────────────────────────────
   * THE COST OF THE FROZEN BLOCK, PAID HERE.
   *
   * The public route joins nothing, which is what makes it safe — and it means
   * a row written without `publicRecord` verifies as a valid credential
   * belonging to nobody, with no field empty enough for anyone to notice. The
   * issue endpoint fills it. The SEED did not, so every seeded certificate was
   * a blank credential on a page nobody had opened yet.
   *
   * Walked over the whole tree rather than checked in the one file, because the
   * next direct writer will be somewhere else.
   * ─────────────────────────────────────────────────────────────────────
   */
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      const src = strip(read(full));
      for (const m of src.matchAll(/CertificateLog\.create\(/g)) {
        const call = block(src, m.index + m[0].length - 1);
        if (!/publicRecord\s*:/.test(call)) offenders.push(`${full}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
  };
  walk('src');
  return offenders.length === 0
    || `${offenders.join(', ')} writes a certificate with no public record — it will verify as blank`;
});

/* ================================================================== *
 * 5. The frontend surface
 * ================================================================== */
console.log('\nThe frontend');

const FE = FRONTEND_SRC;

check('the verification page is not behind the protected route', () => {
  const app = readIfPresent(`${FE}/../src/App.tsx`) ?? readIfPresent(`${FE}/App.tsx`);
  if (app === null) return 'the frontend is not present beside this checkout';
  const src = strip(app);
  const line = src.split('\n').find((l) => /path="\/verify\/:token"/.test(l));
  if (!line) return 'no /verify/:token route';
  const protectedStart = src.indexOf('<ProtectedRoute>');
  const routeAt = src.indexOf('path="/verify/:token"');
  return (protectedStart === -1 || routeAt < protectedStart)
    || 'the verification route sits inside the protected shell — the only people who need it have no account';
});

check('the status vocabulary is the backend’s, not a two-value reduction', () => {
  const svc = readIfPresent(`${FE}/services/certificate.service.ts`);
  if (svc === null) return 'the frontend is not present beside this checkout';
  const src = strip(svc);
  if (/'Verified'/.test(src)) {
    return "the 'Verified' label is back — it mapped Invalid and Expired onto Verified, which is a verification screen telling a reader an invalid credential is valid";
  }
  const declared = (src.match(/CERTIFICATE_STATUSES = \[([^\]]*)\]/)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  const backend = (MODEL.match(/CERTIFICATE_STATUSES = \[([^\]]*)\]/)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  const missing = backend.filter((s) => !declared.includes(s));
  return missing.length === 0 || `the frontend does not know about ${missing.join(', ')}`;
});

check('the certificate type vocabulary is not translated into invented categories', () => {
  const svc = readIfPresent(`${FE}/services/certificate.service.ts`);
  if (svc === null) return 'the frontend is not present beside this checkout';
  const src = strip(svc);
  if (/CATEGORY_FOR_TYPE|TYPE_FOR_CATEGORY/.test(src)) {
    return 'the lossy category map is back — three of the backend types had no way home through it';
  }
  const declared = (src.match(/CERTIFICATE_TYPES = \[([^\]]*)\]/)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/['\s]/g, '')).filter(Boolean);
  const backend = (CERT.match(/const CERTIFICATE_TYPES = \[([^\]]*)\]/)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/['\s]/g, '')).filter(Boolean);
  const missing = backend.filter((t) => !declared.includes(t));
  const extra = declared.filter((t) => !backend.includes(t));
  if (missing.length) return `the frontend cannot offer ${missing.join(', ')}`;
  return extra.length === 0 || `the frontend offers ${extra.join(', ')}, which the backend refuses`;
});

check('the public verification page shows only the published fields', () => {
  /*
   * ─────────────────────────────────────────────────────────────────────
   * THIS WAS A DENYLIST AND A DENYLIST CANNOT DO THIS JOB.
   *
   * It named six fields — email, phone, aadhaar, stipend, college,
   * renderedBody — and checked for `result.<field>`. Adding
   * `<Row label="Email" value={(result as any).email} />` to the page passed
   * it, twice over: the field was on the list but the spelling was not, and a
   * seventh field would not have been on the list at all.
   *
   * The allowlist is derivable, so derive it. Every field the page reads off
   * the result must be one the backend's verify handler actually sends. A
   * field that is not is either dead code or somebody preparing to publish
   * something — and the list updates itself when the route changes.
   * ─────────────────────────────────────────────────────────────────────
   */
  const page = readIfPresent(`${FE}/features/certificates/VerifyCredentialPage.tsx`);
  if (page === null) return 'the frontend is not present beside this checkout';
  const src = strip(page);

  const handler = fnBody(PUBLIC, 'verifyHandler');
  const payload = handler.slice(handler.indexOf('data: {'));
  const published = new Set(
    [...payload.matchAll(/^\s{6}(\w+)\s*[:,]/gm)].map((m) => m[1])
  );
  if (published.size < 4) return `could not read the published field list (found ${[...published].join(', ') || 'none'})`;

  /* `result.x`, `(result as any).x`, `(result as Foo).x` — any cast at all. */
  const referenced = [...src.matchAll(/\(?\s*result\s*(?:as\s+[\w<>[\]]+\s*)?\)?\.(\w+)/g)].map((m) => m[1]);
  const unpublished = [...new Set(referenced)].filter((f) => !published.has(f));
  return unpublished.length === 0
    || `it reads ${unpublished.join(', ')}, which the verification route does not send`;
});

check('no control in the certificate pages reports a success it did not perform', () => {
  const dir = `${FE}/features/certificates`;
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return 'the frontend is not present beside this checkout'; }
  const offenders = [];
  for (const entry of entries) {
    if (!/\.tsx?$/.test(entry)) continue;
    const src = strip(read(path.join(dir, entry)));
    /*
     * Scoped to success toasts raised from a handler that awaits nothing. The
     * three found here said "Downloaded" (downloaded nothing), "Email Sent"
     * (there is no mail transport in this application) and "Template Saved"
     * (that one is real). Awaiting something is a weak proxy for doing
     * something, and it is the one that separates the three.
     */
    for (const m of src.matchAll(/onClick=\{(\(\)|async \(\)) =>([\s\S]{0,200}?)\}\s*\n/g)) {
      const handler = m[2];
      if (!/toast\.success\(/.test(handler)) continue;
      if (/await |\.mutate|navigate\(/.test(handler)) continue;
      offenders.push(`${entry}: ${handler.trim().slice(0, 70)}`);
    }
  }
  return offenders.length === 0 || offenders.join(' | ');
});

/* ================================================================== *
 * Summary
 * ================================================================== */
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
