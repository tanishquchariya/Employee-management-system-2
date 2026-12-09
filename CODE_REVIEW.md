# Al Khomasi EMS — Code Review

**Date:** 2026-10-04 · **Commit reviewed:** `9b07005` (initial commit) · **Scope:** full repository (`alkhomasi-ems-backend`, `alkhomasi-ems-frontend`, ~104k lines)

This review was read-only. No application behaviour was changed. Findings were traced to source; the highest-severity items were independently re-checked. Items marked *(needs confirmation)* could not be proven by reading code alone.

---

## Remediation status (updated 2026-10-04)

The findings below were addressed on branch `claude/wonderful-pasteur-0x4hyb`; the text of the review is kept as written for the record. Decisions taken with the product owner:

- **Directory access:** ordinary employees see colleagues as a basic directory; full records go to HR (`employees.view_full`), the manager chain and the department head.
- **Payroll:** *safety fixes only.* Locking, concurrency, status transitions, who is paid, LOP in working days, adjustment approval and leave races are fixed. TDS, professional tax and PF formulas and break-time deduction (§4 H5–H7, M3) are **deliberately unchanged** pending finance sign-off.
- **Login:** generic failure message, constant-time check, lockout per account + IP.
- **Cleanup:** user-facing "WorkPulse" text renamed, dead code and unused dependencies removed. Lowercase `workpulse` identifiers (JWT issuer, database name, storage keys) are intentionally kept, since renaming them would sign every user out and orphan stored settings.

**Not done here** (infrastructure or product work, tracked in `alkhomasi-ems-backend/STATUS.md`): running the index and permission migrations in production, statutory sign-off, a mail transport for password reset, shared stores for multi-instance rate limiting and caches, a scheduler for scheduled reports, real file storage for profile documents, splitting the largest pages into per-tab files, and enabling `CSRF_ENFORCE` after the new frontend is deployed.

**Verification at the end of remediation:** backend lint 0 errors, 38/38 suites, mutation test (see STATUS.md); frontend eslint 0 errors, `tsc` clean, 31 unit tests, guard scripts and build passing; CI workflow added.

**Fresh-install restructuring (2026-10-28).** The product owner chose to drop and recreate the production and development databases, so migrations 001–025, their rehearsals (`test-migration`, `test-release-migrations`) and the one-off data reports (MONEY-2 repayments, basic-salary divergence, FE-2 dormant sessions, orphaned adjustments, timezone drift, index readiness) were removed; the repository history keeps them. `npm run db:setup` now produces their end state directly — indexes (with duplicate-key reporting), roles, settings and the first Super Admin from `SETUP_ADMIN_*` — and `npm run db:migrate` runs future migrations. The demo data moved to `db:seed:demo` / `db:reset` (development and test only). Backend tests moved to `alkhomasi-ems-backend/tests/`; the frontend's `typecheck/`, `render-tests/` and `metadata.json` were removed. References below to `seed:fresh`, `migrate:NNN`, `MIGRATIONS.md` or root `verify-*.mjs` files describe the layout at the time.

---

## 1. Executive summary

The codebase is ambitious and, in many places, unusually careful: statutory payroll constants refuse to compute rather than guess, the audit trail is immutable and redacted, file uploads are sniffed by magic bytes, the RBAC layer fails closed, and the in-code documentation is candid about known limits. `STATUS.md` itself states the build is **not production-ready**, and this review agrees — but for more reasons than `STATUS.md` lists.

**Top 10 issues to address first**

| # | Area | Issue | Severity |
|---|---|---|---|
| 1 | Backend authz | The default **Employee** role holds `employees.view`, which every "own records only" check treats as "org-wide". Employees can read all certificates (and download signed PDFs), colleagues' personal data, department salary totals, and org-wide reports. | Critical |
| 2 | Ops / data safety | `npm run seed` / `seed:fresh` force `NODE_ENV=development`, defeating the production guards. Against a production `MONGODB_URI`, `seed:fresh` **drops the database** and creates a Super Admin with `Password@123`. | Critical |
| 3 | Employees | Terminating via **edit** or **bulk status** leaves the user's login active (only `DELETE` deactivates the `User`). | High |
| 4 | Payroll | `generate` and `process` can run concurrently on the same cycle, and the generate upsert does not exclude locked rows → a paid, locked payslip can be overwritten. | High |
| 5 | Payroll | `PATCH status=Paid` does not lock the payslip; it can then be recalculated. No status-transition rules. | High |
| 6 | Payroll | Employees outside their employment window (not yet joined / already exited but not `Terminated`) are paid a **full month**; unpaid leave counted in **calendar** days and ignores half-days. | High |
| 7 | Frontend auth | Page reload never uses the refresh cookie: when the access token expires, users are logged out despite a valid 7-day refresh cookie. A failed refresh leaves the user in a dead "signed-in" shell (nothing listens for `api:unauthorized`). | High |
| 8 | Frontend UX | `Dialog`/`Drawer` re-run their focus effect on every parent render (inline `onClose`). On the Attendance page a 1-second clock re-renders → **focus jumps out of dialog inputs every second**. | High |
| 9 | Trainees | Trainee → Employee conversion **always fails** (`employeeCode` is required and never generated). | High |
| 10 | Quality gates | No working CI gate: backend lint fails, 14/34 backend verify suites fail in this layout, frontend `tsc` reports 1,936 errors (config leak), `npm test` fails, and there are **zero** unit tests (vitest finds no files). No CI config exists. | High |

---

## 2. Architecture overview

```
alkhomasi-ems-backend/   Node 20, Express 4, Mongoose 8, Zod, JWT (ESM)
  src/app.js             helmet, CORS allowlist, mongo-sanitize, hpp, rate limit, /health
  src/middleware/        authenticate, RBAC (permission-based), scope, CSRF (report-only), validate (zod)
  src/engines/           pure payroll / leave / attendance rule engines
  src/modules/*          feature modules (two styles — see §6)
  src/config/statutory.india.fy2026-27.js   PF / ESI / PT / TDS constants (all confirmed:false)
  verify-*.mjs           ~45 bespoke verification scripts + in-memory Mongo shim

alkhomasi-ems-frontend/  React 19, Vite 6, TS, Redux Toolkit + TanStack Query, Tailwind 4
  src/services/api       fetch-based client with single-flight refresh
  src/repositories → src/services → features/*   (plus parallel *Api.ts facades)
  firebase.json          Firebase Hosting (cross-origin to API on EC2)
```

**Observations**
- Sound layering on the backend (engines are pure and testable; validation at the edge; scope centralised in `middleware/scope.js`).
- Branding is inconsistent: package/README/STATUS say **WorkPulse**; frontend package name is `react-example`. The product name is Al Khomasi but the domain is entirely **India-locale** (INR, PF/ESI/PT/TDS, Aadhaar, IST). Confirm this is the intended jurisdiction.
- MongoDB **replica set is required** (transactions), and `autoIndex` is disabled in production with **no index migration** — so the 20 unique constraints the code relies on (e.g. `(employee,date)` attendance, `(employee,cycleKey)` payroll) do not exist in production (`STATUS.md` CFG-1).

---

## 3. Security findings

### Critical / High
1. **Over-broad `employees.view` (IDOR across modules).** `config/permissions.js:219` grants it to Employee; it is then used as the "org-wide" switch in:
   - `certificates/certificate.module.js:612, 683-710, 904-909` — list/get any certificate incl. `renderedBody`, `verificationToken`, and presigned `document-url`.
   - `employees/employee.service.js:121-166` — `present()` strips only compensation/bank/statutory IDs; colleagues' DOB, address, emergency contact, `managerFeedback`, `performanceScore`, `notes`, `documents[]` are returned.
   - `employees/employee.validation.js:218` — `sortBy=baseSalary` allowed without `view_salary` → salary ranking leaks via ordering.
   - `departments/department.service.js:172-235` — `/departments/:id/analytics` returns `totalSalary`/`avgSalary` under `departments.view` (held by Guest and Employee); a one-person department exposes an exact salary. Guest also gets rosters.
   - `reports/report.module.js:422-437` — reports gated on `employees.view`; scheduled reports have no owner check (any employee can list/run/delete all schedules and see recipient emails); Department Manager scoping comes from a client query parameter.
   **Fix:** introduce a distinct "directory" permission for the Employee role, an explicit allow-list projection for directory reads, and gate org-wide reads on HR-level permissions.
2. **Seed scripts bypass production guards** — `package.json:14-15` + `seed/seed.js:1367`, `seed/freshInstall.js:51`. dotenv won't override the forced `NODE_ENV`, so the production URI is used with `isProduction=false`. Seeded accounts use `Password@123` with `mustChangePassword:false` (`seed.js:382-388`). **Fix:** remove the forced `NODE_ENV`, guard on DB host/name with an explicit `--target` confirmation, require `SEED_DEFAULT_PASSWORD`, set `mustChangePassword:true`.

### Medium
3. **`NODE_ENV` whitespace** — `config/env.js:219-220`: `nodeEnv` is trimmed but `isProduction` compares the raw value. `NODE_ENV="production "` passes validation yet runs as non-production → `/auth/forgot-password` **returns the reset token in the response** (`auth.controller.js:383`), stack traces are returned, cookies lose `Secure`. Also any staging environment on `development` with real data has the same takeover path. **Fix:** derive flags from the trimmed value; gate token echo on an explicit `EXPOSE_RESET_TOKEN=true`.
4. **Refresh-token rotation without reuse detection / non-atomic revoke** — `auth.service.js:204-228`. Two concurrent refreshes both succeed (session fork); a stolen token used first keeps a 7-day chain alive. **Fix:** atomic `findOneAndUpdate({sessionId, revokedAt:null})` + token-family revocation on reuse.
5. **Idle timeout not enforced on `/auth/refresh`** (`auth.service.js:210`) — defeats `sessionTimeoutMinutes`.
6. **Notification IDOR** — `notifications/notification.module.js:141-147` `markRead` has no recipient/visibility check and returns the full notification.
7. **`mustChangePassword` not enforced server-side** — only returned to the client.
8. **Lockout DoS & account enumeration** — `auth.service.js:116-159`: 5 failures lock any account (per-IP limiter), and 423/403/401 + bcrypt timing distinguish account states.
9. **CSRF is report-only** (`CSRF_ENFORCE` default false) and, in the cross-origin Firebase→EC2 topology, the frontend **cannot read** the `csrfToken` cookie set on the API origin (`frontend src/services/api/client.ts:43-50`). Turning enforcement on will break every refresh. **Fix:** return the CSRF token in the login/refresh body and hold it in memory.
10. **Access token in `localStorage`** with a 1-day default lifetime and **no CSP / HSTS / frame-ancestors / Referrer-Policy** in `firebase.json`. Any XSS (including supply chain) yields a 24h bearer token.
11. **Unescaped user input in `RegExp`** — `department.service.js:58,91`, `designation.module.js:76,107`: `"C++ Team"` → 500; `.*` → false duplicate; ReDoS potential. An escape helper already exists in `utils/pagination.js:58`.

### Low
- JWT `verify` does not pin `algorithms: ['HS256']` (`utils/jwt.js:70`); `JWT_ACCESS_EXPIRES_IN` unvalidated (default `1d`).
- `.env.example` placeholder secrets are ≥32 chars and would pass the boot check — add them to the deny-list.
- `/health` is public and exposes proxy-depth, CSRF/refresh counters and audit self-check detail.
- Client-supplied `X-Request-Id` is stored unvalidated in immutable audit rows.
- Rejected CORS origins surface as 500 with stack (outside production) instead of 403.
- `roles.manage` holders can create Super Admins / reset their passwords (privilege ceiling missing).
- No mail transport exists: forgot-password silently does nothing in production; `resetPassword` doesn't check `isActive`.
- Rate limits and the 30s permission cache are per process (multi-instance drift).
- Profile document `url` accepts any string (e.g. `javascript:`) and is served org-wide *(needs confirmation of how the UI renders it)*.
- `src/modules/dashboard/logs/*-audit.json` are committed winston rotation artifacts (no secrets); `LOG_DIR` is relative to the process cwd and `logs/` is not git-ignored.

---

## 4. Business-logic correctness (payroll, leave, attendance, performance)

> All statutory blocks are `confirmed:false`, so payslip generation currently **refuses every employee** (by design). The defects below become live the moment they are signed off — fix them first.

### High
1. **Concurrent generate/process overwrite** — `models/payrollRun.model.js:177-180` unique "running" index is per `{cycleKey, operation}`; `payroll.service.js:485-500` upserts with `{employee, cycleKey}` only. **Fix:** one claim per cycle; add `isLocked:{$ne:true}, status:{$ne:'Paid'}` to the upsert filter.
2. **"Paid" doesn't lock** — `payroll.service.js:698-719`; `recalculate` (`:726`) checks only `isLocked`. No allowed-transition map (Paid → Pending possible).
3. **Wrong population of payees** — `payroll.service.js:367` excludes only `Terminated`; `calculateProration` (`payroll.engine.js:545-549`) returns factor **1** when the employee is outside the cycle window. Inactive/exited or future joiners get a full month; terminated mid-month employees get nothing for their final month. **Fix:** select by date window; factor 0 outside it.
4. **Loss-of-pay in calendar days, half-days ignored** — `leave.service.js:459-462, 494-496` count every date; engine divides by working days (default 22). A Fri–Mon unpaid leave deducts 4 days instead of 2; a full-month unpaid leave deducts >100% of basic → negative gross fails schema validation mid-run (`payroll.model.js:284`) leaving a partially written cycle. **Fix:** use the leave engine's `calculateWorkingDays`, clip to the cycle, clamp LOP.
5. **TDS annualised from a single month** (`payroll.engine.js:738-741`) — bonus months massively over-withhold (e.g. ₹12,567 withheld where annual liability is ₹0). Use YTD projection.
6. **Professional tax** re-banded every month on `gross×12` and March "balancing" ignores months employed (`payroll.engine.js:333, 746-751`).
7. **PF computed on pre-LOP basic** (`payroll.engine.js:682`).
8. **Leave race conditions** — `leave.service.js:124-165` (apply: read → validate → create, no transaction) and `decide`/`cancel` (`:187-270`, `findById` → `save` without status precondition). Concurrent cancel + approve can leave a cancelled request "Fully Approved". **Fix:** conditional `findOneAndUpdate` on expected status / optimistic concurrency.

### Medium
- `recalculate` lets `PayrollRefusal` escape as a 500 (`payroll.service.js:735`) — map to 422 with the reason.
- Adjustments can be created directly as `Approved`/`Applied` by the same actor (`payroll.validation.js:82`); no approve endpoint exists, so `Pending` adjustments can never be paid.
- Break time recorded but never deducted (`attendance.service.js:167-181`, `extraBreakMinutes: 0`) — inflates hours/overtime (`STATUS.md` MONEY-1). *(Decided Oct 2026: recorded break beyond the shift's paid allowance is deducted; migration 022.)*
- Overnight shifts cannot clock out after midnight (`clockOut` looks up `todayKey()`).
- Absences and unpaid leave can double-deduct the same day; `Absent` can be recorded on weekends/holidays.
- Half-day leave on a weekend/holiday still consumes 0.5 days (`leave.engine.js:34`).
- `standardWorkDaysPerMonth` (default 22) always overrides the real working-day count; `lopCalculationBasis:'FixedBase'` is a no-op.
- **Creating a goal for an employee resets their `okrProgress` to 0** — `performance.service.js:233-238` aggregates with a string id (aggregate does not cast to ObjectId).
- Completed reviews can be edited by sending `status:'Completed'` in the payload (`performance.service.js:109`).
- Per-request overtime `rateMultiplier` is stored but ignored; two separate global multipliers exist. *(Decided Oct 2026: payroll's multiplier is the only one; migration 023.)*
- Unbounded queries: all historic unpaid leave per payroll run, payroll analytics `$lookup` over all records, N+1 in appraisal `listCycles`.

### Low
- `Math.round(x*100)/100` rounding (1.005 problem); consider integer paise. ESIC round-up rule *(needs confirmation)*.
- Stale payslip metadata (`indianStatutoryEngineApplied:false` while it is applied).
- Same approver can satisfy both Manager and HR leave stages.
- Leave spanning a year boundary charged wholly to the first year; carry-forward reported but not added *(needs confirmation)*. *(Decided Oct 2026: charged per calendar year via `yearSplit`. Carry-forward decided too: added to the next year's balance from an HR-recorded start-year opening balance, "not recorded" until then — see STATUS.md.)*
- *(Decided Oct 2026, second set:* Team Lead keeps appraisals for its own department via `performance.manage_dept` (was left to confirm; no change); leave years are calendar years (January–December; payroll keeps April–March; migration 025); pay frequency is Monthly only, enforced by the API (migration 024).*)*
- Duplicate overtime claims guarded by read-then-create without a unique index.

---

## 5. Data layer & remaining backend modules

- **Termination side-effects only on `DELETE`** — `employee.service.js:312-384, 562-587`. Centralise in an `onTerminated(ids)` helper (deactivate `User`, clear manager/department-head links).
- **Trainee conversion broken** — `trainees/trainee.module.js:276-290` omits required `employeeCode`; also skips department validation and headcount. Reuse `employeeService.create()`.
- **Bulk endpoints ignore department scope** and skip timeline/audit diff (`employee.controller.js:165-191`).
- **Unique email vs. terminal soft-delete** — a rehire with the same email gets 409 (`employee.model.js:55-58`). Use a partial unique index.
- **Department delete** leaves `Trainee`/`TraineeBatch.department` dangling; `User.department` name strings go stale; designation rename is non-atomic and string-joined.
- **Bulk import** burns one counter value per row before validation (N sequential `$inc`), loads all emails into memory.
- **Dashboard** performs several uncached full-collection scans per load, mostly sequential and O(D×N) (`dashboard.module.js:133, 200, 229-231, 309`). Use aggregation + short TTL cache, `Promise.all`.
- **Audit is best-effort** — failures are swallowed after the mutation commits (`audit.service.js:61-95`). Consider an outbox or failing high-severity actions. Raw `bulkWrite`/`collection.*` bypass immutability hooks — enforce an insert/find-only DB role in production.
- **Migrations** apply by default (no `--dry-run` default), have no production guard, are not tracked in `MigrationState`, and `003 --revert` runs `Counter.deleteMany({})`, wiping 007's certificate counters.
- **Scheduled reports never run** (no scheduler), and stored `filters` are `z.record(z.any())`.
- Unused text index on `Employee` (write overhead only).
- Audit CSV export builds up to 50k rows in memory; stream it.

---

## 6. Code quality & consistency

**Backend**
- Two module styles: controller/service/routes/validation (employees, departments, attendance, leave, payroll, performance) vs. single `*.module.js` with controllers hitting models directly (designations, notifications, trainees, certificates, reports, dashboard, profile, roles, users, settings). Pick one.
- `present()` re-implemented per module; counter-seeding fallback duplicated; department scope checked by role name in `employee.controller.js:16-21` but by permission in `scope.js`; hard-coded role strings in `notification.module.js:173`, `report.module.js:~289`.
- Inconsistent list response shapes (some unpaginated with `_id: undefined` spreads).
- Very long narrative comments (often several screens) document history rather than intent; move history to commit messages/ADRs.

**Frontend**
- Three parallel data-access layers: `repositories/*` → `services/*.service.ts`, plus `*Api.ts` facades (`notificationApi.ts`, `settingsApi.ts`, `authApi.ts`) and unused `base.service.ts`/`base.repository.ts`. Token is set twice on login.
- `utils/payrollEngine.ts` (565 lines) is **dead** and diverges from the backend tax logic — delete it.
- Leave validation/approval is re-implemented client-side and a full `LeaveRequest` (with fake id) is POSTed; send only user input.
- Server state owned by both TanStack Query (44 files) and ad-hoc `useEffect`/context fetching; settings saves don't invalidate `queryKeys.settings.system()` used by six consumers.
- `any` removed from the frontend (was ~164); `no-explicit-any` is now an error.
- Components >800 lines: `DesignSystemPage` (1425, dev-only), `PerformancePage` (1101), `PayrollPage` (1042), `EnterpriseDataTable` (1041), `EmployeeListPage` (840). Payroll/Performance run all tab queries on load — split per tab.
- Unused/misplaced deps: `@google/genai`, `axios`, `express`, `dotenv`, all `@radix-ui/*`; `vite`/plugins under `dependencies`; package name `react-example`; `clean` script references `server.js`.

---

## 7. Frontend functional / UX defects

### High
- **Dialog/Drawer focus reset** — `components/ui/Dialog.tsx:34-88`, `Drawer.tsx:31-83` depend on `[isOpen, onClose]`; inline `onClose` + `AttendancePage.tsx:66` 1-second clock → focus jumps to the close button every second / every keystroke (`ManagerApprovalsView`). **Fix:** hold `onClose` in a ref; move the clock into a `<LiveClock/>`.
- **Mobile nav closes immediately** *(needs browser confirmation)* — `Sidebar.tsx:116-119` effect depends on `onCloseMobile`, which `MainLayout.tsx:128` recreates each render.
- **Employees search unmounts itself** — `EmployeeListPage.tsx:375` wraps the toolbar in `StateView`; no debounce, no `keepPreviousData` → typing loses focus after the first character.
- **Add Employee selects show values the form doesn't hold** (`EmployeeEditDrawer.tsx:364, 377, 407, 514`) → "Please select a gender" while "Female" is displayed.
- **Reports date-range filter ignored** but exports are labelled with it; options hard-coded to Aug/Q2 2026 (`ReportsPage.tsx:57-84`).
- **Reports search downloads every dataset per keystroke** (`reports.service.ts:76-84`).
- **Employee pickers capped at 10** (repository default `limit:10`) in Performance, Shift Management, Attendance Calendar; shared query key with a `limit:100` caller makes results depend on navigation order.

### Medium
- `$…k` dollar tick formatters on INR charts (`ReportCharts.tsx:139,299`, `ExecutiveOverviewDashboard.tsx:164,245`, `DepartmentAnalyticsView.tsx:149`).
- `EnterpriseDataTable` built-in export only exports the visible page on Employees; Employees' own CSV writer doesn't escape quotes or guard formula injection (shared `exportUtils.ts` does).
- Audit log search covers only the latest 200 rows.
- Row-selection index mismatch across pages for id-less rows; selection never cleared on data change.
- Goal progress ± buttons lose double-clicks; notification bulk actions are sequential with no error handling; `ApplyLeaveDialog` wipes user input when settings refetch.
- Hard-coded stale defaults (`'2026-08'` in attendance views, fixed appraisal dates); scheduled report "next run" fabricated client-side.
- Every failed query shows two toasts *(needs confirmation)*; `lazyWithRetry` session flag never cleared; `env.config.ts:18` defaults API base to `/api` (backend is `/api/v1`).
- TanStack cache not cleared on logout/login → next user in the same tab can briefly see the previous user's data. Logout with an expired access token leaves the server session alive. Multi-tab refresh race can log the winning tab out.
- `CertificateGeneratePage.tsx:224,306` reads `issueDate` (type has `issuedDate`) → issued date never shown; several components read a non-existent `User.avatar`.
- Bundle: `vite.config.ts:95` `id.includes('react')` sweeps most vendors into one 499 kB chunk; recharts (427 kB) is modulepreloaded on the login page.

### Low
- Accessibility: sortable headers not keyboard-operable, no `aria-sort`, unlabeled checkboxes and ~18 icon-only buttons, mobile sidebar has no dialog semantics; stacked Escape closes all layers.
- `formatDate` parses `YYYY-MM-DD` as UTC; locale-less `toLocaleDateString()` calls.
- `QuickActionsMenu.tsx:55` links to `/auth` (404 in production); dead role dropdown in `Header.tsx:138-161`; invented fallback review comment in `PerformancePage.tsx:658`; Sidebar hard-codes `environment: 'Production'`.

---

## 8. Testing, tooling & CI

Results from running the project's own tooling in this review:

| Command | Result |
|---|---|
| backend `npm run lint` | **5 errors, 12 warnings** (all in `verify-*.mjs`: irregular whitespace, regex spaces, useless escape) |
| backend `npm run verify` (34 suites, `FRONTEND_DIR` set) | **20 pass, 14 fail** — see below |
| frontend `npx tsc --noEmit` | **1,936 errors** — `typecheck/` shims (`react` declared as `any`) leak into the main program; with `src` only: **17 real errors** |
| frontend `npx eslint .` | 122 errors — 114 from un-ignored `typecheck/react.d.ts`, 8 real (4× `set-state-in-effect`, unused vars) |
| frontend `npm test` | Fails at `check-fabricated-defaults` (`EmployeeEditDrawer.tsx:173`); `vitest run` finds **no test files** |
| frontend `vite build` | Succeeds |

Backend suite failures, by cause:
- **Hard-coded sibling path** `../../fe/workpulse-frontend` (from a previous repo layout). Seven suites ignore `FRONTEND_DIR` or fail on it: `verify-storage`, `verify-verification`, `verify-deployment-config`, `verify-rbac-alignment`, `verify-frontend-honesty`, `verify-form-defaults`, `verify-auth-cookie`.
- **Unconfirmed statutory config** makes the payroll engine refuse → `verify-payroll-seed`, `verify-money3`, `verify-money2-report` fail (non-vacuity guards correctly trip).
- **Stale test data:** `verify-e2e` creates an employee with a phone number the new Indian-mobile validator rejects, cascading into 3 failures; `verify-seed` "Trainee satisfies its schema".
- `test-migration.mjs` times out waiting for a real MongoDB connection.
- `verify.mjs`: "Carry-forward exceeding annual quota rejected 422" returns **500** — a validation path throws instead of returning 422 (real defect). It also logs `AuditLog` cast errors because test actors use non-ObjectId ids.

**Strategy gaps:** no test runner or coverage; bespoke `verify-*.mjs` with an in-memory Mongo shim that cannot run aggregations or transactions (six aggregation pipelines are shape-checked only); several "tests" grep source text rather than exercise behaviour; `test` (21 suites) ≠ `verify` (34) and five suites are in neither; README says `npm test` "runs five suites"; **no CI configuration**.

**Recommendations:** adopt `node:test` or Vitest with `mongodb-memory-server` in replica-set mode; make `npm test` == the full suite; resolve the frontend path from the monorepo root; add a GitHub Actions workflow running lint, typecheck, backend suites, frontend build; exclude `typecheck/` from the main `tsconfig.json` and from ESLint.

---

## 9. Performance summary

- Dashboard and reports load whole collections per request (backend) or per keystroke (frontend).
- Payroll analytics `$lookup` over all records; unbounded historic leave scan per payroll run.
- No debounce / `keepPreviousData` anywhere in the frontend.
- 1-second re-render of the entire Attendance page (and its tables' memo invalidation).
- Vendor chunking misconfigured; recharts preloaded on login.
- Per-process caches and rate limiters (fine for one instance; plan Redis for scale-out).

---

## 10. Strengths worth preserving

- Statutory engine refuses unconfirmed/unverified constants instead of guessing; refusals collected per employee into a worklist.
- Payroll processing is chunked, resumable, transactional and idempotent; batched inputs are differentially tested against single-employee computation.
- Timezone handling is deliberate (IST "now", UTC-midnight date keys), mirrored on the frontend.
- RBAC fails closed and is permission-based; boot fails on gates with no permissions; Zod validation strips unknown keys (no mass assignment); `mongoSanitize` + `hpp`.
- Sessions stored as hashes; `tokenVersion` bumped on role change/deactivation/password reset; reset tokens single-use and short-lived.
- Uploads: magic-byte sniffing, SVG/HTML refused, random keys, prefix-checked paths, short-lived presigned URLs with sanitised `Content-Disposition`, SSE.
- Audit trail: model-level immutability, redaction, formula-injection-safe CSV.
- Frontend: route-level lazy loading with chunk-retry, fails closed on unconfirmed permissions, dev-only surfaces gated out of production builds, no `dangerouslySetInnerHTML`, all 138 frontend API paths match backend routes.

---

## 11. Suggested remediation order

1. **Before any real data:** fix seed scripts (§3.2), `NODE_ENV` trim (§3.3), `employees.view` over-grant and the certificate/department/report/notification IDORs (§3.1, §3.6), termination side-effects (§5).
2. **Before go-live:** create production indexes (CFG-1), payroll H1–H4 and leave races (§4), frontend session bootstrap/dead-session handling and CSRF token delivery (§3.9, §7), Dialog focus bug, CSP headers.
3. **Before statutory sign-off:** TDS/PT/PF calculation fixes (§4 H5–H7), LOP/half-day handling.
4. **Engineering hygiene:** working CI (§8), remove dead code and duplicate data layers (§6), split oversized pages, debounce/keepPreviousData, accessibility pass.
