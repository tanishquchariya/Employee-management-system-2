import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

const templateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 150 },
    type: {
      type: String,
      /*
       * 'Internship Offer' is new, and it is a different kind of document from
       * 'Internship': the offer precedes the placement and lapses if it is not
       * accepted, the completion certificate records something that happened
       * and never expires. Sharing one type would make `validUntil` meaningless
       * on half the rows.
       */
      enum: ['Experience', 'Relieving', 'Internship', 'Internship Offer', 'Appreciation', 'Training', 'Salary', 'Employment'],
      default: 'Experience',
      index: true,
    },
    description: { type: String, default: '' },
    body: { type: String, required: true },
    variables: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    createdByName: { type: String, default: '' },
  },
  { timestamps: true }
);
templateSchema.plugin(toJSONPlugin);
export const CertificateTemplate = mongoose.model('CertificateTemplate', templateSchema);

/** Who a certificate is about. Employees and trainees both receive them. */
export const CERTIFICATE_SUBJECT_TYPES = ['Employee', 'Trainee'];

/**
 * Stored statuses.
 *
 * `Expired` is deliberately NOT here. It is derived from `validUntil` at read
 * time, because a stored expiry flag goes stale the moment the date passes and
 * nothing writes to the record — you then need a scheduled job whose only
 * purpose is to keep a derivable field honest. Completion certificates have no
 * `validUntil` and never expire; offer letters do.
 *
 * `Issued` was the old default and is gone: it described an event, not a
 * validity state, so nothing could express "issued but not valid".
 */
export const CERTIFICATE_STATUSES = ['Valid', 'Invalid', 'Revoked'];

const certificateLogSchema = new mongoose.Schema(
  {
    /*
     * Human-readable reference, e.g. CERT-2026-00001. Shown to people and
     * quoted in correspondence.
     *
     * NOT the verification identifier. It is sequential, so anyone holding one
     * can enumerate the rest; `verificationToken` below is what the public
     * verification route looks up.
     */
    certificateNumber: { type: String, required: true, unique: true },

    /*
     * The public verification identifier. Random, unguessable, and the ONLY
     * key the unauthenticated verification route accepts.
     *
     * Separating it from `certificateNumber` is what makes the public page safe
     * to expose: the readable number can stay sequential for humans, while the
     * thing printed into the QR code cannot be walked. There is no endpoint
     * that lists tokens.
     */
    verificationToken: {
      type: String,
      required: true,
      unique: true,
      index: true,
      minlength: 22,
    },
    template: { type: mongoose.Schema.Types.ObjectId, ref: 'CertificateTemplate', default: null },
    templateName: { type: String, default: '' },
    /*
     * The subject, as a polymorphic reference.
     *
     * `employee` was `required: true`, which is why trainees could not be
     * issued a certificate at all even though 'Internship' has always been one
     * of the template types. It is kept — populated for employee certificates
     * and read by existing queries — but is no longer required; migration 007
     * backfills `subjectType`/`subjectId` for every existing row.
     */
    subjectType: { type: String, enum: CERTIFICATE_SUBJECT_TYPES, required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    /** Frozen at issue time, so a later rename does not alter an issued document. */
    subjectName: { type: String, default: '' },

    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null, index: true },
    type: { type: String, default: 'Experience' },
    issuedDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
    issuedByName: { type: String, default: '' },
    // Rendered document body, frozen at issue time so later template edits do
    // not retroactively alter certificates already handed to employees.
    renderedBody: { type: String, default: '' },
    status: { type: String, enum: CERTIFICATE_STATUSES, default: 'Valid', index: true },
    revokedReason: { type: String, default: '' },

    /*
     * Validity end date, for documents that have one — an internship offer
     * letter lapses if not accepted. Empty means the document does not expire,
     * which is the case for a completion certificate: it records something that
     * happened, and that does not stop being true.
     */
    validUntil: { type: String, default: '' },

    /**
     * EVERYTHING the public verification page is allowed to say, frozen at
     * issue time.
     *
     * ─────────────────────────────────────────────────────────────────────
     * WHY THIS IS FROZEN AND NOT JOINED.
     *
     * The obvious implementation of the verification route is to look up the
     * certificate, then join the Trainee or Employee record for the name,
     * programme and dates. Two things go wrong with that, and the second is
     * the serious one.
     *
     * First, it makes the credential mutable: editing a trainee's track a year
     * later silently rewrites what every previously issued offer letter
     * verifies as. `renderedBody` is frozen for exactly this reason.
     *
     * Second, it puts an unauthenticated route one line of code away from
     * every field on the subject's record. A future presenter spreading the
     * joined document, or one added field, publishes a phone number or an
     * Aadhaar fragment to the open internet. With the payload frozen here, the
     * public route reads this collection and **nothing else** — it cannot leak
     * what it never loads.
     *
     * Bounded on purpose to the four things the brief permits: name,
     * programme, duration, organisation. Everything else about the person
     * stays behind authentication.
     * ─────────────────────────────────────────────────────────────────────
     */
    publicRecord: {
      _id: false,
      type: {
        name: { type: String, default: '' },
        programme: { type: String, default: '' },
        duration: { type: String, default: '' },
        organisation: { type: String, default: '' },
      },
      default: () => ({ name: '', programme: '', duration: '', organisation: '' }),
    },

    /*
     * Object-storage key for a SIGNED COUNTERPART of this document — the PDF
     * that came back with a signature on it.
     *
     * Declared here before anything writes it, per the standing rule: mongoose
     * `strict: true` silently drops an undeclared path, and a certificate whose
     * signed copy vanished on save would be indistinguishable from one that was
     * never signed.
     *
     * It is NOT the certificate. `renderedBody`, frozen at issue time, is what
     * the verification page serves and what this record attests to. An uploaded
     * PDF is a copy someone printed and signed: it can be edited, it carries no
     * authority of its own, and nothing downstream may treat it as the record.
     * That is the whole reason the QR points at the verification page rather
     * than at a file.
     */
    documentKey: { type: String, default: '' },

    downloadUrl: { type: String, default: '' },
  },
  { timestamps: true }
);
/**
 * Effective status, with expiry derived rather than stored.
 *
 * Revoked and Invalid are terminal and win over a date: a revoked document does
 * not become merely "expired" once its validity period ends.
 */
certificateLogSchema.methods.effectiveStatus = function effectiveStatus(today = new Date()) {
  if (this.status !== 'Valid') return this.status;
  if (!this.validUntil) return 'Valid';
  const asOf = today.toISOString().split('T')[0];
  return this.validUntil < asOf ? 'Expired' : 'Valid';
};

certificateLogSchema.plugin(toJSONPlugin);
export const CertificateLog = mongoose.model('CertificateLog', certificateLogSchema);

export default { CertificateTemplate, CertificateLog, CERTIFICATE_STATUSES, CERTIFICATE_SUBJECT_TYPES };
