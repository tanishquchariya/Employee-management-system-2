# Fresh-install runbook

One ordered checklist for putting Al Khomasi EMS on a new production database.
Each step names who does it. Details live in `README.md` and `STATUS.md`; this
file is the order.

The production and development databases are created from scratch with
`npm run db:setup`; there is no data to convert. Later releases that change
existing data ship a migration for `npm run db:migrate`
(`scripts/migrations/README.md`).

## 0. Provision (Ops)

| Step |
|---|
| **MongoDB** as a replica set (Atlas, or `mongod --replSet`): transactions are required. Create the application user; give the account that runs `db:setup` `readWrite` and `dbAdmin` on the database (it builds indexes). See `docs/audit-trail-deployment.md` for the append-only audit role. |
| **Redis**: a dedicated instance, not one another project uses. On the server run `docker/redis` (`cp .env.example .env`, set `REDIS_PASSWORD`, `docker compose up -d`): 127.0.0.1:6380, password, persistence, `maxmemory-policy noeviction`. Note `REDIS_URL=redis://:<password>@127.0.0.1:6380/0`. The API refuses to boot in production without it, and the worker refuses an evicting Redis. |
| **Mail (SMTP)**: an account at your mail provider that may send as `MAIL_FROM` (for Gmail/Workspace or Zoho, an app password). Set SPF, DKIM and DMARC for the sending domain so invoices and reminders don't land in spam. |
| **S3**: create the bucket and apply `docs/s3-bucket-policy.md` (avatars and employee documents). |
| **Backups**: enable them on the database before anyone enters data. |

## 1. Environment (Ops)

Start from `.env.example`. In production:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGODB_URI` | the replica set, with the database name |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET` | three independent values, `openssl rand -base64 48` each |
| `CORS_ORIGINS` | the frontend's exact origin |
| `TRUST_PROXY_HOPS` | proxies in front of the API (1 for a single ALB) |
| `REDIS_URL` | the Redis endpoint (required) |
| `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, optional `MAIL_REPLY_TO` | the SMTP server and sender; then `npm run mail:verify -- --to <you>` must succeed |
| `APP_BASE_URL` | the frontend's https URL (password-reset links) |
| `S3_BUCKET`, `S3_REGION` | avatars and documents |
| `HEALTH_DETAIL_TOKEN` | optional: unlocks the detailed `/health` report |
| `SETUP_ADMIN_EMAIL`, `SETUP_ADMIN_NAME`, `SETUP_ADMIN_PASSWORD` | the first Super Admin, for step 4 only |

Leave unset: `CSRF_ENFORCE` (production enforces), `EXPOSE_RESET_TOKEN`,
`SEED_DEFAULT_PASSWORD`, `ALLOW_REMOTE_SEED` (the demo seed is never run here).

## 2. Deploy the frontend (Ops)

**Deploy the frontend and the API from the same commit.** The web app calls
endpoints by name; an API deployed from an older commit (for example `main`
while the web app is built from a release branch) answers each missing one
with `404 Route GET /api/v1/... does not exist on this API`. Check a server
before pointing users at it, from `alkhomasi-ems-frontend`:

```bash
npm run check:api -- https://<api host>/api/v1
```

It lists every endpoint this web app calls that the API lacks (exit 1), or
says the API is too old to answer at all. `curl https://<api host>/health`
and `GET /api/v1/meta` report the API's commit; `build-info.json` on the
frontend host reports the web app's. The running web app does the same check
after sign-in and shows a banner naming the features that will not work.

Build with `VITE_API_BASE_URL` set to the API's absolute https address and
deploy to Firebase Hosting (`alkhomasi-ems-frontend/FIREBASE-HOSTING.md`).
The frontend goes **first**: it sends the CSRF token the API enforces.

## 3. Deploy the API and the worker (Ops)

`npm ci --omit=dev` in `alkhomasi-ems-backend`, then two processes: the API
(`npm start`, any number of instances behind the balancer) and the worker
(`npm run worker`, at least one: scheduled reports, invoice payment reminders,
the daily allocation job at 00:05 IST).

## 4. Set up the database (Ops)

```bash
SETUP_ADMIN_EMAIL=... SETUP_ADMIN_NAME='...' SETUP_ADMIN_PASSWORD='...' \
  npm run db:setup -- --confirm-production
```

- It prints the target database (credentials redacted) before acting, then a
  summary of what it created versus found, then its invariants; every one must
  pass. Exit 2 means it refused and wrote nothing (the message says why: a
  missing or weak `SETUP_ADMIN_*`); exit 1 means a check failed.
- It builds every index, creates the nine system roles, the settings document
  (calendar leave year, monthly pay, invoice prefixes `AK` and `AK/CN`, every
  finance value blank) and the Super Admin, who must change the password at
  first sign-in.
- Run it again: it must report "Nothing to change". Remove `SETUP_ADMIN_*` from
  the environment and the shell history.
- Re-running after a later deploy is safe: it creates missing indexes and
  roles, and grants a permission only when the key is new to the code. It never
  overwrites settings or a role an administrator edited.
- `npm run db:migrate:status -- --confirm-production` should show nothing
  pending.

Check `/health` with the detail token: database, audit trail, Redis and mail
should all report ok.

## 5. Sign-offs and configuration (Finance, HR)

Until each item is in place the feature that needs it refuses, listing what is
missing; nothing is assumed.

| Owner | Step |
|---|---|
| Super Admin | Sign in, change the password, create the HR and finance users (Administration → Users) and their employee records. Assign the **Project Manager** role to the people who run projects. |
| Finance | **Statutory blocks** (`src/config/statutory.india.fy2026-27.js`: PF, ESI, Professional Tax, TDS). Until confirmed, payroll generate/process/recalculate refuse (422 `PAYROLL_STATUTORY_UNCONFIRMED`). Then choose the PF contribution basis in Settings → Payroll Rules. |
| Finance | **Full & Final blocks** (`src/config/fnf.india.js`: gratuity ceiling, rounding rule, wage components, tax exemption caps), then Settings → F&F (notice defaults, served-days rule, recovery and encashment basis and divisor). Until then F&F submit/approve refuse (422 `FNF_NOT_FINALISABLE`). |
| Finance | **GST rates**: every SAC ships unconfirmed with no rate. `npm run gst:sign-off -- --rate 998311=<r> --rate 998313=<r> --rate 998314=<r> --rate 998315=<r> --rate 998316=<r> --rate 998319=<r> --source "<notification>" --by "<name>" --dry-run`, then the same without `--dry-run` plus `--confirm-production`. Audited; the latest sign-off applies. |
| Finance | **Invoicing** (Settings → Invoicing / Organisation): the organisation GSTIN and PAN; for export clients the LUT ARN and validity and the bank's SWIFT/BIC; the remittance bank account (name, bank, account number, IFSC); the **finance mailbox** for payment reminders. Review the reminder schedule (3 days before; 1, 7, 15, 30 days overdue; every 15 days to 90) and send time (09:00 IST). Change the `AK` / `AK/CN` prefixes only before the first invoice of a financial year. Until then issuing refuses (422 `INVOICE_NOT_ISSUABLE`). |
| Finance | **Overtime multiplier** (Settings → Payroll Rules): the single rate payroll uses. |
| HR | **Shifts' paid break** (Attendance → Shifts): blank means no break is paid and every recorded break minute is deducted. |
| HR | **Leave carry-forward**: set the start year in Settings → Leave Rules (the first leave year whose opening balances you can state), then record each employee's days carried into that year on Leave → Balances ("Record opening carry-forward", or "Upload CSV" with `employeeCode,leaveType,days,note`). Until then balances say "Carry-forward: not set up" and F&F refuses to encash a type whose carry-in is not recorded. |
| HR | Audit retention: confirm the policy in Settings → Audit Retention (see `docs/audit-trail-deployment.md`). |

E-invoicing (IRN) is not connected: `src/services/eInvoice.service.js` is the
seam for a provider when turnover makes it mandatory; until then `generateIrn`
refuses with 503 `E_INVOICE_NOT_CONFIGURED`.

## 6. Smoke checks

- `npm run check:api -- https://<api host>/api/v1` (frontend) prints OK, and
  `/health` shows the commit you deployed.
- Sign in as the Super Admin; the first sign-in forces a password change.
  Reload the page (the session survives), sign out.
- Settings opens on every tab with the defaults above; Administration → Roles
  lists nine roles.
- Forgot password: the email arrives (or, with mail unconfigured, the page shows
  "mail service is not configured" — never a fake success).
- Create a department, a designation and an employee (code `EMP-1001` or the
  next free number); give them a login. Upload a PDF to their documents and
  download it.
- Payroll: with statutory blocks unsigned, generating a cycle is refused with
  the list of blocks; after sign-off, the run lists every excluded employee and
  why.
- Leave: Leave → Balances reads "Leave year {year} (Jan–Dec)"; saving an
  employee with a Weekly pay frequency is refused ("Payroll runs monthly only.").
- Projects: as a Project Manager, create a client and a project, assign
  someone (their allocation shows Allocated), approve a submitted timesheet line.
- Billing: as a Project Manager draft an invoice from approved hours and submit
  it; as finance (a different person) approve and issue it — the number reads
  `AK/<yy-yy>/0001`, the print view shows the GST split and the amount in words;
  record a payment. The Reminders tab of an issued invoice shows the next step.
- Reports → Scheduled: "Send now" emails an XLSX (the worker must be running).

## Rollback

A fresh install has nothing to roll back to: restore the backup taken before
step 4 (an empty database) or drop it and repeat from step 4. For a later
release, redeploy the previous build; `db:setup` only adds, and a migration
that cannot be reverted by a follow-up migration says so in its README entry.
