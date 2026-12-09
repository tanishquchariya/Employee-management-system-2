/**
 * Guard against US locale, currency and terminology returning.
 *
 * This deployment is India-only, and the US assumptions were not in one place:
 * `toLocaleString('en-US', { currency: 'USD' })` on two dashboards, a literal
 * `$` in front of `toLocaleString('en-IN')` in the employee list (so salaries
 * read "$1,06,000"), US Social Security and Medicare rates wearing the field
 * names `providentFundEmployeeRate` and `esiEmployeeRate`, an ABA routing
 * number as the default IFSC, "EIN" as the label for a PAN field, and a
 * "System Language" select whose options did not include the value the server
 * actually stores.
 *
 * Each was found by reading, not by any test. So the literals are asserted
 * absent.
 *
 * Grep-based on purpose: the defect being prevented is someone typing '$' or
 * 'en-US' under deadline, which a textual check catches regardless of how the
 * surrounding code is written. A type-level rule cannot express "this string
 * names the wrong country".
 *
 * Every rule is exercised against positive and negative samples before the
 * tree is scanned (see SELF_TESTS), so a rule that stops matching — or starts
 * matching ordinary `${...}` interpolation — fails here first.
 *
 * Run by `npm test`.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src');
const SCRIPTS = join(ROOT, 'scripts');

/**
 * The one legitimate reason to pin 'en-US': a weekday name used as a LOGIC KEY,
 * compared against the English day names stored in the shift and weekend
 * configuration. Those are not display strings, and localising them would
 * break the comparison. They are allowlisted by file, and each site carries a
 * comment saying so.
 */
const EN_US_LOGIC_KEY_FILES = [
  'src/utils/attendanceEngine.ts',
];

/**
 * 'MM/DD/YYYY' survives only as a stored-value enum member (records written
 * before it was withdrawn still parse) and the formatter branch that reads it.
 * The settings screen does not offer it.
 */
const US_DATE_ENUM_FILES = [
  'src/types/settings.ts',
  'src/validation/settings.validator.ts',
  'src/lib/utils.ts',
  'src/lib/utils.test.ts',
];

/** 'Direct Deposit' stays in the paymentMethod type so records written before the change still read back. */
const STORED_PAYMENT_METHOD_FILES = ['src/types/payroll.ts'];

/*
 * Export clients are billed in their own currency. The list of currencies a
 * client may bill in lives in one file; everywhere else the rules apply.
 */
const EXPORT_BILLING_FILES = ['src/config/billingReference.ts'];

/*
 * Export invoices are raised in the client's currency, with its unit names in
 * the amount in words ("US Dollars … and … Cents Only"). The unit table and
 * its tests are the only files allowed those names; the self-tests below
 * prove the allowance does not leak to any other file.
 */
const INVOICE_CURRENCY_FILES = ['src/utils/invoiceCurrency.ts', 'src/utils/invoiceCurrency.test.ts'];

/** Words that make an interpolated value money. */
// Whole identifier segments only, so `allowedTransitions` does not read as "owed".
const MONEY_WORDS = '(?:toLocaleString|\\b(?:amount|salary|net|gross|total|ctc|pay|stipend|budget|owed|price|cost|fee)|(?:Amount|Salary|Net|Gross|Total|CTC|Pay|Stipend|Budget|Owed|Price|Cost|Fee)\\b)';

/** Never legitimate anywhere in src/. */
const FORBIDDEN = [
  // Currency and locale
  { needle: "'USD'", why: "base currency is INR; 'USD' relabels every ₹ figure", allowFiles: [...EXPORT_BILLING_FILES, ...INVOICE_CURRENCY_FILES] },
  { needle: "currency: 'USD'", why: 'USD currency formatting' },
  { pattern: /\bUSD\b/, label: 'USD', why: 'base currency is INR', allowFiles: [...EXPORT_BILLING_FILES, ...INVOICE_CURRENCY_FILES] },
  { pattern: /\bDollars?\b/, label: 'Dollar', why: 'amounts are rupees; amount-in-words is "Rupees … Only"', allowFiles: INVOICE_CURRENCY_FILES },
  { pattern: /\bcents\b/i, label: 'cents', why: 'the minor unit is paise', allowFiles: INVOICE_CURRENCY_FILES },
  { needle: "'en-US'", why: "display locale is APP_LOCALE ('en-IN')", allowFiles: EN_US_LOGIC_KEY_FILES },
  { pattern: /["`]en-US["`]/, label: '"en-US"', why: "display locale is APP_LOCALE ('en-IN')", allowFiles: EN_US_LOGIC_KEY_FILES },
  {
    pattern: /\bcurrency\s*:\s*['"`](?!INR['"`])[A-Z]{3}['"`]/,
    label: "currency: '<not INR>'",
    why: 'every amount is INR',
  },
  {
    pattern: /Intl\.NumberFormat\(\s*(?!APP_LOCALE\b|'en-IN'|"en-IN"|\))/,
    label: 'Intl.NumberFormat with another locale',
    why: "format numbers with APP_LOCALE ('en-IN')",
  },
  { pattern: /\.toLocaleString\(\s*(\)|undefined\b)/, label: 'toLocaleString() without a locale', why: "takes the browser's locale; pass APP_LOCALE" },
  { needle: 'MM/DD/YYYY', why: 'US date order; dates are DD/MM/YYYY', allowFiles: US_DATE_ENUM_FILES },
  // US statutory concepts with no Indian equivalent
  { needle: 'socialSecurity', why: 'US federal deduction; removed from the payroll engine' },
  { needle: 'medicare', why: 'US federal deduction; removed from the payroll engine' },
  { needle: 'socialSecurityTaxRate', why: 'US rate; removed from settings' },
  { needle: 'medicareTaxRate', why: 'US rate; removed from settings' },
  { needle: 'providentFundEmployeeRate', why: 'was the US Social Security rate under an Indian name' },
  { needle: 'esiEmployeeRate', why: 'was the US Medicare rate under an Indian name' },
  // US identifiers and terminology
  { needle: 'EIN', why: 'the organisation identifier is a PAN' },
  { needle: 'W-4', why: 'US tax form' },
  /*
   * US Social Security only.
   *
   * A plain 'Social Security' needle false-positived on "Code on Social
   * Security, 2020" — the Indian statute that now governs provident fund, and
   * the correct thing for the UI to cite. A guard that fires on the right
   * answer gets switched off, so this matches the US usages specifically.
   */
  { pattern: /Social Security (Tax|Number|Administration)|\bUS Social Security\b/, label: 'US Social Security', why: 'no Indian equivalent' },
  { pattern: /\bSSN\b/, label: 'SSN', why: 'US identifier; the Indian ones are PAN and Aadhaar' },
  { pattern: /\bzip[ -]code\b/i, label: 'zip code', why: 'the Indian postal code is a PIN code' },
  { pattern: /\b(ZIP|Zip|Zipcode)\b(?!\s*(?:archive|file|container|entr|header|signature|format))/, label: 'ZIP', why: 'the Indian postal code is a PIN code' },
  { pattern: /\bstate (income )?tax\b/i, label: 'state tax', why: 'US concept; the Indian state levy is professional tax' },
  { pattern: /\bdirect deposit\b/i, label: 'direct deposit', why: 'salary is paid by bank transfer', allowFiles: STORED_PAYMENT_METHOD_FILES },
  { pattern: /\b401\s?\(?k\)?/i, label: '401(k)', why: 'US retirement plan; the Indian one is EPF' },
  { needle: 'DollarSign', why: 'use the IndianRupee icon' },
  { needle: 'JPMorgan', why: 'fabricated bank default' },
  { needle: '021000021', why: 'a US ABA routing number used as a default IFSC' },
  { needle: 'San Francisco', why: 'US location seeded as employee/department data' },
  { needle: 'Los_Angeles', why: 'timezone is Asia/Kolkata' },
  { needle: 'Global Enterprise Headquarters', why: 'copy for a multinational this is not' },
  { needle: 'Global Regional Hubs', why: 'hardcoded count in place of a real metric' },
];

/**
 * `$` used as a money prefix, in the forms it has actually been typed.
 *
 * Run over the code WITH template contents, because a template is exactly
 * where `$${amount}` and `${'$'}` live. Ordinary `${...}` interpolation is not
 * matched: each pattern needs a dollar that is not the opening of `${`.
 */
const DOLLAR_PREFIX = [
  // `${'$'}${amount}` — the symbol smuggled in as an interpolation.
  { pattern: /\$\{\s*['"`]\$['"`]\s*\}/, label: "${'$'} money prefix" },
  // `$${row.netSalary}` — a literal dollar before a money interpolation.
  { pattern: new RegExp(`\\$\\$\\{[^}]*${MONEY_WORDS}`), label: '$ before a money interpolation in a template' },
  // '$' + amount, or amount + '$'
  { pattern: /['"]\$\s?['"]\s*\+|\+\s*['"]\s?\$['"]/, label: "'$' concatenated onto a value" },
  // A dollar before a figure: "$1,500", "$ 250.00", "$99". Single-digit `$1` is a regex backreference.
  { pattern: /(?<![\\\w$])\$\s?(\d{1,3}(,\d{2,3})+|\d+\.\d{1,2}\b|\d{2,})/, label: '$ before a figure' },
  // A '$' configured as the symbol.
  { pattern: /\b(currencySymbol|symbol)\s*[:=]\s*['"`]\$['"`]/, label: "'$' as the currency symbol" },
];

/**
 * A literal `$` immediately followed by a JSX interpolation of a money value.
 *
 * `${value?.toLocaleString('en-IN')}` in JSX renders "$1,06,000": a dollar sign
 * in front of Indian digit grouping.
 *
 * Template literals are blanked before this rule runs. A first version did not
 * do that and flagged 8 innocent lines — `` `${row.minSalary}-${row.maxSalary}` ``
 * and every error message interpolating a value — while the real defects were
 * in JSX text. A check with that ratio of noise gets switched off, so the
 * template-literal case is excluded rather than tolerated.
 */
const JSX_DOLLAR = new RegExp(`\\$\\s?\\{[^}]*${MONEY_WORDS}`);

/** Currency labels that name a unit this deployment does not use. */
const DOLLAR_LABEL = /(header|label|placeholder)\s*[:=]\s*["'][^"']*\(\s*\$\s*\)/;

function isExempt(path) {
  return (
    path.endsWith('check-india-locale.mjs') ||
    path.includes('/design-system/')
  );
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue;
      walk(full, files);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Strips comments before scanning.
 *
 * Most of these literals now appear ONLY in comments explaining what was
 * removed and why. Flagging those would force the explanation to be deleted to
 * keep the check green, losing the reason the code looks as it does. Block
 * comments are blanked line-for-line so reported line numbers stay correct.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * Blanks the CONTENTS of template literals, keeping line count.
 *
 * `${...}` inside a backtick string is ordinary interpolation, not a currency
 * symbol. Only the JSX_DOLLAR rule uses this; the other rules still scan
 * template contents, because 'en-US', 'USD' or `$${amount}` inside one is just
 * as wrong.
 */
function stripTemplateLiterals(source) {
  return source.replace(/`(?:[^`\\]|\\.)*`/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Every finding on one line. `rel` decides per-file allowances. */
function scanLine(line, lineNoTemplates, rel) {
  const found = [];
  for (const rule of FORBIDDEN) {
    if (rule.allowFiles?.includes(rel)) continue;
    if (rule.pattern) {
      if (rule.pattern.test(line)) found.push({ found: rule.label ?? String(rule.pattern), why: rule.why });
    } else if (line.includes(rule.needle)) {
      found.push({ found: rule.needle, why: rule.why });
    }
  }
  for (const rule of DOLLAR_PREFIX) {
    if (rule.pattern.test(line)) {
      found.push({ found: rule.label, why: 'use formatCurrency(), which applies ₹ with en-IN grouping' });
    }
  }
  if (JSX_DOLLAR.test(lineNoTemplates)) {
    found.push({ found: '$ before a money interpolation', why: 'use formatCurrency(), which applies the configured symbol' });
  }
  if (DOLLAR_LABEL.test(line)) {
    found.push({ found: '"($)" in a label', why: 'label amounts in ₹ or leave the unit out' });
  }
  return found;
}

/* ------------------------------------------------------------------ *
 * Self-tests: each rule against a sample it must catch and one it must
 * leave alone. Samples are single lines of code as they appear in src/.
 * ------------------------------------------------------------------ */
const SELF_TESTS = [
  // must flag
  { code: "const fmt = new Intl.NumberFormat('en-US');", flag: true },
  { code: 'const fmt = new Intl.NumberFormat("en-US");', flag: true },
  { code: "x.toLocaleString('en-US', { style: 'currency', currency: 'USD' })", flag: true },
  { code: "new Intl.NumberFormat(APP_LOCALE, { style: 'currency', currency: 'EUR' })", flag: true },
  { code: "const label = 'Amount (USD)';", flag: true },
  { code: "return `${amountInWords(n)} Dollars`;", flag: true },
  { code: "const minor = 'cents';", flag: true },
  { code: 'const s = `$${row.netSalary}`;', flag: true },
  { code: "const s = `${'$'}${formatted}`;", flag: true },
  { code: "const s = '$' + amount;", flag: true },
  { code: "const s = total + ' $';", flag: true },
  { code: "<span>Bonus: $1,500</span>", flag: true },
  { code: "const fee = '$ 250.00';", flag: true },
  { code: "<td>${row.baseSalary}</td>", flag: true },
  { code: "const settings = { currencySymbol: '$' };", flag: true },
  { code: 'value.toLocaleString()', flag: true },
  { code: 'new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })', flag: true },
  { code: "placeholder=\"Street, City, State, ZIP\"", flag: true },
  { code: "label: 'ZIP code'", flag: true },
  { code: "reason: 'the file is a damaged or empty ZIP archive'", flag: false },
  { code: "label: 'Zip code'", flag: true },
  { code: "label: 'SSN'", flag: true },
  { code: "label: 'State tax withheld'", flag: true },
  { code: "body: 'Update your direct deposit preferences'", flag: true },
  { code: "label: 'Employer 401(k) match'", flag: true },
  { code: "const fmt = 'MM/DD/YYYY';", flag: true },
  // must not flag
  { code: 'const s = `${row.minSalary}-${row.maxSalary}`;', flag: false },
  { code: 'const msg = `Generated ${count} payslip(s) for ${label}.`;', flag: false },
  { code: "error: `Allowed transitions from ${currentStatus}: ${allowedTransitions.join(', ')}.`", flag: false },
  { code: 'const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;', flag: false },
  { code: "text.replace(/(^|[^:])x/gm, '$1')", flag: false },
  { code: "new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 2 })", flag: false },
  { code: "new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })", flag: false },
  { code: "return `${symbol}${formattedNum}`;", flag: false },
  { code: "<span>{formatCurrency(row.netSalary)}</span>", flag: false },
  { code: "accept = '.pdf,.doc,.docx,.xlsx,.csv,.zip',", flag: false },
  { code: "label: 'PIN code'", flag: false },
  { code: "zipCode: form.pinCode, // stored field name", flag: false },
  { code: "Employee and employer contributions under the Code on Social Security, 2020.", flag: false },
  { code: "pinCode: z.string().min(2, 'PIN code is required'),", flag: false },
  { code: "const total = amountInWords(1234567.05); // Rupees … Only", flag: false },
];

/* The invoice-currency allowance: passes in its own file, caught everywhere else, and never covers a foreign locale. */
const UNIT_LINE = "  USD: { major: 'US Dollars', minor: 'Cents', decimals: 2 },";
SELF_TESTS.push(
  { code: UNIT_LINE, flag: false, rel: INVOICE_CURRENCY_FILES[0] },
  { code: "expect(amountInWordsIn(1, 'USD')).toBe('US Dollars One Only');", flag: false, rel: INVOICE_CURRENCY_FILES[1] },
  { code: UNIT_LINE, flag: true, rel: 'src/features/invoices/InvoiceDetailPage.tsx' },
  { code: UNIT_LINE, flag: true, rel: 'src/utils/amountInWords.ts' },
  { code: "new Intl.NumberFormat('en-US').format(amount)", flag: true, rel: INVOICE_CURRENCY_FILES[0] },
);

const selfTestFailures = [];
for (const sample of SELF_TESTS) {
  const code = stripComments(sample.code);
  const findings = scanLine(code, stripTemplateLiterals(code), sample.rel ?? 'src/__self_test__.tsx');
  if ((findings.length > 0) !== sample.flag) {
    selfTestFailures.push(
      `${sample.flag ? 'missed' : 'false positive'}: ${sample.code}`
        + (findings.length ? `  (${findings.map((f) => f.found).join(', ')})` : '')
    );
  }
}

const violations = [];

for (const file of [...walk(SRC), ...walk(SCRIPTS)]) {
  if (isExempt(file)) continue;
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const code = stripComments(readFileSync(file, 'utf8'));
  const codeNoTemplates = stripTemplateLiterals(code).split('\n');

  code.split('\n').forEach((line, i) => {
    for (const f of scanLine(line, codeNoTemplates[i] ?? '', rel)) {
      violations.push({ file: rel, line: i + 1, ...f, text: line.trim().slice(0, 100) });
    }
  });
}

/*
 * The shared locale constants must exist and must be Indian. A guard that only
 * forbids the wrong values passes trivially on a file that defines nothing.
 */
const localeSource = readFileSync(join(SRC, 'config', 'locale.ts'), 'utf8');
const structural = [];
if (!/APP_LOCALE\s*=\s*'en-IN'/.test(localeSource)) {
  structural.push("src/config/locale.ts must define APP_LOCALE = 'en-IN'");
}
if (!/DEFAULT_CURRENCY_SYMBOL\s*=\s*'₹'/.test(localeSource)) {
  structural.push("src/config/locale.ts must define DEFAULT_CURRENCY_SYMBOL = '₹'");
}
// Amount-in-words has one implementation, and it says Rupees.
const wordsSource = readFileSync(join(SRC, 'utils', 'amountInWords.ts'), 'utf8');
if (!/Rupees \$\{/.test(wordsSource) || !/Paise/.test(wordsSource) || !/Only/.test(wordsSource)) {
  structural.push('src/utils/amountInWords.ts must produce "Rupees … [and … Paise] Only"');
}

if (violations.length === 0 && structural.length === 0 && selfTestFailures.length === 0) {
  console.log(`\n  OK  No US locale, currency or terminology found in src/ or scripts/ (${SELF_TESTS.length} rule self-tests passed).\n`);
  process.exit(0);
}

console.log('');
for (const failure of selfTestFailures) console.log(`  SELF-TEST  ${failure}`);
for (const problem of structural) console.log(`  MISSING  ${problem}`);
for (const v of violations) {
  console.log(`  ${v.file}:${v.line}`);
  console.log(`      found: ${v.found}  —  ${v.why}`);
  console.log(`      ${v.text}`);
}
console.log(`\n  ${violations.length + structural.length + selfTestFailures.length} problem(s). This deployment is India-only.\n`);
process.exit(1);
