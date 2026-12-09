import { expect, test } from '@playwright/test';
import { apiAs, expectNoMadeUpValues, signIn } from './support';

/* Product-owner decisions (October 2026): see backend STATUS.md "Decided". */

/** YYYY-MM-DD in IST, `days` from today (negative for the past). */
function istDay(days: number): string {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test.describe('Department Manager appraisals: own department only', () => {
  test('the pages open for their department and say so', async ({ page, baseURL }) => {
    await signIn(page, 'deptManager', '/performance');
    await expect(page.getByText('for your own department only')).toBeVisible();
    await expectNoMadeUpValues(page, 'performance as Department Manager');

    await page.goto('/appraisals/reviews');
    await expect(page.getByRole('heading', { name: 'Access Forbidden' })).toHaveCount(0);
    await expect(page.getByText('for your own department only')).toBeVisible();
    await page.goto('/appraisals/reports');
    await expect(page.getByRole('heading', { name: 'Access Forbidden' })).toHaveCount(0);

    const dm = await apiAs('deptManager', baseURL!);
    const reviews = await dm.get('/api/v1/performance/reviews?limit=200');
    expect(reviews.ok()).toBeTruthy();
    const rows = (await reviews.json()).data as { departmentName: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.departmentName))).toEqual(new Set(['Engineering']));

    const hr = await apiAs('hrAdmin', baseURL!);
    const departments = (await (await hr.get('/api/v1/departments?limit=100')).json()).data as { id: string; name: string }[];
    const other = departments.find((d) => d.name !== 'Engineering');
    const refused = await dm.get(`/api/v1/performance/reviews?departmentId=${other!.id}`);
    expect(refused.status()).toBe(403);
    const promotions = await dm.get('/api/v1/performance/promotions');
    expect(promotions.ok()).toBeTruthy();
    for (const p of (await promotions.json()).data as { departmentName: string }[]) expect(p.departmentName).toBe('Engineering');
  });
});

test.describe('leave across the year end, and back-dated leave', () => {
  test('the apply dialog shows the per-year split and flags a back-dated start', async ({ page }) => {
    const year = Number(istDay(0).slice(0, 4));
    await signIn(page, 'employee', '/leave');
    await page.getByRole('button', { name: 'Apply for Leave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Apply For Leave' });
    const option = dialog.getByLabel('Leave Category').locator('option', { hasText: 'Earned' });
    await dialog.getByLabel('Leave Category').selectOption((await option.getAttribute('value')) ?? '');
    await dialog.getByLabel('Start Date').fill(`${year}-12-28`);
    await dialog.getByLabel('End Date').fill(`${year + 1}-01-06`);
    const split = dialog.getByTestId('leave-year-split');
    await expect(split).toContainText('Spans two leave years');
    await expect(split).toContainText(`in ${year}`);
    await expect(split).toContainText(`in ${year + 1}`);
    await expect(dialog.getByTestId('leave-back-dated-note')).toHaveCount(0);

    await dialog.getByLabel('Start Date').fill(istDay(-3));
    await dialog.getByLabel('End Date').fill(istDay(-3));
    await expect(dialog.getByTestId('leave-back-dated-note')).toContainText(/back-dated/);
    await expect(dialog.getByTestId('leave-back-dated-note')).toContainText("7 days' notice");
    await expect(dialog.getByTestId('leave-year-split')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  test('the approver sees the back-dated flag and the rule; the split shows on the request', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/leave');
    const backRow = page.locator('table tbody tr', { hasText: 'Elena Petrova' }).filter({ has: page.getByTestId('leave-back-dated') }).first();
    await expect(backRow).toBeVisible();
    await backRow.getByRole('button', { name: /^Details/ }).click();
    const details = page.getByRole('dialog', { name: /Leave Application Details/ });
    await expect(details.getByText('Back-dated request')).toBeVisible();
    await expect(details.getByText(/7 days' notice, which this request did not give/)).toBeVisible();
    await details.getByRole('button', { name: 'Close dialog' }).click();
    await expect(details).toBeHidden();

    const spanRow = page.locator('table tbody tr', { hasText: 'Amara Diallo' }).filter({ hasText: '/12/' }).first();
    await spanRow.getByRole('button', { name: /^Details/ }).click();
    const spanDetails = page.getByRole('dialog', { name: /Leave Application Details/ });
    await expect(spanDetails.getByText(/Spans two leave years/)).toBeVisible();
    await expectNoMadeUpValues(page, 'leave as HR Admin');
  });
});

test.describe('worked hours and overtime rate', () => {
  test('a shift records its paid break allowance; blank means none paid', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/attendance?tab=shifts');
    await expect(page.getByTestId('shift-paid-break').first()).toBeVisible();
    await page.getByRole('button', { name: 'Create Shift' }).click();
    const form = page.getByRole('dialog', { name: 'Create Shift' });
    await form.getByLabel('Shift name').fill('E2E Paid Break');
    await form.getByLabel('Shift code').fill('E2E-PB');
    await form.getByLabel('Start time').fill('09:00');
    await form.getByLabel('End time').fill('18:00');
    await form.getByLabel('Grace period (min)').fill('10');
    await form.getByLabel('Scheduled break (min)').fill('60');
    await expect(form.getByText(/no break is paid/)).toBeVisible();
    await form.getByLabel('Paid break allowance (min)').fill('-4');
    await form.getByRole('button', { name: 'Create Shift' }).click();
    await expect(form.getByText(/or leave blank for no paid break/)).toBeVisible();
    await form.getByLabel('Paid break allowance (min)').fill('20');
    await form.getByRole('button', { name: 'Create Shift' }).click();
    await expect(page.getByText('Shift "E2E Paid Break" created').first()).toBeVisible();
    const card = page.locator('div.rounded-xl', { hasText: 'E2E Paid Break' }).filter({ hasText: 'E2E-PB' }).first();
    await expect(card.getByTestId('shift-paid-break')).toHaveText('20 min');

    await page.getByRole('button', { name: 'Delete E2E Paid Break' }).click();
    await page.getByRole('dialog').filter({ hasText: 'Delete shift?' }).getByRole('button', { name: 'Delete Shift' }).click();
    await expect(page.getByText('Shift "E2E Paid Break" deleted').first()).toBeVisible();
  });

  test('attendance settings carry no second overtime multiplier', async ({ page }) => {
    await signIn(page, 'superAdmin', '/settings');
    await page.getByRole('button', { name: 'Attendance Rules' }).click();
    await expect(page.getByTestId('attendance-overtime-rate-note')).toContainText('Payroll Rules');
    await expect(page.getByLabel(/Overtime Pay Rate Multiplier/)).toHaveCount(0);
  });
});
