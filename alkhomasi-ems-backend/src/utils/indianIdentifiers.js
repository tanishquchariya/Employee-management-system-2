/**
 * Validation for Indian statutory identifiers and contact details.
 *
 * Single-tenant and India-only by decision. Each pattern is the documented
 * format for the identifier, so a typo is caught at entry rather than at
 * EPFO/ESIC filing time, when it is someone's job to chase down.
 */

/** Permanent Account Number: five letters, four digits, one letter. */
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** Universal Account Number (EPFO): exactly 12 digits. */
export const UAN_PATTERN = /^[0-9]{12}$/;

/** ESIC insurance number: exactly 17 digits. */
export const ESIC_PATTERN = /^[0-9]{17}$/;

/** IFSC: four letters, a zero, then six alphanumerics. */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Indian PIN code: six digits, first digit 1–9. */
export const PIN_CODE_PATTERN = /^[1-9][0-9]{5}$/;

/**
 * Indian mobile number: ten digits beginning 6–9.
 *
 * Accepted with or without a +91 / 0 prefix, because people type it both ways;
 * `normaliseIndianPhone` below produces the stored form.
 */
export const INDIAN_MOBILE_PATTERN = /^(?:\+?91[-\s]?|0)?[6-9][0-9]{9}$/;

/*
 * Employer-level statutory registrations.
 *
 * These identify the ESTABLISHMENT, not an employee, and are held once in
 * organisation settings. They are blank by default: they are real registration
 * numbers and inventing a plausible-looking one would be worse than an empty
 * field, because it would be copied onto filings.
 */

/** TAN (tax deduction account number): four letters, five digits, one letter. */
export const TAN_PATTERN = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

/** GSTIN: two-digit state code, the holder's 10-character PAN, entity digit, 'Z', checksum. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

/*
 * EPFO establishment code.
 *
 * Deliberately permissive: the format varies by regional office and is written
 * both grouped ("MP/GWL/0012345") and unbroken ("MPGWL0012345000"). A stricter
 * pattern would reject legitimate codes, so this checks shape and length only.
 */
export const PF_ESTABLISHMENT_PATTERN = /^[A-Z0-9/-]{7,25}$/;

/** ESIC employer (establishment) code: 17 digits. */
export const ESIC_ESTABLISHMENT_PATTERN = /^[0-9]{17}$/;

/** Aadhaar: twelve digits, first digit 2–9. Used for CHECKING ONLY — see below. */
const AADHAAR_FULL_PATTERN = /^[2-9][0-9]{11}$/;

/** Aadhaar as stored: the last four digits only. */
export const AADHAAR_LAST4_PATTERN = /^[0-9]{4}$/;

/**
 * Extracts the storable part of an Aadhaar number.
 *
 * ONLY THE LAST FOUR DIGITS ARE EVER STORED.
 *
 * The brief called for Aadhaar to be held masked. Storing the full number and
 * masking it on display would leave it in the database, in backups, in logs and
 * in any response that forgets to strip it — masking at the edge protects
 * nothing. Keeping four digits satisfies every use this system has: confirming
 * with an employee which number is on file, and matching against a payroll or
 * EPFO record.
 *
 * The UIDAI framework treats the full number as sensitive and restricts storage
 * to entities with a specific purpose and safeguards. If a full Aadhaar is ever
 * genuinely needed — EPFO seeding, for instance — that is a deliberate decision
 * requiring encryption at rest, access control and a retention policy, not a
 * widened column.
 *
 * Returns `{ ok, last4, error }`. A full number is accepted as INPUT so the
 * employee can type what is on their card; only the last four survive.
 */
export function toAadhaarLast4(input) {
  const digits = String(input ?? '').replace(/[\s-]/g, '');
  if (!digits) return { ok: true, last4: '' };

  if (AADHAAR_FULL_PATTERN.test(digits)) {
    return { ok: true, last4: digits.slice(-4) };
  }
  if (AADHAAR_LAST4_PATTERN.test(digits)) {
    return { ok: true, last4: digits };
  }
  return {
    ok: false,
    last4: '',
    error: 'Enter the 12-digit Aadhaar number, or just its last 4 digits. Only the last 4 are stored.',
  };
}

/** Normalises an Indian mobile number to ten digits, dropping any prefix. */
export function normaliseIndianPhone(input) {
  const digits = String(input ?? '').replace(/[^\d]/g, '');
  if (!digits) return '';
  // '0' + country code + number, e.g. 091 98765 43210.
  if (digits.length === 13 && digits.startsWith('091')) return digits.slice(3);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

/** The stored form: exactly ten digits beginning 6-9. */
export const NORMALISED_INDIAN_MOBILE_PATTERN = /^[6-9][0-9]{9}$/;

/**
 * True when `input` is an Indian mobile number in ANY written form.
 *
 * Normalise first, then validate — not the other way round.
 *
 * `INDIAN_MOBILE_PATTERN` is applied to raw input in several places and
 * permits at most one separator, immediately after the country code. So it
 * accepts "+91 9876543210" but REJECTS "98765 43210" and "+91 98765 43210" —
 * the two ways an Indian person is most likely to write their own number. Six
 * of ten realistic formats failed. A validator that rejects correct input is a
 * defect, not strictness: the user retypes, gets rejected again, and concludes
 * the form is broken.
 *
 * Punctuation carries no meaning in a phone number, so it is stripped before
 * the digits are judged.
 */
export function isIndianMobile(input) {
  return NORMALISED_INDIAN_MOBILE_PATTERN.test(normaliseIndianPhone(input));
}

/** Formats a stored ten-digit mobile for display. */
export function formatIndianPhone(stored) {
  const digits = normaliseIndianPhone(stored);
  return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : (stored ?? '');
}

export default {
  NORMALISED_INDIAN_MOBILE_PATTERN,
  isIndianMobile,
  PAN_PATTERN, UAN_PATTERN, ESIC_PATTERN, IFSC_PATTERN,
  PIN_CODE_PATTERN, INDIAN_MOBILE_PATTERN, AADHAAR_LAST4_PATTERN,
  TAN_PATTERN, GSTIN_PATTERN, PF_ESTABLISHMENT_PATTERN, ESIC_ESTABLISHMENT_PATTERN,
  toAadhaarLast4, normaliseIndianPhone, formatIndianPhone,
};
