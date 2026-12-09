import { expect, test, type Locator, type Page } from '@playwright/test';
import { signIn } from './support';

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 25) {
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `focus left the dialog after ${i + 1} Tab(s)`).toBe(true);
  }
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
}

test.describe('settings', () => {
  test('a changed leave rule shows up elsewhere without a reload', async ({ page }) => {
    await signIn(page, 'superAdmin', '/settings');
    await page.getByRole('button', { name: 'Leave Rules' }).click();
    const row = page.locator('tr', { hasText: 'Casual Leave' });
    const original = Number((await row.locator('td').nth(2).innerText()).match(/\d+/)?.[0]);
    const changed = original + 1;

    const setQuota = async (value: number) => {
      await row.getByRole('button', { name: 'Edit leave type' }).click();
      const dialog = page.getByRole('dialog', { name: 'Edit Leave Category' });
      await expectFocusTrapped(page, dialog, 12);
      await dialog.getByLabel('Annual Quota').fill(String(value));
      await dialog.getByRole('button', { name: 'Save Changes' }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: 'Save Policy' }).click();
      await expect(page.getByText('Leave Policy Saved').first()).toBeVisible();
    };

    await setQuota(changed);
    try {
      // In-app navigation, no reload: the apply form offers the new quota.
      await page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name: 'Leave Management' }).click();
      await page.getByRole('button', { name: 'Apply for Leave' }).click();
      const apply = page.getByRole('dialog', { name: 'Apply For Leave' });
      await expect(apply.getByLabel('Leave Category').locator('option', { hasText: `Casual Leave (Quota: ${changed} Days)` })).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(apply).toBeHidden();
    } finally {
      await page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name: 'System Settings' }).click();
      await page.getByRole('button', { name: 'Leave Rules' }).click();
      await setQuota(original);
    }
  });
});

test.describe('accessibility smoke', () => {
  test('typing in an Attendance dialog survives the ticking clock, with focus kept inside', async ({ page }) => {
    await signIn(page, 'employee', '/attendance');
    await page.getByRole('tab', { name: 'Overtime' }).click();
    await page.getByRole('button', { name: 'Claim Overtime' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Claim Overtime' });
    const reason = dialog.getByLabel('Work done');
    await reason.click();
    const text = 'Release night support for the payroll cutover';
    // Slower than the one-second clock, so several ticks land mid-typing.
    await reason.pressSequentially(text, { delay: 90 });
    await expect(reason).toHaveValue(text);
    await expect(reason).toBeFocused();
    await expectFocusTrapped(page, dialog);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Escape closed the dialog, not the page's state: still on the overtime tab.
    await expect(page.getByRole('button', { name: 'Claim Overtime' }).first()).toBeVisible();
  });

  test('Escape closes only the top layer', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/employees');
    await page.getByRole('textbox', { name: 'Search employees' }).fill('Priya Nair');
    await page.getByRole('button', { name: 'View profile of Priya Nair' }).click();
    const drawer = page.getByRole('dialog', { name: 'Employee Master Profile' });
    await drawer.getByRole('button', { name: 'Edit Profile' }).click();
    const edit = page.getByRole('dialog', { name: /Edit Profile/ });
    await expect(edit).toBeVisible();
    await expectFocusTrapped(page, edit, 15);
    await page.keyboard.press('Escape');
    await expect(edit).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Employee Management' })).toBeVisible();
  });

  test('mobile: the navigation opens, stays open, and navigates', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, 'employee');
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    const nav = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(nav).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(nav).toBeVisible();
    await nav.getByRole('link', { name: 'Leave Management' }).click();
    await expect(page).toHaveURL(/\/leave$/);
    await expect(page.getByRole('button', { name: 'Apply for Leave' })).toBeVisible();
  });
});
