/**
 * The literals the service layer used to invent when a payload was incomplete.
 *
 * Shared by `tests/verify-fabricated.mjs` and the demo-seed invariants, which can
 * assert against the SAME list rather than a copy. Two lists would drift, and a
 * literal added to one and not the other is a fabrication nobody checks for —
 * the `ROLE_WRITE_OPS` mistake in another costume.
 *
 * Note that the two consumers scope it differently, on purpose:
 *
 *   - `tests/verify-fabricated.mjs` scans records created during its own run, because
 *     its claim is that a WRITE PATH given an incomplete payload does not
 *     invent.
 *   - `seed/demoChecks.js` scans the demo rows, because its claim is that the
 *     data about to become production contains no placeholders — and it exempts
 *     "Sophia Chen", who is a seeded Department Manager and genuinely is the
 *     approver on those records.
 */
export const FORBIDDEN_LITERALS = Object.freeze([
  'Sophia Chen', 'VP of Engineering', 'emp-001', 'dept-001', 'EMP-000', 'EMP-001',
  'Emergency Contact', 'Contact Person', 'Project Crunch', 'Biometric scanner failure',
  'Quarterly performance reward', 'Strong contributor.', 'Headquarters (Main Entrance)',
  'Company HQ', 'System Notification', 'Untitled Certificate', 'Mid-Year Review 2026',
  'images.unsplash.com', '127.0.0.1', 'Imported', 'August 2026',
]);
export default FORBIDDEN_LITERALS;
