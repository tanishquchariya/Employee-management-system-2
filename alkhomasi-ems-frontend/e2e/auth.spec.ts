import { expect, test } from '@playwright/test';
import { NEW_PASSWORD, PERSONAS, expectNoMadeUpValues, signIn, signInWithForm, withDb } from './support';

test.describe('sign-in and session', () => {
  test('sign in with the form, reload keeps the session, sign out ends it', async ({ page }) => {
    await signInWithForm(page, PERSONAS.hrExecutive.email, NEW_PASSWORD);
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
    await expectNoMadeUpValues(page, 'dashboard');

    await page.goto('/leave');
    await page.reload();
    await expect(page).toHaveURL(/\/leave$/);
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/login/);

    // The refresh cookie was revoked: a reload does not bring the session back.
    await page.goto('/employees');
    await expect(page).toHaveURL(/\/login/);
  });

  test('the login page has no developer or invented content', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
    await expect(page.getByText('Quick Fill:')).toHaveCount(0);
    await expect(page.getByText(/POST \/login|AES-256/)).toHaveCount(0);
    await expectNoMadeUpValues(page, 'login');
  });

  test('wrong password shows the generic message', async ({ page }) => {
    const generic = page.getByText('The email address or password you entered is incorrect.').first();
    await signInWithForm(page, PERSONAS.employee.email, 'Not-The-Password-1!');
    await expect(generic).toBeVisible();
    // Same answer for an account that does not exist: nothing says which part was wrong.
    await signInWithForm(page, 'nobody.here@company.com', 'Not-The-Password-1!');
    await expect(generic).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('forgot password says mail is not configured instead of claiming an email was sent', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot Password?' }).click();
    await page.getByLabel('Registered Work Email Address').fill(PERSONAS.employee.email);
    await page.getByRole('button', { name: /Send|Reset/ }).first().click();
    await expect(page.getByText(/mail service is not configured/i).first()).toBeVisible();
    await expect(page.getByText('Check Your Inbox')).toHaveCount(0);
  });

  test('an idle session returns to sign-in', async ({ page }) => {
    await signIn(page, 'teamLead');
    // Every request touches the session without awaiting it; let those land first.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    // Age every session of this account past the configured idle timeout.
    await withDb(async (db) => {
      const user = await db.collection('users').findOne({ email: PERSONAS.teamLead.email });
      const longAgo = new Date(Date.now() - 6 * 3600_000);
      await db.collection('sessions').updateMany({ user: user?._id }, { $set: { lastActivityAt: longAgo } });
    });
    // Coming back to the tab: the next request (here a reload) finds the session idle.
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/attendance');
    await expect(page).toHaveURL(/\/login/);
  });

  test('a session revoked elsewhere (sign out of all devices) returns to sign-in', async ({ page, playwright, baseURL }) => {
    await signIn(page, 'deptManager');
    const other = await playwright.request.newContext({ baseURL });
    const login = await other.post('/api/v1/auth/login', { data: { email: PERSONAS.deptManager.email, password: NEW_PASSWORD } });
    const token = (await login.json()).data.accessToken;
    expect((await other.post('/api/v1/auth/logout-all', { headers: { Authorization: `Bearer ${token}` } })).ok()).toBeTruthy();
    await other.dispose();

    await page.reload();
    await expect(page).toHaveURL(/\/login/);
  });
});
