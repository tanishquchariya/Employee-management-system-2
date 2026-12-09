# Al Khomasi EMS — Backend API

Node.js / Express / MongoDB / Mongoose REST API for the Al Khomasi employee
management system. Built to replace the frontend's mock service layer without
altering a single UI component.

---

## Quick start (development)

```bash
cd alkhomasi-ems-backend
npm install
cp .env.example .env          # local MongoDB replica set; JWT secrets may stay empty in development
npm run db:reset              # drops the database, runs db:setup, loads the demo organisation
npm run dev                   # http://localhost:5000/api/v1
npm run worker                # optional: scheduled reports and payment reminders (needs REDIS_URL)
```

MongoDB must be reachable at `MONGODB_URI`. A **replica set is required** —
several operations (department transfer, trainee conversion, payroll processing,
bulk import) run in transactions, which standalone MongoDB does not support. For
local work, `mongod --replSet rs0` followed by `rs.initiate()` is enough. Atlas
clusters are replica sets already.

## Redis (Docker)

The app needs its own Redis, not one shared with another project:
- BullMQ (scheduled reports, payment reminders, daily allocation) requires
  `maxmemory-policy noeviction`. A shared instance tuned for caching (LRU)
  would silently delete queued jobs.
- A `FLUSHALL`, restart or memory spike in the other project would take this
  app's queues, rate limits and sessions' invalidation with it.

`docker/redis` runs a dedicated container (`alkhomasi-ems-redis`, Redis 7.4)
on **127.0.0.1:6380**, leaving 6379 to the other project. It uses a password,
append-only persistence in its own volume and `noeviction`:

```bash
cd alkhomasi-ems-backend/docker/redis
cp .env.example .env              # REDIS_PASSWORD=$(openssl rand -hex 32)
docker compose up -d
docker compose ps                 # wait for "healthy"
```

Then set `REDIS_URL=redis://:<REDIS_PASSWORD>@127.0.0.1:6380/0` in the backend
`.env`. The worker refuses to start in production if Redis evicts keys, the API
logs it, and `/health` reports the policy.

## Commands

| Command | What it does |
|---|---|
| `npm start` | the API (production) |
| `npm run dev` | the API with nodemon, `NODE_ENV=development` |
| `npm run worker` | the job worker: scheduled reports, payment reminders, daily allocation |
| `npm run lint` | ESLint over `src`, `scripts` and `tests` |
| `npm test` | every in-memory suite (`npm test -- verify-e2e verify-authz` runs just those) |
| `npm run test:db` | also the suites that need a MongoDB replica set and Redis |
| `npm run test:mutation` | re-introduces fixed defects; each must be caught |
| `npm run test:mutation:db` | the mutations whose suite needs a real MongoDB |
| `npm run db:setup` | brings an empty or existing database to a working production state (below) |
| `npm run db:seed:demo` | loads the demo organisation onto a set-up, empty database (development/test only) |
| `npm run db:reset` | drop + `db:setup` + demo data (development/test only) |
| `npm run db:migrate` | dry run of pending migrations; `-- --apply` applies them ([scripts/migrations](scripts/migrations/README.md)) |
| `npm run db:migrate:status` | applied / pending migrations |
| `npm run gst:sign-off` | finance's GST rate sign-off (see `docs/release-runbook.md`) |
| `GET /api/v1/meta`, `POST /api/v1/meta/compatibility` | public: the running build (also in `/health`), and which of a client's endpoints this API lacks; the web app asks after sign-in and shows a banner when the API is older |
| `npm run mail:verify` | connects to the SMTP server and signs in without sending; `-- --to <address>` also sends a test email |

Every database command names the target database (credentials redacted) before
acting, and with `NODE_ENV=production` refuses to run without
`--confirm-production`. The demo commands refuse production outright.

### `db:setup`

`npm run db:setup` (production: `npm run db:setup -- --confirm-production`)
needs `SETUP_ADMIN_EMAIL`, `SETUP_ADMIN_NAME` and `SETUP_ADMIN_PASSWORD` while
no active Super Admin exists, and refuses (writing nothing) without them or
when the password fails the password policy. It:

1. builds every declared index exactly as declared (`autoIndex` is off in
   production). A unique index whose data holds duplicate keys is not built:
   the command fails and lists the offending records. Indexes the code no
   longer declares are reported and kept; `-- --drop-obsolete` drops them (and
   replaces an index whose options changed);
2. creates each system role with its permissions from `src/config/permissions.js`;
3. creates the settings document from `src/modules/settings/settings.defaults.js`;
4. creates the first Super Admin (must change the password at first sign-in;
   the password is never printed);
5. records the run in `MigrationState` (`db-setup`), audits what it changed, and
   checks its invariants (every index present, PayrollRun's claim indexes
   partial, roles, settings, admin; on newly created settings, that payroll
   refuses without a PF basis and the audit purge gate refuses).

It is idempotent. A re-run creates only what is missing: a deleted system role,
the settings document, an index. **Existing roles are never rewritten** — a role
only gains a default permission whose key is new to the code since the previous
`db:setup`, so a permission an administrator revoked stays revoked; nothing is
ever revoked. Settings are never touched once they exist, and no second admin is
created. The closing summary lists what was created and what was found.

### The demo organisation (`db:seed:demo`, `db:reset`)

Roughly 1,070 documents: employees across 6 departments and 10 designations,
3 months of payroll (105 payslips, both paid and pending), ~790 attendance
records spanning present/late/absent, leave requests in every status, overtime
and correction requests awaiting decisions, bonuses and deductions, performance
reviews, goals, feedback and promotions, issued and revoked certificates, saved
and scheduled reports, notifications, trainees and an audit trail.

The roster has 47 employees: two serving notice (resignation and future exit
dates), two recent joiners on probation, and one resigned leaver whose last
working day has passed and who is awaiting Full & Final. Four clients (two
domestic with valid GSTINs, export clients billed in USD and AED), six projects
across the three billing models and five statuses, their assignments and
milestones, and four weeks of timesheets (approved, submitted, one rejected,
this week's draft) that skip absent and leave days. Each employee's project
allocation is derived from those assignments (Allocated or Bench); dates are
relative to the day the seed runs. Three **draft** invoices (the oldest
approved week of the T&M project, the first completed milestone, this month's
retainer) give the Billing screens content; nothing is issued, because the
seed never invents GST rates, a LUT or a bank account (Settings → Invoicing
starts with prefix `AK` and those fields blank).

Every employee has a date of birth and a spread of join dates, so the
birthday/anniversary card, growth trend and tenure charts all have real data
rather than rendering empty.

### Demo accounts

The demo creates one account per RBAC role, all sharing
`SEED_DEFAULT_PASSWORD` (default `Password@123` in development only; outside
development it must be set explicitly). Demo accounts must change their
password at first sign-in. `db:reset` also creates the `SETUP_ADMIN_*` account
when those variables are set.

| Email | Role |
|---|---|
| eleanor.vance@company.com | Super Admin |
| marcus.sterling@company.com | HR Admin |
| ethan.wright@company.com | HR Executive |
| sophia.chen@company.com | Department Manager |
| rachel.green@company.com | Payroll Manager |
| lucas.moreno@company.com | Team Lead |
| david.kim@company.com | Employee |
| alex.rivera@guest.com | Guest |
| priya.nair@company.com | Project Manager |

The demo refuses `NODE_ENV=production` (no override) and a non-local MongoDB
host unless `ALLOW_REMOTE_SEED=true`. `db:seed:demo` refuses a database that
has not been set up or already holds data; `db:reset` drops it first.

---

## Architecture

```
src/
  config/        env parsing, winston logger, mongoose connection, RBAC matrix
  models/        30 Mongoose models + shared toJSON plugin
  middleware/    auth, RBAC, zod validation, error normalisation, request context
  engines/       attendance / leave / payroll business rules
  modules/       one folder per domain: validation, service, controller, routes
  routes/        mounts every module under /api/v1
  db/            db:setup, index sync, migration runner, command guards
  seed/          the demo organisation (development and test only)
  utils/         ApiError, response envelope, pagination, JWT, date helpers
scripts/
  db-setup.mjs, db-migrate.mjs, gst-sign-off.mjs   command entry points
  migrations/    future data migrations (README and template; none yet)
  perf/          load-test data and endpoint timing (local databases only)
tests/
  verify-*.mjs   the suites; run-suites.mjs runs them, mutation-test.mjs breaks code to prove them
  helpers/       in-memory MongoDB layer, real-database plumbing, HTTP client, frontend path
  stubs/         module stand-ins for the dependency-free suites
docs/            release runbook, audit-trail deployment, S3 bucket policy
```

The layering is strict: **routes** declare paths and permissions, **controllers**
resolve the caller's scope and shape responses, **services** hold business logic
and own all database access, **engines** are pure functions over rules and data.
Controllers never touch Mongoose; engines never touch the network.

### Response envelope

Every response, success or failure, has the same shape:

```json
{
  "success": true,
  "message": "Employees retrieved.",
  "data": [ ... ],
  "meta": { "page": 1, "limit": 10, "totalItems": 42, "totalPages": 5 },
  "timestamp": "2026-08-07T12:00:00.000Z"
}
```

Validation failures return `422` with an `errors` array of `{ field, message }`,
which the frontend flattens into per-field form errors.

---

## Security model

The mock layer had several fail-open behaviours. The design here closes them:

**Sessions are revocable.** Refresh tokens are stored server-side as SHA-256
hashes in a `Session` collection with a TTL index. Logout revokes the row, so the
token cannot be exchanged again. `logout-all` bumps the user's `tokenVersion`,
invalidating every access token ever issued to them. Refresh rotates the token
and treats reuse of a spent one as a replay — the whole session chain is revoked.

**Sign-in failures are indistinguishable.** Unknown email, wrong password,
locked and deactivated accounts all return the same `401`, with matching timing.
Lockout is counted per account *and* IP, so nobody can lock a user out from
elsewhere. Accounts flagged `mustChangePassword` can reach only the auth routes
until they do (`403 PASSWORD_CHANGE_REQUIRED`).

**Role comes from the database, never the token.** `authenticate` re-reads the
user on every request. Deactivation, demotion and revocation take effect
immediately rather than at token expiry.

**RBAC fails closed.** An unresolvable role or an empty permission list denies.
Super Admin is the only implicit bypass, and its permission set cannot be edited
— allowing that would be a one-click route to locking every administrator out.

**Validation replaces the request.** `validate()` overwrites `req.body`/`query`/
`params` with the parsed output, so unknown keys are stripped rather than passed
through. Sending `role: "Super Admin"` to the login endpoint discards it.

**Invariants live at the database level.** Compound unique indexes on
`(employee, date)` for attendance and `(employee, cycleKey)` for payroll make
double-submission impossible under concurrency, not merely unlikely.

**Colleagues are a directory, not a record.** Without `employees.view_full`
(HR roles and Payroll Manager), a colleague comes back as an allow-listed
directory entry (`accessLevel: 'directory'`): name, code, designation,
department, work contact, manager, status. Full records go to the person
themselves, their manager chain and their department head. Salary and bank
fields additionally need `employees.view_salary`.

Other guarantees worth knowing: deleting a populated department requires an
explicit transfer target; employee removal defaults to soft-delete so payroll and
attendance history survives; paid payslips lock and refuse recalculation; and the
audit service never throws, so a logging failure cannot roll back a business
operation.

---

## Settings drive behaviour

`SystemSettings` is a singleton document cached for 30 seconds and invalidated on
write. All three rules engines read their thresholds from it — grace periods,
the overtime multiplier, tax slabs, leave quotas, approval depth. Changing a setting
changes system behaviour with no redeploy.

Because of that, settings writes are validated harder than ordinary input. Tax
slabs must form a continuous ascending range (a gap would let income escape
taxation entirely); leave-type codes must be unique; carry-forward cannot exceed
the annual quota; the half-day threshold must be shorter than a full working day.
The payment-reminder schedule (Settings › Invoicing) is whole days, bounded, with
no duplicates and no overdue step after the stop day; the finance mailbox must be
a valid address; the send time is HH:MM IST.

---

## Endpoint map

About 200 routes under `/api/v1`. Public: `POST /auth/login`, `/auth/refresh`,
`/auth/forgot-password`, `/auth/reset-password`, and `GET /config`. Everything
else sits behind `authenticate`.

| Prefix | Covers |
|---|---|
| `/auth` | login, logout, logout-all, refresh, me, change/reset password, sessions |
| `/dashboard` | role-scoped aggregations, global search |
| `/profile` | self-service profile, documents, avatar, timeline |
| `/employees` | CRUD, bulk import, bulk status/department, direct reports |
| `/departments` | CRUD, members, analytics, transfer-on-delete |
| `/designations` | CRUD with rename propagation |
| `/attendance` | clock in/out, breaks, calendar, monthly report, shifts, overtime, corrections |
| `/leave` | apply, decide, cancel, comments, balances, calendar, notifications |
| `/payroll` | cycle generate/process, payslips, salary structures, adjustments, analytics |
| `/performance` | reviews, self-reviews, goals, feedback, promotions, cycles, analytics |
| `/notifications` | list, stats, mark read, announcements |
| `/settings` | per-section update, import/export, reset |
| `/roles`, `/users` | permission matrix, account lifecycle |
| `/reports` | data bundle, saved reports, scheduled reports |
| `/audit-logs` | read-only append-only trail |
| `/trainees`, `/certificates` | batches, conversion to employee, templates, issue/revoke |
| `/clients` | list, options, create, update, active/inactive |
| `/projects` | list (scoped), summary, manager options, detail, create/update, status, assignments, milestones, hours, activity, per-employee assignments |
| `/timesheets` | my week (get/save/submit/status), approvals queue, approve/reject/reopen per project line |
| `/invoices` | list (scoped, filters: status, client, project, overdue, FY; totals), summary, receivables (ageing), config status, unbilled work per project, `POST /draft` (hours, milestones, retainer month or manual lines), detail, document (printable HTML), `GET /:id/pdf` (A4 PDF from the stored snapshot, attachment, audited `invoice.pdf_download`), notes, recompute, lines add/change/remove, exchange rate, submit, return to draft, approve, issue, cancel, payments, TDS and its certificate, email, raise a credit note, reminders (`GET /:id/reminders`; `POST /:id/reminders/pause`, `/resume` with a reason, `/send-now` — `invoices.manage_reminders`) |
| `/credit-notes` | list (scoped), detail, document, `GET /:id/pdf` (audited `credit_note.pdf_download`), approve, issue, cancel |

A route requiring `X` returns `403` with a message naming the missing
permission, which is what the frontend's forbidden page displays.

---

## Verification

`npm test` runs every suite listed in `tests/run-suites.mjs`, each in its own
process. They need **no database**. The frontend-facing suites read the
sibling `alkhomasi-ems-frontend` package; set `FRONTEND_DIR` to point elsewhere.

    npm test                              every in-memory suite (same list CI runs)
    npm test -- verify-e2e verify-authz   selected suites
    npm run test:db                       also the suites that need real MongoDB and Redis
    npm run test:mutation                 breaks specific defects and confirms the suites catch them
    npm run test:mutation:db              (with MONGODB_URI) the mutations whose suite needs a real MongoDB

`npm run test:db` adds two suites that run against real infrastructure:

    MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' \
    REDIS_URL='redis://127.0.0.1:6379/1' npm run test:db

| Suite | What it proves |
|---|---|
| `verify-db-setup-realdb` | `db:setup` through its CLI on an empty database (production, confirmed): every index exactly as declared and the unique constraints refusing, roles, settings and admin; the refusals that write nothing (no admin variables, a weak password, production without the flag); a re-run that changes nothing and keeps a revoked permission revoked; duplicate keys that block an index and are named; obsolete indexes kept unless `--drop-obsolete`; `db:migrate`; `db:seed:demo` and its refusals; `db:reset`; employee codes across the 10000 boundary and under 25 concurrent creates |
| `verify-realdb` | every aggregation-backed figure (dashboard, payroll/performance/department analytics, reports bundle, audit and notification stats) compared with values recomputed from raw documents; transactions (department delete with transfer, trainee conversion, bulk import, payroll generate/process, F&F to Paid); concurrency against the unique indexes; Redis shared by two app instances (rate limits, cache and permission invalidation, `/health` through an outage); the BullMQ report worker (XLSX/CSV attachments, once-only across two workers, owner without `reports.view`); projects: the unique project-code and employee-week indexes, a concurrent over-allocation (exactly one succeeds), derived allocation and hour totals against raw documents; invoicing: twelve simultaneous issues get gap-free numbers (a refused issue consumes none), simultaneous drafts of the same hours or retainer month bill them once, the ageing against raw balances |

Each uses its own `ems_it_*` database (`REALDB_DB_PREFIX` changes the prefix; dropped at the end) and the Redis key
prefix `ems_it:`. Without `MONGODB_URI` they print SKIP; `verify-realdb` skips
its Redis and worker sections without `REDIS_URL`. CI runs them in the
`backend-db` job (mongo:7 replica set, redis:7).

**Not exercised without a database:** the in-memory store implements filtering,
sorting, pagination, populate, projections, unique indexes and save hooks, but
not aggregation or real transactions. Under `npm test` alone, aggregation-backed
figures are shape-checked only; `npm run test:db` checks their values.

---

## Environment

| Variable | Default | Notes |
|---|---|---|
| `PORT` | 5000 | |
| `MONGODB_URI` | mongodb://127.0.0.1:27017/workpulse_ems | required in production |
| `JWT_ACCESS_SECRET` | dev fallback | **required in production** |
| `JWT_REFRESH_SECRET` | dev fallback | **required in production** |
| `JWT_RESET_SECRET` | dev fallback | **required in production** |
| `JWT_ACCESS_EXPIRES_IN` | 1d | |
| `JWT_REFRESH_EXPIRES_IN` | 7d | |
| `BCRYPT_SALT_ROUNDS` | 12 | |
| `CORS_ORIGINS` | localhost:3000, localhost:5173 | comma-separated |
| `RATE_LIMIT_MAX_REQUESTS` | 1000 | per 15-minute window |
| `AUTH_RATE_LIMIT_MAX` | 20 | credential endpoints only |
| `LOG_LEVEL` | info | |
| `SETUP_ADMIN_EMAIL`, `SETUP_ADMIN_NAME`, `SETUP_ADMIN_PASSWORD` | unset | the first Super Admin `db:setup` creates; needed only while no active Super Admin exists. Remove them from the environment afterwards |
| `SEED_DEFAULT_PASSWORD` | Password@123 (dev only) | demo accounts' password; required outside development |
| `ALLOW_REMOTE_SEED` | false | allow the demo seed on a non-local MongoDB host |
| `EXPOSE_RESET_TOKEN` | false | dev/test only: return the reset token in the forgot-password response; refused in production |
| `HEALTH_DETAIL_TOKEN` | unset | `X-Health-Token` value that unlocks the detailed `/health` report |
| `CSRF_ENFORCE` | true in production, false elsewhere | enforce the double-submit CSRF check on `/auth/refresh`; an explicit `false` in production is honoured with a startup warning |
| `DASHBOARD_CACHE_TTL_MS` | 60000 | cache for organisation-wide dashboard blocks (shared through Redis when configured) |
| `REDIS_URL` | unset | **required in production** (`redis://` or `rediss://`). Shared rate-limit counters, permission/settings/dashboard caches with cross-instance invalidation, and the job queues. Use the dedicated container in `docker/redis` (`redis://:<password>@127.0.0.1:6380/0`). Its `maxmemory-policy` must be `noeviction`: the worker refuses to start in production otherwise, and the API logs it. Unset in development/test: in-memory fallbacks and a startup warning |
| `REDIS_KEY_PREFIX` | `ems:` | prefix for every key this application writes |
| `MAIL_FROM` | unset | sender, e.g. `Al Khomasi EMS <noreply@alkhomasi.in>`. Without it or `SMTP_HOST`, password-reset email, scheduled reports and payment reminders refuse with a clear error |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | unset, 587, false | SMTP server (nodemailer). `SMTP_SECURE=false` requires STARTTLS (never plain text); `true` is TLS, usually on 465 |
| `SMTP_USER`, `SMTP_PASS` | unset | both or neither; an app password for Gmail/Workspace or Zoho. `npm run mail:verify` checks them |
| `MAIL_REPLY_TO` | unset | optional Reply-To |
| `APP_BASE_URL` | unset | the frontend's public URL (https in production), used for the password-reset link; forgot-password refuses without it |
| `LOG_DIR` | logs | resolved against the backend directory, not the working directory |

Configuration is validated at boot, before anything else runs:

1. `NODE_ENV` must be `development`, `test` or `production`. **Unset or
   misspelled is fatal.** It previously defaulted to development, so a
   deployment missing the variable ran on the dev secrets published in this
   repository — forgeable tokens, reset tokens returned in API responses, and
   no `secure` flag on the refresh cookie, all silently.
2. **Independently of `NODE_ENV`**, each JWT secret must be set, at least 32
   characters, different from the others, and not equal to its published dev
   fallback. This check is the load-bearing one: it does not depend on the
   variable that might itself be wrong. The fallbacks remain usable in
   `development` and `test` only.

Errors name the offending variable and how to generate a replacement.

---

## Before going live

The ordered checklist is [`docs/release-runbook.md`](docs/release-runbook.md).
In short:

1. Set all three JWT secrets to independent random values, `CORS_ORIGINS` to the
   real frontend origin, `REDIS_URL`, `MAIL_FROM`, `SMTP_*`, `APP_BASE_URL`.
2. Confirm MongoDB runs as a replica set; terminate TLS in front of the API.
3. `npm run db:setup -- --confirm-production` with `SETUP_ADMIN_*` set: indexes,
   roles, settings and the first Super Admin. Never run the demo seed there.
4. Run the worker as its own process (`npm run worker`), alongside the API.
5. Leave `EXPOSE_RESET_TOKEN` unset. CSRF is enforced by default in production;
   deploy the frontend first (see "Deploy order" below).
6. Finance sign-offs: statutory and F&F blocks, GST rates (`npm run gst:sign-off`),
   GSTIN, LUT and bank account, finance mailbox, overtime multiplier; HR: shifts'
   paid break, the leave carry-forward start year and opening balances. Each
   feature refuses, listing what is missing, until its sign-off is in place.
7. Invoice PDFs need nothing on the host: pdfkit is pure JavaScript and the
   font (DejaVu Sans Condensed, from the `dejavu-fonts-ttf` package, with the ₹
   glyph) and the logo (`src/assets/brand/`) ship with `npm ci`.

## Processes

| Process | Command | Notes |
|---|---|---|
| API | `npm start` | stateless; any number of instances behind the balancer. Never runs jobs. |
| Worker | `npm run worker` | sends scheduled reports and invoice payment reminders. Needs MongoDB, `REDIS_URL` and mail. A repeatable job ticks every minute, claims due schedules atomically (safe with several workers) and queues one send per schedule, retried with backoff. Also re-derives every employee's project allocation daily at 00:05 IST. |

**Payment reminders** (queue `invoice-reminders`, `src/modules/invoices/reminder.*`).
A tick every 15 minutes claims, once the IST time has passed
`invoicing.reminderSendTimeIST` (default 09:00), the step due today for each
issued / partly paid invoice with a balance: `before-N` (`reminderBeforeDueDays`,
default 3), `overdue-N` (`reminderOverdueDays`, default 1, 7, 15, 30), then
`repeat-N` every `reminderRepeatEveryDays` (15) up to `reminderStopAfterDays`
(90). The claim is the insert of a unique (invoice, step) `InvoiceReminder` row;
a send job delivers it (to the client contact, CC the PM and
`invoicing.financeEmail`, the invoice PDF from the same renderer as `GET /invoices/:id/pdf`, via
`reminder.pdf.js`) and retries
transient mail-server errors with backoff; mail not configured (or a PDF that cannot be rendered) fails at once and
is retried the next day. Missed days send only the latest step. Paused invoices,
opted-out clients (or clients whose choice is not recorded), paid, cancelled or
fully credited invoices and those past the stop day get nothing. The status
(mail, worker heartbeat) is in `GET /invoices/config` →
`reminders.delivery`, shown in Settings › Invoicing.

A send runs with the schedule **owner's** current permissions and scope. If the
owner is gone, inactive or has lost `reports.view` (or access to the report's
data), the run fails with that reason on the schedule, the schedule is paused,
and the owner is notified. Outcomes appear on the schedule (`lastRunStatus`,
`lastError`) and in the audit trail (`report.schedule_sent`,
`report.schedule_failed`). `GET /reports/scheduler-status` reports whether
sending can work here (`available`, `reasons`, `workerOnline`); creating a
schedule or "send now" is refused with 503 `SCHEDULER_UNAVAILABLE` otherwise.
Formats: XLSX (one sheet per section, ₹ amounts, DD/MM/YYYY dates) and CSV
(UTF-8 BOM, formula-escaped). PDF is not offered.

## Deploy order (CSRF)

The frontend sends `X-CSRF-Token` from the token returned by login/refresh, so
it works against an enforcing and a non-enforcing API alike. Deploy the
**frontend first**, then the API (which enforces by default in production).
Deploying the API first signs out any tab still running an older bundle on its
next refresh.
