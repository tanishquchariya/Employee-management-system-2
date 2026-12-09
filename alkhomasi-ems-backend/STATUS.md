# Al Khomasi EMS — status

State of the codebase after the October 2026 review remediation. Read alongside
the README and the root `CODE_REVIEW.md`.

## Before go-live

These are deployment steps and decisions, not code defects. The ordered
checklist is `docs/release-runbook.md`.

1. **Fresh install.** Production and development databases are recreated, not
   migrated: `npm run db:setup -- --confirm-production` builds every declared
   index (production runs with `autoIndex` off, so until then the unique
   indexes the code relies on — `(employee, date)` attendance, `(employee,
   cycleKey)` payroll, one running payroll operation per cycle, partial unique
   employee email — do not exist), the system roles, the settings and the first
   Super Admin (`SETUP_ADMIN_*`). Migrations 001–025 were retired; their end
   state is what `db:setup` writes, asserted by `verify-db-commands` and
   `verify-db-setup-realdb`. Future changes to existing data go through
   `npm run db:migrate` (`scripts/migrations/README.md`).
2. **Statutory sign-off.** Every block in `config/statutory.india.fy2026-27.js`
   is `confirmed: false`, so payroll generate, process and recalculate refuse
   the whole run up-front (422 `PAYROLL_STATUTORY_UNCONFIRMED`, listing the
   PF / ESI / Professional Tax / TDS blocks), and the demo seed writes no
   payslips. Payroll runs once finance confirms them.
3. **CSRF.** Enforced by default in production. Deploy the frontend build
   that sends the token from memory first, then the API (README, "Deploy
   order"). `CSRF_ENFORCE=false` still works but logs a startup warning.
4. **Mail, Redis and the report worker.** Production refuses to boot without
   `REDIS_URL`. Set `MAIL_FROM`, `SMTP_HOST` (plus `SMTP_USER`/`SMTP_PASS`) and
   `APP_BASE_URL`; without them forgot-password returns 503
   `MAIL_NOT_CONFIGURED` rather than claiming an email was sent, and scheduled
   reports cannot be created. Run `npm run worker` as a separate process.
5. **Full & Final sign-off.** Every block in
   `config/fnf.india.js` is `confirmed: false` with the gratuity ceiling,
   part-year rounding, wages definition and the s.10(10)/10(10AA) exemption caps
   `null`; the organisation's `fnfRules` settings (default notice days, served-day
   counting, recovery and encashment basis/divisor) are unset. Drafts compute and
   show the dependent lines as blocked; submit and approve refuse (422
   `FNF_NOT_FINALISABLE`) listing every missing item, as does the PF/ESI/PT/TDS gate.
6. **Invoicing sign-off.** The GST
   rates in `config/gst.india.js` are `confirmed: false` and `null`; finance
   records them with `npm run gst:sign-off` (audited). The organisation GSTIN,
   the LUT (ARN and validity), the remittance bank account and the finance
   mailbox are blank and entered in Settings → Invoicing. Until each is in place
   drafts show "rate not confirmed" and issue refuses (422 `INVOICE_NOT_ISSUABLE`)
   listing them.
7. **Product decisions (October 2026).** Finance confirms the overtime
   multiplier (Settings → Payroll Rules); HR sets each shift's paid break
   allowance (Attendance → Shifts), the carry-forward start year (Settings →
   Leave Rules) and records opening balances (Leave → Balances).

## Open decisions (deliberately unchanged)

| | Status | Current behaviour |
|---|---|---|
| Statutory formulas | Open | TDS is annualised from the month's gross; professional tax is banded monthly; PF uses pre-LOP basic. Left for finance to decide. |
| Break time (MONEY-1) | **Decided (Oct 2026)** | Worked hours = check-out − check-in − (recorded break beyond the shift's paid break allowance, `Shift.paidBreakMinutes`). A shift with no allowance set pays no break: every recorded break minute is deducted. The shift's fixed `breakDurationMinutes` is now the scheduled break shown on the roster and is not deducted. Applies to clock-out (a running break is closed and counted), manual entries and edits (`totalBreakMinutes`; an edit keeps the recorded break), approved corrections, overtime and half-day status, the monthly report and dashboards. Payroll pays approved overtime *claims* and charges `Absent` days, so it reads the claims, not attendance hours; the timesheet cross-check reads only `Absent`. |
| Overtime multiplier | **Decided (Oct 2026)** | One multiplier: `payrollRules.overtimeRateMultiplier`. `attendanceRules.overtimeRateMultiplier` is removed from the settings schema, defaults, `/config` and the Attendance Rules screen. The per-claim `rateMultiplier` stays stored and ignored. Payroll refuses approved overtime when the payroll multiplier is not set (it used to assume 1.5). |
| Department Manager appraisals | **Decided (Oct 2026)** | Own department only: the role no longer holds `performance.view`; `performance.manage_dept` scopes reviews, goals, feedback, promotions (without pay), analytics and the report bundle's performance section to their department, refuses another department's id (403), and still opens the Performance and Appraisals pages. A `manage_dept` account with no linked employee sees no appraisals (it used to see all). Team Lead (also `manage_dept`) now opens the Appraisals pages for its department too. |
| Team Lead appraisals | **Decided (Oct 2026)** | Team Lead keeps appraisals for its own department through `performance.manage_dept`, exactly as the Department Manager does (confirmed by the product owner; no code or migration change). |
| Leave across the year end | **Decided (Oct 2026)** | Leave years are calendar years (the balance rule). A request spanning 31 December is charged per year: `yearSplit: [{ year, days }]` is stored on every new request and each year's working days come from that year's balance; the apply-time check validates each year separately and the refusal names the year. Balances, the F&F encashment balance and the apply dialog read the split; loss of pay and payroll already count leave per date. Requests filed before this release have no split and stay charged wholly to their start year. Carry-forward now goes into the next year's balance (row below) and reads the split: a request's days in each year reduce what that year carries on. |
| Leave carry-forward | **Decided (Oct 2026)** | Balance for year Y = quota + carried in, carried in = min(limit, max(0, remaining of Y−1)), remaining including Y−1's own carry-in (it chains); pending days count as spent; types with limit 0 carry nothing. The chain starts at `leaveRules.carryForwardFromYear` (Settings › Leave Rules; null by default and in the seed, whose leave history does not cover a full earlier year): while null nothing carries and balances say "Carry-forward: not set up". The start year's carry-in is an HR-recorded opening balance (`LeaveOpeningBalance`, unique per employee/year/type, 0..limit in half days, audited, never on oneself; `leave.approve`; single or all-or-nothing CSV bulk with per-row errors); unrecorded = "not recorded" (`carriedInDays: null`), total = quota only, never 0. Years before the start year carry nothing; an employee carries nothing into their join year and their chain starts there. Used by balances, the dashboard, apply-time and concurrent-submit checks (which also refuse a request that would starve an already-filed later-year request of its carry-in) and F&F encashment (blocked with the reason while not recorded; a warning while not set up). The balance returns `quotaDays`, `carriedInDays`, `carryStatus`, `carryForwardLimitDays` (the old `carryForwardDays`, which was the limit, is gone). |
| Leave year | **Decided (Oct 2026)** | Calendar year, January–December, for leave (balances always were); labels say "Leave year 2026 (Jan–Dec)". `leaveRules.fiscalYearStart` is fixed at January. Payroll and tax keep the April–March financial year. |
| Pay frequency | **Decided (Oct 2026)** | Monthly only, enforced by the API for employees and payroll settings ("Payroll runs monthly only."). The Mongoose enums stay broad so a not-yet-migrated record still saves; the UI shows a stored legacy value as "not supported" / "as recorded". |
| Back-dated leave | **Decided (Oct 2026)** | A request starting before the day it is submitted is allowed and stored `backDated: true` with `noticeRule` ("Earned / Privilege Leave needs 7 days' notice", or null when the type needs none); approvers see a "Back-dated" badge with the rule in the leave list, approval cards, request detail and the dashboard queue; the employee sees it too; the submit audit row says so (severity warning). Requests starting today or later must still meet the notice period or are refused, as before. |
| `standardWorkDaysPerMonth` | Open | Always used as the LOP divisor (default 22); `FixedBase` behaves like `WorkingDays`. |
| Employment status | `Active`, `On Leave` (long leave), `Notice Period`, `Separated` (terminal). Probation is a flag; project allocation (`Allocated`/`Bench`) is separate and ignored by payroll. |
| Leavers' last month | Excluded from the monthly run (reason `SEPARATED` / `EXIT_IN_CYCLE`); settled by Full & Final (`/api/v1/fnf`, screen `/payroll/fnf`). |
| Profile documents | Real files (PDF, JPG, PNG, DOCX, ≤ 10 MB) in object storage; owner and HR (`employees.view_full`) only; older name-only records show "No file attached". |

## Infrastructure (this release)

**Mail.** SMTP through nodemailer (`services/mail.service.js`), STARTTLS
required unless `SMTP_SECURE`; the MIME is built in-house and sent raw with an
explicit envelope, and a recipient the server refuses fails the send.
`npm run mail:verify` checks the settings. Unconfigured mail is a typed 503 error, never a no-op.

**Redis.** Rate limiters (global, auth, certificate verification) use
`rate-limit-redis` with separate prefixes; the permission (30s), settings (30s)
and dashboard (60s) caches are shared, and a write on one instance invalidates
the others over pub/sub (`services/cache.service.js`). `/health` reports Redis
and degrades to 503 when it is configured but unreachable. Login lockout was
already in MongoDB (`LoginAttempt`).

**Scheduled reports.** BullMQ worker (`src/worker.js`): a one-minute tick
claims due schedules atomically and queues sends with retries. Reports are
built with the owner's permissions and scope; XLSX or CSV only.

## Full & Final settlement

`modules/fnf`, computed by `engines/fnf.engine.js`. Earnings: exit-month salary
pro-rated to the last working day with LOP (the payroll engine's
`calculateEarnings`; zero with a note if a payslip already exists for that
month), leave encashment of `allowEncashment` types, gratuity (15/26 × basic ×
counted years, capped), approved-but-unapplied bonus adjustments and HR-entered
lines. Deductions: notice shortfall (per-reason, waivable), deduction
adjustments, HR-entered recoveries, PF/ESI/PT on the exit-month salary and TDS
(the month's tax plus the marginal annual tax on the taxable lump sum).
Draft → Submitted (HR) → Approved (finance, a different person) → Paid; OnHold
for absconders until released; Cancelled. Recomputed on every Draft change,
frozen from Submitted. Due date = last working day + `fnfRules.dueDateWorkingDays`
working days; overdue is flagged in the list and in the dashboard's `fnf` block.

Simplifications to confirm with finance: the exemptions are `min(amount, cap)`
only (the other limbs of s.10(10)/10(10AA) are not modelled); reimbursement
lines are treated as non-taxable; the leave balance is the leave module's
calendar-year balance as of the last working day (no accrual pro-rating);
health insurance is not deducted on F&F.

**Dearness allowance.** Salary structures carry an optional monthly DA; blank
means not recorded (null), which is different from an explicit 0. A recorded DA
is an earning on payslips and in the F&F exit-month salary. Wherever a Basic + DA
basis is chosen (gratuity `wagesComponents`, `fnfRules` leave encashment and
notice recovery basis) an employee whose structure has no DA recorded gets that
line blocked ("DA is not recorded on the salary structure"); DA = 0 gives
Basic + 0. PF stays on basic: the statutory PF config has no Basic + DA option.

HR can revoke a notice-recovery waiver or a gratuity forfeiture while the
settlement is Draft (`POST /fnf/:id/revoke-waiver`, `/revoke-forfeiture`, with a
reason); both the decision and its revocation stay on the trail and in the
audit log (`fnf.waiver_revoked`, `fnf.forfeiture_revoked`).

## Invoicing

`modules/invoices`, arithmetic in `engines/invoice.engine.js`, screens under
Billing (`/billing/invoices`, `/billing/credit-notes`, `/billing/receivables`).

**Sources.** Time & materials bills approved timesheet days not claimed by
another invoice, per person at the rate of the billable assignment covering the
day (snapshotted on the line; a person without a rate refuses the draft, named).
Fixed price bills Completed milestones (Invoiced on issue). Retainer bills one
month per invoice, from the project start, once the billing day has come (a
unique index refuses a second invoice for the month). Manual lines need a
reason. Claims are made at draft inside a transaction (each timesheet line
records the days each invoice holds), locked at issue, released by cancelling
the draft, removing the line or a full credit note. Hours on any invoice cannot
be reopened; a milestone on a draft cannot change status.

**Tax.** Place of supply is the client GSTIN's state code, else the billing
state. Same state as the organisation (from its GSTIN, Madhya Pradesh 23):
CGST + SGST, each at half the rate; otherwise IGST. Export clients are
zero-rated under LUT in their own currency, with an exchange rate finance
records per invoice (source and date) for the INR equivalent. Money is
computed in paise; tax is rounded per head per line; the invoice totals are
the sums; an INR total is rounded to the rupee with an explicit round-off,
foreign totals keep cents. Partial credit notes reverse each head in
proportion; a full one reverses exactly what remains.

**Workflow and numbers.** Draft → PendingApproval → Approved → Issued →
PartiallyPaid → Paid; Cancelled before issue, or by a full credit note after.
Approve and issue need `invoices.approve` and a different person from the
drafter. Issue applies the confirmed GST, checks the gate and takes the next
number of the financial year (April–March, IST) — `AK/26-27/0001`, export
invoices in the same series — in one transaction with the counter, so a refused
or failed issue consumes no number. Credit notes have their own series
(`AK/CN/26-27/0001`) and the same two-person rule. Prefixes are settings,
validated so a number never exceeds 16 characters.

**Receivables.** Payments and TDS are embedded in the invoice (one atomic write
updates them, the balance and the status). Paid when payments + TDS + credits
cover the total; overdue when issued and unpaid past the due date (invoice date
+ client payment terms). Ageing is by days since the invoice date (0–30, 31–60,
61–90, 90+), in rupees; an export balance without a recorded rate is listed,
not converted.

**Payment reminders** (worker job, Settings › Invoicing). Issued and partly
paid invoices with a balance due are reminded on IST calendar days: 3 days
before the due date, then 1, 7, 15 and 30 days overdue, then every 15 days up
to 90 days overdue (all configurable and validated). Each (invoice, step) is a
unique `InvoiceReminder` row, so a step is sent once however many workers run;
after missed days only the latest step goes out and the earlier ones are
recorded as Skipped "superseded". To the client's billing contact, CC the
project manager and the finance mailbox (`invoicing.financeEmail`), with the
invoice PDF attached. Nothing is recorded Sent unless the mail server accepted it: mail not
configured (or a PDF render failure) is a Failed row with the reason (retried on a later day);
no contact email is Skipped and flagged on the invoice and in receivables.
Finance (`invoices.manage_reminders`) can pause/resume an invoice with a
reason and send one now (once per IST day, 409 otherwise); a client carries an
explicit reminders on/off choice (`clients.manage`, reason to opt out). Every
send, skip, failure, pause, resume and opt-out is audited. The attached PDF is the
one `GET /invoices/:id/pdf` renders (`reminder.pdf.js`); if it cannot be
rendered the reminder fails visibly rather than going out without it.

**E-invoicing** is not connected; the invoice stores the IRN fields and
`services/eInvoice.service.js` is the seam (status `NotApplicable` until a
provider is registered); the PDF prints the IRN block only once an IRN is
stored.

**PDF.** `GET /invoices/:id/pdf` and `/credit-notes/:id/pdf` render an A4 PDF
server-side (pdfkit, bundled DejaVu Sans Condensed with the ₹ glyph) from the
stored snapshot only — the same content as the printable HTML, with a repeated
table header across pages, page X of Y, a diagonal "DRAFT — NOT A TAX INVOICE"
watermark and no number before issue, and "CANCELLED — see credit note …" on a
fully credited invoice. An issued document is byte-for-byte reproducible (its
PDF dates are the issue timestamp). Same access as viewing; every download is
audited. Emailing an invoice keeps the printable HTML as the message body and
attaches the PDF, or returns 503 `MAIL_NOT_CONFIGURED`.

## What the remediation changed

**Access.** Colleagues are a basic directory unless the caller holds
`employees.view_full`, is in the person's manager chain or heads their
department. Certificates, reports (`reports.view`), trainees, notifications,
department salary aggregates, designation salary bands and salary sorting were
closed to ordinary employees. Bulk employee actions respect department scope.
Separation by any path deactivates the login and revokes sessions. Only a Super
Admin can create or manage Super Admins.

**Authentication.** Generic sign-in failures with per-account+IP lockout;
atomic refresh rotation with token-family reuse detection; idle timeout on
refresh; `mustChangePassword` enforced server-side; HS256 pinned; trimmed
`NODE_ENV`; reset tokens echoed only with `EXPOSE_RESET_TOKEN` outside
production; the demo seed refuses remote hosts and production.

**Payroll and leave safety.** One payroll operation per cycle; paid payslips
lock and are never regenerated; allowed status transitions; employment-window
selection and proration; LOP in working days with half-days, clamped;
adjustments need a second person's approval; leave decide/cancel are
conditional updates; overnight shifts clock out; duplicate overtime claims are
refused by index.

**Frontend.** Page reload restores the session from the refresh cookie; a dead
session returns to sign-in; caches clear between users; refresh is coordinated
across tabs; security headers on hosting; dialog focus, mobile navigation,
search, pickers (no 10-row cap), report date ranges and INR chart axes fixed.

## Verification

    npm test                  every in-memory suite (tests/run-suites.mjs), no database
    npm run test:db           also verify-db-setup-realdb and verify-realdb
                              (MongoDB replica set + Redis)
    npm run test:mutation     injected defects; each must be caught
    npm run test:mutation:db  the mutations whose suite needs a real MongoDB

CI (`.github/workflows/ci.yml`) runs backend lint and suites, `npm run test:db`
and `test:mutation:db` against mongo:7 (single-node replica set) and redis:7,
frontend lint, type-check, unit tests, guard scripts and build, and the browser
journeys (`e2e`, Playwright).

## Known limits

**Aggregation values need `test:db`.** Under `npm test` the in-memory store
returns `[]` for `.aggregate()`, so those figures are shape-checked only.
`npm run test:db` (and CI's `backend-db` job) checks their values against
figures recomputed from raw documents, runs the transactions and the unique
indexes under real concurrency, and exercises Redis and the report worker.

**Browser journeys.** `alkhomasi-ems-frontend/e2e/` (Playwright, `npm run
test:e2e`, CI job `e2e`) clicks through every persona against a seeded real
MongoDB replica set and Redis, with mail and storage unconfigured. Real SMTP
delivery, real object storage and a confirmed statutory/F&F configuration are
still not exercised in a browser.
