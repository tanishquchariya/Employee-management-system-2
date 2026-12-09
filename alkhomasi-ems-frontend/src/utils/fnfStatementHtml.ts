/**
 * A self-contained HTML Full & Final statement, for printing or saving.
 * Every figure comes from the server; a blocked line prints as blocked.
 */
import { formatCurrency, formatDate } from '../lib/utils';
import type { FnfLine, FnfSettlement } from '../types/fnf';
import { FNF_STATUS_LABEL, netSummary, splitLines, trailLabel } from './fnfFormat';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const money = (n: number | null) => (n === null ? 'Blocked' : formatCurrency(n));

function rows(lines: FnfLine[]): string {
  if (!lines.length) return '<tr><td colspan="3" class="muted">None</td></tr>';
  return lines.map((l) => `<tr${l.blocked ? ' class="blocked"' : ''}>
      <td>${escapeHtml(l.label)}</td>
      <td class="basis">${l.blocked ? escapeHtml(l.blockedReasons.map((r) => r.message).join(' ')) : escapeHtml(l.basis)}</td>
      <td class="amt">${escapeHtml(money(l.blocked ? null : l.amount))}</td>
    </tr>`).join('');
}

export function buildFnfStatementHtml(s: FnfSettlement, companyTitle: string): string {
  const { earnings, deductions } = splitLines(s.computation?.lines ?? []);
  const totals = s.computation?.totals;
  const net = netSummary(totals);
  const provisional = totals && !totals.complete;
  const trail = (s.trail ?? []).map((t) => `<li><strong>${escapeHtml(trailLabel(t.action))}</strong> — ${escapeHtml(t.by)},
      ${escapeHtml(formatDate(t.at, 'DD/MM/YYYY'))}${t.note ? `: ${escapeHtml(t.note)}` : ''}</li>`).join('');
  // Built by concatenation: these carry money figures, always through formatCurrency.
  const warning = provisional
    ? '<div class="warn">PROVISIONAL: ' + String(totals?.blockedLineCount) + ' line(s) are blocked and excluded from the totals.</div>'
    : '';
  const summaryBlock = totals && net
    ? '<div class="net"><div>Total earnings: <strong>' + escapeHtml(formatCurrency(totals.totalEarnings)) + '</strong> &nbsp; '
      + 'Total deductions: <strong>' + escapeHtml(formatCurrency(totals.totalDeductions)) + '</strong></div>'
      + '<div style="font-size:15px;margin-top:6px">' + escapeHtml(net.label) + ': <strong>' + escapeHtml(formatCurrency(net.amount)) + '</strong></div>'
      + '<div>' + escapeHtml(net.words) + '</div></div>'
    : '<div class="warn">The statement has not been computed.</div>';
  return `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8" />
<title>Full &amp; Final Statement — ${escapeHtml(s.employeeName)} (${escapeHtml(s.employeeCode)})</title>
<style>
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; font-size: 12px; }
  h1 { font-size: 18px; margin: 0; } h2 { font-size: 13px; margin: 18px 0 6px; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; } td, th { border-bottom: 1px solid #ddd; padding: 4px 6px; vertical-align: top; text-align: left; }
  .amt { text-align: right; white-space: nowrap; } .basis { color: #555; } .muted { color: #777; }
  .blocked td { color: #a40000; } .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 16px; margin-top: 10px; }
  .net { margin-top: 14px; padding: 10px; border: 2px solid #111; } .warn { margin-top: 10px; padding: 8px; border: 1px solid #a40000; color: #a40000; }
</style></head><body>
<h1>${escapeHtml(companyTitle)}</h1>
<div>Full &amp; Final Settlement Statement — ${escapeHtml(FNF_STATUS_LABEL[s.status])}</div>
<div class="grid">
  <div>Employee: <strong>${escapeHtml(s.employeeName)}</strong> (${escapeHtml(s.employeeCode)})</div>
  <div>Designation: ${escapeHtml(s.designation || 'Not recorded')}</div>
  <div>Department: ${escapeHtml(s.departmentName || 'Not recorded')}</div>
  <div>Separation reason: ${escapeHtml(s.separationReason ?? 'Not recorded')}</div>
  <div>Date of joining: ${escapeHtml(s.joinDate ? formatDate(s.joinDate) : 'Not recorded')}</div>
  <div>Last working day: ${escapeHtml(formatDate(s.lastWorkingDay))}</div>
  <div>Due date: ${escapeHtml(s.dueDate ? formatDate(s.dueDate) : 'Not set')}</div>
  <div>Payment date: ${escapeHtml(s.paymentDate ? formatDate(s.paymentDate) : 'Not paid')}</div>
  <div>Payment reference: ${escapeHtml(s.paymentReference ?? '—')}</div>
</div>
${warning}
<h2>Earnings</h2>
<table><thead><tr><th>Item</th><th>Basis</th><th class="amt">Amount</th></tr></thead><tbody>${rows(earnings)}</tbody></table>
<h2>Deductions and recoveries</h2>
<table><thead><tr><th>Item</th><th>Basis</th><th class="amt">Amount</th></tr></thead><tbody>${rows(deductions)}</tbody></table>
${summaryBlock}
<h2>Approval trail</h2>
<ul>${trail || '<li class="muted">No entries</li>'}</ul>
<p class="muted">Computer-generated statement.</p>
</body></html>`;
}
