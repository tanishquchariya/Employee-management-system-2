import { expect, test, type Page } from '@playwright/test';
import { INR_PATTERN, expectNoMadeUpValues, signIn, withDb } from './support';

const workingDaysOf = async (page: Page, name: string) => {
  const row = page.locator('table tbody tr', { hasText: name }).first();
  await expect(row).toBeVisible();
  // Employee, Department, Total working days, ...
  return Number((await row.locator('td').nth(2).innerText()).trim());
};

test.describe('reports', () => {
  test('each period shows the attendance actually recorded in it', async ({ page }) => {
    // Today's IST calendar, the same one the report's periods are built from.
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const [y, m] = today.split('-').map(Number);
    const monthBounds = (year: number, month: number) => {
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const key = `${year}-${String(month).padStart(2, '0')}`;
      return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}` };
    };
    const current = monthBounds(y, m);
    const previous = m === 1 ? monthBounds(y - 1, 12) : monthBounds(y, m - 1);

    // Counted straight from the database: the report must agree whatever the date,
    // and however many rows the organisation has (a one-page fetch did not).
    const expected = await withDb(async (db) => {
      const kim = await db.collection('employees').findOne({ email: 'david.kim@company.com' });
      const count = ({ from, to }: { from: string; to: string }) =>
        db.collection('attendancerecords').countDocuments({ employee: kim!._id, date: { $gte: from, $lte: to } });
      return { lastMonth: await count(previous), thisMonth: await count(current), total: await db.collection('attendancerecords').countDocuments({}) };
    });
    // The seed holds more rows than one API page, which is what made the bug visible.
    expect(expected.total).toBeGreaterThan(200);

    await signIn(page, 'hrAdmin', '/reports');
    const period = page.getByRole('combobox', { name: 'Report period' });
    await page.getByPlaceholder('Search by staff name or role...').fill('David Kim');

    await period.selectOption('last-month');
    await expect.poll(() => workingDaysOf(page, 'David Kim')).toBe(expected.lastMonth);
    await period.selectOption('current-month');
    await expect.poll(() => workingDaysOf(page, 'David Kim')).toBe(expected.thisMonth);
    await expect(page.getByText(/^All departments, Current month/)).toBeVisible();
    await expectNoMadeUpValues(page, 'reports');
  });

  test('money is shown in rupees with Indian digit grouping', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/reports');
    await page.getByText('Departments', { exact: true }).click();
    // Switching domain shows that domain's columns, not just the ids it shares with the last one.
    for (const header of ['Department Name', 'Staff Count', 'Monthly Budget']) {
      await expect(page.getByRole('columnheader', { name: header })).toBeVisible();
    }
    const budgets = page.locator('table tbody tr td:nth-child(5)');
    await expect(budgets.first()).toBeVisible();
    for (const cell of await budgets.allInnerTexts()) {
      expect(cell.trim()).toMatch(/^₹/);
      expect(cell).toMatch(INR_PATTERN);
      // 1,00,000 style, never 100,000.
      expect(cell).not.toMatch(/\d{4,}|\d,\d{3},\d{3}/);
    }
    await expectNoMadeUpValues(page, 'department report');
  });

  test('a role without payroll access still gets its reports', async ({ page }) => {
    await signIn(page, 'deptManager', '/reports');
    await expect(page.getByText('Failed to load data')).toHaveCount(0);
    await expect(page.locator('table tbody tr').first()).toBeVisible();
    await page.getByText('Payroll', { exact: true }).first().click();
    await expect(page.getByText('Access Restriction Notice')).toBeVisible();
  });

  test('scheduled reports say the scheduler is unavailable while mail is not configured', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/reports');
    await page.getByRole('button', { name: 'Automated Schedules' }).click();
    await expect(page.getByText('Scheduled reports cannot be sent on this server')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create Automated Schedule' })).toHaveCount(0);
  });
});
