import { expect, test } from '@playwright/test';
import { apiAs, expectNoMadeUpValues, signIn } from './support';

test.describe('performance and appraisals', () => {
  test.describe.configure({ mode: 'serial' });
  const cycleName = `E2E Cycle ${Date.now().toString(36)}`;

  test('a reviewer files a review that awaits the employee', async ({ page, baseURL }) => {
    const hr = await apiAs('hrAdmin', baseURL!);
    const cycle = await hr.post('/api/v1/performance/cycles', {
      data: { name: cycleName, type: 'Quarterly OKR', startDate: '2026-10-01', endDate: '2026-12-31', status: 'Active' },
    });
    expect(cycle.ok()).toBeTruthy();

    await signIn(page, 'hrAdmin', '/performance');
    await page.getByRole('button', { name: 'Conduct appraisal' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Employee').selectOption({ label: 'David Kim (Software Engineer)' });
    await dialog.getByLabel('Appraisal cycle').selectOption(cycleName);
    await dialog.getByLabel('Stage').selectOption('Self Review Pending');
    await dialog.getByLabel('Key strength (optional)').fill('Clear written design notes');
    await dialog.getByRole('button', { name: 'Create review' }).click();
    await expect(page.getByText('Review created')).toBeVisible();
    await expectNoMadeUpValues(page, 'performance as HR Admin');
  });

  test('the employee self-reviews their own appraisal and sees only their own', async ({ page }) => {
    await signIn(page, 'employee', '/performance');
    const card = page.getByTestId('performance-review-card').filter({ hasText: cycleName });
    await expect(card).toContainText('Not rated');
    await expect(card).toContainText('Reviewed by Marcus Sterling', { ignoreCase: true });
    // No KPI scorecard is invented for a review that has none.
    await expect(card.getByText('Weighted KPI scorecard')).toHaveCount(0);
    await card.getByRole('button', { name: 'Write self-review' }).click();
    const self = page.getByRole('dialog');
    await self.getByLabel('Key accomplishments').fill('Shipped the invoice PDF renderer and its tests.');
    await self.getByLabel('Self rating (1.0 – 5.0)').fill('4');
    await self.getByRole('button', { name: 'Submit self-review' }).click();
    await expect(page.getByText('Self-review submitted')).toBeVisible();
    await expect(card).toContainText('Pending Review');
    await expect(card.getByRole('button', { name: /self-review/i })).toHaveCount(0);
    // An employee cannot conduct appraisals or see colleagues' reviews.
    await expect(page.getByRole('button', { name: 'Conduct appraisal' })).toHaveCount(0);
    for (const text of await page.getByTestId('performance-review-card').allInnerTexts()) expect(text).toContain('David Kim');
    await expectNoMadeUpValues(page, 'performance as Employee');
  });

  test('an employee adds a goal for themselves and moves its progress', async ({ page }) => {
    await signIn(page, 'employee', '/performance?tab=goals');
    await page.getByRole('button', { name: 'Add my goal' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Goal owner')).toHaveCount(0);
    const title = `Cut API p95 ${Date.now().toString(36)}`;
    await dialog.getByLabel('Goal title').fill(title);
    await dialog.getByLabel('Target date').fill('2026-12-31');
    await dialog.getByRole('button', { name: 'Save goal' }).click();
    await expect(page.getByText('Goal created')).toBeVisible();
    const card = page.getByTestId('performance-goal-card').filter({ hasText: title });
    await expect(card).toContainText('Owner: David Kim');
    await card.getByRole('button', { name: `Increase progress of ${title} by 10%` }).click();
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
  });

  test('appraisal cycles show their real review counts', async ({ page }) => {
    await signIn(page, 'superAdmin', '/appraisals/cycles');
    const seeded = page.getByTestId('appraisal-cycle-card').filter({ hasText: 'Mid-Year Review' }).first();
    await expect(seeded).toContainText(/\d+ of \d+ \(\d+%\)/);
    await expect(page.getByRole('button', { name: 'Launch new cycle' })).toBeVisible();
    await expectNoMadeUpValues(page, 'appraisal cycles');
  });

  test('a department manager sees cycles but cannot launch one', async ({ page }) => {
    await signIn(page, 'deptManager', '/appraisals/cycles');
    await expect(page.getByTestId('appraisal-cycle-card').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Launch new cycle' })).toHaveCount(0);
  });
});
