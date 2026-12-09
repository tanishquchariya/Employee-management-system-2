/** Seeded once into the SystemSettings singleton, then editable via the UI. */
export const DEFAULT_SETTINGS = {
  /*
   * The organisation, as registered.
   *
   * This lives here, in the BACKEND defaults that seed the database — not in
   * frontend source. A previous version of this codebase shipped a company's
   * name, tax id, registration number and address in the client bundle; those
   * were removed, and the settings document is now the single source. Anything
   * that displays the organisation reads it from GET /settings or GET /config.
   *
   * Public register details only. The PAN and TAN are deliberately NOT
   * committed here — see the note on taxId below.
   */
  organization: {
    // Display name (headers, certificates, email sign-offs). The legal name
    // below stays exactly as registered with the MCA, since invoices and
    // statutory documents must match the register.
    companyName: 'Alkhomasi Software Pvt. Ltd.',
    legalName: 'AL KHOMASI SOFTWARE PRIVATE LIMITED',

    /*
     * PAN, read from the environment rather than committed.
     *
     * A Permanent Account Number is a tax identifier. It appears on payslips
     * and TDS paperwork so it is not a secret, but committing it to the
     * repository puts it in every clone, fork and CI log for the life of the
     * project. Set ORG_TAX_ID in the deployment environment, or enter it once
     * through Settings > Organisation.
     */
    taxId: process.env.ORG_TAX_ID ?? '',

    // Corporate Identity Number, from the MCA public register.
    registrationNumber: 'U63999MP2026PTC086415',

    /*
     * Employer statutory registrations — intentionally BLANK.
     *
     * TAN is needed to file TDS, GSTIN for invoicing, and the PF/ESIC
     * establishment codes to file the monthly ECR and ESI returns. They are
     * real registration numbers issued to al-khomasi, so they are left empty
     * for HR to enter through Settings > Organisation (or supplied by the
     * environment) rather than seeded with a plausible-looking value that could
     * be copied onto a filing.
     */
    tan: process.env.ORG_TAN ?? '',
    gstin: process.env.ORG_GSTIN ?? '',
    pfEstablishmentCode: process.env.ORG_PF_CODE ?? '',
    esicEstablishmentCode: process.env.ORG_ESIC_CODE ?? '',

    website: process.env.ORG_WEBSITE ?? '',
    primaryEmail: process.env.ORG_PRIMARY_EMAIL ?? '',
    primaryPhone: process.env.ORG_PRIMARY_PHONE ?? '',

    address: '1st Floor, Utkarsh Arcade, New Shivaji Nagar, Thatipur, R.K. Puri',
    city: 'Gwalior',
    state: 'Madhya Pradesh',
    zipCode: '474011',
    country: 'India',

    // Incorporated 20 August 2026. The Indian financial year runs April–March.
    fiscalYearStartMonth: 'April',
    baseCurrency: 'INR',
    logoUrl: '/logo-wordmark.png',
  },
  theme: {
    mode: 'system',
    accentColor: 'indigo',
    density: 'comfortable',
    showCompanyLogo: true,
    enableAnimations: true,
    sidebarCollapsedByDefault: false,
  },
  notifications: {
    emailEnabled: true,
    smsEnabled: false,
    pushEnabled: true,
    slackWebhookEnabled: false,
    slackWebhookUrl: '',
    digestFrequency: 'daily',
    alertCategories: {
      onboarding: true,
      leaveRequests: true,
      payrollDisbursement: true,
      attendanceExceptions: true,
      performanceAppraisals: true,
      systemSecurity: true,
    },
  },
  emailTemplates: [
    {
      id: 'tpl-welcome',
      name: 'Employee Welcome & Portal Credentials',
      code: 'welcome_email',
      category: 'Onboarding',
      subject: 'Welcome to {{company_name}}! Account Setup Details',
      body: 'Dear {{employee_name}},\n\nWelcome to {{company_name}}. We are delighted to have you join us as {{job_title}} in the {{department}} team.\n\nYour portal credentials:\n- Work email: {{email}}\n- Temporary access code: {{temp_password}}\n\nSign in at {{portal_url}} to complete your profile and add your bank account details.\n\nWarm regards,\nThe People Team',
      variables: ['employee_name', 'company_name', 'job_title', 'department', 'email', 'temp_password', 'portal_url'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-payslip',
      name: 'Monthly Pay Slip Availability Notice',
      code: 'payslip_notification',
      category: 'Payroll',
      subject: 'Your pay slip for {{pay_period}} is available',
      body: 'Hello {{employee_name}},\n\nYour pay slip for {{pay_period}} has been generated and the net amount deposited to your account on file.\n\n- Net payable: {{net_pay}} {{currency}}\n- Method: Bank transfer (account ending {{account_last4}})\n\nDownload the detailed PDF from Profile > Documents.\n\nFinance & Payroll',
      variables: ['employee_name', 'pay_period', 'net_pay', 'currency', 'account_last4'],
      lastModified: null, // never edited
    },
    {
      /*
       * Sign-offs use {{company_name}}, not a hardcoded product name.
       *
       * These three read "WorkPulse HR", "WorkPulse Security" and "Reset your
       * WorkPulse password" — user-facing text in emails that LEAVE the system,
       * against a confirmed decision that nothing user-facing says WorkPulse.
       * The India/branding patch missed them because `tests/verify-india-locale.mjs`
       * checks locale, currency and US terminology, not the product name.
       *
       * The placeholder rather than "Al Khomasi" for the same reason the other
       * templates use it: the sign-off should follow the organisation setting,
       * not be pinned to whatever the company is called today.
       *
       * `company_name` was ADDED to each template's `variables` list at the same
       * time. Referencing a placeholder a template does not declare is the same
       * defect in miniature as every namespace mismatch in this project — two
       * vocabularies, one of them not consulted — and it would have rendered as
       * an unresolved placeholder in a live email.
       */
      id: 'tpl-leave-approved',
      name: 'Leave Application Approved',
      code: 'leave_approved',
      category: 'Leave',
      subject: 'Leave approved: {{leave_type}} ({{start_date}} to {{end_date}})',
      body: 'Dear {{employee_name}},\n\nYour request for {{leave_type}} from {{start_date}} through {{end_date}} ({{total_days}} day(s)) has been approved by {{approver_name}}.\n\nRemaining {{leave_type}} balance: {{remaining_balance}} day(s).\n\nEnjoy your time off.\n\n{{company_name}} HR',
      variables: ['employee_name', 'company_name', 'leave_type', 'start_date', 'end_date', 'total_days', 'approver_name', 'remaining_balance'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-leave-rejected',
      name: 'Leave Application Rejected',
      code: 'leave_rejected',
      category: 'Leave',
      subject: 'Update on your leave request: {{leave_type}}',
      body: 'Dear {{employee_name}},\n\nYour request for {{leave_type}} from {{start_date}} to {{end_date}} could not be approved.\n\nReason given: {{rejection_reason}}\n\nPlease speak with {{approver_name}} if you would like to discuss alternatives.\n\n{{company_name}} HR',
      variables: ['employee_name', 'company_name', 'leave_type', 'start_date', 'end_date', 'rejection_reason', 'approver_name'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-password-reset',
      name: 'Password Reset Request',
      code: 'password_reset',
      category: 'Security',
      subject: 'Reset your {{company_name}} password',
      body: 'Hello {{employee_name}},\n\nWe received a request to reset your password. Use the link below within {{expiry_minutes}} minutes:\n\n{{reset_link}}\n\nIf you did not request this, no action is needed and your password stays unchanged.\n\n{{company_name}} Security',
      variables: ['employee_name', 'company_name', 'reset_link', 'expiry_minutes'],
      lastModified: null, // never edited
    },
  ],
  attendanceRules: {
    standardWorkHoursPerDay: 8,
    shiftStartTime: '09:00',
    shiftEndTime: '17:00',
    gracePeriodMinutes: 15,
    halfDayHoursThreshold: 4,
    overtimeThresholdHours: 8,
    weekendDays: ['Saturday', 'Sunday'],
    defaultBreakDurationMinutes: 60,
    /*
     * Indian public holidays.
     *
     * The national holidays (Republic Day, Independence Day, Gandhi Jayanti)
     * are fixed. The rest follow lunar and religious calendars and MOVE EVERY
     * YEAR — they must be refreshed annually rather than assumed. Regional
     * holidays for Madhya Pradesh should be added by HR.
     */
    holidays: [
      { id: 'hol-republic', name: 'Republic Day', date: '2026-01-26' },
      { id: 'hol-holi', name: 'Holi', date: '2026-03-04' },
      { id: 'hol-ugadi', name: 'Gudi Padwa / Ugadi', date: '2026-03-19' },
      { id: 'hol-idulfitr', name: 'Id-ul-Fitr', date: '2026-03-21' },
      { id: 'hol-ramnavami', name: 'Ram Navami', date: '2026-03-27' },
      { id: 'hol-independence', name: 'Independence Day', date: '2026-08-15' },
      { id: 'hol-janmashtami', name: 'Janmashtami', date: '2026-09-04' },
      { id: 'hol-gandhi', name: 'Gandhi Jayanti', date: '2026-10-02' },
      { id: 'hol-dussehra', name: 'Dussehra', date: '2026-10-20' },
      { id: 'hol-diwali', name: 'Diwali', date: '2026-11-08' },
      { id: 'hol-christmas', name: 'Christmas Day', date: '2026-12-25' },
    ],
  },
  payrollRules: {
    payFrequency: 'Monthly',
    payDayOfMonth: 28,
    // Follows baseCurrency. A '$' symbol against an INR base currency labels
    // every figure in the application with the wrong unit.
    currencySymbol: '\u20B9',
    standardWorkDaysPerMonth: 22,
    taxWithholdingPercentage: 15,
    /*
     * NOT UPDATED FOR INDIAN PAYROLL — these are placeholders.
     *
     * The slabs below are the company-configured withholding tiers. The
     * Indian statutory model (PF wage ceiling, ESI, TDS under the new regime,
     * MP professional tax) lives in config/statutory.india.fy2026-27.js and is
     * not applied yet — it is gated on the MONEY-1 and MONEY-2 decisions.
     *
     * socialSecurityTaxRate and medicareTaxRate have been REMOVED: they are US
     * federal deductions with no Indian equivalent, and they were still being
     * taken from every payslip.
     */
    /*
      * `providentFundRate: 6` has been REMOVED. It was a statutory rate living
      * in an editable settings form, it was never ratified, and it was already
      * dead code — every salary structure carried a schema default of 12, which
      * the engine preferred, so no payslip ever used this value.
      *
      * What remains is the one genuinely configurable part: whether to
      * contribute above the ₹15,000 ceiling. Unset on purpose. Contribution
      * above the ceiling is voluntary under EPF Scheme 2026 and the two choices
      * give materially different deductions, so there is no safe default — the
      * engine refuses per employee until this is set to CEILING or FULL_BASIC.
      */
     pfContributionBasis: '',

    /*
     * BASIC SALARY AS A PERCENTAGE OF CTC. Unset on purpose, and refusing.
     *
     * Basic is the wage base for provident fund, ESI and gratuity, so a wrong
     * split produces a wrong statutory liability — and an inconsistent one
     * produces different liabilities for two people on the same package. It
     * was previously decided per employee by a literal in a salary modal
     * (`(annualCTC / 12) * 0.5`), which meant nobody owned it and nothing
     * could check it.
     *
     * No figure is written here. A number in this file would be read as the
     * rule, and this is a policy the organisation sets, not one the codebase
     * knows. The salary-structure endpoint refuses until it is set, on the
     * same pattern as `pfContributionBasis` above.
     *
     * There IS a floor: the Labour Codes put basic + DA + retaining allowance
     * at no less than 50% of total remuneration, so the settings validator and
     * the schema both refuse below 50 — the same way retention refuses below
     * its statutory minimum.
     */
    /*
     * SET TO THE FLOOR ON 2026-09-25, and the floor is the only figure this
     * file could carry honestly.
     *
     * The earlier decision was that no number belongs here, because a number
     * in a defaults file is read as the rule by whoever finds it. That still
     * holds for any value ABOVE the floor — 55, 60, whatever an organisation
     * negotiates — which is a commercial choice and remains unset until
     * someone makes it.
     *
     * 50 is different: basic + DA + retaining allowance may not lawfully be
     * less than half of total remuneration, so it is the minimum a structure
     * can carry rather than a preference. A fresh install landing on it is
     * landing on the lowest lawful split, which is a defensible default in a
     * way that any other figure would not be.
     *
     * Recorded by Amit, for al-khomasi. An organisation that pays a higher
     * basic sets it higher in Settings > Payroll Rules; the endpoint enforces
     * the floor either way. A structure keeps the basic it was saved with until
     * it is saved again under the new percentage.
     */
    basicPercentOfCTC: 50,
    healthInsuranceDeduction: 120,
    overtimeRateMultiplier: 1.5,
    overtimeThresholdHoursPerDay: 8,
    lopCalculationBasis: 'WorkingDays',
    allowLossOfPayDeductions: true,
    bonusPayoutMonth: 'December',
    directDepositCutoffDays: 3,
    autoGeneratePayslipPdf: true,
    requireMultiLevelPayrollApproval: false,
  },
  leaveRules: {
    // Leave years are calendar years (January–December), unlike payroll's April–March financial year.
    fiscalYearStart: 'January',
    /*
     * Carry-forward starts at a year whose opening balances HR has recorded;
     * null until HR sets it, so no carry-forward is applied (never assumed).
     */
    carryForwardFromYear: null,
    minServiceDaysForEligibility: 30,
    allowNegativeBalance: false,
    approvalLevelsRequired: 1,
    // These mirror the frontend's own defaults exactly (names, codes, quotas and
    // colours). The leave form falls back to the literal string
    // 'Annual Paid Time Off (PTO)' when settings have not loaded, so a divergence
    // here would let a request be filed against a type no rule matches.
    /*
     * Indian leave structure.
     *
     * Earned/Privilege, Casual and Sick, plus statutory maternity and a company
     * paternity allowance.
     *
     * STATUS: CONFIRMED as al-khomasi policy — EL 18, CL 12, SL 12, paternity 5,
     * with accumulated EL carry-forward capped at 30 days. Maternity is not a
     * policy choice: it is statutory under the Maternity Benefit Act 1961 at 26
     * weeks (182 days) for the first two children and 12 weeks thereafter.
     * Paternity leave is not statutory in India, so its 5 days is entirely a
     * company allowance.
     *
     * Leave years, and so carry-forward, follow the calendar year
     * (January–December), not the April–March financial year payroll uses.
     * Unused days carry into the next year up to the type's limit; the EL
     * ceiling accumulates across years, so it exceeds the 18-day annual quota
     * by design.
     */
    leaveTypes: [
      {
        id: 'lt-el', code: 'EL', name: 'Earned / Privilege Leave',
        annualQuotaDays: 18, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 7, carryForwardLimitDays: 30,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-emerald-500',
      },
      {
        id: 'lt-cl', code: 'CL', name: 'Casual Leave',
        annualQuotaDays: 12, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 1, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-sky-500',
      },
      {
        id: 'lt-sl', code: 'SL', name: 'Sick Leave',
        annualQuotaDays: 12, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 0, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-amber-500',
      },
      {
        // Statutory: Maternity Benefit Act 1961. 26 weeks = 182 days for the
        // first two children; 12 weeks = 84 days thereafter. The engine cannot
        // yet vary a quota by child count — recorded here and flagged.
        id: 'lt-ml', code: 'MATERNITY', name: 'Maternity Leave',
        annualQuotaDays: 182, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 0, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-pink-500',
      },
      {
        // Not statutory in India. Company allowance, placeholder pending
        // confirmation.
        id: 'lt-pl', code: 'PATERNITY', name: 'Paternity Leave',
        annualQuotaDays: 5, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 7, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-violet-500',
      },
      {
        id: 'lt-lop', code: 'LOP', name: 'Loss of Pay',
        annualQuotaDays: 0, isPaid: false, requiresApproval: true,
        advanceNoticeDays: 3, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-slate-500',
      },
      {
        id: 'lt-comp', code: 'COMP', name: 'Compensatory Off',
        annualQuotaDays: 12, isPaid: true, requiresApproval: true,
        advanceNoticeDays: 1, carryForwardLimitDays: 0,
        allowEncashment: false, requireMedicalCertificate: false, color: 'bg-teal-500',
      },
    ],
  },
  /*
   * Full & Final settlement policy. Unset values ('' / null) are refused at
   * submit and approve, and shown as blocked lines on a Draft. The due-date
   * rule (2 working days after the last working day, Code on Wages) and the
   * per-reason notice-recovery flags are the product owner's stated defaults.
   */
  fnfRules: {
    noticePeriodDefaultDays: null,
    noticeServedDayCount: '',
    noticeRecoveryBasis: '',
    noticeRecoveryDivisor: '',
    noticeRecoveryResigned: true,
    noticeRecoveryTerminated: false,
    noticeRecoveryAbsconded: true,
    leaveEncashmentBasis: '',
    leaveEncashmentDivisor: '',
    dueDateWorkingDays: 2,
  },
  /*
   * Invoicing. The prefixes are the organisation's chosen series ("AK"); the
   * LUT and the bank account printed for remittance are left blank on
   * purpose — issuing refuses, listing them, until finance enters the real
   * ones. Nothing here is a placeholder that could reach a client.
   */
  invoicing: {
    invoicePrefix: 'AK',
    creditNotePrefix: 'AK/CN',
    lutArn: '',
    lutValidFrom: '',
    lutValidTo: '',
    bankAccountName: '',
    bankName: '',
    bankAccountNumber: '',
    bankIfsc: '',
    bankBranch: '',
    bankSwift: '',
    invoiceFooterNote: '',
    /* Payment reminders: the product owner's schedule. The finance mailbox is finance's to enter. */
    financeEmail: '',
    reminderBeforeDueDays: [3],
    reminderOverdueDays: [1, 7, 15, 30],
    reminderRepeatEveryDays: 15,
    reminderStopAfterDays: 90,
    reminderSendTimeIST: '09:00',
  },
  /*
   * Audit retention: EVERY FIELD UNSET, deliberately.
   *
   * The `pfContributionBasis` precedent. There is no safe default retention
   * period: the two plausible ones (a year, seven years) differ by a factor of
   * seven, the choice is a legal and organisational decision, and the cost of
   * guessing is audit rows that no longer exist. So nothing is guessed, and
   * `modules/audit/retention.js` refuses until a person sets it.
   *
   * `statutoryFloorDays` is unset for the same reason one step further: Indian
   * payroll, TDS and provident-fund record-keeping obligations run to several
   * years and vary by statute and by state. Writing a number here would be
   * inventing law.
   */
  /*
   * ───────────────────────────────────────────────────────────────────────
   * RECORDED BY THE OPERATOR, NOT DERIVED FROM STATUTE.
   *
   * These shipped unset and refusing, on the stated reasoning that a number
   * in this file would be read as law by whoever found it. They are set now
   * because a person decided them — and `floorSource` on every floor is what
   * keeps that distinction alive once the values are in a database and look
   * like every other configured number.
   *
   * The archive policy is RETAIN_INDEFINITELY, which is the non-destructive
   * one: nothing is removed under it even if a purge is built later. The
   * period below it is the answer to "how long is a row current", not an
   * instruction to delete anything after it.
   *
   * None of this makes deletion possible. `models/auditImmutability.js`
   * refuses every delete path unconditionally and does not consult this
   * policy — turning retention on is an edit to those hooks, by a person, not
   * a settings change. See the runbook.
   * ───────────────────────────────────────────────────────────────────────
   */
  auditRetention: {
    retentionPeriodDays: 2920,
    archivePolicy: 'RETAIN_INDEFINITELY',
    archiveDestination: '',
    /*
     * FLOORS, not periods. The organisation period above governs how long a
     * row is kept; these are the minimums a future reduction of that period
     * cannot go below, per category.
     *
     * Written out for EVERY category in the catalogue rather than relying on
     * "everything else", because "everything else" is not a category: a
     * category added later would silently inherit a figure chosen before it
     * existed. Running the resolver against a first draft of this list showed
     * exactly that — `trailAccess` and `notifications` are in the catalogue
     * and were not in the list. `tests/verify-audit.mjs` compares the two.
     */
    categoryOverrides: [
      { category: 'payroll', statutoryFloorDays: 2920, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'peopleData', statutoryFloorDays: 2920, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'workTime', statutoryFloorDays: 1095, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'authentication', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'authorization', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'governance', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'configuration', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'trailAccess', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
      { category: 'notifications', statutoryFloorDays: 365, floorSource: 'Set by Amit (al-khomasi) on 2026-09-25, pending confirmation with the company accountant. NOT a statutory citation.' },
    ],
    legalHoldActive: false,
    legalHoldReason: '',
    exportRequiresReason: false,
    exportMaxRows: 0,
    policyConfirmedBy: 'Amit (al-khomasi)',
    policyConfirmedAt: null,
  },

  general: {
    language: 'en-IN',
    timezone: 'Asia/Kolkata',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    sessionTimeoutMinutes: 30,
    /*
     * `auditLogLevel` has been REMOVED — it had no consumer anywhere, so none
     * of its three values changed what was recorded. See settings.model.js.
     */
    maintenanceMode: false,
    maintenanceMessage: '',
  },
};

export default DEFAULT_SETTINGS;
