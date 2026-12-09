/**
 * Employee personnel documents: real files, end to end.
 *
 * Part 1 executes the DOCX/ZIP identification against archives built here.
 * Part 2 boots the real app over the in-memory store with the S3 SDK stubbed
 * (scripts/s3-test-stubs), and exercises upload, download and delete as the
 * owner, HR, a manager and a colleague.
 *
 *     node tests/verify-documents.mjs
 */
import { register } from 'node:module';
import zlib from 'node:zlib';

register(new URL('./stubs/s3/loader.mjs', import.meta.url));

// Storage configured for this run only; the stub stands in for the bucket.
process.env.S3_BUCKET = 'verify-bucket';
process.env.S3_REGION = 'ap-south-1';

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

/* ------------------------------------------------------------------ *
 * Fixtures, built in-test
 * ------------------------------------------------------------------ */

/** A minimal ZIP (stored entries) with a central directory, unless `centralDirectory: false`. */
function buildZip(entries, { centralDirectory = true, dataDescriptor = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(dataDescriptor ? 0x08 : 0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(dataDescriptor ? 0 : crc, 14);
    local.writeUInt32LE(dataDescriptor ? 0 : data.length, 18);
    local.writeUInt32LE(dataDescriptor ? 0 : data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const parts = [local, nameBuf, data];
    if (dataDescriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(data.length, 8);
      dd.writeUInt32LE(data.length, 12);
      parts.push(dd);
    }
    const chunk = Buffer.concat(parts);
    locals.push(chunk);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(dataDescriptor ? 0x08 : 0, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, nameBuf]));
    offset += chunk.length;
  }
  if (!centralDirectory) return Buffer.concat(locals);
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const CT = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
const DOCX = buildZip([['[Content_Types].xml', CT], ['_rels/.rels', '<Relationships/>'], ['word/document.xml', '<w:document/>']]);
const DOCX_NO_CD = buildZip([['[Content_Types].xml', CT], ['word/document.xml', '<w:document/>']], { centralDirectory: false });
const DOCX_DD = buildZip([['[Content_Types].xml', CT], ['word/document.xml', '<w:document/>']], { dataDescriptor: true });
const DOCM = buildZip([['[Content_Types].xml', CT], ['word/document.xml', '<w:document/>'], ['word/vbaProject.bin', 'x']]);
const XLSX = buildZip([['[Content_Types].xml', CT], ['xl/workbook.xml', '<workbook/>']]);
const PPTX = buildZip([['[Content_Types].xml', CT], ['ppt/presentation.xml', '<p/>']]);
const JAR = buildZip([['META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\n'], ['A.class', 'x']]);
const ZIP = buildZip([['notes.txt', 'hello']]);
const WORD_NO_CT = buildZip([['word/document.xml', '<w:document/>']]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(256)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(256)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(256)]);
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');

/* ------------------------------------------------------------------ *
 * 1. Identification, executed
 * ------------------------------------------------------------------ */
section('DOCX identification');
const { identify, identifiableContentTypes, extensionFor, DOCX_CONTENT_TYPE } = await import('../src/services/fileSignatures.js');

record('A DOCX is identified as Word', identify(DOCX).contentType === DOCX_CONTENT_TYPE, JSON.stringify(identify(DOCX)));
record('…with the docx extension', extensionFor(DOCX_CONTENT_TYPE) === 'docx');
record('…and is in the identifiable allowlist', identifiableContentTypes().includes(DOCX_CONTENT_TYPE));
record('A DOCX without a central directory is identified from its local headers',
  identify(DOCX_NO_CD).contentType === DOCX_CONTENT_TYPE, JSON.stringify(identify(DOCX_NO_CD)));
record('A DOCX written with data descriptors is identified from its central directory',
  identify(DOCX_DD).contentType === DOCX_CONTENT_TYPE, JSON.stringify(identify(DOCX_DD)));
for (const [label, buf, reason] of [
  ['A macro-enabled Word file', DOCM, /macro/],
  ['An Excel workbook', XLSX, /Excel/],
  ['A PowerPoint deck', PPTX, /PowerPoint/],
  ['A Java archive', JAR, /Java/],
  ['A plain ZIP', ZIP, /ZIP archive/],
  ['A word/ part without [Content_Types].xml', WORD_NO_CT, /ZIP archive/],
  ['A truncated ZIP header', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), /damaged|ZIP/],
  ['An executable', EXE, /not a PDF/],
  ['An SVG', SVG, /SVG/],
]) {
  const r = identify(buf);
  record(`${label} is refused, with a reason`, r.contentType === null && reason.test(r.reason ?? ''), JSON.stringify(r));
}
record('PDF, PNG and JPEG are still identified',
  identify(PDF).contentType === 'application/pdf' && identify(PNG).contentType === 'image/png' && identify(JPEG).contentType === 'image/jpeg');

const storageSvc = await import('../src/services/objectStorage.service.js');
record('Photographs still refuse a DOCX', !storageSvc.acceptedContentTypesFor('EMPLOYEE_AVATAR').includes(DOCX_CONTENT_TYPE));
record('Offer letters still refuse a DOCX', !storageSvc.acceptedContentTypesFor('INTERNSHIP_OFFER').includes(DOCX_CONTENT_TYPE));
record('Employee documents accept PDF, PNG, JPEG and DOCX',
  ['application/pdf', 'image/png', 'image/jpeg', DOCX_CONTENT_TYPE].every((t) => storageSvc.acceptedContentTypesFor('EMPLOYEE_DOCUMENT').includes(t)));
record('The employee document cap is 10 MB', storageSvc.sizeLimitFor('EMPLOYEE_DOCUMENT') === 10 * 1024 * 1024,
  String(storageSvc.sizeLimitFor('EMPLOYEE_DOCUMENT')));

/* ------------------------------------------------------------------ *
 * 2. The API
 * ------------------------------------------------------------------ */
await import('../src/models/index.js');
const { installMemoryDatabase } = await import('./helpers/memory-db.mjs');
installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { Employee, User, AuditLog } = await import('../src/models/index.js');
const { env } = await import('../src/config/env.js');
const { objects, sent } = await import('./stubs/s3/stub-client-s3.mjs');

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

/** Every response body, so the storage key can be searched for across all of them. */
const responses = [];

async function call(method, path, token, { json, raw, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: raw ?? (json ? JSON.stringify(json) : undefined),
  });
  const text = await res.text();
  responses.push({ path, method, text });
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}

function upload(path, token, buf, { type, name = 'Passport scan', category = 'Identity', fileName = 'passport.pdf' } = {}) {
  return call('POST', path, token, {
    raw: buf,
    headers: {
      'Content-Type': type,
      ...(name !== null ? { 'X-Document-Name': encodeURIComponent(name) } : {}),
      ...(category !== null ? { 'X-Document-Category': encodeURIComponent(category) } : {}),
      ...(fileName !== null ? { 'X-File-Name': encodeURIComponent(fileName) } : {}),
    },
  });
}

async function login(email) {
  const r = await call('POST', '/auth/login', null, { json: { email, password: 'Password@123' } });
  return { token: r.body?.data?.accessToken, user: r.body?.data?.user };
}

const david = await login('david.kim@company.com');      // Employee (owner)
const marcus = await login('marcus.sterling@company.com'); // HR Admin
const rachel = await login('rachel.green@company.com');   // Payroll Manager: view_full, no edit
const sophia = await login('sophia.chen@company.com');    // Head of David's department
const davidRec = await Employee.findOne({ email: 'david.kim@company.com' }).lean();
const davidId = String(davidRec._id);
const davidUserId = String((await User.findOne({ email: 'david.kim@company.com' }).lean())._id);

// A colleague in the same department, with no management relationship.
const colleagueEmp = await Employee.create({
  employeeCode: 'EMP-99501', firstName: 'Cole', lastName: 'League', email: 'cole.league@company.com',
  department: davidRec.department, designation: 'Analyst', joinDate: '2024-01-01',
});
await User.create({ name: 'Cole League', email: 'cole.league@company.com', password: 'Password@123', role: 'Employee', employeeId: colleagueEmp._id });
const colleague = await login('cole.league@company.com');
record('Every account signed in', [david, marcus, rachel, sophia, colleague].every((a) => a.token));

section('Owner upload');
const up = await upload('/profile/documents', david.token, PDF, { type: 'application/pdf', name: 'Passport — 2026', fileName: 'Pässport scan.pdf' });
record('The owner uploads a PDF → 201', up.status === 201, `${up.status}: ${up.body?.message}`);
const doc = up.body?.data?.document ?? {};
record('…the record carries the real byte count', doc.sizeBytes === PDF.length, String(doc.sizeBytes));
record('…the identified type', doc.mimeType === 'application/pdf', doc.mimeType);
record('…the non-ASCII names, decoded', doc.name === 'Passport — 2026' && doc.originalName === 'Pässport scan.pdf', `${doc.name} / ${doc.originalName}`);
record('…who uploaded it, and when', doc.uploadedByName && doc.uploadedById === davidUserId && !Number.isNaN(Date.parse(doc.uploadedAt)),
  JSON.stringify({ by: doc.uploadedByName, id: doc.uploadedById, at: doc.uploadedAt }));
record('…hasFile is true', doc.hasFile === true);
const stored = (await Employee.findById(davidId).lean()).documents.find((d) => d.id === doc.id);
record('The stored record holds the key, under the documents prefix', /^employees\/documents\/[0-9a-f]{64}\.pdf$/.test(stored?.storageKey ?? ''), stored?.storageKey);
record('The object reached the bucket, encrypted', objects.get(stored?.storageKey)?.sse === 'AES256');
const davidKey = stored?.storageKey;

const docxUp = await upload('/profile/documents', david.token, DOCX, { type: DOCX_CONTENT_TYPE, name: 'Offer letter', category: 'Contract', fileName: 'offer.docx' });
record('A DOCX is accepted', docxUp.status === 201 && docxUp.body?.data?.document?.mimeType === DOCX_CONTENT_TYPE, `${docxUp.status}: ${docxUp.body?.message}`);
const octet = await upload('/profile/documents', david.token, PNG, { type: 'application/octet-stream', name: 'Photo ID', fileName: 'id.png' });
record('Generic binary is accepted when the bytes identify', octet.status === 201 && octet.body?.data?.document?.mimeType === 'image/png', `${octet.status}: ${octet.body?.message}`);

section('Refusals');
for (const [label, buf, type] of [
  ['an executable', EXE, 'application/octet-stream'],
  ['a plain ZIP', ZIP, 'application/octet-stream'],
  ['an Excel workbook', XLSX, 'application/octet-stream'],
  ['an SVG sent as generic binary', SVG, 'application/octet-stream'],
  ['an SVG sent as itself', SVG, 'image/svg+xml'],
  ['a PDF claiming to be a PNG', PDF, 'image/png'],
]) {
  const r = await upload('/profile/documents', david.token, buf, { type, fileName: 'x.bin' });
  record(`${label} is refused → 422`, r.status === 422 && Boolean(r.body?.message), `${r.status}: ${r.body?.message}`);
}
const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024 + 1 - PDF.length, 0x20)]);
const tooBig = await upload('/profile/documents', david.token, big, { type: 'application/pdf' });
record('A file over 10 MB is refused → 413', tooBig.status === 413, `${tooBig.status}`);
record('…with a message naming the limit', /10 MB/.test(tooBig.body?.message ?? ''), tooBig.body?.message);
const exactly = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024 - PDF.length, 0x20)]);
const atCap = await upload('/profile/documents', david.token, exactly, { type: 'application/pdf', name: 'Exactly ten', fileName: 'ten.pdf' });
record('A file of exactly 10 MB is accepted', atCap.status === 201, `${atCap.status}: ${atCap.body?.message}`);
for (const [label, opts] of [
  ['no document name', { name: null }],
  ['a blank document name', { name: '   ' }],
  ['an unknown category', { category: 'Secrets' }],
  ['no file name', { fileName: null }],
]) {
  const r = await upload('/profile/documents', david.token, PDF, { type: 'application/pdf', ...opts });
  record(`${label} is refused → 422`, r.status === 422, `${r.status}: ${r.body?.message}`);
}
const jsonCreate = await call('POST', '/profile/documents', david.token, { json: { name: 'Link', url: 'https://example.com/x.pdf' } });
record('The old JSON link create is gone → 422', jsonCreate.status === 422, `${jsonCreate.status}: ${jsonCreate.body?.message}`);
const objectsBeforeRefusals = objects.size;
record('No refused upload reached the bucket', objectsBeforeRefusals === 4, `${objectsBeforeRefusals} objects`);

section('Owner download and list');
const dl = await call('GET', `/profile/documents/${doc.id}/download`, david.token);
record('The owner gets a download URL', dl.status === 200 && typeof dl.body?.data?.url === 'string', `${dl.status}: ${dl.body?.message}`);
record('…with expiry, file name, type and size', !Number.isNaN(Date.parse(dl.body?.data?.expiresAt))
  && dl.body?.data?.mimeType === 'application/pdf' && dl.body?.data?.sizeBytes === PDF.length && dl.body?.data?.fileName === 'Pässport scan.pdf',
  JSON.stringify({ ...dl.body?.data, url: undefined }));
record('…forced to download as an attachment with a sanitised name',
  decodeURIComponent(new URL(dl.body?.data?.url ?? 'http://x').searchParams.get('response-content-disposition') ?? '') === 'attachment; filename="P_ssport_scan.pdf"',
  new URL(dl.body?.data?.url ?? 'http://x').searchParams.get('response-content-disposition'));
record('…and the response is not cacheable', /no-store/.test(dl.headers.get('cache-control') ?? ''));
const list = await call('GET', '/profile/documents', david.token);
record('The list returns the uploaded files', list.status === 200 && list.body?.data?.length === 4, `${list.status} ${list.body?.data?.length}`);

section('Legacy reference-only records');
await Employee.updateOne({ _id: davidId }, { $push: { documents: { id: 'legacy-1', name: 'Old passport copy', type: 'Identity' } } });
const legacyList = (await call('GET', '/profile/documents', david.token)).body?.data ?? [];
const legacy = legacyList.find((d) => d.id === 'legacy-1');
record('A legacy record is listed with hasFile: false', legacy?.hasFile === false, JSON.stringify(legacy));
record('…with no invented size, date, type or uploader',
  legacy && legacy.sizeBytes === null && legacy.uploadedAt === null && legacy.mimeType === null && legacy.uploadedByName === null,
  JSON.stringify(legacy));
record('…and its stored category', legacy?.category === 'Identity');
const legacyDl = await call('GET', '/profile/documents/legacy-1/download', david.token);
record('A legacy record has nothing to download → 404', legacyDl.status === 404, `${legacyDl.status}: ${legacyDl.body?.message}`);
const legacyDel = await call('DELETE', '/profile/documents/legacy-1', david.token);
record('A legacy record can be removed', legacyDel.status === 200 && !legacyDel.body?.data?.some((d) => d.id === 'legacy-1'), `${legacyDel.status}`);

section('HR access');
const hrList = await call('GET', `/employees/${davidId}/documents`, marcus.token);
record('HR (view_full) lists the documents', hrList.status === 200 && hrList.body?.data?.length === 4, `${hrList.status}: ${hrList.body?.message}`);
const hrDl = await call('GET', `/employees/${davidId}/documents/${doc.id}/download`, marcus.token);
record('HR downloads a document', hrDl.status === 200 && Boolean(hrDl.body?.data?.url), `${hrDl.status}: ${hrDl.body?.message}`);
const rachelDl = await call('GET', `/employees/${davidId}/documents/${doc.id}/download`, rachel.token);
record('view_full without edit may download', rachelDl.status === 200, `${rachelDl.status}`);
const rachelUp = await upload(`/employees/${davidId}/documents`, rachel.token, PDF, { type: 'application/pdf' });
record('…but not upload → 403', rachelUp.status === 403, `${rachelUp.status}`);
const rachelDel = await call('DELETE', `/employees/${davidId}/documents/${doc.id}`, rachel.token);
record('…nor delete → 403', rachelDel.status === 403, `${rachelDel.status}`);
const hrUp = await upload(`/employees/${davidId}/documents`, marcus.token, JPEG, { type: 'image/jpeg', name: 'Medical certificate', category: 'Medical', fileName: 'med.jpg' });
record('HR uploads to the employee', hrUp.status === 201 && hrUp.body?.data?.document?.uploadedByName === marcus.user?.name, `${hrUp.status}: ${hrUp.body?.message}`);
const hrDocId = hrUp.body?.data?.document?.id;
const hrKey = (await Employee.findById(davidId).lean()).documents.find((d) => d.id === hrDocId)?.storageKey;
const hrDel = await call('DELETE', `/employees/${davidId}/documents/${hrDocId}`, marcus.token);
record('HR deletes it', hrDel.status === 200 && !hrDel.body?.data?.some((d) => d.id === hrDocId), `${hrDel.status}`);
record('…and the object is gone from the bucket', hrKey && !objects.has(hrKey));

section('Managers and colleagues are refused');
for (const [who, acct] of [['The department head', sophia], ['A colleague', colleague]]) {
  const l = await call('GET', `/employees/${davidId}/documents`, acct.token);
  record(`${who} cannot list → 403`, l.status === 403, `${l.status}`);
  const d = await call('GET', `/employees/${davidId}/documents/${doc.id}/download`, acct.token);
  record(`${who} cannot download → 403`, d.status === 403, `${d.status}`);
  const u = await upload(`/employees/${davidId}/documents`, acct.token, PDF, { type: 'application/pdf' });
  record(`${who} cannot upload → 403`, u.status === 403, `${u.status}`);
  const x = await call('DELETE', `/employees/${davidId}/documents/${doc.id}`, acct.token);
  record(`${who} cannot delete → 403`, x.status === 403, `${x.status}`);
  const own = await call('GET', `/profile/documents/${doc.id}/download`, acct.token);
  record(`${who} cannot reach it through their own profile → 404`, own.status === 404, `${own.status}`);
}
const sophiaView = await call('GET', `/employees/${davidId}`, sophia.token);
record('The department head sees the full record (non-vacuity)', sophiaView.status === 200 && sophiaView.body?.data?.accessLevel !== 'directory', JSON.stringify(sophiaView.body?.data?.accessLevel));
record('…without the documents', sophiaView.body?.data && !('documents' in sophiaView.body.data), Object.keys(sophiaView.body?.data ?? {}).join(','));
const sophiaList = await call('GET', '/employees?limit=200', sophia.token);
const davidRow = (sophiaList.body?.data ?? []).find((e) => e.id === davidId);
record('…nor in the list', davidRow && !('documents' in davidRow));
const hrView = await call('GET', `/employees/${davidId}`, marcus.token);
record('HR sees the documents on the full record', Array.isArray(hrView.body?.data?.documents) && hrView.body.data.documents.length === 4);
const ownProfile = await call('GET', '/profile', david.token);
record('The owner sees them on their profile', Array.isArray(ownProfile.body?.data?.documents) && ownProfile.body.data.documents.length === 4);

section('Owner delete');
const del = await call('DELETE', `/profile/documents/${doc.id}`, david.token);
record('The owner deletes a document', del.status === 200 && !del.body?.data?.some((d) => d.id === doc.id), `${del.status}`);
record('…and the object is removed from the bucket', !objects.has(davidKey));
record('…through a DeleteObject for exactly that key', sent.some((s) => s.name === 'DeleteObjectCommand' && s.input.Key === davidKey));
const gone = await call('GET', `/profile/documents/${doc.id}/download`, david.token);
record('A deleted document cannot be downloaded → 404', gone.status === 404, `${gone.status}`);

globalThis.__S3_STUB_FAIL_DELETE__ = true;
const keep = (await call('GET', '/profile/documents', david.token)).body?.data?.[0];
const keepKey = (await Employee.findById(davidId).lean()).documents.find((d) => d.id === keep?.id)?.storageKey;
const failDel = await call('DELETE', `/profile/documents/${keep?.id}`, david.token);
globalThis.__S3_STUB_FAIL_DELETE__ = false;
record('A failed object delete still removes the record', failDel.status === 200 && !failDel.body?.data?.some((d) => d.id === keep?.id), `${failDel.status}`);
const failRow = await AuditLog.findOne({ action: 'profile.document_remove', description: /could not be deleted/ }).lean();
record('…and the audit row says the file remains', Boolean(failRow) && objects.has(keepKey), failRow?.description);

section('Document count cap');
const capped = await Employee.findById(davidId);
const filler = Array.from({ length: 50 - capped.documents.length }, (_, i) => ({ id: `fill-${i}`, name: `Filler ${i}`, category: 'Other' }));
capped.documents.push(...filler);
await capped.save();
const overCap = await upload('/profile/documents', david.token, PDF, { type: 'application/pdf' });
record('The 51st document is refused → 422', overCap.status === 422 && /at most 50/.test(overCap.body?.message ?? ''), `${overCap.status}: ${overCap.body?.message}`);

section('Storage not configured');
const savedBucket = env.storage.bucket;
env.storage.bucket = '';
const off = await upload('/profile/documents', david.token, PDF, { type: 'application/pdf' });
const withFile = (await call('GET', '/profile/documents', david.token)).body?.data?.find((d) => d.hasFile);
env.storage.bucket = '';
const offDl = await call('GET', `/employees/${davidId}/documents/${withFile?.id}/download`, marcus.token);
env.storage.bucket = savedBucket;
record('Upload says storage is not configured → 503', off.status === 503 && /S3_BUCKET and S3_REGION/.test(off.body?.message ?? ''), `${off.status}: ${off.body?.message}`);
record('Download says the same', offDl.status === 503 && /S3_BUCKET and S3_REGION/.test(offDl.body?.message ?? ''), `${offDl.status}: ${offDl.body?.message}`);

section('Audit');
for (const action of ['profile.document_upload', 'profile.document_download', 'profile.document_remove',
  'employee.document_upload', 'employee.document_remove']) {
  record(`${action} is recorded`, Boolean(await AuditLog.findOne({ action }).lean()));
}
const sensitive = await AuditLog.findOne({ action: 'employee.document_download' }).lean();
record('HR download of another person\'s document is a warning-level sensitive read',
  sensitive?.severity === 'warning' && /David Kim/.test(sensitive?.description ?? ''), JSON.stringify(sensitive?.description));

section('The storage key never leaves the server');
const withField = responses.filter((r) => /"storageKey"/.test(r.text));
record('No response carries a storageKey field', withField.length === 0, withField.map((r) => `${r.method} ${r.path}`).join(', '));
const keyLeaks = responses.filter((r) => {
  if (!/employees\/documents\/[0-9a-f]{64}/.test(r.text)) return false;
  // A presigned URL necessarily embeds its object path; nothing else may.
  try {
    const body = JSON.parse(r.text);
    return !(/\/download$/.test(r.path) && !JSON.stringify({ ...body.data, url: undefined }).includes('employees/documents/'));
  } catch { return true; }
});
record('No response outside a presigned URL names an object key', keyLeaks.length === 0, keyLeaks.map((r) => `${r.method} ${r.path}`).join(', '));

server.close();
console.log('\n==============================================================');
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
}
console.log('==============================================================');
process.exit(failed ? 1 : 0);
