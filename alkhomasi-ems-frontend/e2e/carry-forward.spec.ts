import { expect, test } from '@playwright/test';
import { apiAs, expectNoMadeUpValues, signIn, signOut } from './support';

/* Carry-forward into next year's balance (product decision, October 2026). */

const year = Number(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 4));

async function setCarryFromYear(baseURL: string, value: number | null) {
  const admin = await apiAs('superAdmin', baseURL);
  const settings = (await (await admin.get('/api/v1/settings')).json()).data;
  const res = await admin.put('/api/v1/settings/leaveRules', { data: { ...settings.leaveRules, carryForwardFromYear: value } });
  expect(res.status(), await res.text()).toBe(200);
  await admin.dispose();
}

test.describe('carry-forward', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterAll(async ({ baseURL }) => {
    // Leave the shared database as the other journeys expect it.
    const hr = await apiAs('hrAdmin', baseURL!);
    const david = ((await (await hr.get('/api/v1/employees?limit=100')).json()).data as { id: string; email?: string; firstName: string; lastName: string }[])
      .find((e) => e.firstName === 'David' && e.lastName === 'Kim');
    if (david) {
      const opening = (await (await hr.get(`/api/v1/leave/opening-balances?employeeId=${david.id}`)).json()).data;
      for (const t of opening?.types ?? []) if (t.record) await hr.delete(`/api/v1/leave/opening-balances/${t.record.id}`);
    }
    await hr.dispose();
    await setCarryFromYear(baseURL!, null);
  });

  test('before it is set up, the balance says so instead of showing 0 carried in', async ({ page }) => {
    await signIn(page, 'employee', '/leave?tab=balances');
    const el = page.getByTestId('leave-balance-EL');
    await expect(el).toContainText('Carry-forward: not set up');
    await expect(page.getByTestId('leave-year-label')).toHaveText(`Leave year ${year} (Jan–Dec)`);
  });

  test('HR records an opening balance and the employee sees it carried in', async ({ page, baseURL }) => {
    await setCarryFromYear(baseURL!, year);

    await signIn(page, 'hrAdmin', '/leave?tab=balances');
    const picker = page.getByLabel('Balances for');
    const option = picker.locator('option', { hasText: 'David Kim' });
    await expect(option).toHaveCount(1);
    await picker.selectOption((await option.getAttribute('value')) ?? '');
    const el = page.getByTestId('leave-balance-EL');
    await expect(el).toContainText('carried in: not recorded');

    await page.getByRole('button', { name: 'Record opening carry-forward' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record opening carry-forward' });
    const row = dialog.getByTestId('opening-EL');
    await expect(row).toContainText('Not recorded');
    // Over the 30-day limit: refused inline, nothing sent.
    await row.getByLabel(`Days carried into ${year}`).fill('31');
    await dialog.getByRole('button', { name: 'Save opening balance' }).click();
    await expect(row.getByText(/from 0 to 30/)).toBeVisible();
    await row.getByLabel(`Days carried into ${year}`).fill('6');
    await row.getByLabel('Note (optional)').fill('From the leave register');
    await dialog.getByRole('button', { name: 'Save opening balance' }).click();
    await expect(page.getByText(/Opening carry-forward saved for David Kim/).first()).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(el).toContainText('Quota 18 + carried in 6');
    await expectNoMadeUpValues(page, 'leave balances (HR)');

    await signOut(page);
    await signIn(page, 'employee', '/leave?tab=balances');
    const own = page.getByTestId('leave-balance-EL');
    await expect(own).toContainText('Quota 18 + carried in 6');
    await expect(own).toContainText('Carry-forward limit');
    // An employee cannot record balances: no button, and the API refuses.
    await expect(page.getByRole('button', { name: 'Record opening carry-forward' })).toHaveCount(0);
    const employee = await apiAs('employee', baseURL!);
    const refused = await employee.put('/api/v1/leave/opening-balances', { data: { employeeId: '0'.repeat(24), year, leaveType: 'EL', days: 30 } });
    expect(refused.status()).toBe(403);
    await employee.dispose();
  });
});
