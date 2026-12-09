/**
 * India-locale guard (backend).
 *
 * The India work left US assumptions in several unrelated places, and none was
 * caught by a test: the dashboard formatted department budgets with
 * `toLocaleString('en-US')` (so ₹4,200,000 on one screen and ₹42,00,000 on
 * another for the same value), the payroll engine deducted `socialSecurity`
 * and `medicare` from every payslip, `settings.defaults` seeded a 'January'
 * fiscal year, and the seed placed every department in a US city.
 *
 * Each of those was found by reading. This asserts the literals absent so the
 * next one fails a check instead.
 *
 * Dependency-free by design: it reads files, so it runs before `npm install`
 * and in an environment with no database.
 *
 * Run as part of `npm test`.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { formatCurrency } from '../src/utils/currency.js';
import { amountInWords, amountInWordsIn } from '../src/utils/amountInWords.js';
import { formatInvoiceAmount } from '../src/utils/invoiceCurrency.js';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src');
const SCRIPTS = join(ROOT, 'scripts');

/** Stored enum values kept so old records still read back; checked as writes instead (WRITE_ONLY). */
const STORED_ENUM_FILES = [
  'src/models/payroll.model.js',
  'src/models/settings.model.js',
  'src/modules/settings/settings.module.js',
];

/*
 * Export clients are billed in their own currency and sit abroad by
 * definition. These two files hold that reference data and the seeded export
 * clients; everywhere else the rules apply unchanged.
 */
const EXPORT_BILLING_FILES = [
  'src/config/billing.reference.js',
  'src/seed/projects.seed.js',
];

/*
 * Export invoices are raised in the client's currency, with its unit names in
 * the amount in words ("US Dollars … and … Cents Only"). Those names live in
 * one file; the rules still apply everywhere else, invoices included.
 */
const INVOICE_CURRENCY_FILES = ['src/utils/invoiceCurrency.js'];

/** Words that make an interpolated value money, as whole identifier segments. */
const MONEY_WORDS = '(?:toLocaleString|\\b(?:amount|salary|net|gross|total|ctc|pay|stipend|budget|owed|price|cost|fee)|(?:Amount|Salary|Net|Gross|Total|CTC|Pay|Stipend|Budget|Owed|Price|Cost|Fee)\\b)';

const FORBIDDEN = [
  { needle: "'en-US'", why: "display locale is APP_LOCALE ('en-IN') in utils/currency.js" },
  { needle: "'USD'", why: 'base currency is INR', allowFiles: EXPORT_BILLING_FILES },
  { needle: 'socialSecurity', why: 'US federal deduction; removed from the payroll engine' },
  { needle: 'medicare', why: 'US federal deduction; removed from the payroll engine' },
  { needle: 'San Francisco', why: 'US location seeded as department/employee data' },
  { needle: 'New York', why: 'US location seeded as department/employee data', allowFiles: ['src/seed/projects.seed.js'] },
  { needle: 'Austin, TX', why: 'US location seeded as department/employee data' },
  { needle: 'Chicago', why: 'US location seeded as department/employee data' },
  { needle: 'America/', why: 'timezone is Asia/Kolkata' },
  { needle: 'JPMorgan', why: 'fabricated bank default' },
  { needle: '021000021', why: 'a US ABA routing number used as a default IFSC' },
  { needle: 'EIN', why: 'the organisation identifier is a PAN' },
  { pattern: /\bUSD\b/, label: 'USD', why: 'base currency is INR', allowFiles: [...EXPORT_BILLING_FILES, ...INVOICE_CURRENCY_FILES] },
  { pattern: /\bDollars?\b/, label: 'Dollar', why: 'amounts are rupees; amount-in-words is "Rupees … Only"', allowFiles: INVOICE_CURRENCY_FILES },
  { pattern: /\bcents\b/i, label: 'cents', why: 'the minor unit is paise', allowFiles: INVOICE_CURRENCY_FILES },
  { pattern: /["`]en-US["`]/, label: '"en-US"', why: "display locale is APP_LOCALE ('en-IN')" },
  { pattern: /\bcurrency\s*:\s*['"`](?!INR['"`])[A-Z]{3}['"`]/, label: "currency: '<not INR>'", why: 'every amount is INR', allowFiles: EXPORT_BILLING_FILES },
  { pattern: /Intl\.NumberFormat\(\s*(?!APP_LOCALE\b|'en-IN'|"en-IN"|\))/, label: 'Intl.NumberFormat with another locale', why: "format with APP_LOCALE ('en-IN')" },
  { pattern: /\.toLocaleString\(\s*(\)|undefined\b)/, label: 'toLocaleString() without a locale', why: "takes the server's locale; pass APP_LOCALE" },
  { needle: 'MM/DD/YYYY', why: 'US date order; dates are DD/MM/YYYY', allowFiles: STORED_ENUM_FILES },
  { pattern: /\bSSN\b/, label: 'SSN', why: 'US identifier; the Indian ones are PAN and Aadhaar' },
  { pattern: /\bzip[ -]code\b/i, label: 'zip code', why: 'the Indian postal code is a PIN code' },
  { pattern: /\b(ZIP|Zip|Zipcode)\b(?!\s*(?:archive|file|container|entr|header|signature|format))/, label: 'ZIP', why: 'the Indian postal code is a PIN code' },
  { pattern: /\bstate (income )?tax\b/i, label: 'state tax', why: 'US concept; the Indian state levy is professional tax' },
  { pattern: /\bdirect deposit\b/i, label: 'direct deposit', why: 'salary is paid by bank transfer', allowFiles: STORED_ENUM_FILES },
  { pattern: /\b401\s?\(?k\)?/i, label: '401(k)', why: 'US retirement plan; the Indian one is EPF' },
];

/**
 * `$` as a money prefix. Scanned with template contents included, since that
 * is where `$${amount}` lives; ordinary `${...}` and Mongo `$${field}` paths
 * are not matched.
 */
const DOLLAR_PREFIX = [
  { pattern: /\$\{\s*['"`]\$['"`]\s*\}/, label: "${'$'} money prefix" },
  { pattern: new RegExp(`\\$\\$\\{[^}]*${MONEY_WORDS}`), label: '$ before a money interpolation in a template' },
  { pattern: /['"]\$\s?['"]\s*\+|\+\s*['"]\s?\$['"]/, label: "'$' concatenated onto a value" },
  // A dollar before a figure. Single-digit `$1` is a regex backreference.
  { pattern: /(?<![\\\w$])\$\s?(\d{1,3}(,\d{2,3})+|\d+\.\d{1,2}\b|\d{2,})/, label: '$ before a figure' },
  { pattern: /\b(currencySymbol|symbol)\s*[:=]\s*['"`]\$['"`]/, label: "'$' as the currency symbol" },
];

/**
 * Structural assertions.
 *
 * A guard that only forbids wrong values passes trivially once the file that
 * held them is deleted, so the right values are asserted present too.
 */
const REQUIRED = [
  { file: 'utils/currency.js', pattern: /APP_LOCALE\s*=\s*'en-IN'/, why: "APP_LOCALE must be 'en-IN'" },
  { file: 'utils/currency.js', pattern: /DEFAULT_CURRENCY_SYMBOL\s*=\s*'₹'/, why: 'default currency symbol must be ₹' },
  { file: 'modules/settings/settings.defaults.js', pattern: /fiscalYearStartMonth:\s*'April'/, why: 'the Indian financial year starts in April' },
  { file: 'modules/settings/settings.defaults.js', pattern: /baseCurrency:\s*'INR'/, why: 'base currency must be INR' },
  // Leave years are calendar years (product decision, Oct 2026); payroll's financial year above stays April.
  { file: 'modules/settings/settings.defaults.js', pattern: /fiscalYearStart:\s*'January'/, why: 'the leave year is the calendar year (January–December)' },
  { file: 'models/settings.model.js', pattern: /timezone:\s*\{[^}]*'Asia\/Kolkata'/, why: 'default timezone must be Asia/Kolkata' },
  { file: 'models/settings.model.js', pattern: /dateFormat:\s*\{[^}]*default:\s*'DD\/MM\/YYYY'/, why: 'default date format must be DD/MM/YYYY' },
];

/**
 * `paymentMethod` keeps 'Direct Deposit' and 'Check' in its ENUM so records
 * written before the change still read back — so those two strings are checked
 * only for being written, not for appearing.
 */
const WRITE_ONLY = [
  { needle: "paymentMethod: 'Direct Deposit'", why: "write 'Bank Transfer'" },
  { needle: "paymentMethod: 'Check'", why: "write 'Bank Transfer'" },
];

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules') continue;
      walk(full, files);
    } else if (/\.(js|mjs|html|hbs|ejs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Strips comments before scanning.
 *
 * Most of these literals now survive only in comments explaining what was
 * removed. Flagging those would force deleting the explanation to keep the
 * check green. Block comments are blanked line-for-line so line numbers stay
 * accurate.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Every finding on one line; `rel` decides per-file allowances. */
function scanLine(line, rel) {
  const found = [];
  for (const rule of [...FORBIDDEN, ...WRITE_ONLY]) {
    if (rule.allowFiles?.includes(rel)) continue;
    const hit = rule.pattern ? rule.pattern.test(line) : line.includes(rule.needle);
    if (hit) found.push({ found: rule.label ?? rule.needle, why: rule.why });
  }
  for (const rule of DOLLAR_PREFIX) {
    if (rule.pattern.test(line)) found.push({ found: rule.label, why: 'use formatCurrency() from utils/currency.js' });
  }
  return found;
}

/*
 * Rule self-tests: each must catch its positive sample and leave the negative
 * one alone, so a rule that drifts into noise or silence fails here first.
 */
const SELF_TESTS = [
  { code: "new Intl.NumberFormat('en-US')", flag: true },
  { code: "label: 'ZIP code'", flag: true },
  { code: "reason: 'the file is a damaged or empty ZIP archive'", flag: false },
  { code: "value.toLocaleString('en-US')", flag: true },
  { code: 'x.toLocaleString(undefined, { maximumFractionDigits: 0 })', flag: true },
  { code: 'total.toLocaleString()', flag: true },
  { code: "new Intl.NumberFormat(APP_LOCALE, { style: 'currency', currency: 'USD' })", flag: true },
  { code: "{ style: 'currency', currency: 'GBP' }", flag: true },
  { code: 'const words = `${n} Dollars Only`;', flag: true },
  { code: 'logger.info(`owed $${row.totalOwed}`);', flag: true },
  { code: "const line = `${'$'}${amount}`;", flag: true },
  { code: "const s = '$' + net;", flag: true },
  { code: "const body = 'Net payable: $1,25,000';", flag: true },
  { code: "payrollRules: { currencySymbol: '$' }", flag: true },
  { code: "body: 'Set your direct deposit preferences'", flag: true },
  { code: "label: 'Zip code'", flag: true },
  { code: "const fmt = 'MM/DD/YYYY';", flag: true },
  { code: "paymentMethod: 'Direct Deposit',", flag: true },
  { code: 'const groupId = Object.fromEntries(keys.map((k) => [k, `$${k}`]));', flag: false },
  { code: "text.replace(/(^|[^:])x/gm, '$1')", flag: false },
  { code: "if (key.startsWith('$') && !permitted.has(key)) found.add(key);", flag: false },
  { code: 'return `${symbol ?? DEFAULT_CURRENCY_SYMBOL}${formatted}`;', flag: false },
  { code: 'const msg = `Generated ${count} payslip(s) for ${cycle}.`;', flag: false },
  { code: 'new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 2 })', flag: false },
  { code: "baseCurrency: 'INR',", flag: false },
  { code: "zipCode: '474011',", flag: false },
  { code: "pinCode: z.string().regex(/^\\d{6}$/, 'PIN code must be six digits')", flag: false },
  { code: '// Rupees … Only', flag: false },
];

/*
 * The invoice-currency allowance is narrow: the unit table passes in its own
 * file and is still caught anywhere else, and an en-US formatter is caught
 * even inside that file.
 */
const UNIT_LINE = "USD: { major: 'US Dollars', minor: 'Cents', decimals: 2 },";
SELF_TESTS.push(
  { code: UNIT_LINE, flag: false, rel: INVOICE_CURRENCY_FILES[0] },
  { code: UNIT_LINE, flag: true, rel: 'src/modules/invoices/invoice.service.js' },
  { code: UNIT_LINE, flag: true, rel: 'src/utils/amountInWords.js' },
  { code: "new Intl.NumberFormat('en-US').format(amount)", flag: true, rel: INVOICE_CURRENCY_FILES[0] },
  { code: 'const words = `${n} Dollars Only`;', flag: true, rel: 'src/modules/invoices/invoice.document.js' },
);

const selfTestFailures = [];
for (const sample of SELF_TESTS) {
  const findings = scanLine(stripComments(sample.code), sample.rel ?? 'src/__self_test__.js');
  if ((findings.length > 0) !== sample.flag) {
    selfTestFailures.push(`${sample.flag ? 'missed' : 'false positive'}: ${sample.code}`
      + (findings.length ? `  (${findings.map((f) => f.found).join(', ')})` : ''));
  }
}

/*
 * Server-side formatting itself: INR with en-IN grouping, and amount-in-words
 * as "Rupees … [and … Paise] Only" in lakh/crore. Same samples as the frontend
 * unit tests, so the two implementations cannot drift apart.
 */
const FORMAT_SAMPLES = [
  [formatCurrency(1234567), '₹12,34,567'],
  [formatCurrency(1234567.5, undefined, { maximumFractionDigits: 2 }), '₹12,34,567.50'],
  [formatCurrency(1234567, '₹', { maximumFractionDigits: 2 }), '₹12,34,567'],
  [formatCurrency(4200000), '₹42,00,000'],
  [amountInWords(0), 'Rupees Zero Only'],
  [amountInWords(100000), 'Rupees One Lakh Only'],
  [amountInWords(1050000), 'Rupees Ten Lakh Fifty Thousand Only'],
  [amountInWords(10000000), 'Rupees One Crore Only'],
  [amountInWords(1234567890), 'Rupees One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety Only'],
  [amountInWords(12345678.5), 'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only'],
  [amountInWords(1234567.05), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Five Paise Only'],
  [amountInWords(0.05), 'Rupees Zero and Five Paise Only'],
  [amountInWords(0.1 + 0.2), 'Rupees Zero and Thirty Paise Only'],
  [amountInWords(undefined), ''],
  [amountInWords('not a number'), ''],
  // Invoice currencies: INR stays Indian; a foreign currency uses its own units and the international system.
  [amountInWordsIn(1234567.05, 'INR'), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Five Paise Only'],
  [amountInWordsIn(1234567.5, 'USD'), 'US Dollars One Million Two Hundred Thirty Four Thousand Five Hundred Sixty Seven and Fifty Cents Only'],
  [amountInWordsIn(8500, 'AED'), 'UAE Dirhams Eight Thousand Five Hundred Only'],
  [amountInWordsIn(120000, 'JPY'), 'Japanese Yen One Hundred Twenty Thousand Only'],
  [amountInWordsIn(100, 'XXX'), ''],
  [formatInvoiceAmount(1234567.5, 'INR'), '₹12,34,567.50'],
  [formatInvoiceAmount(1234567.5, 'USD'), 'USD 1,234,567.50'],
  [formatInvoiceAmount(120000, 'JPY'), 'JPY 120,000'],
  [formatInvoiceAmount(null, 'USD'), '—'],
];
for (const [actual, expected] of FORMAT_SAMPLES) {
  if (actual !== expected) selfTestFailures.push(`formatting: expected "${expected}", got "${actual}"`);
}

const violations = [];

for (const file of [...walk(SRC), ...walk(SCRIPTS)]) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (rel.endsWith('utils/dates.js')) continue; // English month names are an API contract, not a locale choice
  const code = stripComments(readFileSync(file, 'utf8'));
  code.split('\n').forEach((line, i) => {
    for (const f of scanLine(line, rel)) {
      violations.push({ where: `${rel}:${i + 1}`, ...f, text: line.trim().slice(0, 100) });
    }
  });
}

const missing = [];
for (const req of REQUIRED) {
  let source = '';
  try { source = readFileSync(join(SRC, req.file), 'utf8'); } catch { missing.push(`${req.file} is absent`); continue; }
  if (!req.pattern.test(source)) missing.push(`${req.file}: ${req.why}`);
}

console.log('\n=== India-locale guard (backend) ===\n');
if (violations.length === 0 && missing.length === 0 && selfTestFailures.length === 0) {
  console.log('  PASS  No US locale, currency or terminology in src/ or scripts/, and every');
  console.log(`        Indian default is in place (${SELF_TESTS.length} rule and ${FORMAT_SAMPLES.length} formatting self-tests).\n`);
  process.exit(0);
}
for (const f of selfTestFailures) console.log(`  SELF-TEST  ${f}`);
for (const m of missing) console.log(`  MISSING  ${m}`);
for (const v of violations) {
  console.log(`  ${v.where}`);
  console.log(`      found: ${v.found}  —  ${v.why}`);
  console.log(`      ${v.text}`);
}
console.log(`\n  ${violations.length + missing.length + selfTestFailures.length} problem(s).\n`);
process.exit(1);
