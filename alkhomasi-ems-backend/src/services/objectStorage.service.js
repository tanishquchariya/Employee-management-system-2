/**
 * Object storage for trainee documents.
 *
 * Two design decisions worth stating, because both remove risk rather than add
 * capability.
 *
 * 1. UPLOADS PASS THROUGH THE SERVER, READS DO NOT.
 *
 *    This is the reverse of the original design, and the reverse of the usual
 *    advice. Uploads went straight from the browser to the bucket on a
 *    presigned PUT, which is smaller and faster and **cannot validate anything
 *    about the file**: the server never sees the bytes. Pinning a content type
 *    into the signature makes the bucket STORE the object with that type; it
 *    does not make the object BE that type. An HTML document with a script tag,
 *    uploaded as `application/pdf`, passed every check that existed.
 *
 *    So bytes come through the API, where `fileSignatures.js` identifies them,
 *    and only an identified file is written. Accepted with `express.raw` rather
 *    than a multipart parser: no new dependency, no temp files, no filename to
 *    sanitise, and a hard size cap from the body limit.
 *
 *    READS still never touch the server — a short-lived presigned GET, issued
 *    only after a permission check. Reading is where the direct path is safe,
 *    because the object was validated before it existed.
 *
 * 2. THE SDK IS IMPORTED LAZILY.
 *
 *    A top-level `import` of the AWS SDK would make the entire server fail to
 *    boot on any installation that has not installed it yet — including every
 *    dependency-free check in this repository. Storage is optional: the app
 *    must run, and every other feature must work, without it. So the SDK is
 *    loaded on first use and its absence is reported as a configuration error
 *    on the one endpoint that needs it.
 *
 * Nothing in the bucket is public. Reads are served through short-lived
 * presigned GET URLs issued only after a permission check. See
 * docs/s3-bucket-policy.md for the bucket policy, CORS rules and the reasoning
 * behind each statement — that file is the thing to review before any of this
 * is pointed at a real bucket.
 */
import crypto from 'crypto';
import { identify, identifiableContentTypes, extensionFor } from './fileSignatures.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Content types accepted for a document upload.
 *
 * An allowlist, not a blocklist. The type is pinned into the presigned URL, so
 * the bucket itself rejects anything else — this is not merely advisory.
 *
 * SVG is deliberately absent: it is an executable document (script, foreignObject)
 * and serving one from a domain a user trusts is a stored-XSS primitive.
 * HTML is absent for the same reason.
 */
/*
 * The allowlist is no longer declared here. It is DERIVED from the magic-byte
 * table in `fileSignatures.js`, because two lists — one of accepted types and
 * one of recognisable signatures — is the second-source-of-truth mistake this
 * codebase has paid for repeatedly. A type this module would accept but cannot
 * identify would be accepted on the client's word alone.
 */

/**
 * Document kinds, the key prefix each lives under, and its own size cap.
 *
 * Per-kind caps rather than one global limit: an avatar has no business being
 * ten megabytes, and a cap that accommodates the largest thing anyone might
 * upload is not a cap on anything else. The prefix is also what the bucket's
 * lifecycle rules key off, which is the only reason the kind appears in the
 * path at all.
 */
export const DOCUMENT_KINDS = Object.freeze({
  INTERNSHIP_OFFER: 'trainees/offer-letters',
  INTERNSHIP_CERTIFICATE: 'trainees/certificates',
  EMPLOYEE_AVATAR: 'employees/avatars',
  EMPLOYEE_DOCUMENT: 'employees/documents',
});

/** Bytes, per kind. Falls back to the global cap for anything unlisted. */
export const KIND_SIZE_LIMITS = Object.freeze({
  EMPLOYEE_AVATAR: 2 * 1024 * 1024,
  EMPLOYEE_DOCUMENT: 10 * 1024 * 1024,
});

/** The effective cap for a kind — the smaller of its own and the global one. */
export function sizeLimitFor(kind) {
  const own = KIND_SIZE_LIMITS[kind];
  return own ? Math.min(own, env.storage.maxUploadBytes) : env.storage.maxUploadBytes;
}

let cachedClient = null;
let cachedPresigner = null;

export function assertConfigured() {
  if (!env.storage.isConfigured) {
    // 503: the request is valid, this server cannot serve it.
    throw new ApiError(503,
      'Document storage is not configured on this server, so files cannot be uploaded or '
      + 'downloaded. Set S3_BUCKET and S3_REGION. Everything else in the application works '
      + 'without it.',
      { code: 'STORAGE_NOT_CONFIGURED' }
    );
  }
}

/**
 * Loads the SDK on first use.
 *
 * The import failure is translated into a configuration error naming the
 * packages, because "Cannot find module '@aws-sdk/client-s3'" surfacing from an
 * HTTP request is not a message an operator can act on.
 */
async function getClient() {
  assertConfigured();
  if (cachedClient && cachedPresigner) return { client: cachedClient, getSignedUrl: cachedPresigner };

  let S3Client;
  let getSignedUrl;
  try {
    ({ S3Client } = await import('@aws-sdk/client-s3'));
    ({ getSignedUrl } = await import('@aws-sdk/s3-request-presigner'));
  } catch {
    throw ApiError.badRequest(
      'Document storage is configured but its client library is not installed. '
      + 'Run: npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner'
    );
  }

  cachedClient = new S3Client({
    region: env.storage.region,
    // Credentials come from the standard provider chain — IAM role first. No
    // access key is read from this application's own configuration.
    ...(env.storage.endpoint ? { endpoint: env.storage.endpoint } : {}),
    ...(env.storage.forcePathStyle ? { forcePathStyle: true } : {}),
  });
  cachedPresigner = getSignedUrl;
  return { client: cachedClient, getSignedUrl };
}

/**
 * Builds an object key that is random and discloses nothing.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE SUBJECT ID IS NO LONGER IN THE PATH, and that is the change.
 *
 * This produced `trainees/offer-letters/<subjectId>/<random>.pdf`. The random
 * segment already made keys unguessable, so the argument for keeping the id was
 * "it is harmless and helps operators" — and it is not harmless. A presigned
 * URL carries the full key in plain sight: anyone who is sent one, forwarded
 * one, or finds one in a log or a browser history learns **whose document it
 * is**, even after the URL expires and the object is unreachable. The
 * disclosure outlives the access.
 *
 * The key now says only what KIND of document it is, which the lifecycle rules
 * need, and nothing about who it belongs to. The key → subject mapping lives in
 * the database, which is the authority on it anyway.
 *
 * The original filename is NOT used. It is attacker-controlled, may contain
 * path separators or null bytes, and carries no information the record does not
 * already hold.
 * ─────────────────────────────────────────────────────────────────────────
 */
export function buildObjectKey({ kind, contentType }) {
  const prefix = DOCUMENT_KINDS[kind];
  if (!prefix) throw ApiError.badRequest(`Unknown document kind "${kind}".`);

  const extension = extensionFor(contentType);
  if (!extension) {
    throw ApiError.badRequest(
      `Files of type "${contentType}" are not accepted. Allowed: ${identifiableContentTypes().join(', ')}.`
    );
  }

  /*
   * 32 bytes. 16 was already beyond guessing; the cost of doubling it is 32
   * characters of key, and the thing it protects is a document about a person.
   */
  const unique = crypto.randomBytes(32).toString('hex');
  return `${prefix}/${unique}.${extension}`;
}

/**
 * Stores one file, after identifying it by its LEADING BYTES.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS REPLACED THE PRESIGNED PUT
 *
 * The previous design issued a presigned PUT and the browser uploaded straight
 * to the bucket. That is the usual advice, and it is incompatible with the
 * requirement to validate on magic bytes: **the server never sees the file.**
 * It could pin a content type into the signature, which makes the bucket store
 * the object with that type — it does not make the object BE that type. An HTML
 * document with a script tag, uploaded as `application/pdf`, satisfied every
 * check that existed.
 *
 * The two ways to keep the direct upload were both worse. Validating after the
 * fact means an unvalidated object exists in the bucket for a window, and the
 * cleanup is another thing that can fail. Trusting the client's declared type is
 * the defect itself.
 *
 * So the bytes come through the application, which is the only place they can
 * be examined, and nothing reaches the bucket unidentified. The cost is the
 * request body passing through the API — bounded by `maxUploadBytes`, and
 * accepted with `express.raw` rather than a multipart parser, so no new
 * dependency and no filename to sanitise.
 * ─────────────────────────────────────────────────────────────────────────
 */
export async function storeObject({ kind, body, declaredContentType = '' }) {
  assertConfigured();

  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw ApiError.badRequest('No file was received.');
  }
  const limit = sizeLimitFor(kind);
  if (body.length > limit) {
    throw ApiError.badRequest(
      `This file is ${(body.length / (1024 * 1024)).toFixed(1)} MB. `
      + `The limit for this kind of file is ${(limit / (1024 * 1024)).toFixed(1)} MB.`
    );
  }

  /* The bytes decide. The client's header is compared against them, not trusted. */
  const identified = identify(body);
  if (!identified.contentType) {
    throw ApiError.unprocessable(
      `This file was not stored: ${identified.reason}. `
      + `Accepted here: ${acceptedContentTypesFor(kind).map(extensionFor).join(', ').toUpperCase()}.`
    );
  }
  /*
   * Identified, but is it allowed HERE? The parser already refuses a body whose
   * declared type this kind does not accept, and that refusal is not sufficient
   * on its own: it acts on the CLIENT'S header. A PDF announced as `image/png`
   * gets past the parser, and would then be caught by the mismatch check below
   * — but only because the header happened to be a lie in that particular
   * direction. This check acts on what the bytes turned out to be, which is the
   * only thing that is actually known.
   */
  const acceptedHere = acceptedContentTypesFor(kind);
  if (!acceptedHere.includes(identified.contentType)) {
    throw ApiError.unprocessable(
      `This file is a ${identified.contentType}, which is not accepted for this kind of upload. `
      + `Accepted here: ${acceptedHere.join(', ')}.`
    );
  }

  if (declaredContentType && declaredContentType.split(';')[0].trim() !== identified.contentType) {
    /*
     * A mismatch is refused rather than silently corrected. Storing it under
     * the detected type would be safe for this request and would hide the fact
     * that something is sending files that are not what it says they are.
     */
    throw ApiError.unprocessable(
      `This file was sent as "${declaredContentType}" but its contents are ${identified.contentType}. `
      + 'It was not stored.'
    );
  }

  const key = buildObjectKey({ kind, contentType: identified.contentType });
  const { client } = await getClient();
  const { PutObjectCommand } = await import('@aws-sdk/client-s3');

  await client.send(new PutObjectCommand({
    Bucket: env.storage.bucket,
    Key: key,
    Body: body,
    ContentType: identified.contentType,
    // Encrypted at rest. Set on the request so an object cannot be written
    // unencrypted even if the bucket default is ever changed.
    ServerSideEncryption: 'AES256',
  }));

  return { key, contentType: identified.contentType, bytes: body.length };
}

/**
 * A short-lived URL for reading one stored object.
 *
 * Call this ONLY after the caller's permission to see the document has been
 * checked. The URL carries its own authority: anyone holding it can read the
 * object until it expires, which is why the lifetime is two minutes rather than
 * hours, and why nothing in this module decides who may call it.
 */
export async function createDownloadUrl(key, { filename = '' } = {}) {
  if (!key) throw ApiError.badRequest('No document is stored against this record.');
  assertKeyIsOurs(key);

  const { client, getSignedUrl } = await getClient();
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');

  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: env.storage.bucket,
      Key: key,
      /*
       * Forces a download with a safe filename instead of rendering in the
       * browser. A PDF rendered inline from a signed URL runs in that origin's
       * context; as an attachment it does not.
       */
      ...(filename ? { ResponseContentDisposition: `attachment; filename="${sanitiseFilename(filename)}"` } : {}),
    }),
    { expiresIn: env.storage.downloadUrlTtlSeconds }
  );
}

export async function deleteObject(key) {
  if (!key) return;
  assertKeyIsOurs(key);
  const { client } = await getClient();
  const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  await client.send(new DeleteObjectCommand({ Bucket: env.storage.bucket, Key: key }));
}

/**
 * Refuses a key that is not one this module would have produced.
 *
 * Keys are read from database records, which are written by this application —
 * but a stored key is still data, and treating it as trusted input is how a
 * path from one record reaches an object belonging to something else. The
 * prefix check confines every read and delete to the document namespaces.
 */
function assertKeyIsOurs(key) {
  const allowed = Object.values(DOCUMENT_KINDS);
  const safe = typeof key === 'string'
    && !key.includes('..')
    && allowed.some((prefix) => key.startsWith(`${prefix}/`));

  if (!safe) throw ApiError.badRequest('That document reference is not valid.');
}

/** Strips anything that could break out of the Content-Disposition header. */
function sanitiseFilename(name) {
  return String(name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
}

/**
 * The content types a body parser should accept, FOR ONE KIND.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS IS PER-KIND AND NOT ONE LIST
 *
 * The first version of this returned every identifiable type, and the avatar
 * parser used it — so `POST /employees/:id/avatar` accepted a PDF. Nothing
 * downstream would have caught it: the bytes really are a PDF, the signature
 * check passes, the object stores, and the record then points at a PDF that
 * every `<img>` in the application renders as a broken image. "Identifiable"
 * and "appropriate here" are different questions and were being answered by
 * the same list.
 *
 * The per-kind list is a FILTER over the signature table, not a second table.
 * A kind names the families it accepts; the concrete types come from the
 * signatures, so a type added or removed there flows through without an edit
 * here, and a kind can never accept something the identifier cannot recognise.
 * ─────────────────────────────────────────────────────────────────────────
 */
const KIND_ACCEPTS = Object.freeze({
  EMPLOYEE_AVATAR: (contentType) => contentType.startsWith('image/'),
  INTERNSHIP_OFFER: (contentType) => contentType === 'application/pdf',
  INTERNSHIP_CERTIFICATE: (contentType) => contentType === 'application/pdf',
  // Every identifiable type: PDF, PNG, JPEG and DOCX.
  EMPLOYEE_DOCUMENT: () => true,
});

export function acceptedContentTypesFor(kind) {
  if (!DOCUMENT_KINDS[kind]) throw ApiError.badRequest(`Unknown document kind "${kind}".`);
  const predicate = KIND_ACCEPTS[kind];
  const accepted = identifiableContentTypes().filter((t) => (predicate ? predicate(t) : true));
  if (!accepted.length) {
    /*
     * A kind whose filter matches nothing in the signature table would produce
     * a parser that accepts no request at all, and the failure would surface as
     * an unexplained 415 on every upload. Fail here instead, at boot, where the
     * message can say which side is wrong.
     */
    throw new Error(
      `No identifiable content type satisfies the filter for kind "${kind}". `
      + `The signature table offers: ${identifiableContentTypes().join(', ')}.`
    );
  }
  return accepted;
}

export const isStorageConfigured = () => env.storage.isConfigured;

export default {
  DOCUMENT_KINDS,
  KIND_SIZE_LIMITS,
  sizeLimitFor,
  acceptedContentTypesFor,
  buildObjectKey,
  storeObject,
  createDownloadUrl,
  deleteObject,
  isStorageConfigured,
};
