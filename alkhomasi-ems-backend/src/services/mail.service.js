/**
 * Outbound email over SMTP (nodemailer).
 *
 * Never a silent no-op: when mail is not configured, `sendMail` throws
 * `MailNotConfiguredError` (503, MAIL_NOT_CONFIGURED) and callers surface it.
 *
 * The message is built here as raw MIME (multipart/mixed, base64 parts,
 * RFC 2047 subject, header-injection safe) and handed to nodemailer as-is with
 * an explicit envelope, so what is tested is exactly what is sent.
 *
 * Tests inject a transport with `setMailTransport`; it receives the same
 * message (including the raw MIME) that would be handed to SMTP.
 */
import crypto from 'crypto';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../config/logger.js';

export const MAIL_NOT_CONFIGURED = 'MAIL_NOT_CONFIGURED';
export const MAIL_DELIVERY_FAILED = 'MAIL_DELIVERY_FAILED';

export class MailNotConfiguredError extends ApiError {
  constructor(message = 'Email cannot be sent: the mail service is not configured (MAIL_FROM and SMTP_HOST).') {
    super(503, message, { code: MAIL_NOT_CONFIGURED });
    this.name = 'MailNotConfiguredError';
  }
}

export class MailDeliveryError extends ApiError {
  constructor(message, cause) {
    super(502, message, { code: MAIL_DELIVERY_FAILED });
    this.name = 'MailDeliveryError';
    this.cause = cause;
  }
}

/** What is missing, for /health and the scheduler status. */
export function mailStatus() {
  const reasons = [];
  if (!env.mail.from) reasons.push('MAIL_FROM (the sender address your SMTP provider allows) is not set.');
  if (!env.mail.host) reasons.push('SMTP_HOST is not set.');
  return { configured: reasons.length === 0, reasons };
}

export function isMailConfigured() {
  return env.mail.isConfigured;
}

/* ── MIME ─────────────────────────────────────────────────────────────── */

const EMAIL = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

export function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL.test(value);
}

/** Header values must never carry a line break (header injection). */
function headerSafe(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

const isAscii = (s) => /^[\x20-\x7e]*$/.test(s);

/**
 * RFC 2047 encoded-words (UTF-8, base64) for a non-ASCII header value, split
 * so no word exceeds 75 characters and no character is split across words.
 */
export function encodeHeaderWord(value) {
  const text = headerSafe(value);
  if (isAscii(text)) return text;
  const words = [];
  let chunk = '';
  for (const ch of text) {
    // 45 bytes of UTF-8 -> 60 base64 chars, plus 12 of framing = 72.
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/** Base64 wrapped at 76 characters, CRLF line endings. */
export function base64Lines(data) {
  const b64 = Buffer.from(data).toString('base64');
  return b64.replace(/.{1,76}/g, (line) => `${line}\r\n`).replace(/\r\n$/, '');
}

/** A filename for Content-Disposition: ASCII fallback plus RFC 2231 form. */
function filenameParams(name) {
  const clean = headerSafe(name).replace(/["\\/]/g, '_') || 'attachment';
  if (isAscii(clean)) return `filename="${clean}"`;
  const fallback = clean.replace(/[^\x20-\x7e]/g, '_');
  return `filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

function rfc2822Date(date) {
  return date.toUTCString().replace('GMT', '+0000');
}

/**
 * Builds a complete MIME message (string, CRLF line endings).
 *
 * multipart/mixed containing multipart/alternative (text, html) and one part
 * per attachment; a plain multipart/alternative when there are none.
 */
export function buildMimeMessage({
  from, to, cc = [], replyTo = '', subject, text = '', html = '', attachments = [], date = new Date(),
}) {
  const recipients = (Array.isArray(to) ? to : [to]).map(headerSafe);
  const copies = (Array.isArray(cc) ? cc : [cc]).map(headerSafe).filter(Boolean);
  const boundary = (tag) => `=_${tag}_${crypto.randomBytes(12).toString('hex')}`;
  const alt = boundary('alt');
  const lines = [
    `From: ${headerSafe(from)}`,
    `To: ${recipients.join(', ')}`,
    ...(copies.length ? [`Cc: ${copies.join(', ')}`] : []),
    ...(replyTo ? [`Reply-To: ${headerSafe(replyTo)}`] : []),
    `Subject: ${encodeHeaderWord(subject)}`,
    `Date: ${rfc2822Date(date)}`,
    'MIME-Version: 1.0',
  ];

  const bodyParts = [];
  if (text) bodyParts.push(['text/plain; charset=UTF-8', text]);
  if (html) bodyParts.push(['text/html; charset=UTF-8', html]);
  if (!bodyParts.length) bodyParts.push(['text/plain; charset=UTF-8', '']);

  const alternative = [
    ...bodyParts.flatMap(([type, content]) => [
      `--${alt}`,
      `Content-Type: ${type}`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(content.replace(/\r?\n/g, '\r\n')),
    ]),
    `--${alt}--`,
  ];

  if (!attachments.length) {
    lines.push(`Content-Type: multipart/alternative; boundary="${alt}"`, '', ...alternative, '');
    return lines.join('\r\n');
  }

  const mixed = boundary('mixed');
  lines.push(`Content-Type: multipart/mixed; boundary="${mixed}"`, '');
  lines.push(`--${mixed}`, `Content-Type: multipart/alternative; boundary="${alt}"`, '', ...alternative, '');
  for (const attachment of attachments) {
    const type = headerSafe(attachment.contentType || 'application/octet-stream');
    const params = filenameParams(attachment.filename);
    lines.push(
      `--${mixed}`,
      `Content-Type: ${type}; name="${params.match(/filename="([^"]*)"/)[1]}"`,
      `Content-Disposition: attachment; ${params}`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(attachment.content),
    );
  }
  lines.push(`--${mixed}--`, '');
  return lines.join('\r\n');
}

/* ── Transport ────────────────────────────────────────────────────────── */

let injectedTransport = null;
let smtpTransport = null;

/** Test seam: `{ send(message) }`, or null to restore SMTP. */
export function setMailTransport(transport) {
  injectedTransport = transport;
}

/** The address part of `Name <addr>` (the envelope sender needs the bare address). */
function bareAddress(value) {
  const match = /<([^>]+)>\s*$/.exec(String(value ?? ''));
  return (match ? match[1] : String(value ?? '')).trim();
}

/** nodemailer SMTP options from the environment (exported for the suites). */
export function smtpOptions(mail = env.mail) {
  return {
    host: mail.host,
    port: mail.port,
    secure: mail.secure,
    // Port 587 must upgrade to TLS; never send credentials or payslips in clear text.
    requireTLS: !mail.secure,
    ...(mail.user ? { auth: { user: mail.user, pass: mail.pass } } : {}),
    // Nothing in a message may pull in local files or URLs.
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  };
}

/** The raw message plus an explicit envelope: Cc recipients must be in it. */
export function toSmtpMessage(message) {
  return { envelope: { from: bareAddress(message.from), to: [...message.to, ...message.cc] }, raw: message.raw };
}

/** Accepted for only some recipients is a failure the caller must see. */
export function assertAllAccepted(info) {
  if (info?.rejected?.length) throw new MailDeliveryError(`The mail server refused: ${info.rejected.join(', ')}.`);
  return { messageId: info?.messageId ?? null };
}

async function smtp() {
  if (smtpTransport) return smtpTransport;
  const { default: nodemailer } = await import('nodemailer');
  const transporter = nodemailer.createTransport(smtpOptions());
  smtpTransport = {
    send: async (message) => assertAllAccepted(await transporter.sendMail(toSmtpMessage(message))),
    verify: () => transporter.verify(),
  };
  return smtpTransport;
}

/** Connects and authenticates without sending (`npm run mail:verify`). */
export async function verifyMailTransport() {
  if (!isMailConfigured()) throw new MailNotConfiguredError();
  const transport = injectedTransport ?? (await smtp());
  if (transport.verify) await transport.verify();
  return true;
}

/**
 * Sends one email. Resolves `{ messageId }` once the SMTP server (or the
 * injected transport) has accepted it; throws otherwise.
 */
export async function sendMail({ to, cc = [], replyTo = '', subject, text = '', html = '', attachments = [] }) {
  if (!isMailConfigured()) throw new MailNotConfiguredError();

  const clean = (list) => (Array.isArray(list) ? list : [list]).map((r) => String(r ?? '').trim()).filter(Boolean);
  const recipients = clean(to);
  const copies = clean(cc);
  if (!recipients.length) throw ApiError.badRequest('An email needs at least one recipient.');
  const invalid = [...recipients, ...copies, ...clean(replyTo)].filter((r) => !isValidEmail(r));
  if (invalid.length) throw ApiError.badRequest(`Not valid email address(es): ${invalid.join(', ')}.`);
  if (!headerSafe(subject)) throw ApiError.badRequest('An email needs a subject.');

  const message = {
    from: env.mail.from,
    to: recipients,
    cc: copies,
    replyTo: headerSafe(replyTo) || env.mail.replyTo,
    subject: headerSafe(subject),
    text,
    html,
    attachments: attachments.map((a) => ({
      filename: a.filename,
      contentType: a.contentType,
      content: Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content ?? ''),
    })),
  };
  message.raw = buildMimeMessage(message);

  const transport = injectedTransport ?? (await smtp());
  try {
    const result = await transport.send(message);
    logger.info('Email sent', { to: recipients.length, cc: copies.length, subject: message.subject, messageId: result?.messageId ?? null });
    return { messageId: result?.messageId ?? null };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new MailDeliveryError(`Email could not be sent: ${err.message}`, err);
  }
}

export default {
  sendMail, buildMimeMessage, encodeHeaderWord, mailStatus, isMailConfigured, isValidEmail,
  setMailTransport, verifyMailTransport, smtpOptions, toSmtpMessage, assertAllAccepted, MailNotConfiguredError, MailDeliveryError,
};
