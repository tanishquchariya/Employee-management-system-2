/**
 * Magic-byte identification for uploaded files.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THE EXTENSION AND THE CONTENT-TYPE HEADER ARE BOTH WORTHLESS HERE
 *
 * Both are supplied by the client. A file named `cv.pdf`, sent with
 * `Content-Type: application/pdf`, containing an HTML document with a script
 * tag, satisfies every check that reads either of them — and is then served
 * back from a domain the organisation's staff trust.
 *
 * The bytes are the only part the client cannot lie about while still uploading
 * the file it wants uploaded. So the stored content type is DERIVED from the
 * leading bytes, and the client's claim is compared against it rather than
 * trusted.
 *
 * Its own module, importing nothing, so it can be executed by a guard with no
 * node_modules — and because a signature table is exactly the kind of thing
 * that needs testing against real byte sequences rather than reading.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * Signatures, most specific first.
 *
 * `offset` matters for containers: a JPEG starts at byte 0, but an MP4-style
 * box has its type at byte 4. Storing the offset rather than assuming zero is
 * what stops a "starts with" check being fooled by a prepended header.
 */
export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const SIGNATURES = Object.freeze([
  { contentType: 'application/pdf', extension: 'pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { contentType: 'image/png', extension: 'png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { contentType: 'image/jpeg', extension: 'jpg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  /*
   * DOCX is a ZIP container, so its leading bytes say only "ZIP". The entry
   * names decide: see `identifyZip`. Any other ZIP (xlsx, pptx, jar, plain
   * archive) is refused.
   */
  { contentType: DOCX_CONTENT_TYPE, extension: 'docx', offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04], container: 'zip' },
]);

/**
 * Byte sequences that must NEVER be accepted, whatever else matches.
 *
 * A blocklist on top of an allowlist looks redundant and is not: the allowlist
 * decides what a file IS, and this decides what a file must not be even if
 * something upstream is ever loosened. SVG and HTML are executable documents —
 * serving one from a trusted domain is a stored-XSS primitive — and neither has
 * a fixed magic number, so both are caught by content sniffing instead.
 */
const REFUSED_PATTERNS = Object.freeze([
  { label: 'SVG', pattern: /<svg[\s>]/i },
  { label: 'HTML', pattern: /<!doctype html|<html[\s>]|<script[\s>]/i },
  { label: 'PHP', pattern: /<\?php/i },
]);

/** How many leading bytes are needed to decide. */
export const SNIFF_BYTES = 512;

/**
 * Identifies a buffer by its leading bytes.
 *
 * Returns `{ contentType, extension }` for a recognised type, or
 * `{ contentType: null, refusedAs }` when the content is one of the executable
 * shapes above, or `{ contentType: null }` when nothing matches.
 */
export function identify(buffer) {
  if (!buffer || typeof buffer.length !== 'number' || buffer.length === 0) {
    return { contentType: null, reason: 'the file is empty' };
  }

  /*
   * Refusal is checked FIRST, and against the leading bytes as text.
   *
   * A polyglot — a file that is a valid PDF *and* parses as HTML — would match
   * the PDF signature and be accepted if the allowlist ran first. Checking the
   * refusals first means such a file is refused rather than stored under
   * whichever identity happened to be tested earlier.
   */
  const head = buffer.subarray(0, Math.min(SNIFF_BYTES, buffer.length)).toString('latin1');
  for (const { label, pattern } of REFUSED_PATTERNS) {
    if (pattern.test(head)) {
      return { contentType: null, refusedAs: label, reason: `the file contains ${label} markup` };
    }
  }

  for (const signature of SIGNATURES) {
    const { offset, bytes } = signature;
    if (buffer.length < offset + bytes.length) continue;
    let matches = true;
    for (let i = 0; i < bytes.length; i += 1) {
      if (buffer[offset + i] !== bytes[i]) { matches = false; break; }
    }
    if (!matches) continue;
    if (signature.container === 'zip') {
      const zip = identifyZip(buffer);
      if (!zip.isDocx) return { contentType: null, reason: zip.reason };
    }
    return { contentType: signature.contentType, extension: signature.extension };
  }

  return { contentType: null, reason: 'the file is not a PDF, PNG, JPEG or DOCX' };
}

/* ------------------------------------------------------------------ *
 * ZIP containers
 * ------------------------------------------------------------------ */

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_EOCD = 0x06054b50;
/** Entry names read per archive, so a crafted directory cannot spin the parser. */
const MAX_ZIP_ENTRIES = 5000;

const u16 = (b, at) => (at + 2 <= b.length ? b.readUInt16LE(at) : -1);
const u32 = (b, at) => (at + 4 <= b.length ? b.readUInt32LE(at) : -1);

/** Entry names from the central directory, or null when there is none to read. */
function centralDirectoryNames(buffer) {
  // The end-of-central-directory record sits in the last 22 + 65535 bytes.
  const floor = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= floor; i -= 1) {
    if (u32(buffer, i) === ZIP_EOCD) { eocd = i; break; }
  }
  if (eocd === -1) return null;

  const count = u16(buffer, eocd + 10);
  let at = u32(buffer, eocd + 16);
  if (count < 0 || at < 0 || at >= buffer.length) return null;

  const names = [];
  for (let n = 0; n < Math.min(count, MAX_ZIP_ENTRIES); n += 1) {
    if (u32(buffer, at) !== ZIP_CENTRAL) return names.length ? names : null;
    const nameLength = u16(buffer, at + 28);
    const extraLength = u16(buffer, at + 30);
    const commentLength = u16(buffer, at + 32);
    if (nameLength < 0 || at + 46 + nameLength > buffer.length) break;
    names.push(buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8'));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

/** Entry names from walking the local headers, for an archive whose directory is unreadable. */
function localHeaderNames(buffer) {
  const names = [];
  let at = 0;
  while (names.length < MAX_ZIP_ENTRIES && u32(buffer, at) === ZIP_LOCAL) {
    const flags = u16(buffer, at + 6);
    const compressedSize = u32(buffer, at + 18);
    const nameLength = u16(buffer, at + 26);
    const extraLength = u16(buffer, at + 28);
    if (nameLength < 0 || at + 30 + nameLength > buffer.length) break;
    names.push(buffer.subarray(at + 30, at + 30 + nameLength).toString('utf8'));
    // With a data descriptor the size is not known here, so the walk stops.
    if (flags & 0x08) break;
    at += 30 + nameLength + extraLength + compressedSize;
  }
  return names;
}

/**
 * Decides whether a ZIP is a Word document.
 *
 * DOCX = `[Content_Types].xml` plus a `word/` part. Macro-enabled Word
 * (`word/vbaProject.bin`) and every other OOXML or ZIP shape are refused, each
 * with a reason the uploader can act on.
 */
export function identifyZip(buffer) {
  const names = centralDirectoryNames(buffer) ?? localHeaderNames(buffer);
  if (!names.length) return { isDocx: false, reason: 'the file is a damaged or empty ZIP archive' };

  const has = (predicate) => names.some(predicate);
  const hasContentTypes = has((n) => n === '[Content_Types].xml');
  if (hasContentTypes && has((n) => n.startsWith('word/'))) {
    if (has((n) => n.toLowerCase() === 'word/vbaproject.bin')) {
      return { isDocx: false, reason: 'the file is a macro-enabled Word document' };
    }
    return { isDocx: true };
  }
  if (hasContentTypes && has((n) => n.startsWith('xl/'))) return { isDocx: false, reason: 'the file is an Excel workbook' };
  if (hasContentTypes && has((n) => n.startsWith('ppt/'))) return { isDocx: false, reason: 'the file is a PowerPoint presentation' };
  if (has((n) => n === 'META-INF/MANIFEST.MF')) return { isDocx: false, reason: 'the file is a Java archive' };
  return { isDocx: false, reason: 'the file is a ZIP archive, not a Word document' };
}

/** The content types this table can identify — the allowlist, derived. */
export function identifiableContentTypes() {
  return SIGNATURES.map((s) => s.contentType);
}

/** The extension for a content type, or undefined. Derived from the same table. */
export function extensionFor(contentType) {
  return SIGNATURES.find((s) => s.contentType === contentType)?.extension;
}

export default { identify, identifyZip, identifiableContentTypes, extensionFor, SNIFF_BYTES, DOCX_CONTENT_TYPE };
