/**
 * The public credential verification route.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE ONLY UNAUTHENTICATED, DATABASE-READING ENDPOINT IN THE APPLICATION.
 *
 * `/config` is the only other route outside `authenticate`, and it serves a
 * settings singleton. This one takes an identifier from a stranger and looks it
 * up. Everything below follows from that.
 *
 * WHAT IT READS. The `CertificateLog` collection and nothing else. There is no
 * join to Trainee or Employee — the four values it may publish (name,
 * programme, duration, organisation) were frozen onto `publicRecord` at issue
 * time. A route that never loads the subject's record cannot leak a phone
 * number from it, this year or after somebody adds a field in three years.
 *
 * WHAT IT ACCEPTS. `verificationToken` only, never `certificateNumber`. The
 * number is `CERT-2026-00042` — sequential by design, because people quote it
 * in letters — so accepting it here would hand over the whole issued register
 * to anyone holding one certificate. The token is 16 random bytes.
 *
 * WHAT IT DOES NOT DO. It does not list. There is no route that returns more
 * than one record, no search, no prefix match, no count — so there is nothing
 * to page through and nothing that confirms a partial token.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { CertificateLog } from '../../models/certificate.model.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { validate } from '../../middleware/validate.middleware.js';
import { todayKey } from '../../utils/dates.js';
import { rateLimitStore } from '../../services/redis.service.js';

/**
 * The exact shape `newVerificationToken()` produces: 16 bytes, base64url, 22
 * characters, no padding.
 *
 * Validated as a route parameter so a malformed probe is refused before it
 * reaches the database. That is not only load-shedding: an unauthenticated
 * caller should not be able to choose what string this application runs a query
 * with, and `mongoSanitize` upstream is a strip, not a shape check.
 */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

const verifySchema = {
  params: z.object({
    token: z.string().regex(TOKEN_PATTERN, 'That is not a valid verification code.'),
  }),
};

/**
 * Its own limiter, tighter than the global one.
 *
 * The global limiter protects the API from a flood. This one protects a
 * 128-bit token space from being searched — which is not a real threat at 128
 * bits, and is exactly the assumption worth not resting a public credential
 * system on. 30 attempts per 15 minutes per address is far above what a person
 * scanning a QR code needs and far below what a search needs.
 *
 * `skipSuccessfulRequests` is deliberately NOT set: a legitimate caller has one
 * token and looks it up once, so counting successes costs nothing, and not
 * counting them would let a caller with a valid token pin the window open.
 */
export const verifyRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  // Shared across instances when Redis is configured.
  store: rateLimitStore('verify'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many verification attempts from this address. Please wait a few minutes and try again.',
  },
});

/**
 * Effective status, with expiry derived.
 *
 * Duplicated deliberately from the certificate module rather than imported: it
 * is three lines, and importing it would pull that whole module — with its
 * Employee and Trainee models, its storage service and its audit service — into
 * the one route that must load as little as possible.
 */
function derivedStatus(doc) {
  if (doc.status !== 'Valid') return doc.status;
  if (!doc.validUntil) return 'Valid';
  return doc.validUntil < todayKey() ? 'Expired' : 'Valid';
}

export const verifyHandler = asyncHandler(async (req, res) => {
  /*
   * A projection, not a `lean()` of the whole document. `renderedBody` is the
   * full text of the certificate and has no business on a public page;
   * `subjectId`, `employee` and `template` are internal identifiers; a spread of
   * the document would publish all of them. Naming the fields means a field
   * added to the model later is not published by default.
   */
  const doc = await CertificateLog.findOne({ verificationToken: req.params.token })
    .select('certificateNumber type issuedDate status validUntil publicRecord revokedReason')
    .lean();

  if (!doc) {
    /*
     * 404 with a fixed message. It says the code is not recognised and nothing
     * else — not how many characters matched, not whether one ever existed.
     *
     * A revoked certificate is NOT hidden behind this. Reporting revocation is
     * the entire purpose of the page: someone holding a revoked document must
     * be told it is revoked, not told the code does not exist.
     */
    return res.status(404).json({
      success: false,
      message: 'No certificate matches that verification code.',
    });
  }

  const status = derivedStatus(doc);

  return sendSuccess(res, {
    message: 'Certificate found.',
    data: {
      certificateId: doc.certificateNumber,
      type: doc.type,
      issueDate: doc.issuedDate,
      status,
      name: doc.publicRecord?.name ?? '',
      programme: doc.publicRecord?.programme ?? '',
      duration: doc.publicRecord?.duration ?? '',
      organisation: doc.publicRecord?.organisation ?? '',
      /*
       * The reason a document was revoked, and only when it was. An
       * organisation that revokes a credential is asserting something about it,
       * and a verification page that says "Revoked" without saying why leaves
       * the holder unable to answer for it. Empty for every other status.
       */
      revokedReason: status === 'Revoked' ? doc.revokedReason : '',
      /*
       * `validUntil` is published only where it means something. On a
       * non-expiring document the field is empty and the page omits the row
       * rather than rendering "Valid until: ".
       */
      validUntil: doc.validUntil || '',
      verifiedAt: new Date().toISOString(),
    },
  });
});

const router = Router();

/*
 * ONE route. No index, no list, no search, no `GET /verify`. Adding any of
 * those turns an unguessable identifier into a directory.
 */
router.get('/:token', verifyRateLimiter, validate(verifySchema), verifyHandler);

export default router;
