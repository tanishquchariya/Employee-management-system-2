/**
 * The stored→display vocabulary for audit rows, owned by the backend.
 *
 * There are now TWO renderers of an audit row: the table in the browser and
 * the server-side CSV export. Phase 1's rule was "route the export through the
 * same presenter as the UI", which the client-side export satisfied by reading
 * row fields. A server-side export cannot import a TypeScript presenter, so
 * the rule has to be met differently: **one definition, two renderers, and a
 * parity guard.**
 *
 * That is the pattern this codebase already uses for the same problem —
 * `tests/verify-settings-parity.mjs` compares 29 backend defaults against the
 * frontend fallbacks, and the permission maps are compared the same way. The
 * alternative, letting each side spell the labels itself, is the four-status-
 * vocabularies defect rebuilt on purpose.
 *
 * The backend owns it because the backend owns the stored values.
 * `tests/verify-audit.mjs` asserts `utils/auditPresenter.ts` agrees with every entry.
 */

/** Stored `status` → the label both renderers show. */
export const OUTCOME_LABELS = Object.freeze({
  Success: 'Success',
  Failure: 'Failure',
});

/**
 * Anything unrecognised presents as a Failure.
 *
 * An outcome the presenter cannot interpret must not be shown as if the action
 * went through — the same reasoning as the frontend's `toOutcome`.
 */
export const OUTCOME_FALLBACK = 'Failure';

/** Stored `severity` → label. */
export const SEVERITY_LABELS = Object.freeze({
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
});

/** An unrecognised severity presents as Info, matching the model's default. */
export const SEVERITY_FALLBACK = 'Info';

/**
 * How each withheld reason reads to a human.
 *
 * The two are DIFFERENT FACTS and must not render identically. "Not stored
 * because it is an image" is a size decision; "not stored because of who reads
 * this collection" is a privacy one. A reader who cannot tell them apart will
 * assume the stricter meaning everywhere, and then ask why an avatar is
 * treated as sensitive data.
 */
export const WITHHELD_LABELS = Object.freeze({
  sensitive: 'changed — value not recorded (sensitive)',
  binary: 'changed — value not recorded (image data)',
});

/** Used when a row carries a `withheld` reason this build does not know. */
export const WITHHELD_FALLBACK = 'changed — value not recorded';

export function outcomeLabel(stored) {
  return OUTCOME_LABELS[String(stored)] ?? OUTCOME_FALLBACK;
}

export function severityLabel(stored) {
  return SEVERITY_LABELS[String(stored).toLowerCase()] ?? SEVERITY_FALLBACK;
}

export function withheldLabel(reason) {
  return WITHHELD_LABELS[String(reason)] ?? WITHHELD_FALLBACK;
}

/**
 * Renders one `changes` entry as a single readable line.
 *
 * Exactly two shapes reach here, settled in `utils/auditRedaction.WITHHELD`:
 *
 *   { from, to }                          a recorded change
 *   { changed: true, withheld: '<why>' }  the fact alone
 *
 * Anything else is a third shape that should not exist, and is rendered as
 * such rather than silently coerced — a change viewer that quietly prints
 * `[object Object]` is how a fourth shape survives unnoticed.
 */
export function changeLine(field, entry) {
  if (entry && typeof entry === 'object' && entry.changed === true) {
    return `${field}: ${withheldLabel(entry.withheld)}`;
  }
  if (entry && typeof entry === 'object' && ('from' in entry || 'to' in entry)) {
    return `${field}: ${formatValue(entry.from)} → ${formatValue(entry.to)}`;
  }
  return `${field}: (unrecognised change shape)`;
}

/** Compact, readable, and never a bare `[object Object]`. */
export function formatValue(value) {
  if (value === null || value === undefined) return '(empty)';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '(none)';
  if (typeof value === 'object') return JSON.stringify(value);
  if (value === '') return '(empty)';
  return String(value);
}

export default {
  OUTCOME_LABELS, OUTCOME_FALLBACK,
  SEVERITY_LABELS, SEVERITY_FALLBACK,
  WITHHELD_LABELS, WITHHELD_FALLBACK,
  outcomeLabel, severityLabel, withheldLabel, changeLine, formatValue,
};
