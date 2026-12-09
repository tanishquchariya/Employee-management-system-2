import { parseUserAgent } from '../../utils/userAgent.js';
import { outcomeLabel, severityLabel, changeLine } from '../../config/auditVocabulary.js';

/**
 * CSV rendering for the server-side audit export.
 *
 * Its own module, importing nothing but the vocabulary and the user-agent
 * parser, for the same reason `auditRedaction.js` and `auditImmutability.js`
 * are: the guard suite can then execute the REAL renderer without express,
 * mongoose or a database. A CSV writer that can only be checked by reading it
 * is one whose quoting nobody has actually tested.
 */

/** A short human description of the filter an export ran under. */
export function describeFilter(query = {}) {
  const parts = [];
  if (query.search) parts.push('a text search');
  if (query.module) parts.push(`module "${query.module}"`);
  if (query.action) parts.push(`action "${query.action}"`);
  if (query.severity) parts.push(`severity "${query.severity}"`);
  if (query.status) parts.push(`status "${query.status}"`);
  if (query.actorId) parts.push('a single actor');
  if (query.from || query.to) parts.push(`dates ${query.from || 'any'} to ${query.to || 'any'}`);
  return parts.length ? ` filtered by ${parts.join(', ')}` : ' with no filter';
}

/**
 * RFC 4180 quoting, plus the formula-injection guard.
 *
 * A cell beginning `=`, `+`, `-`, `@`, tab or CR is executed as a formula when
 * the file is opened in a spreadsheet. That matters more here than on most
 * exports: an audit row's description can contain text a caller typed, and the
 * failed-sign-in rows record an ATTACKER-SUPPLIED email address by design. The
 * frontend export already guarded this; the server-side one has to as well, or
 * moving the export server-side would have quietly removed the protection.
 */
export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/** One readable line per changed field, or blank. */
export function renderChanges(changes) {
  if (!changes || typeof changes !== 'object') return '';
  return Object.entries(changes).map(([field, entry]) => changeLine(field, entry)).join('; ');
}

export const CSV_HEADERS = Object.freeze([
  'Timestamp (UTC)', 'Actor', 'Role', 'Employee ID', 'Action', 'Module', 'Page',
  'Outcome', 'Severity', 'Failure reason', 'Entity type', 'Entity ID',
  'IP address', 'Browser', 'Operating system', 'Device', 'Description', 'Changes', 'Row ID',
]);

/*
 * UTF-8 BOM, so Excel reads the ₹ sign and Indian names correctly rather than
 * as mojibake — the same reason the frontend export adds one.
 */
export function csvHeaderLine() {
  return `\uFEFF${CSV_HEADERS.map(csvCell).join(',')}`;
}

/** One data line (no terminator), formula-guarded through `csvCell`. */
export function csvRow(row) {
  const device = parseUserAgent(row.userAgent);
  return [
    row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt ?? ''),
    row.actorName, row.actorRole, row.actorEmployeeId,
    row.action, row.module, row.page,
    // Through the shared vocabulary, so a status reads the same here as on
    // screen.
    outcomeLabel(row.status), severityLabel(row.severity), row.failureReason,
    row.entityType, row.entityId,
    row.ipAddress,
    row.browser || device.browser,
    row.operatingSystem || device.operatingSystem,
    row.deviceType || device.deviceType,
    row.description,
    renderChanges(row.changes),
    String(row._id ?? ''),
  ].map(csvCell).join(',');
}

/** The whole file in memory; the export streams the same lines instead. */
export function toCsv(rows) {
  return [csvHeaderLine(), ...rows.map(csvRow)].join('\r\n');
}

export default { toCsv, csvCell, csvRow, csvHeaderLine, CSV_HEADERS, renderChanges, describeFilter };
