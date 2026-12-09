import { expect, test, type Page } from '@playwright/test';
import { expectNoMadeUpValues, signIn } from './support';

/* Regressions from the Core HR QA pass. */

const search = (page: Page) => page.getByRole('textbox', { name: 'Search employees' });
const tableRows = (page: Page) => page.locator('table tbody tr');

test.describe('core HR regressions', () => {
  test('My Team shows figures derived from the roster, and is closed to roles without a team', async ({ page }) => {
    await signIn(page, 'deptManager', '/team');
    await expect(page.getByRole('heading', { name: 'Team Roster & Supervision' })).toBeVisible();
    await expect(page.getByText(/^\d+ direct reports?$/)).toBeVisible();
    // The board used to show a fixed 3 / 4, "2 Leave Requests", 87.5% and 25%.
    await expect(page.getByText('87.5%')).toHaveCount(0);
    await expect(page.getByText('2 Leave Requests')).toHaveCount(0);
    await expect(page.getByText(/^\d+ \/ \d+$/).first()).toBeVisible();
    await expectNoMadeUpValues(page, 'team');
  });

  test('My Team is closed to a role with no team permission', async ({ page }) => {
    await signIn(page, 'hrExecutive', '/team');
    await expect(page.getByRole('heading', { name: 'Access Forbidden' })).toBeVisible();
  });

  test('an editor without salary access can still save an older record with blanks', async ({ page }) => {
    await signIn(page, 'hrExecutive', '/employees');
    await search(page).fill('David Kim');
    await expect(tableRows(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Edit David Kim' }).click();
    const drawer = page.getByRole('dialog', { name: /Edit Profile/ });
    await drawer.getByRole('button', { name: /^Payroll/ }).click();
    await expect(drawer.getByText(/visible only with the .View Compensation Data. permission/)).toBeVisible();
    await drawer.getByRole('button', { name: /^Professional/ }).click();
    await drawer.getByLabel('Work Shift').fill('09:30 AM - 06:30 PM IST');
    await drawer.getByRole('button', { name: 'Update Record' }).click();
    await expect(page.getByText('Employee Updated').first()).toBeVisible();
  });

  test('the Department column sorts by name without an error', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/employees');
    await expect(tableRows(page).first()).toBeVisible();
    await page.getByRole('columnheader', { name: /Department/ }).click();
    await expect(page.getByText(/Request validation failed|Failed to load/i)).toHaveCount(0);
    await expect(tableRows(page).first()).toContainText('Engineering');
  });

  test('the attendance tab of a profile shows the stored records', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/employees');
    await search(page).fill('David Kim');
    await expect(tableRows(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'View profile of David Kim' }).click();
    const drawer = page.getByRole('dialog', { name: 'Employee Master Profile' });
    await drawer.getByRole('button', { name: 'Attendance' }).click();
    await expect(drawer.getByText(/^Last 30 days/)).toBeVisible();
    await expect(drawer.getByText('Days present')).toBeVisible();
    await expect(drawer.getByText('Bank Transfer (NEFT)')).toHaveCount(0);
  });

  test('Super Admin creates, deactivates and reactivates a login', async ({ page }) => {
    await signIn(page, 'superAdmin', '/users');
    await page.getByRole('button', { name: 'Create login' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create a login' });
    const employee = dialog.getByLabel('Employee *');
    await expect(employee.locator('option').nth(1)).toBeAttached();
    const label = (await employee.locator('option').nth(1).innerText()).trim();
    const name = label.replace(/\s*\(.*\)$/, '');
    await employee.selectOption({ index: 1 });
    await dialog.getByLabel('Role *').selectOption('Employee');
    await dialog.getByLabel('Temporary password *').fill('weak');
    await expect(dialog.getByText(/Needs .*special character/)).toBeVisible();
    await dialog.getByLabel('Temporary password *').fill('Temp!Pass2026');
    await dialog.getByRole('button', { name: 'Create login' }).click();
    await expect(page.getByText('Login created').first()).toBeVisible();

    await page.getByRole('button', { name: `Deactivate ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByText('Account deactivated').first()).toBeVisible();
    await page.getByRole('button', { name: `Reactivate ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText('Account reactivated').first()).toBeVisible();
  });

  test('trainee registration offers real batches; a trainee converts to an employee', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/trainees/registration');
    await page.getByRole('button', { name: 'Register Trainee' }).click();
    const reg = page.getByRole('dialog', { name: 'Register New Trainee' });
    const batch = reg.getByLabel('Assigned Batch Cohort');
    await expect(batch.locator('option', { hasText: 'Summer 2026 Engineering Cohort' })).toBeAttached();
    await expect(batch.locator('option', { hasText: 'Q3 2026 Full Stack Cohort' })).toHaveCount(0);
    await reg.getByRole('button', { name: 'Cancel' }).click();

    const convert = page.getByRole('button', { name: /^Convert .* to an employee$/ }).first();
    await convert.click();
    const dialog = page.getByRole('dialog', { name: /^Convert .* to an employee$/ });
    await dialog.getByRole('button', { name: 'Create employee record' }).click();
    await expect(dialog.getByText('Enter the annual base salary in rupees.')).toBeVisible();
    await dialog.getByLabel('Designation *').fill('Associate Software Engineer');
    await dialog.getByLabel('Department *').selectOption({ label: 'Engineering' });
    await dialog.getByLabel('Employment type *').selectOption('Full-Time');
    await dialog.getByLabel(/Base salary/).fill('360000');
    await dialog.getByLabel('PAN *').fill('ABCDE1234F');
    await dialog.getByLabel('IFSC *').fill('SBIN0001234');
    await dialog.getByRole('button', { name: 'Create employee record' }).click();
    await expect(page.getByText('Trainee onboarded').first()).toBeVisible();
    await expect(page.getByText('Onboarded as employee').first()).toBeVisible();
  });

  test('certificate generation lists only real templates', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/certificates/generate');
    await expect(page.locator('option', { hasText: 'Employee of the Quarter Recognition' })).toHaveCount(0);
    await expect(page.locator('option', { hasText: 'Internship Offer Letter' })).toHaveCount(0);
  });

  test('settings defers role permissions to the RBAC screen', async ({ page }) => {
    await signIn(page, 'superAdmin', '/settings');
    await page.locator('main').getByRole('button', { name: 'Permissions (RBAC)', exact: true }).click();
    await page.getByRole('link', { name: /Open Administration › Permissions/ }).click();
    await expect(page).toHaveURL(/\/permissions$/);
  });

  test('my profile claims nothing it cannot back, and states the full password rule', async ({ page }) => {
    await signIn(page, 'employee', '/profile');
    await expect(page.getByText('Security Level 3 Cleared')).toHaveCount(0);
    await page.locator('main').getByRole('button', { name: /Professional & Job/ }).click();
    await expect(page.getByText('HR Verified')).toHaveCount(0);
    await expect(page.getByText(/^\d{2}\/\d{2}\/\d{4}$/).first()).toBeVisible();
    await page.locator('main').getByRole('button', { name: /Security & Password/ }).click();
    await expect(page.getByText(/At least 1 special character/)).toBeVisible();
  });
});
