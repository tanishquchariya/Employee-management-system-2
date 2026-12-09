import { expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const SEED_PASSWORD = 'Password@123';
export const NEW_PASSWORD = 'E2e!Strong#Pass2026';

export const PERSONAS = {
  superAdmin: { email: 'eleanor.vance@company.com', name: 'Eleanor Vance', role: 'Super Admin' },
  hrAdmin: { email: 'marcus.sterling@company.com', name: 'Marcus Sterling', role: 'HR Admin' },
  hrExecutive: { email: 'ethan.wright@company.com', name: 'Ethan Wright', role: 'HR Executive' },
  deptManager: { email: 'sophia.chen@company.com', name: 'Sophia Chen', role: 'Department Manager' },
  payrollManager: { email: 'rachel.green@company.com', name: 'Rachel Green', role: 'Payroll Manager' },
  teamLead: { email: 'lucas.moreno@company.com', name: 'Lucas Moreno', role: 'Team Lead' },
  employee: { email: 'david.kim@company.com', name: 'David Kim', role: 'Employee' },
  guest: { email: 'alex.rivera@guest.com', name: 'Alex Rivera', role: 'Guest' },
  projectManager: { email: 'priya.nair@company.com', name: 'Priya Nair', role: 'Project Manager' },
} as const;

export type PersonaKey = keyof typeof PERSONAS;

export const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main Navigation' });

/** Signs in through the API (sets the refresh cookie) and opens the app shell. */
export async function signIn(page: Page, who: PersonaKey, landing = '/') {
  const res = await page.request.post('/api/v1/auth/login', {
    data: { email: PERSONAS[who].email, password: NEW_PASSWORD },
  });
  expect(res.ok(), `sign-in for ${who}: ${res.status()}`).toBeTruthy();
  await page.goto(landing);
  // After an explicit sign-out the tab does not restore from the cookie; use the form, as a person would.
  const menu = page.getByRole('button', { name: 'Account menu' });
  const loginForm = page.getByRole('heading', { name: 'Welcome Back' });
  await expect(menu.or(loginForm)).toBeVisible();
  if (await loginForm.isVisible()) {
    await page.getByLabel('Work Email Address').fill(PERSONAS[who].email);
    await page.getByLabel('Account Password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: /^Sign In/ }).click();
  }
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await expect(page).toHaveURL(/\/login/);
}

/** Signs in through the login form. */
export async function signInWithForm(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Work Email Address').fill(email);
  await page.getByLabel('Account Password').fill(password);
  await page.getByRole('button', { name: /^Sign In/ }).click();
}

/** A bearer-token API client for arranging data a journey needs. */
export async function apiAs(who: PersonaKey, baseURL: string): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL });
  const res = await ctx.post('/api/v1/auth/login', { data: { email: PERSONAS[who].email, password: NEW_PASSWORD } });
  expect(res.ok(), `API sign-in for ${who}`).toBeTruthy();
  const token = (await res.json()).data.accessToken as string;
  await ctx.dispose();
  return request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
}

/** Opens the given sidebar group (if it is a group) so its links are visible. */
export async function expandNavGroups(page: Page) {
  const nav = mainNav(page);
  const hrefs = new Set<string>();
  const collect = async () => {
    for (const href of await nav.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
      hrefs.add(href);
    }
  };
  await collect();
  const toggles = nav.locator('button[aria-expanded]');
  const count = await toggles.count();
  for (let i = 0; i < count; i++) {
    const toggle = toggles.nth(i);
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await collect();
  }
  return [...hrefs].filter(Boolean);
}

/*
 * Text that must never reach a rendered page: a foreign currency, broken
 * values, and placeholder identities. Checked against visible text only.
 */
const MADE_UP = [
  { re: /\$\s?\d/, why: 'dollar amount' },
  { re: /\bUSD\b/, why: 'USD' },
  { re: /\bDollars?\b/i, why: 'Dollar' },
  { re: /\bNaN\b/, why: 'NaN' },
  { re: /\bundefined\b/, why: 'undefined' },
  { re: /\bnull\b/, why: 'null' },
  { re: /Invalid Date/, why: 'Invalid Date' },
  { re: /lorem ipsum/i, why: 'lorem ipsum' },
  { re: /\b(John|Jane) Doe\b|\bAcme\b|example\.com|workpulse\.io/i, why: 'sample identity' },
  { re: /\{[a-zA-Z.]+\}/, why: 'unrendered template' },
  { re: /\d\.\d{6,}/, why: 'raw float' },
];

export async function expectNoMadeUpValues(page: Page, where = 'page') {
  let text = await page.locator('body').innerText();
  /*
   * An export client's amounts are in its own currency (USD, AED, …). The page
   * marks each such figure with data-foreign-currency, and only those are set
   * aside; a foreign currency anywhere else still fails.
   */
  for (const foreign of await page.locator('[data-foreign-currency]').allInnerTexts()) {
    if (foreign.trim()) text = text.replace(foreign.trim(), '');
  }
  const hits = MADE_UP.flatMap(({ re, why }) => {
    const m = text.match(re);
    if (!m || m.index === undefined) return [];
    return [`${why}: …${text.slice(Math.max(0, m.index - 50), m.index + 40).replace(/\s+/g, ' ')}…`];
  });
  expect(hits, `made-up or broken values on ${where}`).toEqual([]);
}

/** Indian digit grouping (lakh/crore) for whole rupees, e.g. 1,07,00,000. */
export const INR_PATTERN = /₹\s?\d{1,2}(,\d{2})*,\d{3}(\.\d{2})?|₹\s?\d{1,3}(\.\d{2})?(?!\d)/;

/* ---- direct database access, for states a browser cannot create (idle sessions) ---- */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(process.env.BACKEND_DIR || path.join(HERE, '../../alkhomasi-ems-backend'));

export interface E2eCollection {
  findOne(filter: object, options?: object): Promise<Record<string, unknown> | null>;
  updateMany(filter: object, update: object): Promise<unknown>;
  updateOne(filter: object, update: object): Promise<unknown>;
  countDocuments(filter: object): Promise<number>;
  insertOne(doc: object): Promise<unknown>;
}
export interface E2eDb {
  collection(name: string): E2eCollection;
}

export async function withDb<T>(fn: (db: E2eDb) => Promise<T>): Promise<T> {
  const uri = process.env.E2E_MONGODB_URI;
  if (!uri) throw new Error('E2E_MONGODB_URI is not set (global setup did not run?)');
  const mongoose = createRequire(path.join(BACKEND_DIR, 'package.json'))('mongoose');
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    return await fn(conn.db);
  } finally {
    await conn.close();
  }
}

/* The seeded public holidays (backend settings defaults): a working day is never one of them. */
const SEEDED_HOLIDAYS = new Set(
  [...fs.readFileSync(path.join(BACKEND_DIR, 'src/modules/settings/settings.defaults.js'), 'utf8')
    .matchAll(/id: 'hol-[^']+', name: '[^']+', date: '(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]),
);

/** YYYY-MM-DD for a working weekday (not a seeded holiday) at least `minDays` ahead (in IST). */
export function futureWeekday(minDays: number, from = new Date()): string {
  const d = new Date(from.getTime() + 5.5 * 3600_000);
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || SEEDED_HOLIDAYS.has(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
