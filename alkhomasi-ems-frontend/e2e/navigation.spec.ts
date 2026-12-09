import { expect, test } from '@playwright/test';
import { PERSONAS, expandNavGroups, expectNoMadeUpValues, signIn, type PersonaKey } from './support';

const HR_CORE = ['/', '/attendance', '/leave', '/performance', '/reports', '/profile', '/employees', '/departments', '/designations'];
const APPRAISALS = ['/appraisals/cycles', '/appraisals/reviews', '/appraisals/reports'];
const TRAINEES = ['/trainees/registration', '/trainees/batches'];
const CERTS_VIEW = ['/certificates/templates', '/certificates/history'];
const ADMIN = ['/users', '/roles', '/permissions', '/audit-logs'];
const PROJECTS_ALL = ['/projects', '/projects/clients', '/projects/timesheets', '/projects/approvals'];
const PROJECTS_OWN = ['/projects', '/projects/timesheets'];
const BILLING = ['/billing/invoices', '/billing/credit-notes', '/billing/receivables'];

/* The sidebar each persona should see, from the role matrix the API enforces. */
const EXPECTED_NAV: Record<PersonaKey, string[]> = {
  superAdmin: [...HR_CORE, '/team', '/settings', '/payroll', '/payroll/fnf', ...APPRAISALS, ...TRAINEES, ...CERTS_VIEW, '/certificates/generate', ...ADMIN, ...PROJECTS_ALL, ...BILLING],
  // My Team follows GET /dashboard/team: HR Admin approves leave and manages performance at department level.
  hrAdmin: [...HR_CORE, '/team', '/payroll', '/payroll/fnf', ...APPRAISALS, ...TRAINEES, ...CERTS_VIEW, '/certificates/generate', ...ADMIN, ...PROJECTS_ALL, ...BILLING],
  hrExecutive: [...HR_CORE, ...APPRAISALS, ...TRAINEES, ...CERTS_VIEW, '/certificates/generate', ...PROJECTS_OWN],
  // No performance.view (own department only): the appraisal pages still open, through performance.manage_dept.
  deptManager: [...HR_CORE, '/team', ...APPRAISALS, ...CERTS_VIEW, ...PROJECTS_OWN],
  payrollManager: ['/', '/attendance', '/leave', '/reports', '/profile', '/employees', '/departments', '/designations', '/payroll', '/payroll/fnf', ...TRAINEES, ...CERTS_VIEW, '/projects', '/projects/clients', '/projects/timesheets', ...BILLING],
  // performance.manage_dept opens the appraisal pages for their own department.
  teamLead: [...HR_CORE, '/team', ...APPRAISALS, ...CERTS_VIEW, ...PROJECTS_OWN],
  employee: ['/', '/attendance', '/leave', '/performance', '/profile', '/employees', '/departments', '/designations', '/payroll', ...CERTS_VIEW, ...PROJECTS_OWN],
  guest: ['/', '/profile', '/departments'],
  projectManager: ['/', '/attendance', '/leave', '/performance', '/profile', '/employees', '/departments', '/designations', '/payroll', ...CERTS_VIEW, ...PROJECTS_ALL, ...BILLING],
};

for (const who of Object.keys(PERSONAS) as PersonaKey[]) {
  test(`${PERSONAS[who].role} sees only permitted menu items, and each opens`, async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, who);
    const links = await expandNavGroups(page);
    expect([...links].sort()).toEqual([...EXPECTED_NAV[who]].sort());

    for (const href of links) {
      const refused: string[] = [];
      const onResponse = (res: import('@playwright/test').Response) => {
        // No page load may produce a refused or failed API call (a 403 means the page asked for what the role cannot read).
        if (res.url().includes('/api/') && res.status() >= 400) refused.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      };
      page.on('response', onResponse);
      await page.goto(href);
      await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: 'Access Forbidden' }), `${href} is forbidden`).toHaveCount(0);
      await expect(page.getByText(/Failed to load data|Something went wrong/i), `${href} failed to load`).toHaveCount(0);
      await expectNoMadeUpValues(page, href);
      page.off('response', onResponse);
      expect(refused, `refused or failed API calls on ${href}`).toEqual([]);
    }
  });
}

const HR_ONLY_URLS = ['/team', '/employees', '/payroll/fnf', '/settings', '/users', '/audit-logs', '/trainees/registration', '/reports', '/certificates/generate'];

for (const who of ['guest', 'employee'] as PersonaKey[]) {
  test(`${PERSONAS[who].role} cannot reach HR pages by URL`, async ({ page }) => {
    await signIn(page, who);
    for (const url of HR_ONLY_URLS) {
      if (EXPECTED_NAV[who].includes(url)) continue;
      await page.goto(url);
      await expect(page.getByRole('heading', { name: 'Access Forbidden' }), url).toBeVisible();
    }
  });
}
