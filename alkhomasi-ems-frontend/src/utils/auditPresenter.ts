/**
 * The single presenter for audit trail rows.
 *
 * Before this file, an audit row's outcome had FOUR vocabularies:
 *
 *   1. stored `status`   — 'Success' | 'Failure'
 *   2. stored `severity` — 'info' | 'warning' | 'critical'
 *   3. the API service   — 'SUCCESS' | 'CRITICAL', derived from `severity`
 *                          alone with the stored `status` ignored entirely
 *   4. the page's filter — 'SUCCESS' | 'WARNING' | 'FAILED'
 *
 * The consequences were not cosmetic. A row stored with `status: 'Failure'`
 * displayed as **Success**, because (3) never read the field. A row with
 * `severity: 'critical'` produced 'CRITICAL', which matched none of the three
 * options in (4) and no branch of the status cell, so it rendered as an empty
 * cell. Two of the three filter values could never match anything.
 *
 * The fix is not a bigger mapping table. Outcome and severity are two
 * independent facts — a successful action can be critical (a payroll cycle
 * approved), a failed one can be trivial — so they are two fields and two
 * filters, and neither is derived from the other.
 *
 * Everything that shows an audit row goes through `presentAuditLog`: the table,
 * the filter option lists, and the CSV/Excel/PDF export. The export reads the
 * ROW FIELDS (EnterpriseDataTable.getCellValue follows `accessorKey`, not the
 * `cell` renderer), so the labels have to live in the data rather than in JSX —
 * otherwise the export would quietly answer the same question differently from
 * the screen.
 */

import { formatDate } from '../lib/utils';
import { APP_LOCALE } from '../config/locale';

/*
 * ─────────────────────────────────────────────────────────────────────────
 * MIRRORED FROM src/config/auditVocabulary.js ON THE BACKEND.
 *
 * There are two renderers of an audit row now: this table and the server-side
 * CSV export. The export cannot import TypeScript, so "one presenter" becomes
 * "one definition, two renderers, and a parity guard" — the pattern this
 * codebase already uses for the 29 settings defaults and the permission maps.
 *
 * `verify-audit.mjs` compares every entry below against the backend module. Do
 * not edit one side alone: the alternative to the guard is the four-status-
 * vocabularies defect rebuilt deliberately.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Did the action succeed. Mirrors the stored `status` enum. */
export const AUDIT_OUTCOMES = ['Success', 'Failure'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** How much it matters. Mirrors the stored `severity` enum. */
export const AUDIT_SEVERITIES = ['Info', 'Warning', 'Critical'] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

export interface AuditRow {
  id: string;
  /** Raw ISO timestamp, kept for sorting. */
  timestamp: string;
  /** Display label, and what the export writes. */
  timestampLabel: string;
  actor: string;
  actorRole: string;
  actorEmployeeId: string;
  action: string;
  module: string;
  page: string;
  entityType: string;
  entityId: string;
  ipAddress: string;
  /** 'Chrome on Windows (Desktop)', or '' when no user agent was recorded. */
  device: string;
  outcome: AuditOutcome;
  severity: AuditSeverity;
  /** Machine-readable cause, present only on failures. */
  failureReason: string;
  details: string;
  /**
   * The raw change set, carried through UNMAPPED for the detail drawer.
   *
   * Deliberately not flattened here: the table never shows it, and rendering it
   * into a string at this layer would mean the drawer could not tell a
   * withheld value from a recorded one. `presentChanges` does that, once, where
   * it is displayed.
   */
  changes: unknown;
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Reads the stored `status`. Anything unrecognised is reported as a Failure
 * rather than a Success: an outcome this presenter cannot interpret must not
 * be shown as if the action went through.
 */
export function toOutcome(status: unknown): AuditOutcome {
  return text(status).toLowerCase() === 'success' ? 'Success' : 'Failure';
}

/**
 * Reads the stored `severity`. Unrecognised values fall back to 'Info', which
 * matches the model's own default for the field.
 */
export function toSeverity(severity: unknown): AuditSeverity {
  switch (text(severity).toLowerCase()) {
    case 'critical':
      return 'Critical';
    case 'warning':
      return 'Warning';
    default:
      return 'Info';
  }
}

/** 'Chrome on Windows (Desktop)' from the fields the server derived. */
export function toDeviceLabel(row: {
  browser?: unknown;
  operatingSystem?: unknown;
  deviceType?: unknown;
}): string {
  const browser = text(row.browser);
  const os = text(row.operatingSystem);
  const device = text(row.deviceType);
  if (!browser && !os && !device) return '';
  const head = browser && os ? `${browser} on ${os}` : browser || os;
  return device ? `${head} (${device})`.trim() : head;
}

/** DD/MM/YYYY HH:MM:SS, in the configured date format and a 24-hour clock. */
export function toTimestampLabel(iso: unknown): string {
  const raw = text(iso);
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const time = new Intl.DateTimeFormat(APP_LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatDate(date)} ${time}`;
}

/** Maps one stored audit document to the row every consumer displays. */
export function presentAuditLog(raw: Record<string, unknown>): AuditRow {
  const timestamp = text(raw.createdAt ?? raw.timestamp);
  return {
    id: text(raw.id ?? raw._id),
    timestamp,
    timestampLabel: toTimestampLabel(timestamp),
    // 'System' is the model's default for server-initiated actions and is a
    // real value, not a placeholder for a missing one.
    actor: text(raw.actorName) || 'System',
    actorRole: text(raw.actorRole),
    actorEmployeeId: text(raw.actorEmployeeId),
    action: text(raw.action),
    module: text(raw.module) || 'General',
    page: text(raw.page),
    entityType: text(raw.entityType),
    entityId: text(raw.entityId),
    // Blank, not loopback. Defaulting an unknown origin to '127.0.0.1' made it
    // read as having come from the server itself, in the record that exists to
    // answer where an action came from.
    ipAddress: text(raw.ipAddress),
    device: toDeviceLabel(raw as Record<string, unknown>),
    outcome: toOutcome(raw.status),
    severity: toSeverity(raw.severity),
    failureReason: text(raw.failureReason),
    details: text(raw.description),
    changes: raw.changes ?? null,
  };
}

/**
 * How each withheld reason reads. Mirrors WITHHELD_LABELS on the backend.
 *
 * The two must NOT render identically. "Not stored because it is an image" is a
 * size decision and "not stored because of who reads this collection" is a
 * privacy one; a reader who cannot tell them apart assumes the stricter meaning
 * everywhere and then asks why an avatar is treated as sensitive data.
 */
export const WITHHELD_LABELS: Record<string, string> = {
  sensitive: 'changed — value not recorded (sensitive)',
  binary: 'changed — value not recorded (image data)',
};

export const WITHHELD_FALLBACK = 'changed — value not recorded';

/** A short reason phrase for the drawer's badge. */
export const WITHHELD_BADGES: Record<string, string> = {
  sensitive: 'Sensitive',
  binary: 'Image data',
};

export interface ChangeLine {
  field: string;
  /** 'diff' when a before and after were recorded, 'withheld' when only the fact. */
  kind: 'diff' | 'withheld' | 'unknown';
  from: string;
  to: string;
  /** Populated for 'withheld': why the value is absent. */
  reason: string;
  badge: string;
  summary: string;
}

/** Compact, readable, and never a bare `[object Object]`. */
export function formatChangeValue(value: unknown): string {
  if (value === null || value === undefined) return '(empty)';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '(none)';
  if (typeof value === 'object') return JSON.stringify(value);
  if (value === '') return '(empty)';
  return String(value);
}

/**
 * Renders a row's `changes` field for the detail drawer.
 *
 * Exactly two shapes exist, settled in the backend's `auditRedaction.WITHHELD`:
 *
 *   { from, to }                          a recorded change
 *   { changed: true, withheld: '<why>' }  the fact alone
 *
 * A third shape is rendered as `unknown` rather than coerced. A change viewer
 * that quietly prints `[object Object]` is how a fourth shape survives
 * unnoticed — which is precisely how this field came to have four in the first
 * place.
 */
export function presentChanges(changes: unknown): ChangeLine[] {
  if (!changes || typeof changes !== 'object') return [];

  return Object.entries(changes as Record<string, unknown>).map(([field, raw]) => {
    const entry = (raw ?? {}) as Record<string, unknown>;

    if (entry.changed === true) {
      const reason = String(entry.withheld ?? '');
      return {
        field,
        kind: 'withheld' as const,
        from: '',
        to: '',
        reason,
        badge: WITHHELD_BADGES[reason] ?? 'Withheld',
        summary: WITHHELD_LABELS[reason] ?? WITHHELD_FALLBACK,
      };
    }

    if ('from' in entry || 'to' in entry) {
      const from = formatChangeValue(entry.from);
      const to = formatChangeValue(entry.to);
      return { field, kind: 'diff' as const, from, to, reason: '', badge: '', summary: `${from} → ${to}` };
    }

    return {
      field,
      kind: 'unknown' as const,
      from: '',
      to: '',
      reason: '',
      badge: 'Unrecognised',
      summary: 'This change was recorded in a shape this build does not understand.',
    };
  });
}

/** Filter options for the outcome column, from the one vocabulary. */
export const OUTCOME_FILTER_OPTIONS = AUDIT_OUTCOMES.map((value) => ({ label: value, value }));

/** Filter options for the severity column, from the one vocabulary. */
export const SEVERITY_FILTER_OPTIONS = AUDIT_SEVERITIES.map((value) => ({ label: value, value }));
