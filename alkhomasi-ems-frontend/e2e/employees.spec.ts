import { expect, test, type Page } from '@playwright/test';
import { expectNoMadeUpValues, futureWeekday, signIn, signOut } from './support';

const search = (page: Page) => page.getByRole('textbox', { name: 'Search employees' });
const tableRows = (page: Page) => page.locator('table tbody tr');
const shownCount = async (page: Page) =>
  Number((await page.getByText(/^Showing \d+ of \d+ employees$/).innerText()).match(/of (\d+)/)?.[1]);

/** Waits until the rows on screen are the answer to the current filters, not the previous list. */
async function settled(page: Page) {
  await expect(page.getByTestId('employee-results')).toHaveAttribute('aria-busy', 'false');
}

async function openDirectory(page: Page) {
  await page.goto('/employees');
  await expect(page.getByRole('heading', { name: 'Employee Management' })).toBeVisible();
  await expect(tableRows(page).first()).toBeVisible();
}

test.describe('employee directory', () => {
  test('debounced search keeps focus while typing and finds the person', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    const box = search(page);
    await box.click();
    // Slow enough that results arrive between keystrokes.
    await box.pressSequentially('David Ki', { delay: 400 });
    await expect(box).toBeFocused();
    await box.pressSequentially('m', { delay: 50 });
    await expect(box).toHaveValue('David Kim');
    await expect(box).toBeFocused();
    await expect(tableRows(page)).toHaveCount(1);
    await expect(tableRows(page).first()).toContainText('David Kim');
  });

  test('status, allocation and probation filters narrow the list', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    const all = await shownCount(page);
    // The header and the pager report the same server total (the pager said pages x 10).
    await expect(page.getByText(/^Showing \d+ to \d+ of \d+ entries$/)).toHaveText(new RegExp(` of ${all} entries$`));

    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('Notice Period');
    await expect.poll(() => shownCount(page)).toBeLessThan(all);
    for (const row of await tableRows(page).all()) await expect(row).toContainText('Notice Period');
    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('All');

    await page.getByRole('combobox', { name: 'Allocation' }).selectOption('Bench');
    await expect.poll(() => shownCount(page)).toBeLessThan(all);
    for (const row of await tableRows(page).all()) await expect(row).toContainText('Bench');
    await page.getByRole('combobox', { name: 'Allocation' }).selectOption('All');

    await page.getByLabel('On probation only').check();
    await expect.poll(() => shownCount(page)).toBeLessThan(all);
    for (const row of await tableRows(page).all()) await expect(row).toContainText(/Probation/i);
    await expectNoMadeUpValues(page, 'employee list');
  });

  test('HR sees the full record; an employee sees colleagues as a directory entry', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    await search(page).fill('Sophia Chen');
    await expect(tableRows(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'View profile of Sophia Chen' }).click();
    const hrDrawer = page.getByRole('dialog', { name: 'Employee Master Profile' });
    await expect(hrDrawer).toBeVisible();
    for (const tab of ['Emergency', 'Documents', 'Payroll', 'Attendance']) {
      await expect(hrDrawer.getByRole('button', { name: tab, exact: true })).toBeVisible();
    }
    await hrDrawer.getByRole('button', { name: 'Payroll', exact: true }).click();
    await expect(hrDrawer.getByText(/₹/).first()).toBeVisible();
    await expectNoMadeUpValues(page, 'HR profile drawer');
    await page.keyboard.press('Escape');
    await expect(hrDrawer).toBeHidden();

    await signOut(page);
    await signIn(page, 'employee');
    await openDirectory(page);
    await search(page).fill('Sophia Chen');
    await expect(tableRows(page)).toHaveCount(1);
    await expect(tableRows(page).first()).not.toContainText('₹');
    await page.getByRole('button', { name: 'View profile of Sophia Chen' }).click();
    const drawer = page.getByRole('dialog', { name: 'Employee Master Profile' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Personal', exact: true })).toBeVisible();
    for (const tab of ['Emergency', 'Documents', 'Payroll', 'Attendance', 'Timeline']) {
      await expect(drawer.getByRole('button', { name: tab, exact: true })).toHaveCount(0);
    }
    await expect(drawer.getByText('₹')).toHaveCount(0);
    await expectNoMadeUpValues(page, 'directory profile drawer');
  });
});

test.describe('employee records', () => {
  test.describe.configure({ mode: 'serial' });
  const stamp = Date.now().toString(36);
  const email = `e2e.${stamp}@company.com`;

  test('create shows validation errors, then succeeds; edit saves', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    await page.getByRole('button', { name: 'Add Employee' }).click();
    const drawer = page.getByRole('dialog', { name: 'Onboard New Employee' });
    await drawer.getByRole('button', { name: 'Create Employee' }).click();
    await expect(page.getByText('This record cannot be saved yet').first()).toBeVisible();
    await expect(drawer.getByText('First name must be at least 2 characters')).toBeVisible();
    // Problems on the other tabs are flagged on those tabs, not hidden behind them.
    await expect(drawer.getByRole('button', { name: /^Professional \(\d+ errors?\)$/ })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Payroll \(\d+ errors?\)$/ })).toBeVisible();

    await drawer.getByLabel('First Name').fill('Asha');
    await drawer.getByLabel('Last Name').fill(`Verma${stamp}`);
    await drawer.getByLabel('Email Address').fill(email);
    await drawer.getByLabel('Phone Number').fill('9876543210');
    await drawer.getByLabel('Date of Birth').fill('1994-03-12');
    await drawer.getByLabel('Gender').selectOption('Female');
    await drawer.getByLabel('Residential Address').fill('12 MG Road, Indore, Madhya Pradesh');

    await drawer.getByRole('button', { name: /^Professional/ }).click();
    await drawer.getByLabel('Department').selectOption({ label: 'Engineering' });
    await drawer.getByLabel('Designation / Role Title').fill('QA Engineer');
    await drawer.getByLabel('Employment Type').selectOption('Full-Time');
    await drawer.getByLabel('Join Date').fill('2026-09-01');
    await drawer.getByLabel('Work Location').fill('Indore, Madhya Pradesh');

    await drawer.getByRole('button', { name: /^Emergency/ }).click();
    await drawer.getByLabel('Contact Name').fill('Ravi Verma');
    await drawer.getByLabel('Relationship').selectOption('Parent');
    await drawer.getByLabel('Primary Phone').fill('9123456780');

    await drawer.getByRole('button', { name: /^Payroll/ }).click();
    await drawer.getByLabel(/Base Salary/).fill('600000');
    await drawer.getByLabel('IFSC Code').fill('SBIN0001234');
    await drawer.getByLabel('PAN *').fill('ABCDE1234F');
    await drawer.getByLabel('Aadhaar *').fill('234123412346');

    await drawer.getByRole('button', { name: 'Create Employee' }).click();
    await expect(page.getByText('Employee Created').first()).toBeVisible();
    await expect(drawer).toBeHidden();

    await search(page).fill(`Verma${stamp}`);
    await expect(tableRows(page)).toHaveCount(1);
    await page.getByRole('button', { name: new RegExp(`^Edit Asha Verma${stamp}$`) }).click();
    const edit = page.getByRole('dialog', { name: /Edit Profile/ });
    await edit.getByRole('button', { name: 'Professional' }).click();
    await edit.getByLabel('Designation / Role Title').fill('Senior QA Engineer');
    await edit.getByRole('button', { name: 'Update Record' }).click();
    await expect(page.getByText('Employee Updated').first()).toBeVisible();
    await expect(tableRows(page).first()).toContainText('Senior QA Engineer');
  });

  test('Notice Period needs its dates; Separated needs a reason and exit date', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    await search(page).fill(`Verma${stamp}`);
    await expect(tableRows(page)).toHaveCount(1);

    await page.getByRole('button', { name: new RegExp(`^Edit Asha Verma${stamp}$`) }).click();
    const edit = page.getByRole('dialog', { name: /Edit Profile/ });
    await edit.getByRole('button', { name: 'Professional' }).click();
    await edit.getByLabel('Employment Status').selectOption('Notice Period');
    await edit.getByRole('button', { name: 'Update Record' }).click();
    await expect(page.getByText('This record cannot be saved yet').first()).toBeVisible();
    await expect(edit.getByLabel(/Resignation Date/)).toHaveAttribute('aria-invalid', 'true');

    await edit.getByLabel(/Resignation Date/).fill('2026-10-01');
    await edit.getByLabel(/Expected Last Working Day/).fill(futureWeekday(30));
    await edit.getByRole('button', { name: 'Update Record' }).click();
    await expect(page.getByText('Employee Updated').first()).toBeVisible();
    await expect(tableRows(page).first()).toContainText('Notice Period');

    // HR Admin separates through the record (the row's Separate action needs employees.delete).
    await page.getByRole('button', { name: new RegExp(`^Edit Asha Verma${stamp}$`) }).click();
    await edit.getByRole('button', { name: /^Professional/ }).click();
    await edit.getByLabel('Employment Status').selectOption('Separated');
    await edit.getByRole('button', { name: 'Update Record' }).click();
    await expect(edit.getByLabel('Separation Reason *')).toHaveAttribute('aria-invalid', 'true');
    await edit.getByLabel('Separation Reason *').selectOption('Resigned');
    await edit.getByLabel(/^Last Working Day/).fill(futureWeekday(3));
    await edit.getByRole('button', { name: 'Update Record' }).click();
    await expect(page.getByText('Employee Updated').first()).toBeVisible();
    await expect(tableRows(page).first()).toContainText('Separated');
  });

  test('Super Admin separates from the list: reason and last working day are required', async ({ page }) => {
    await signIn(page, 'superAdmin');
    await openDirectory(page);
    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('Active');
    await page.getByRole('combobox', { name: 'Department' }).selectOption({ label: 'Sales' });
    /*
     * Was flaky by order: the first row was read while the previous (all
     * departments) list was still on screen, and it matched `toContainText('Sales')`
     * through an Operations employee's "Sales Representative" designation. That
     * person was separated, so Separated + Sales showed no one.
     */
    await settled(page);
    const row = tableRows(page).first();
    await expect(row.getByRole('cell').filter({ hasText: /^Sales$/ })).toHaveCount(1);
    await expect(row).toContainText('Active');
    const name = (await row.getByRole('button').first().innerText()).trim();
    await row.getByRole('button', { name: `Separate ${name}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Separate Employee?' });
    await dialog.getByRole('button', { name: 'Confirm Separation' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Separation reason *')).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByLabel('Last working day *')).toHaveAttribute('aria-invalid', 'true');

    await dialog.getByLabel('Separation reason *').selectOption('Retired');
    await dialog.getByLabel('Last working day *').fill(futureWeekday(5));
    await dialog.getByRole('button', { name: 'Confirm Separation' }).click();
    await expect(page.getByText('Employee Separated').first()).toBeVisible();
    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('Separated');
    await settled(page);
    await expect(page.locator('table tbody')).toContainText(name);
  });

  test('bulk status change asks for what the status needs', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await openDirectory(page);
    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('Active');
    // Marketing holds none of the persona accounts the other journeys use.
    await page.getByRole('combobox', { name: 'Department' }).selectOption({ label: 'Marketing' });
    await settled(page);
    await expect(tableRows(page).nth(1)).toContainText('Marketing');
    const names: string[] = [];
    for (const n of [1, 2]) {
      await page.locator('table').getByRole('checkbox', { name: `Select row ${n}`, exact: true }).check();
      names.push((await tableRows(page).nth(n - 1).getByRole('button').first().innerText()).trim());
    }
    await page.getByRole('button', { name: 'Change status' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change status' });
    await expect(dialog.getByText('2 employee(s) selected')).toBeVisible();
    await dialog.getByLabel('New status *').selectOption('Notice Period');
    await dialog.getByRole('button', { name: 'Move 2 to Notice Period' }).click();
    // Notice Period needs both dates; nothing is moved until they are given.
    await expect(dialog.getByLabel('Resignation date *')).toHaveAttribute('aria-invalid', 'true');
    await dialog.getByLabel('Resignation date *').fill('2026-10-01');
    await dialog.getByLabel('Expected last working day *').fill(futureWeekday(45));
    await dialog.getByRole('button', { name: 'Move 2 to Notice Period' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Status updated').first()).toBeVisible();
    await page.getByRole('combobox', { name: 'Employment status' }).selectOption('Notice Period');
    await settled(page);
    for (const name of names) await expect(page.locator('table tbody')).toContainText(name);
  });
});
