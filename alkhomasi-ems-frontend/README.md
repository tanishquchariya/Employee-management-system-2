# Al Khomasi EMS — frontend

React 19 + Vite + TypeScript single-page app for the Al Khomasi employee
management system. It talks to `alkhomasi-ems-backend` over `/api/v1`.

## Run locally

Prerequisites: Node.js 20 and npm (the lockfile is `package-lock.json`).

1. `npm install`
2. Start the backend with demo data (`cd ../alkhomasi-ems-backend && npm run db:reset && npm run dev`;
   see its README).
3. Copy `.env.example` to `.env.local` and adjust. With the default
   `VITE_API_BASE_URL=/api/v1`, the dev server proxies `/api` to
   `VITE_API_PROXY_TARGET` (default `http://localhost:5000`).
4. `npm run dev` — serves on http://localhost:3000

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 3000 (`VITE_DEV_PORT` to change; it stops rather than moving to another port if the port is taken) |
| `npm run build` | Production build into `dist/` (also writes `dist/build-info.json`) |
| `npm run preview` | Serves `dist/` |
| `npm run check:api -- <api base url>` | Asks a running API whether it serves every endpoint this web app calls (`POST /meta/compatibility`); lists any it lacks. Run it after deploying either side |
| `npm run lint` | ESLint, then `tsc --noEmit` |
| `npm test` | Source guards in `scripts/` (fabricated defaults, dev affordances, India locale, fixed defects, the Add Employee form validation), then the Vitest unit tests |
| `npm run test:unit` | Vitest unit tests only (`src/**/*.test.ts`) |
| `npm run test:e2e` | Playwright browser journeys against a real API (below) |

## Layout

```
src/        the app (features/, components/ui, components/layout, services/, ...)
e2e/        Playwright journeys and their global setup
scripts/    the source guards `npm test` runs
public/, assets/   static files
```

Build output (`dist/`), `test-results/` and `playwright-report/` are git-ignored.

## Browser journeys (E2E)

`e2e/` drives the app in Chromium per persona (Super Admin, HR Admin, HR
Executive, Department Manager, Payroll Manager, Team Lead, Employee, Guest,
Project Manager): first sign-in password change, sessions, navigation and
access, employees, leave and attendance, payroll and Full & Final, projects
(clients, staffing and derived allocation, timesheets and approvals), invoicing
(a PM's T&M draft, finance's issue gate on a fresh install, issue with the GST
split and amount in words in the print view, payments and TDS to Paid, a full
credit note approved by a second person), reports,
documents, settings and accessibility smoke checks. Every rendered page is also scanned for
values that must never appear (`$`, `NaN`, `undefined`, `Invalid Date`,
sample identities); an export client's amounts, marked `data-foreign-currency`,
are the one place a foreign currency may show.

Prerequisites: the backend checked out beside this package with its
dependencies installed (`../alkhomasi-ems-backend`, or set `BACKEND_DIR`), a
MongoDB **replica set** and Redis.

```bash
npm install
npx playwright install chromium        # once
npm run test:e2e
```

`e2e/global-setup.ts` builds a fresh `ems_e2e_<id>` database with the backend's
`db:reset` (drop, `db:setup`, demo data; `NODE_ENV=development`, so demo
accounts must change their password — the
first project does that through the UI for every persona), starts the API on
it, builds this app and serves it with `vite preview`, which proxies `/api` to
the API. Teardown stops both and drops the database. Mail and object storage
are deliberately unconfigured: the journeys assert the honest "not
configured" paths.

| Variable | Default |
|---|---|
| `E2E_MONGODB_BASE` | `mongodb://127.0.0.1:27017/?replicaSet=rs0` (the database name is added) |
| `E2E_REDIS_URL` | `redis://127.0.0.1:6379/2` (keys prefixed `ems_e2e:`) |
| `E2E_API_PORT`, `E2E_WEB_PORT` | `5180`, `4180` |
| `E2E_CHROMIUM_PATH` | a Chromium binary to use instead of Playwright's |
| `E2E_DB_PREFIX` | `ems_e2e` (database name prefix; the run id is appended) |
| `E2E_KEEP_DB` | keep the database after the run |
| `E2E_SKIP_BUILD` | serve the existing `dist/` |
| `E2E_BASE_URL` | run against servers you started yourself; nothing is seeded or started (`E2E_MONGODB_URI` names their database) |

Server logs land in `test-results/e2e-servers/`; failures keep a trace and a
screenshot in `test-results/e2e/` (`npx playwright show-trace <trace.zip>`).
CI runs the same suite in the `e2e` job and uploads the report on failure.

Deployment to Firebase Hosting, including cache and security headers, is
described in [FIREBASE-HOSTING.md](FIREBASE-HOSTING.md).
