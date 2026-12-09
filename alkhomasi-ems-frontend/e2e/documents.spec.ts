import { expect, test } from '@playwright/test';
import { PERSONAS, expectNoMadeUpValues, signIn, withDb } from './support';

// A one-page PDF: enough for the client-side type and signature checks.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

test.describe('profile documents', () => {
  test.beforeAll(async () => {
    // A record from before files were stored: a name, no file.
    await withDb(async (db) => {
      const user = await db.collection('users').findOne({ email: PERSONAS.employee.email });
      await db.collection('employees').updateOne(
        { _id: user?.employeeId },
        { $pull: { documents: { id: 'e2e-legacy-offer' } } },
      );
      await db.collection('employees').updateOne(
        { _id: user?.employeeId },
        { $push: { documents: { id: 'e2e-legacy-offer', name: 'Offer letter (2019 scan)', type: 'PDF', uploadDate: '2019-06-01' } } },
      );
    });
  });

  test('a legacy record shows "No file attached"; upload explains storage is not configured', async ({ page }) => {
    await signIn(page, 'employee', '/profile');
    await page.getByRole('button', { name: /Personnel Documents/ }).click();
    const card = page.getByText('Offer letter (2019 scan)').locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    await expect(card).toContainText('No file attached');
    await expectNoMadeUpValues(page, 'profile documents');

    await page.getByRole('button', { name: 'Upload Document' }).click();
    const dialog = page.getByRole('dialog', { name: 'Upload Document' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('File').setInputFiles({ name: 'pan-card.pdf', mimeType: 'application/pdf', buffer: PDF });
    await dialog.getByLabel('Document name').fill('PAN card');
    await dialog.getByLabel('Category').selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText(/Document storage is not configured on this server/).first()).toBeVisible();
    await expect(page.getByText('Upload failed').first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByText('PAN card', { exact: true })).toHaveCount(0);
  });

  test('HR sees the same legacy record on the employee profile', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/employees');
    await page.getByRole('textbox', { name: 'Search employees' }).fill('David Kim');
    await page.getByRole('button', { name: 'View profile of David Kim' }).click();
    const drawer = page.getByRole('dialog', { name: 'Employee Master Profile' });
    await drawer.getByRole('button', { name: 'Documents', exact: true }).click();
    await expect(drawer.getByText('Offer letter (2019 scan)')).toBeVisible();
    await expect(drawer.getByText('No file attached')).toBeVisible();
  });
});
