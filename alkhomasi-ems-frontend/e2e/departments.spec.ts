import { expect, test, type Page } from '@playwright/test';
import { INR_PATTERN, expectNoMadeUpValues, signIn } from './support';

const card = (page: Page, name: string) =>
  page.getByTestId('dept-card').filter({ has: page.getByRole('heading', { name, exact: true }) });

async function openDepartments(page: Page) {
  await page.goto('/departments');
  await expect(card(page, 'Engineering')).toBeVisible();
}

test.describe('department budgets', () => {
  test('an employee sees departments without any budget figure', async ({ page }) => {
    await signIn(page, 'employee');
    await openDepartments(page);
    await expect(card(page, 'Engineering')).toContainText('Members');
    await expect(page.getByTestId('dept-card-budget')).toHaveCount(0);
    await expect(page.getByText('Org Budget Allocation')).toHaveCount(0);
    await expect(page.getByText('Budget Executed')).toHaveCount(0);

    await card(page, 'Engineering').getByRole('button', { name: 'Details & Roster' }).click();
    await expect(page.getByRole('button', { name: /Overview & Head/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Budget & Finances/ })).toHaveCount(0);
    await expect(page.getByTestId('dept-detail-budget')).toHaveCount(0);
    await expectNoMadeUpValues(page, 'departments as Employee');
  });

  test('HR Admin sees every department budget in rupees', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDepartments(page);
    const budgets = page.getByTestId('dept-card-budget');
    await expect(budgets.first()).toBeVisible();
    expect(await budgets.count()).toBe(await page.getByTestId('dept-card').count());
    for (const text of await budgets.allInnerTexts()) expect(text).toMatch(INR_PATTERN);
    await expect(page.getByTestId('org-budget-total')).toContainText('₹');
    await expectNoMadeUpValues(page, 'departments as HR Admin');
  });

  test('a department head sees their own department budget only', async ({ page }) => {
    await signIn(page, 'deptManager');
    await openDepartments(page);
    await expect(card(page, 'Engineering').getByTestId('dept-card-budget')).toContainText('₹');
    await expect(card(page, 'Finance').getByTestId('dept-card-budget')).toHaveCount(0);
    await expect(page.getByTestId('dept-card-budget')).toHaveCount(1);
    await expect(page.getByTestId('org-budget-total')).toHaveCount(0);
    await expectNoMadeUpValues(page, 'departments as department head');
  });
});
