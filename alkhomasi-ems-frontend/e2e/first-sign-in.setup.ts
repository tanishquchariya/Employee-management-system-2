import { expect, test } from '@playwright/test';
import { NEW_PASSWORD, PERSONAS, SEED_PASSWORD, expectNoMadeUpValues, signInWithForm, type PersonaKey } from './support';

/*
 * Every seeded account is issued a password it must replace at first sign-in.
 * This runs that journey for each persona; the other journeys sign in with the
 * new password.
 */
for (const who of Object.keys(PERSONAS) as PersonaKey[]) {
  test(`first sign-in forces a password change: ${PERSONAS[who].role}`, async ({ page }) => {
    await signInWithForm(page, PERSONAS[who].email, SEED_PASSWORD);

    await expect(page).toHaveURL(/\/change-password$/);
    await expect(page.getByText('Password change required')).toBeVisible();
    await expectNoMadeUpValues(page, 'change password');

    // Any other app URL bounces back here until the password is changed.
    await page.goto('/employees');
    await expect(page).toHaveURL(/\/change-password$/);

    await page.locator('#currentPassword').fill(SEED_PASSWORD);
    await page.locator('#newPassword').fill(NEW_PASSWORD);
    await page.locator('#confirmNewPassword').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Update Password' }).click();

    // Continues into the app instead of stopping on the form.
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  });
}
