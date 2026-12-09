/**
 * The single definition of what counts as sensitive employee data.
 *
 * This list previously lived as a local const inside employee.service.js with
 * one consumer. It now has three, and they must not drift apart:
 *
 *   1. RESPONSE STRIPPING — withheld from callers lacking
 *      `employees.view_salary` (employee.service.js).
 *   2. WRITE GUARD — a role that cannot edit salary is refused when it attempts
 *      to change one of these (employee.service.js, assertNoSensitiveChanges).
 *   3. AUDIT REDACTION — values are never written into an audit row's
 *      before/after diff (utils/auditRedaction.js).
 *   4. SENSITIVE-READ LOGGING — which fields a caller read, recorded by NAME
 *      and never by value.
 *
 * Three copies of a list like this is how one of them ends up missing a field:
 * the field is then stripped from responses but still written to the audit log,
 * which is the least-protected place it could land.
 *
 * The three lists below are purpose-named on purpose. Consumers 1 and 2 are
 * employee-scoped and import SENSITIVE_EMPLOYEE_FIELDS alone; only the audit
 * consumers compose all three, in `isSensitiveKey`. Merging them into one list
 * would make the employee write guard start refusing organisation fields it has
 * no business knowing about.
 */

/**
 * Compensation, banking and statutory identifiers.
 *
 * `aadhaarLast4` is here explicitly even though only four digits are ever
 * stored: it is an identity-bearing fragment, and the audit log is read by a
 * different and broader audience than the employee record.
 */
export const SENSITIVE_EMPLOYEE_FIELDS = Object.freeze([
  'baseSalary', 'bankName', 'accountNumber', 'ifsc',
  'allowances', 'deductions', 'payFrequency',
  /*
   * Statutory identifiers are compensation-adjacent and identity-bearing, so
   * they are stripped from list and detail responses alongside salary and bank
   * details unless the caller holds employees.view_salary.
   */
  'pan', 'uan', 'esicNumber', 'aadhaarLast4',
]);

/**
 * Fields that must never appear in an audit row, in any form.
 *
 * Wider than the employee list: it also covers secrets that are not employee
 * data but could be caught by a diff of a request body — a password change, a
 * token refresh, a settings import carrying credentials.
 *
 * Matched case-insensitively on the KEY NAME, and by substring, so
 * `newPassword`, `password_confirmation` and `refreshToken` are all caught
 * without having to enumerate every caller's naming style.
 */
export const NEVER_AUDIT_KEY_FRAGMENTS = Object.freeze([
  'password', 'token', 'secret', 'apikey', 'api_key',
  'authorization', 'cookie', 'otp', 'pin', 'cvv',
  'aadhaar', 'accountnumber', 'account_number', 'ifsc',
  /*
   * `esiEnhancedWageLimit` — whether the enhanced ESI wage limit applies to an
   * employee, which is disability-adjacent.
   *
   * REDACTED FROM AUDIT ROWS, and deliberately NOT added to
   * SENSITIVE_EMPLOYEE_FIELDS. Those three consumers move together — response
   * stripping, the write guard, and audit redaction — and putting it there
   * would make the field unsettable by an HR user without `employees.view_salary`,
   * which is the wrong outcome: recording it is ordinary HR work and refusing
   * to record it leaves the payroll engine refusing instead.
   *
   * The audit trail is the surface that matters here. It has a far wider
   * readership than the employee record, it is CSV-exportable, and an audit row
   * reading `esiEnhancedWageLimit: false -> true` states something about a
   * person that the row exists to record the CHANGE of, not the value. It
   * records that the field changed and withholds what it changed to.
   */
  'esienhancedwagelimit',
]);

/**
 * Payroll figures, matched EXACTLY.
 *
 * This list exists because of a defect in its absence. Phase 2b moved a salary
 * figure out of an audit row's free-text description — `annual CTC of
 * ${structure.annualCTC}` — and into the `changes` field, with a comment
 * asserting that `record()` would reduce it to `{ changed: true }`. It would
 * not: `isSensitiveKey` only knew the EMPLOYEE vocabulary, where the field is
 * called `baseSalary`. Every payroll name — `annualCTC`, `grossSalary`,
 * `netSalary`, `totalDeductions`, `specialAllowance`, `amount` — fell through
 * unredacted. Sixteen of them, measured. The fix made the leak less visible
 * instead of removing it, which is worse than leaving it in the sentence.
 *
 * The lesson is the same one the field-list reversal taught: a control applies
 * to the vocabulary it was written against, and payroll has its own. Taken
 * from the PayrollRecord, salary-structure, revision-history and adjustment
 * schemas rather than guessed, so the list covers the names the diffs actually
 * pass.
 *
 * Exact match. `tax`, `basic`, `bonus` and `amount` are short, common words
 * that would redact `taxBracketPercentage`, `basicDetails` and half the
 * codebase as substrings.
 */
export const SENSITIVE_PAYROLL_FIELDS = Object.freeze([
  // Payslip
  'grossSalary', 'netSalary', 'totalAllowances', 'totalDeductions',
  'tax', 'incomeTax', 'providentFund', 'employeeStateInsurance',
  'professionalTax', 'healthInsurance', 'healthInsuranceMonthly',
  'otherDeductions', 'uncollectedRelief', 'uncollectedDeductions',
  'hra', 'transport', 'transportAllowance', 'medical', 'medicalAllowance',
  'bonus', 'specialAllowance', 'dearnessAllowance', 'conveyance', 'otherAllowances',
  'bankAccount', 'calculationBreakdown',
  // Structure and revisions
  'annualCTC', 'monthlyGross', 'monthlyBaseSalary', 'basic',
  'previousCTC', 'newCTC', 'incrementPercentage',
  /*
   * A tax bracket percentage is not an amount, but it says which slab the
   * person is in, which bounds their salary. Included for the same reason
   * `aadhaarLast4` is in the employee list: a fragment that identifies is
   * treated as the thing it identifies.
   */
  'taxBracketPercentage',
  // Adjustments
  'amount',
]);

/**
 * Organisation statutory registrations, matched EXACTLY rather than by
 * substring.
 *
 * These are the employer's own registration numbers, not personal data — a
 * GSTIN appears on every invoice the company issues. They are redacted anyway,
 * for the reason already recorded against `taxId` in settings.defaults.js: they
 * are real numbers that end up on statutory filings, and an audit row is a
 * broadly-read, backed-up, CSV-exportable copy. Recording that the GSTIN
 * changed answers the audit question completely.
 *
 * Exact match, NOT a fragment, because `tan` is three letters. As a substring
 * it would redact `instance`, `important`, `standardDeduction` and `constant` —
 * a list of false positives that grows with the codebase and silently blanks
 * fields nobody asked to hide. Fragment matching is only safe for tokens long
 * enough to be unambiguous.
 */
export const SENSITIVE_ORG_FIELDS = Object.freeze([
  'taxId', 'tan', 'gstin', 'pfEstablishmentCode', 'esicEstablishmentCode',
]);

export default {
  SENSITIVE_EMPLOYEE_FIELDS,
  SENSITIVE_PAYROLL_FIELDS,
  SENSITIVE_ORG_FIELDS,
  NEVER_AUDIT_KEY_FRAGMENTS,
};
