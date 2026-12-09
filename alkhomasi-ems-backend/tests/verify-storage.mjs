/**
 * Guards for object storage, file identification and employee photographs.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS PROTECTING
 *
 * Three separate things, each of which was wrong in a way that read as working:
 *
 *   1. Files were accepted on the CLIENT'S declared content type, uploaded
 *      straight to the bucket on a presigned PUT that the server never saw the
 *      bytes of. An HTML document with a script tag, sent as `application/pdf`,
 *      passed every check that existed.
 *   2. Object keys embedded the subject's id. A presigned URL carries its key
 *      in plain sight, so anyone sent one — or reading one out of a log, or a
 *      browser history — learned whose document it was, long after the URL had
 *      expired and the object was unreachable. The disclosure outlived the
 *      access.
 *   3. The `avatar` field took any string up to 2 MB and three kinds arrived:
 *      a `blob:` handle whose bytes were never sent anywhere, an arbitrary
 *      remote URL every viewer of the directory then fetched, and a generated
 *      SVG tile the client already derives for free. All three were selected by
 *      every employee list query.
 *
 * MOST CHECKS HERE RUN CODE. `fileSignatures.js` and the key builder import
 * nothing, so they are executed against real bytes rather than pattern-matched.
 * The source-reading checks are the ones about ABSENCE — a field that must not
 * be selected, a write path that must not exist — where there is nothing to
 * call. Rule 7a applies to every one of those: they are scoped to the construct
 * they are about, not to the file.
 *
 *     npm test -- verify-storage
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import { register } from 'node:module';
/*
 * The signature module and the key builder import nothing, but the storage
 * service reaches `config/env.js`, which reaches dotenv and zod. Stubs, so
 * these checks run in an environment with no node_modules — which is the whole
 * point: a guard that only runs where the dependencies are installed is a guard
 * that does not run.
 */
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';
import { identify, identifiableContentTypes, extensionFor, SNIFF_BYTES } from '../src/services/fileSignatures.js';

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
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** The balanced `{...}` block starting at the first `{` at or after `from`. */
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

/**
 * The body of a named function, const or object method, comments stripped.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE FIRST VERSION RETURNED THE PARAMETER LIST.
 *
 * It took the first `{` at or after the declaration — and `storeObject({ kind,
 * body, declaredContentType })` destructures, so that brace opens the
 * PARAMETERS, not the body. Five checks failed on correct code, each reporting
 * that a control was missing when it was simply never read: "storeObject never
 * calls identify()", of a function whose second statement is a call to
 * identify(). The same class as the `indexOf('};')` truncation in verify-audit,
 * and the same tell — several checks failing together on code that is fine.
 *
 * So: skip a balanced parameter list first, then take the body. And handle
 * `name: asyncHandler(async (req, res) => {`, because a controller written as
 * an object literal is otherwise simply "not found" — which reads as a failure
 * and is a guard that cannot see.
 * ─────────────────────────────────────────────────────────────────────────
 */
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
    /* A `function name(` match ends ON the parameter paren: walk past it. */
    if (m[0].endsWith('(')) {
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

/* ================================================================== *
 * 1. Magic-byte identification — executed, not matched
 * ================================================================== */
console.log('\nFile identification');

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const HTML = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
const PHP = Buffer.from('<?php system($_GET["c"]); ?>');
/*
 * A POLYGLOT: valid PDF header, HTML body. This is the case the whole refusal
 * ordering exists for. A signature table consulted FIRST accepts it as a PDF,
 * because it genuinely is one — and it is also a document a browser will
 * happily render as HTML if anything ever serves it inline.
 */
const POLYGLOT = Buffer.concat([Buffer.from('%PDF-1.4\n'), HTML]);

check('a real PDF is identified as application/pdf', () =>
  identify(PDF).contentType === 'application/pdf' || `got ${JSON.stringify(identify(PDF))}`);

check('a real PNG is identified as image/png', () =>
  identify(PNG).contentType === 'image/png' || `got ${JSON.stringify(identify(PNG))}`);

check('a real JPEG is identified as image/jpeg', () =>
  identify(JPEG).contentType === 'image/jpeg' || `got ${JSON.stringify(identify(JPEG))}`);

check('an HTML document is refused whatever it is named', () => {
  const r = identify(HTML);
  return (!r.contentType && /html/i.test(r.reason)) || `got ${JSON.stringify(r)}`;
});

check('an SVG is refused — it is an executable document, not an image', () => {
  const r = identify(SVG);
  return (!r.contentType && /svg/i.test(r.reason)) || `got ${JSON.stringify(r)}`;
});

check('a PHP script is refused', () => {
  const r = identify(PHP);
  return (!r.contentType && /php/i.test(r.reason)) || `got ${JSON.stringify(r)}`;
});

check('a PDF/HTML polyglot is REFUSED, not accepted as the PDF it also is', () => {
  const r = identify(POLYGLOT);
  if (r.contentType) return `accepted as ${r.contentType} — the refusal patterns are being checked after the signature table, not before it`;
  return /html/i.test(r.reason) || `refused, but for the wrong reason: ${r.reason}`;
});

check('an empty buffer is refused', () => !identify(Buffer.alloc(0)).contentType || 'accepted');

check('random bytes are refused', () => {
  const r = identify(Buffer.from([0x13, 0x37, 0x00, 0xff, 0x42, 0x99, 0x01, 0x02]));
  return !r.contentType || `accepted as ${r.contentType}`;
});

check('a refusal always says why', () => {
  const reasons = [HTML, SVG, PHP, Buffer.alloc(0), Buffer.from([1, 2, 3])]
    .map((b) => identify(b).reason);
  const blank = reasons.filter((r) => !r || r.length < 8);
  return blank.length === 0 || `${blank.length} refusal(s) with no usable reason`;
});

check('the refusal scan reaches past the first few bytes', () => {
  /*
   * A refusal pattern is useless if the scan window is shorter than the padding
   * an attacker puts in front of it. Not a fixed number: SNIFF_BYTES is read
   * from the module and the probe is built to sit just inside it.
   */
  const padded = Buffer.concat([Buffer.alloc(SNIFF_BYTES - 40, 0x20), Buffer.from('<script>x</script>')]);
  return !identify(padded).contentType || `accepted — the scan window does not cover ${SNIFF_BYTES} bytes`;
});

check('every identifiable type has an extension, and vice versa', () => {
  const types = identifiableContentTypes();
  if (!types.length) return 'the signature table is empty';
  const missing = types.filter((t) => !extensionFor(t));
  return missing.length === 0 || `${missing.join(', ')} identify but have no extension`;
});

/* ================================================================== *
 * 2. Keys — executed
 * ================================================================== */
console.log('\nObject keys');

const storage = await import('../src/services/objectStorage.service.js');

check('a key contains no subject id — only the kind and random bytes', () => {
  const key = storage.buildObjectKey({ kind: 'EMPLOYEE_AVATAR', contentType: 'image/png' });
  const tail = key.slice(key.lastIndexOf('/') + 1);
  const [unique] = tail.split('.');
  if (!/^[0-9a-f]{64}$/.test(unique)) return `the unique segment is "${unique}", not 32 random bytes of hex`;
  const segments = key.split('/');
  // kind prefix may itself contain a slash ("employees/avatars"), so the check
  // is that NOTHING between the prefix and the filename exists.
  const prefix = storage.DOCUMENT_KINDS.EMPLOYEE_AVATAR;
  return key === `${prefix}/${tail}` || `key has extra path segments: ${segments.join(' | ')}`;
});

check('two keys for the same subject and kind differ', () => {
  const a = storage.buildObjectKey({ kind: 'EMPLOYEE_AVATAR', contentType: 'image/png' });
  const b = storage.buildObjectKey({ kind: 'EMPLOYEE_AVATAR', contentType: 'image/png' });
  return a !== b || 'the same key twice — the random segment is not random';
});

check('an unidentifiable content type cannot produce a key', () => {
  try {
    storage.buildObjectKey({ kind: 'EMPLOYEE_AVATAR', contentType: 'image/svg+xml' });
    return 'an SVG key was built';
  } catch { return true; }
});

check('an unknown kind cannot produce a key', () => {
  try {
    storage.buildObjectKey({ kind: 'NOT_A_KIND', contentType: 'image/png' });
    return 'a key was built for an unknown kind';
  } catch { return true; }
});

/* ================================================================== *
 * 3. Per-kind acceptance and caps — executed
 * ================================================================== */
console.log('\nPer-kind limits');

check('an avatar accepts images and REFUSES a PDF', () => {
  const accepted = storage.acceptedContentTypesFor('EMPLOYEE_AVATAR');
  if (accepted.includes('application/pdf')) {
    return 'application/pdf is accepted as a photograph — every <img> in the application renders it as a broken image';
  }
  return accepted.some((t) => t.startsWith('image/')) || `accepts nothing image-shaped: ${accepted.join(', ')}`;
});

check('an offer letter accepts a PDF and refuses an image', () => {
  const accepted = storage.acceptedContentTypesFor('INTERNSHIP_OFFER');
  return (accepted.includes('application/pdf') && !accepted.some((t) => t.startsWith('image/')))
    || `accepts ${accepted.join(', ')}`;
});

check('every kind accepts at least one type the identifier recognises', () => {
  const bad = Object.keys(storage.DOCUMENT_KINDS).filter((kind) => {
    const accepted = storage.acceptedContentTypesFor(kind);
    return !accepted.length || accepted.some((t) => !identifiableContentTypes().includes(t));
  });
  return bad.length === 0 || `${bad.join(', ')} accept a type the signature table cannot identify`;
});

check('the avatar cap is smaller than the global one', () => {
  const own = storage.KIND_SIZE_LIMITS.EMPLOYEE_AVATAR;
  const effective = storage.sizeLimitFor('EMPLOYEE_AVATAR');
  if (!own) return 'EMPLOYEE_AVATAR has no cap of its own';
  return effective <= own || `the effective cap ${effective} exceeds the kind's own ${own}`;
});

check('an unlisted kind still gets the global cap rather than none', () =>
  storage.sizeLimitFor('INTERNSHIP_OFFER') > 0 || 'no cap at all');

/* ================================================================== *
 * 4. The upload path — source, scoped to the construct
 * ================================================================== */
console.log('\nUpload path');

const POLICY_DOC = read('docs/s3-bucket-policy.md');
const STORAGE_SRC = strip(read('src/services/objectStorage.service.js'));
const AVATAR_SRC = strip(read('src/modules/employees/avatar.controller.js'));
const PROFILE_SRC = strip(read('src/modules/profile/profile.module.js'));

check('no presigned PUT exists anywhere in the storage service', () => {
  /*
   * The point is not the words: it is that the SERVER must see the bytes. A
   * presigned PUT means it does not, and then magic-byte validation is
   * impossible however carefully the rest is written.
   */
  const bad = /PutObjectCommand/.test(STORAGE_SRC) && /getSignedUrl\([^)]*PutObjectCommand/s.test(STORAGE_SRC);
  return !bad || 'a PutObjectCommand is being signed for the client — the bytes never reach the server';
});

check('storeObject identifies before it writes', () => {
  const body = fnBody(STORAGE_SRC, 'storeObject');
  if (!body) return 'storeObject not found';
  const identifyAt = body.indexOf('identify(');
  const putAt = body.indexOf('PutObjectCommand');
  if (identifyAt === -1) return 'storeObject never calls identify()';
  if (putAt === -1) return 'storeObject never writes';
  return identifyAt < putAt || 'the object is written before the bytes are identified';
});

check('storeObject refuses a declared type that disagrees with the bytes', () => {
  const body = fnBody(STORAGE_SRC, 'storeObject');
  return /declaredContentType[\s\S]{0,400}throw/.test(body)
    || 'a mismatch between the header and the bytes is not refused';
});

check('storeObject enforces the per-kind allowance on the IDENTIFIED type', () => {
  const body = fnBody(STORAGE_SRC, 'storeObject');
  /* The parser's filter acts on the client's header. This must act on what the
   * bytes turned out to be, which is the only thing actually known. */
  return /acceptedContentTypesFor\(kind\)[\s\S]{0,300}identified\.contentType/.test(body)
    || 'the kind allowance is not applied to the identified type';
});

check('every stored object is encrypted at rest by the request itself', () => {
  const body = fnBody(STORAGE_SRC, 'storeObject');
  return /ServerSideEncryption/.test(body)
    || 'the PutObject does not set encryption — it relies on the bucket default, which can be changed';
});

check('a read or delete refuses a key outside our own prefixes', () => {
  const body = fnBody(STORAGE_SRC, 'assertKeyIsOurs');
  if (!body) return 'assertKeyIsOurs not found';
  const guarded = ['createDownloadUrl', 'deleteObject']
    .filter((name) => !/assertKeyIsOurs\(/.test(fnBody(STORAGE_SRC, name)));
  return guarded.length === 0 || `${guarded.join(', ')} do not check the key`;
});

check('the avatar body parser is scoped to the avatar kind, not to every type', () => {
  const m = AVATAR_SRC.match(/avatarBodyParser\s*=\s*express\.raw\(([\s\S]*?)\);/);
  if (!m) return 'the parser was not found';
  if (!/acceptedContentTypesFor\('EMPLOYEE_AVATAR'\)/.test(m[1])) {
    return 'the parser does not derive its types from the EMPLOYEE_AVATAR kind';
  }
  return /sizeLimitFor\('EMPLOYEE_AVATAR'\)/.test(m[1]) || 'the parser has no size cap';
});

check('the upload points the record at the new object BEFORE deleting the old one', () => {
  const body = fnBody(AVATAR_SRC, 'storePhotograph');
  if (!body) return 'storePhotograph not found';
  const save = body.indexOf('employee.save()');
  const del = body.indexOf('deleteObject(');
  if (save === -1 || del === -1) return 'the save or the delete is missing';
  return save < del
    || 'the previous object is deleted before the record is repointed — a failure between the two loses the photograph rather than leaving an orphan';
});

check('a failed delete of the old object does not fail the request', () => {
  const body = fnBody(AVATAR_SRC, 'storePhotograph');
  return /deleteObject\([\s\S]{0,80}\}\s*catch/.test(body)
    || 'the cleanup delete is not caught — the user would be told their photo did not save when it did';
});

/* ================================================================== *
 * 5. Reads carry a credential and must not be cached
 * ================================================================== */
console.log('\nRead path');

for (const name of ['issuePhotographUrl', 'getAvatarUrls']) {
  check(`${name} marks its response private, no-store`, () => {
    const body = fnBody(AVATAR_SRC, name);
    if (!body) return `${name} not found`;
    return /Cache-Control['"\s,]+.{0,8}private, no-store/.test(body)
      || 'the body contains a presigned URL — a credential — and is cacheable';
  });
}

check('the batch endpoint is bounded, and by the same number the schema enforces', () => {
  const limit = AVATAR_SRC.match(/AVATAR_URL_BATCH_LIMIT\s*=\s*(\d+)/)?.[1];
  if (!limit) return 'no batch limit is declared';
  const VALIDATION = strip(read('src/modules/employees/employee.validation.js'));
  const schemaBlock = block(VALIDATION, VALIDATION.indexOf('avatarUrlsSchema'));
  const schemaMax = schemaBlock.match(/\.max\((\d+)\)/)?.[1];
  if (!schemaMax) return 'avatarUrlsSchema does not cap the array';
  return schemaMax === limit
    || `the handler allows ${limit} and the schema allows ${schemaMax} — the looser one is what actually applies`;
});

check('the batch endpoint validates ids as ids, not as strings', () => {
  const VALIDATION = strip(read('src/modules/employees/employee.validation.js'));
  const schemaBlock = block(VALIDATION, VALIDATION.indexOf('avatarUrlsSchema'));
  return /z\.array\(objectId\)/.test(schemaBlock)
    || 'a malformed id reaches $in and Mongoose throws a CastError — a 500 from a bad request';
});

check('a row with no photograph is omitted from the batch result, not sent as empty', () => {
  const body = fnBody(AVATAR_SRC, 'getAvatarUrls');
  return /if \(!employee\.avatarKey\) continue;/.test(body)
    || 'rows without a photograph are not skipped — an empty entry renders as a broken image';
});

check('the self-service URL route does not borrow the directory permission', () => {
  const body = fnBody(PROFILE_SRC, 'getAvatarUrl');
  if (!body) return 'the profile avatar-url handler was not found';
  return /requireLinkedEmployee\(req\)/.test(body) && !/employees\.view/.test(body)
    || 'seeing your own photograph should not require the employees.view permission';
});

/* ================================================================== *
 * 6. The inline avatar string is GONE
 * ================================================================== */
console.log('\nThe legacy avatar field');

const MODEL_FILES = fs.readdirSync('src/models').filter((f) => f.endsWith('.model.js'));

check('no model declares an `avatar` schema path', () => {
  const offenders = [];
  for (const file of MODEL_FILES) {
    const src = strip(read(path.join('src/models', file)));
    /*
     * `avatar:` followed by a type declaration, NOT `avatarKey:` and not a
     * mention in prose — the comments are stripped first, and the word boundary
     * stops `avatarKey` matching. Rule 10: the explanation of why this field is
     * gone lives in a comment directly above the field it replaced.
     */
    if (/\bavatar\s*:\s*\{[^}]*type\s*:/.test(src) || /\bavatar\s*:\s*String\b/.test(src)) offenders.push(file);
  }
  return offenders.length === 0
    || `${offenders.join(', ')} still declare it — every list query that selects it carries whatever string was last written`;
});

check('no service selects `avatar` from the database', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      const src = strip(read(full));
      /* Inside a projection string or a populate select only. A variable named
       * `avatar` (the controller namespace) must not trip this. */
      for (const m of src.matchAll(/(?:\.select\(|select:\s*)'([^']*)'/g)) {
        if (/\bavatar\b/.test(m[1])) offenders.push(`${full}: ${m[1]}`);
      }
      for (const m of src.matchAll(/EMPLOYEE_FIELDS\s*=\s*'([^']*)'/g)) {
        if (/\bavatar\b/.test(m[1])) offenders.push(`${full}: EMPLOYEE_FIELDS`);
      }
    }
  };
  walk('src');
  return offenders.length === 0 || offenders.join(' | ');
});

check('no presenter emits an `avatar` key', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      const src = strip(read(full));
      for (const m of src.matchAll(/\bavatar\s*:\s*([^,\n]+)/g)) {
        // `avatarKey:` is excluded by the word boundary; a zod schema field is
        // an emission too, since it is what the route will accept.
        offenders.push(`${full}: avatar: ${m[1].trim().slice(0, 40)}`);
      }
    }
  };
  walk('src');
  return offenders.length === 0 || offenders.join(' | ');
});

check('no route accepts an avatar as a string body', () => {
  const src = strip(read('src/modules/profile/profile.module.js'));
  const routeLine = src.split('\n').find((l) => /router\.(put|post|patch)\('\/avatar'/.test(l)) ?? '';
  if (!routeLine) return 'the profile avatar route was not found';
  if (/validate\(/.test(routeLine)) return `the route still validates a JSON body: ${routeLine.trim()}`;
  return /avatarBodyParser/.test(routeLine) || `the route does not use the raw body parser: ${routeLine.trim()}`;
});

check('the photo control uploads rather than claiming to', () => {
  const drawer = `${FRONTEND_SRC}/features/employees/components/EmployeeProfileDrawer.tsx`;
  let src;
  try { src = strip(read(drawer)); } catch { return 'the frontend is not present beside this checkout — run this where both are'; }
  return /uploadPhoto\(/.test(src) || 'the photo control does not call the upload';
});

/*
 * The general form of this check has moved to `tests/verify-honest-controls.mjs`,
 * which walks every success announcement in the frontend and asks whether the
 * handler behind it has a mechanism. It was written here, about the photograph
 * control, and immediately found a different one — which is the argument for
 * owning it in one place rather than re-deriving it per feature. One definition.
 */

check('the frontend sends bytes, not a URL string', () => {
  const api = `${FRONTEND_SRC}/services/profileApi.ts`;
  let src;
  try { src = strip(read(api)); } catch { return 'the frontend is not present beside this checkout'; }
  const body = src.slice(src.indexOf('updateAvatar'), src.indexOf('updateAvatar') + 600);
  if (/\{ avatar:/.test(body)) return 'updateAvatar still sends a JSON string';
  return /rawBody/.test(body) || 'updateAvatar does not send a raw body';
});

check('nothing in the frontend still persists a blob: or arbitrary remote URL as a photograph', () => {
  const modal = `${FRONTEND_SRC}/features/profile/components/AvatarUploadModal.tsx`;
  let src;
  try { src = strip(read(modal)); } catch { return 'the frontend is not present beside this checkout'; }
  /*
   * `createObjectURL` is still used — correctly — for the LOCAL PREVIEW. The
   * defect was saving one. So the check is not "is createObjectURL present"
   * (which it is, legitimately) but "is the value it produces what onSave
   * receives".
   */
  const saveBody = src.slice(src.indexOf('const handleSave'), src.indexOf('const handleSave') + 500);
  if (/onSave\(\s*(previewUrl|selectedAvatar|customUrl)/.test(saveBody)) {
    return 'the dialog still saves a URL rather than the file';
  }
  if (!/onSave\(file\)/.test(saveBody)) return `handleSave does not send the file: ${saveBody.slice(0, 120)}`;
  return !/type="url"/.test(src) || 'the arbitrary-remote-URL field is still there';
});

/* ================================================================== *
 * 6b. How the presigned URL is CONSUMED decides whether the bucket
 *     needs a CORS rule at all
 * ================================================================== */
console.log('\nHow the signed URL is consumed');

/*
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A GUARD AND NOT A NOTE IN A DOCUMENT.
 *
 * The frontend is served from Firebase Hosting and the API runs on EC2, so
 * every call between them is cross-origin. The presigned S3 URL is a third
 * origin again — and whether the BUCKET needs a CORS rule depends entirely on
 * how the page uses that URL:
 *
 *   `<img src={url}>`              — not a CORS request. No bucket rule needed.
 *   `<img crossOrigin src={url}>`  — a CORS request. Fails without a bucket rule.
 *   `fetch(url)` / canvas          — a CORS request. Same.
 *
 * Today it is the first. Adding `crossOrigin="anonymous"` to that one `<img>`
 * is a one-word change that anybody might make for an unrelated reason, and it
 * would turn every avatar into a silently broken image against a bucket with no
 * rule — with nothing in the console naming the bucket. So the answer "no CORS
 * rule is needed" is held true by a check rather than by a sentence in a
 * runbook that the code can drift away from.
 * ─────────────────────────────────────────────────────────────────────────
 */
const FE_SRC = FRONTEND_SRC;

check('the resolved photograph URL is used as a plain image source', () => {
  let avatar;
  try { avatar = strip(read(`${FE_SRC}/components/ui/Avatar.tsx`)); }
  catch { return 'the frontend is not present beside this checkout'; }

  if (!/<img[\s\S]{0,200}src=\{imageSrc\}/.test(avatar)) {
    return 'the resolved URL is no longer rendered as an <img src> — re-answer the bucket CORS question before shipping';
  }
  const imgTag = avatar.slice(avatar.indexOf('<img'), avatar.indexOf('/>', avatar.indexOf('<img')));
  return !/crossOrigin/i.test(imgTag)
    || 'the avatar <img> sets crossOrigin, which makes the S3 load a CORS request — the bucket needs a rule, and without one every avatar breaks silently';
});

check('nothing anywhere fetches a presigned object URL from JavaScript', () => {
  /*
   * A `fetch()` of the object, or drawing it to a canvas, is a CORS request
   * whatever the img tag says. Walked over the whole frontend rather than the
   * one component, because the next place to do it will be somewhere else.
   */
  const offenders = [];
  const walkFe = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walkFe(full); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const src = strip(read(full));
      if (/crossOrigin/i.test(src)) offenders.push(`${full}: crossOrigin`);
      if (/drawImage\s*\(|toDataURL\s*\(/.test(src)) offenders.push(`${full}: canvas`);
      /* A fetch whose argument is one of the URL-resolving calls. */
      if (/fetch\s*\(\s*(await\s+)?(getPhotoUrl|certificateService\.getDocumentUrl)/.test(src)) {
        offenders.push(`${full}: fetch of a signed URL`);
      }
    }
  };
  try { walkFe(FE_SRC); } catch { return 'the frontend is not present beside this checkout'; }
  return offenders.length === 0
    || `${offenders.join(' | ')} — these make the S3 read a CORS request, so the bucket policy must gain a rule`;
});

check('the bucket policy document still says no CORS rule is required', () => {
  /* The two halves of one answer: the code does not need a rule, and the
   * document does not tell an operator to add one. Either drifting alone is a
   * production defect in a different direction. */
  const from = POLICY_DOC.indexOf('## 4.');
  const to = POLICY_DOC.indexOf('## 5.');
  if (from === -1 || to === -1) return 'the CORS section was not found';
  const cors = POLICY_DOC.slice(from, to);
  return /not needed|no CORS rule/i.test(cors)
    || 'the document no longer says a CORS rule is unnecessary, but the code has not changed';
});

/* ================================================================== *
 * 7. The deployment document describes THIS code
 * ================================================================== */
console.log('\nBucket policy document');


check('the IAM resource list covers every document kind, and nothing else', () => {
  /*
   * Derived from DOCUMENT_KINDS, not from a list typed twice. A kind added in
   * code and not in the policy is an upload that fails in production with an
   * access-denied nobody can explain from the application's logs.
   */
  const prefixes = Object.values(storage.DOCUMENT_KINDS);
  const declared = [...POLICY_DOC.matchAll(/arn:aws:s3:::BUCKET_NAME\/([\w/-]+)\/\*/g)].map((m) => m[1]);
  const missing = prefixes.filter((p) => !declared.includes(p));
  const extra = declared.filter((d) => !prefixes.includes(d));
  if (missing.length) return `the policy grants nothing for ${missing.join(', ')}`;
  return extra.length === 0 || `the policy grants ${extra.join(', ')}, which no kind uses`;
});

check('the key shape the document prints is the key shape the code builds', () => {
  /*
   * ─────────────────────────────────────────────────────────────────────
   * THE FIRST VERSION OF THIS CHECK IGNORED THE LINE IT WAS ABOUT.
   *
   * It hunted the document with /^([\w/-]+)\/<(\d+)-hex>\./gm and compared
   * whatever matched. Reinstating a subject id — `offer-letters/<traineeId>/
   * <32-hex>.pdf` — makes that pattern match NOTHING on that line, because
   * `[\w/-]` cannot cross the `<`. The line simply dropped out of the sample
   * and the check passed on a document describing the exact shape it exists to
   * forbid. Rule 5, in a new costume: a sample drawn by the thing being tested
   * cannot test it.
   *
   * So: one line per DOCUMENT_KIND, found BY its prefix, and every one of them
   * must parse. A line that does not parse is a failure, not an absence.
   * ─────────────────────────────────────────────────────────────────────
   */
  const key = storage.buildObjectKey({ kind: 'INTERNSHIP_OFFER', contentType: 'application/pdf' });
  const hexLength = key.slice(key.lastIndexOf('/') + 1).split('.')[0].length;

  const lines = POLICY_DOC.split('\n').map((l) => l.trim());
  for (const prefix of Object.values(storage.DOCUMENT_KINDS)) {
    const line = lines.find((l) => l.startsWith(`${prefix}/`));
    if (!line) return `the document prints no key shape for "${prefix}"`;
    const m = line.match(/^(.+)\/<(\d+)-hex>\.\{?[\w,]+\}?$/);
    if (!m) return `the key shape for "${prefix}" does not parse: ${line}`;
    if (m[1] !== prefix) return `the document shows an extra path segment for "${prefix}": ${m[1]}`;
    if (Number(m[2]) !== hexLength) {
      return `the document says ${m[2]} hex characters for "${prefix}"; the code produces ${hexLength}`;
    }
  }
  return true;
});

check('the document does not still describe a presigned upload as the mechanism', () => {
  /*
   * Scoped to the CORS section, because the phrase legitimately appears
   * elsewhere explaining why the presigned PUT was removed. Rule 7a: the string
   * is somewhere else in the file, and the somewhere else is correct.
   */
  const from = POLICY_DOC.indexOf('## 4.');
  const to = POLICY_DOC.indexOf('## 5.');
  const cors = POLICY_DOC.slice(from, to);
  if (from === -1 || to === -1) return 'the CORS section was not found';
  return !/AllowedMethods["\s:]*\[[^\]]*PUT/.test(cors)
    || 'the CORS section still instructs an operator to allow cross-origin PUT for uploads that no longer happen';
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
