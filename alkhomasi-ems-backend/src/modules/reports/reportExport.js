/**
 * Renders a report bundle (report.module.js `buildBundle`) as XLSX or CSV for
 * scheduled delivery.
 *
 * XLSX: a Summary sheet, then one sheet per report section; INR amounts use
 * the Indian-grouped rupee format, dates DD/MM/YYYY, header rows bold.
 * CSV: every table in one file, UTF-8 BOM, text cells formula-guarded.
 *
 * exceljs is loaded on first use so nothing else depends on it.
 */
import { createRequire } from 'module';
import { csvCell } from '../audit/auditCsv.js';
import { APP_TIME_ZONE, dateKeyToUtcDate, instantToDateKey, isValidDateKey, monthLabel } from '../../utils/dates.js';
import { APP_LOCALE } from '../../utils/currency.js';
import { SCHEDULE_FORMATS } from '../../models/report.model.js';

const require = createRequire(import.meta.url);

export { SCHEDULE_FORMATS };
export const INR_NUMBER_FORMAT = '[$₹-4009] #,##,##0.00';
export const DATE_NUMBER_FORMAT = 'dd/mm/yyyy';

export const MIME_TYPES = Object.freeze({
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  CSV: 'text/csv; charset=utf-8',
});

/** Which bundle sections each schedule `reportType` delivers. */
const ALL_SECTIONS = ['workforce', 'attendance', 'leave', 'payroll', 'performance'];
const REPORT_TYPE_SECTIONS = {
  overview: ALL_SECTIONS,
  employee: ['workforce'],
  workforce: ['workforce'],
  department: ['workforce'],
  attendance: ['attendance'],
  leave: ['leave'],
  payroll: ['payroll'],
  performance: ['performance'],
};

/** The sections a report type asks for, or null for an unknown type. */
export function sectionsForReportType(reportType) {
  return REPORT_TYPE_SECTIONS[String(reportType ?? '').trim().toLowerCase()] ?? null;
}

const SECTION_TITLES = {
  workforce: 'Workforce',
  attendance: 'Attendance',
  leave: 'Leave',
  payroll: 'Payroll',
  performance: 'Performance',
};

const cycleLabel = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? '')) ? monthLabel(String(v)) : String(v ?? ''));

/**
 * Tables per section. Column types: text, int, number, inr, date.
 * `value` reads a row; nothing is computed here beyond formatting.
 */
function tablesFor(section, bundle) {
  switch (section) {
    case 'workforce': {
      const w = bundle.workforce ?? {};
      return [
        { title: 'Headcount', columns: [{ header: 'Active employees', type: 'int', value: (r) => r.headcount }], rows: [{ headcount: w.headcount ?? 0 }] },
        { title: 'By department', columns: [{ header: 'Department', type: 'text', value: (r) => r.department }, { header: 'Employees', type: 'int', value: (r) => r.count }], rows: w.byDepartment ?? [] },
        { title: 'By employment type', columns: [{ header: 'Employment type', type: 'text', value: (r) => r.employmentType }, { header: 'Employees', type: 'int', value: (r) => r.count }], rows: w.byEmploymentType ?? [] },
        { title: 'By status', columns: [{ header: 'Status', type: 'text', value: (r) => r.status }, { header: 'Employees', type: 'int', value: (r) => r.count }], rows: w.byStatus ?? [] },
        { title: 'Joins by year', columns: [{ header: 'Year', type: 'text', value: (r) => r.year }, { header: 'Employees', type: 'int', value: (r) => r.count }], rows: w.joinsByYear ?? [] },
      ];
    }
    case 'attendance': {
      const a = bundle.attendance ?? {};
      return [
        {
          title: 'By status',
          columns: [
            { header: 'Status', type: 'text', value: (r) => r.status },
            { header: 'Records', type: 'int', value: (r) => r.count },
            { header: 'Total hours', type: 'number', value: (r) => r.totalHours },
            { header: 'Overtime hours', type: 'number', value: (r) => r.overtimeHours },
          ],
          rows: a.byStatus ?? [],
        },
        {
          title: 'Daily',
          columns: [
            { header: 'Date', type: 'date', value: (r) => r.date },
            { header: 'Present', type: 'int', value: (r) => r.present },
            { header: 'Hours', type: 'number', value: (r) => r.hours },
          ],
          rows: a.dailyTrend ?? [],
        },
      ];
    }
    case 'leave':
      return [{
        title: 'Leave by type and status',
        columns: [
          { header: 'Leave type', type: 'text', value: (r) => r.leaveType },
          { header: 'Status', type: 'text', value: (r) => r.status },
          { header: 'Requests', type: 'int', value: (r) => r.count },
          { header: 'Days', type: 'number', value: (r) => r.days },
        ],
        rows: bundle.leave?.breakdown ?? [],
      }];
    case 'payroll':
      return [{
        title: 'Payroll by cycle',
        columns: [
          { header: 'Cycle', type: 'text', value: (r) => cycleLabel(r.cycle) },
          { header: 'Payslips', type: 'int', value: (r) => r.count },
          { header: 'Gross (₹)', type: 'inr', value: (r) => r.gross },
          { header: 'Net (₹)', type: 'inr', value: (r) => r.net },
          { header: 'Tax (₹)', type: 'inr', value: (r) => r.tax },
        ],
        rows: bundle.payroll?.byCycle ?? [],
      }];
    case 'performance':
      return [{
        title: 'Reviews by cycle',
        columns: [
          { header: 'Cycle', type: 'text', value: (r) => r.cycle },
          { header: 'Reviews', type: 'int', value: (r) => r.count },
          { header: 'Average rating', type: 'number', value: (r) => r.avgRating },
        ],
        rows: bundle.performance?.byCycle ?? [],
      }];
    default:
      return [];
  }
}

/** The report as an ordered list of sections, each with its tables. */
export function bundleToSections(bundle, sections) {
  return sections
    .filter((s) => bundle.sections?.includes(s))
    .map((s) => ({ key: s, title: SECTION_TITLES[s] ?? s, tables: tablesFor(s, bundle) }));
}

const EMPTY_TABLE_NOTE = 'No records for this period.';

function numberOrNull(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n;
}

function dateKeyDisplay(key) {
  return `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
}

/** A dated filename: `<report-name>-<YYYY-MM-DD>.<ext>` (date in the app zone). */
export function reportFilename(name, format, now = new Date()) {
  const slug = String(name ?? '').toLowerCase().normalize('NFKD')
    .replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 80) || 'report';
  return `${slug}-${instantToDateKey(now)}.${format === 'CSV' ? 'csv' : 'xlsx'}`;
}

/* ── CSV ──────────────────────────────────────────────────────────────── */

function csvValue(column, raw) {
  if (column.type === 'text') return csvCell(raw);
  if (column.type === 'date') return csvCell(isValidDateKey(String(raw ?? '')) ? dateKeyDisplay(String(raw)) : raw);
  const n = numberOrNull(raw);
  if (n === null) return '""';
  return column.type === 'inr' ? n.toFixed(2) : String(n);
}

export function renderCsv(sectionsList, meta) {
  const lines = [
    [csvCell('Report'), csvCell(meta.name)].join(','),
    [csvCell('Period'), csvCell(meta.period)].join(','),
    [csvCell('Generated'), csvCell(meta.generatedLabel)].join(','),
    '',
  ];
  for (const section of sectionsList) {
    for (const table of section.tables) {
      lines.push(csvCell(`${section.title} — ${table.title}`));
      lines.push(table.columns.map((c) => csvCell(c.header)).join(','));
      if (!table.rows.length) lines.push(csvCell(EMPTY_TABLE_NOTE));
      for (const row of table.rows) lines.push(table.columns.map((c) => csvValue(c, c.value(row))).join(','));
      lines.push('');
    }
  }
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
}

/* ── XLSX ─────────────────────────────────────────────────────────────── */

function sheetName(title, used) {
  let name = String(title).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
  let n = 2;
  while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${n++}`;
  used.add(name.toLowerCase());
  return name;
}

export async function renderXlsx(sectionsList, meta) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Al Khomasi EMS';
  workbook.created = meta.generatedAt;
  const used = new Set();

  const summary = workbook.addWorksheet(sheetName('Summary', used));
  summary.columns = [{ width: 22 }, { width: 50 }];
  [['Report', meta.name], ['Period', meta.period], ['Generated', meta.generatedLabel], ['Prepared for', meta.ownerName],
    ['Sections', sectionsList.map((s) => s.title).join(', ')]]
    .forEach(([k, v]) => { const row = summary.addRow([k, v]); row.getCell(1).font = { bold: true }; });

  for (const section of sectionsList) {
    const sheet = workbook.addWorksheet(sheetName(section.title, used));
    const widths = [];
    for (const table of section.tables) {
      const titleRow = sheet.addRow([table.title]);
      titleRow.getCell(1).font = { bold: true, size: 12 };
      const header = sheet.addRow(table.columns.map((c) => c.header));
      header.font = { bold: true };
      table.columns.forEach((c, i) => { widths[i] = Math.max(widths[i] ?? 10, c.header.length + 2); });

      if (!table.rows.length) sheet.addRow([EMPTY_TABLE_NOTE]).getCell(1).font = { italic: true };
      for (const data of table.rows) {
        const values = table.columns.map((c) => {
          const raw = c.value(data);
          if (c.type === 'text') return raw === null || raw === undefined ? '' : String(raw);
          if (c.type === 'date') return isValidDateKey(String(raw ?? '')) ? dateKeyToUtcDate(String(raw)) : String(raw ?? '');
          return numberOrNull(raw);
        });
        const row = sheet.addRow(values);
        table.columns.forEach((c, i) => {
          const cell = row.getCell(i + 1);
          if (c.type === 'inr') cell.numFmt = INR_NUMBER_FORMAT;
          else if (c.type === 'date' && cell.value instanceof Date) cell.numFmt = DATE_NUMBER_FORMAT;
          else if (c.type === 'number') cell.numFmt = '0.00';
          const len = String(values[i] ?? '').length + 2;
          widths[i] = Math.max(widths[i] ?? 10, Math.min(len, 50));
        });
      }
      sheet.addRow([]);
    }
    sheet.columns = widths.map((width) => ({ width: Math.max(width, 12) }));
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Renders in the schedule's format; returns `{ filename, contentType, content }`. */
export async function renderReport({ format, name, bundle, sections, ownerName, now = new Date() }) {
  if (!SCHEDULE_FORMATS.includes(format)) {
    throw new Error(`The "${format}" format is not supported for scheduled reports; use XLSX or CSV.`);
  }
  const list = bundleToSections(bundle, sections);
  const meta = {
    name,
    period: bundle.month ? monthLabel(bundle.month) : '',
    generatedAt: now,
    generatedLabel: `${dateKeyDisplay(instantToDateKey(now))} ${now.toLocaleTimeString(APP_LOCALE, { timeZone: APP_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: true })} IST`,
    ownerName: ownerName ?? '',
  };
  const content = format === 'CSV' ? renderCsv(list, meta) : await renderXlsx(list, meta);
  return { filename: reportFilename(name, format, now), contentType: MIME_TYPES[format], content, period: meta.period };
}

export default {
  SCHEDULE_FORMATS, INR_NUMBER_FORMAT, sectionsForReportType, bundleToSections, renderCsv, renderXlsx,
  renderReport, reportFilename,
};
