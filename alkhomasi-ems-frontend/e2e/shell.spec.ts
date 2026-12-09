import { expect, test } from '@playwright/test';
import { PERSONAS, apiAs, expectNoMadeUpValues, futureWeekday, mainNav, signIn, signOut } from './support';

/*
 * App shell and dashboards: every card figure comes from GET /dashboard, the
 * header only offers what the role can open, and the shell holds up on a
 * phone, in dark mode and across tabs.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

test.describe('dashboards', () => {
  test('HR dashboard cards show the API figures, not literals', async ({ page, baseURL }) => {
    const api = await apiAs('hrAdmin', baseURL!);
    const data = (await (await api.get('/api/v1/dashboard')).json()).data;
    await api.dispose();

    await signIn(page, 'hrAdmin');
    const att = data.attendanceToday;
    const present = att.present + att.late + att.remote + att.halfDay;
    await expect(page.getByTestId('hr-present-today')).toHaveText(`${present} / ${att.totalEmployees}`);
    await expect(page.getByTestId('hr-pending-leaves')).toHaveText(plural(data.leaveQueue.pendingApprovals, 'Request'));
    await expect(page.getByTestId('hr-new-hires')).toHaveText(`${data.organisation.newJoinersThisMonth} Joined`);
    const week = data.celebrations.filter((c: { daysAway: number }) => c.daysAway <= 6).length;
    await expect(page.getByTestId('hr-celebrations')).toHaveText(`${week} This Week`);
    await expect(page.getByText('142 / 148')).toHaveCount(0);
    await expectNoMadeUpValues(page, 'HR dashboard');
  });

  test('a department manager declines leave from the dashboard, with the reason the server requires', async ({ page, baseURL }) => {
    const day = futureWeekday(40);
    const employee = await apiAs('employee', baseURL!);
    const created = await employee.post('/api/v1/leave', {
      data: { leaveType: 'CL', startDate: day, endDate: day, reason: 'E2E dashboard decline' },
    });
    expect(created.ok(), `apply: ${created.status()} ${await created.text()}`).toBeTruthy();
    const leaveId = (await created.json()).data.id as string;

    await signIn(page, 'deptManager');
    await expect(page.getByTestId('mgr-pending')).not.toHaveText(/^0 Requests$/);
    const card = page.locator('div.space-y-2').filter({ hasText: 'E2E dashboard decline' }).filter({ has: page.getByRole('button', { name: 'Decline' }) });
    await card.getByRole('button', { name: 'Decline' }).click();

    const dialog = page.getByRole('dialog', { name: 'Decline leave request' });
    await dialog.getByRole('button', { name: 'Decline request' }).click();
    await expect(dialog.getByRole('alert')).toContainText('reason');
    await dialog.getByLabel(/Reason/).fill('The team is short-staffed that week');
    await dialog.getByRole('button', { name: 'Decline request' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Leave declined').first()).toBeVisible();
    await expect(page.getByText('"E2E dashboard decline"')).toHaveCount(0);

    // Recorded on the server, not just removed from the screen.
    const after = await employee.get(`/api/v1/leave/${leaveId}`);
    expect((await after.json()).data.status).toBe('Rejected');
    await employee.dispose();
  });
});

test.describe('header and navigation', () => {
  test('an employee is offered only what they can open', async ({ page }) => {
    await signIn(page, 'employee');
    const header = page.locator('header');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(header.getByRole('button', { name: 'My Profile' })).toBeVisible();
    await expect(header.getByRole('button', { name: /System Settings|Account Settings/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Sign Out' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Quick Action' }).click();
    await expect(header.getByRole('button', { name: /Apply for Leave/ })).toBeVisible();
    await expect(header.getByRole('button', { name: /Add Employee|Process Payroll/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog', { name: 'Global search' });
    await search.getByRole('textbox').fill('settings');
    await expect(search.getByText('No matching records found')).toBeVisible();
    await search.getByRole('textbox').fill('Lakshmi');
    await search.getByRole('button', { name: /Lakshmi Iyer/ }).click();
    // The directory opens filtered to the person picked.
    await expect(page).toHaveURL(/\/employees\?search=Lakshmi/);
    await expect(page.getByPlaceholder(/Search by name/)).toHaveValue('Lakshmi Iyer');
  });

  test('the 404 page suggests only reachable pages', async ({ page }) => {
    await signIn(page, 'guest', '/no-such-page');
    await expect(page.getByRole('heading', { name: 'Page Not Found' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Employee Directory' })).toHaveCount(0);
    await expect(page.getByRole('search')).toHaveCount(0);
  });

  test('a section stays highlighted on its detail pages; breadcrumbs name them', async ({ page, baseURL }) => {
    const api = await apiAs('superAdmin', baseURL!);
    const projects = (await (await api.get('/api/v1/projects?limit=1')).json()).data;
    await api.dispose();
    test.skip(!projects?.length, 'no project seeded');

    await signIn(page, 'superAdmin', `/projects/${projects[0].id}`);
    await expect(mainNav(page).locator('a[aria-current="page"]')).toHaveAttribute('href', '/projects');
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).first()).not.toContainText(projects[0].id);
  });

  test('a collapsed sidebar still opens its groups', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await page.getByRole('button', { name: 'Collapse Sidebar' }).click();
    const group = mainNav(page).getByRole('button', { name: 'Payroll menu' });
    await group.click();
    // Expanded again, with the group open.
    await expect(mainNav(page).getByRole('link', { name: /Full & Final/ })).toBeVisible();
  });
});

test.describe('shell resilience', () => {
  test('phone width: no sideways scroll, and the account menu is reachable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, 'employee');
    for (const url of ['/', '/leave', '/profile']) {
      await page.goto(url);
      await expect(page.getByRole('button', { name: 'Account menu' })).toBeInViewport();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${url} scrolls sideways`).toBeLessThanOrEqual(0);
    }
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('dark mode chosen in the header applies dark: styles and survives a reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await signIn(page, 'employee');
    await page.getByRole('button', { name: 'Select Theme Mode' }).click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    // A dark: utility (from the shared Badge) resolves under the theme class, not only the OS setting.
    const darkText = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.className = 'text-emerald-600 dark:text-emerald-400';
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const lightText = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.className = 'text-emerald-600';
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    expect(darkText).not.toBe(lightText);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    // Back to the default for the next journeys.
    await page.getByRole('button', { name: 'Select Theme Mode' }).click();
    await page.getByRole('button', { name: 'System', exact: true }).click();
  });

  test('a failed dashboard load says so instead of showing empty figures', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await page.route('**/api/v1/dashboard', (route) => route.abort());
    await page.goto('/');
    await expect(page.getByText(/Your dashboard could not be loaded/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Retry' }).first()).toBeVisible();
  });

  test('signing out in one tab signs out the other', async ({ page, context }) => {
    await signIn(page, 'payrollManager');
    const other = await context.newPage();
    await other.goto('/payroll');
    await expect(other.getByRole('button', { name: 'Account menu' })).toBeVisible();
    await signOut(page);
    await expect(other).toHaveURL(/\/login/);
  });

  test('a deep link survives sign-in, query string included', async ({ page }) => {
    await page.goto('/employees?search=Kim');
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel('Work Email Address').fill(PERSONAS.hrExecutive.email);
    await page.getByLabel('Account Password').fill('E2e!Strong#Pass2026');
    await page.getByRole('button', { name: /^Sign In/ }).click();
    await expect(page).toHaveURL(/\/employees\?search=Kim$/);
    await expect(page.getByPlaceholder(/Search by name/)).toHaveValue('Kim');
  });

  test('the reset page without a link token explains what to do', async ({ page }) => {
    await page.goto('/reset-password');
    await expect(page.getByText('Reset link missing or incomplete')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request a new link' })).toBeVisible();
    await expect(page.getByLabel('New Account Password')).toHaveCount(0);
    await expectNoMadeUpValues(page, 'reset password');
  });
});
