/**
 * Utility functions for exporting reports to Excel (CSV with UTF-8 BOM) and PDF (printable report view).
 */

import { toast } from '../context/ToastContext';
import { APP_LOCALE, todayKey } from '../config/locale';

/**
 * Sanitizes values to prevent CSV Formula Injection (Formula Injection attack via = + - @ \t \r).
 */
function sanitizeCsvValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const stringVal = typeof val === 'object' ? JSON.stringify(val) : String(val);
  
  // If value starts with formula characters, prefix with single quote
  if (/^[\=\+\-\@\t\r]/.test(stringVal)) {
    return `'${stringVal.replace(/"/g, '""')}`;
  }
  return stringVal.replace(/"/g, '""');
}

/**
 * Escapes HTML characters to prevent XSS in print/PDF views.
 */
function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportToExcel(reportTitle: string, dataRows: Record<string, unknown>[], filenamePrefix: string = 'Report') {
  if (!dataRows || dataRows.length === 0) {
    toast.warning('No data rows available to export.');
    return;
  }

  // Extract headers
  const headers = Object.keys(dataRows[0]);
  const csvRows: string[] = [];

  // Header row
  csvRows.push(headers.map((h) => `"${sanitizeCsvValue(h)}"`).join(','));

  // Data rows
  dataRows.forEach((row) => {
    const values = headers.map((header) => {
      const val = row[header] ?? '';
      return `"${sanitizeCsvValue(val)}"`;
    });
    csvRows.push(values.join(','));
  });

  const csvContent = '\uFEFF' + csvRows.join('\n'); // Add UTF-8 BOM for Excel compatibility
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.setAttribute('href', url);
  const dateStr = todayKey();
  const safeTitle = reportTitle.replace(/[^\w\s-]/g, '').replace(/\s+/g, '_');
  link.setAttribute('download', `${filenamePrefix}_${safeTitle}_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportToCSV(reportTitle: string, dataRows: Record<string, unknown>[], filenamePrefix: string = 'Report_Data') {
  exportToExcel(reportTitle, dataRows, filenamePrefix);
}

export function exportToPDF(
  reportTitle: string,
  filterInfo: string,
  summaryMetrics: { label: string; value: string }[],
  columns: { key: string; label: string }[],
  dataRows: Record<string, unknown>[]
) {
  const dateStr = new Date().toLocaleDateString(APP_LOCALE, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const safeReportTitle = escapeHtml(reportTitle);
  const safeFilterInfo = escapeHtml(filterInfo);

  const summaryHtml = summaryMetrics
    .map(
      (m) => `
      <div style="flex: 1; min-width: 120px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin: 4px;">
        <div style="font-size: 11px; text-transform: uppercase; font-weight: 700; color: #64748b;">${escapeHtml(m.label)}</div>
        <div style="font-size: 20px; font-weight: 800; color: #0f172a; margin-top: 4px;">${escapeHtml(m.value)}</div>
      </div>
    `
    )
    .join('');

  const tableHeaderHtml = columns
    .map(
      (col) => `
      <th style="padding: 10px 12px; font-size: 11px; text-align: left; text-transform: uppercase; font-weight: 700; color: #475569; background-color: #f1f5f9; border-bottom: 2px solid #e2e8f0;">
        ${escapeHtml(col.label)}
      </th>
    `
    )
    .join('');

  const tableRowsHtml = dataRows
    .map(
      (row, idx) => `
      <tr style="background-color: ${idx % 2 === 0 ? '#ffffff' : '#f8fafc'}; border-bottom: 1px solid #e2e8f0;">
        ${columns
          .map(
            (col) => `
          <td style="padding: 8px 12px; font-size: 12px; color: #1e293b;">
            ${row[col.key] !== undefined && row[col.key] !== null ? escapeHtml(row[col.key]) : '-'}
          </td>
        `
          )
          .join('')}
      </tr>
    `
    )
    .join('');

  const htmlContent = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>${safeReportTitle} - Official Audit Report</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 30px; color: #0f172a; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #2563eb; padding-bottom: 15px; margin-bottom: 20px; }
          .title { font-size: 24px; font-weight: 900; color: #1e3a8a; margin: 0; }
          .subtitle { font-size: 12px; color: #64748b; margin-top: 4px; }
          .meta { font-size: 11px; text-align: right; color: #475569; }
          .summary-grid { display: flex; flex-wrap: wrap; margin-bottom: 25px; }
          table { width: 100%; border-collapse: collapse; margin-top: 15px; }
          .footer { margin-top: 40px; border-top: 1px solid #e2e8f0; pt-15px; font-size: 10px; color: #94a3b8; display: flex; justify-content: space-between; }
          @media print {
            body { margin: 0; }
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1 class="title">Enterprise HRMS Executive Report</h1>
            <div class="subtitle">${safeReportTitle} • ${safeFilterInfo}</div>
          </div>
          <div class="meta">
            <div><strong>Generated Date:</strong> ${escapeHtml(dateStr)}</div>
            <div><strong>Status:</strong> Verified Audit Document</div>
          </div>
        </div>

        <div class="summary-grid">
          ${summaryHtml}
        </div>

        <h3 style="font-size: 14px; font-weight: 800; margin-bottom: 8px; color: #1e293b;">Detailed Data Breakdown</h3>
        <table>
          <thead>
            <tr>${tableHeaderHtml}</tr>
          </thead>
          <tbody>
            ${tableRowsHtml}
          </tbody>
        </table>

        <div class="footer" style="margin-top: 30px; border-top: 1px solid #cbd5e1; padding-top: 10px;">
          <span>Confidential - Enterprise Internal HRMS System</span>
        </div>
      </body>
    </html>
  `;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 400);
  }
}

