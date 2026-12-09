# Go-live: Alkhomasi Software Pvt. Ltd.

The short path to a live system with **no demo data**: the production database
holds only the company, its roles and settings, and one administrator. Everyone
else is added by HR. The full ordered checklist is
[`alkhomasi-ems-backend/docs/release-runbook.md`](alkhomasi-ems-backend/docs/release-runbook.md).

Rehearsed on 2 December 2026 against MongoDB 7 (replica set) and Redis 7 with
`NODE_ENV=production`: setup, sign-in, forced password change, department,
designation, employee, employee login, clock-in, leave balance, and the
browser app on every main page.

## 1. Infrastructure

| Piece | Requirement |
|---|---|
| MongoDB | **Replica set** (Atlas is fine). Transactions need it. |
| Redis | Dedicated instance, `maxmemory-policy noeviction` (`alkhomasi-ems-backend/docker/redis`). |
| API + worker | Node 20+. Run `npm start` and `npm run worker` as two processes behind HTTPS. |
| Frontend | Static build (Firebase Hosting or any static host), see `alkhomasi-ems-frontend/FIREBASE-HOSTING.md`. |
| Mail | SMTP account (Google Workspace / Zoho app password) for password reset and reports. |

## 2. Backend environment (`alkhomasi-ems-backend/.env`)

```
NODE_ENV=production
MONGODB_URI=mongodb+srv://…/alkhomasi_ems?retryWrites=true
REDIS_URL=redis://:<password>@<host>:6380/0
JWT_ACCESS_SECRET=<openssl rand -hex 32>
JWT_REFRESH_SECRET=<openssl rand -hex 32, different>
JWT_RESET_SECRET=<openssl rand -hex 32, different>
CORS_ORIGINS=https://<your frontend domain>
APP_BASE_URL=https://<your frontend domain>
TRUST_PROXY_HOPS=1
MAIL_FROM=Alkhomasi EMS <noreply@<your domain>>
SMTP_HOST=… SMTP_PORT=587 SMTP_USER=… SMTP_PASS=…
# Optional, fill the organisation's registrations at setup time
ORG_TAX_ID=<PAN>  ORG_TAN=…  ORG_GSTIN=…  ORG_PRIMARY_EMAIL=…  ORG_PRIMARY_PHONE=…  ORG_WEBSITE=…
```

Never set `SEED_DEFAULT_PASSWORD`, `ALLOW_REMOTE_SEED` or `EXPOSE_RESET_TOKEN` in production.

## 3. Create the company and the first administrator

```bash
cd alkhomasi-ems-backend
npm ci
SETUP_ADMIN_EMAIL=<your email> SETUP_ADMIN_NAME="<your name>" SETUP_ADMIN_PASSWORD='<strong password>' \
  npm run db:setup -- --confirm-production
npm run mail:verify -- --to <your email>
```

This creates indexes, the nine system roles, the settings document for
**Alkhomasi Software Pvt. Ltd.** (legal name *AL KHOMASI SOFTWARE PRIVATE
LIMITED*, CIN U63999MP2026PTC086415, Gwalior address) and your Super Admin
account, which must change its password at first sign-in. It is safe to re-run.
**Do not run `db:seed:demo` or `db:reset`**: they load the demo organisation
and refuse production anyway.

If the database was set up before this change, the display name is still
"AL KHOMASI": change it in Settings → Organisation.

## 4. Frontend

```bash
cd alkhomasi-ems-frontend
echo "VITE_API_BASE_URL=https://<api domain>/api/v1" > .env.production
npm ci && npm run build      # deploy dist/
```

Deploy the frontend first, then the API (CSRF is enforced in production).

## 5. First day in the app

1. Sign in, change the password.
2. Settings → Organisation: PAN, TAN, GSTIN, PF/ESIC codes, contact email/phone, logo.
3. Departments → Designations → Employees (each new hire needs PAN, IFSC and Aadhaar).
4. Administration → Users: create logins and **link each to its employee record**.
   Create an employee record for yourself too and link it, otherwise Profile,
   Attendance and Leave have nothing to show for your account.
5. Attendance → Shifts, Settings → Leave/Attendance/Payroll rules.

## 6. Sign-offs that keep features locked until done

These are deliberate refusals, not bugs:

- **Payroll** refuses until finance confirms the PF/ESI/PT/TDS blocks in
  `alkhomasi-ems-backend/src/config/statutory.india.fy2026-27.js` and sets the PF basis.
- **Full & Final** refuses until `src/config/fnf.india.js` is confirmed.
- **Invoice issue** refuses until GST rates are signed off (`npm run gst:sign-off`)
  and GSTIN, LUT and bank account are entered in Settings → Invoicing.
