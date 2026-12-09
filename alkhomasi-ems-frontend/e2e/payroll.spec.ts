import { expect, test } from '@playwright/test';
import { INR_PATTERN, expectNoMadeUpValues, signIn, signOut } from './support';

test.describe('monthly payroll', () => {
  test('running payroll with statutory rules unsigned is blocked with the list of blocks', async ({ page }) => {
    await signIn(page, 'payrollManager', '/payroll');
    // No payslips yet: totals are a dash, not a ₹0 payroll.
    await expect(page.getByText('Total Gross Payroll').locator('..').getByRole('heading')).toHaveText('—');

    await page.getByRole('button', { name: 'Run Payroll Cycle' }).click();
    // A run is confirmed first, naming the cycle.
    // ConfirmDialog has no accessible name (its Dialog title is empty), so it is found by its text.
    const confirmRun = page.getByRole('dialog').filter({ hasText: /Run payroll for / });
    await expect(confirmRun).toBeVisible();
    await confirmRun.getByRole('button', { name: 'Run payroll' }).click();
    await expect(page.getByText('Payroll was not run').first()).toBeVisible();
    const block = page.getByRole('alert').filter({ hasText: 'Payroll is blocked' });
    await expect(block).toBeVisible();
    for (const item of ['Provident Fund (PF)', 'Employee State Insurance (ESI)', 'Professional Tax', 'Income Tax (TDS)']) {
      await expect(block.getByRole('listitem').filter({ hasText: item })).toHaveCount(1);
    }
    await expect(block).toContainText('No payslip was computed and nothing was written.');
    await expectNoMadeUpValues(page, 'payroll');
  });

  test('salary structures show INR, with no blank PF ratio, and the edit modal opens', async ({ page }) => {
    await signIn(page, 'payrollManager', '/payroll');
    await page.getByRole('tab', { name: 'Salary Structures' }).click();
    const main = page.getByRole('main');
    await expect(main.getByText('Annual CTC').first()).toBeVisible();
    await expect(main.getByText(/PF Ratio:\s*%/)).toHaveCount(0);
    const ctc = await main.getByText('Annual CTC').first().locator('..').innerText();
    expect(ctc).toMatch(INR_PATTERN);

    await main.getByRole('button', { name: 'Edit' }).first().click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await expectNoMadeUpValues(page, 'salary structure modal');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('an adjustment is created Pending and approved by a different person', async ({ page }) => {
    const reason = `E2E arrears ${Date.now().toString(36)}`;
    await signIn(page, 'payrollManager', '/payroll');
    await page.getByRole('tab', { name: 'Bonuses & Deductions' }).click();
    await page.getByRole('button', { name: 'Add Bonus / Deduction' }).click();
    const modal = page.getByRole('dialog', { name: 'Add Bonus or Deduction Entry' });
    const employee = modal.getByLabel('Employee');
    await expect(employee.locator('option', { hasText: 'Arjun Mehta' })).toHaveCount(1);
    await employee.selectOption((await employee.locator('option', { hasText: 'Arjun Mehta' }).getAttribute('value'))!);
    await modal.getByLabel('Amount (₹)').fill('1500');
    await modal.getByLabel('Description / Justification').fill(reason);
    await modal.getByRole('button', { name: 'Save Record' }).click();
    await expect(modal).toBeHidden();

    const row = page.locator('tr', { hasText: reason });
    await expect(row).toContainText('Pending');
    await expect(row).toContainText('₹1,500');
    // The creator cannot approve their own entry.
    await expect(row.getByRole('button', { name: /^Approve bonus for Arjun Mehta/ })).toBeDisabled();

    await signOut(page);
    await signIn(page, 'superAdmin', '/payroll');
    await page.getByRole('tab', { name: 'Bonuses & Deductions' }).click();
    const theirRow = page.locator('tr', { hasText: reason });
    await theirRow.getByRole('button', { name: /^Approve bonus for Arjun Mehta/ }).click();
    await expect(theirRow).toContainText('Approved');
  });
});

test.describe('full and final settlement', () => {
  test.describe.configure({ mode: 'serial' });

  test('a Draft for an eligible leaver shows blocked lines; notice is waived with a reason; submit is refused', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/payroll/fnf');
    const leaver = page.getByRole('combobox', { name: 'Employee' });
    const option = leaver.locator('option', { hasText: 'Nathan Reid' });
    await expect(option).toHaveCount(1);
    await leaver.selectOption((await option.getAttribute('value'))!);
    await page.getByRole('button', { name: 'Create F&F' }).click();

    const statement = page.getByRole('dialog', { name: 'Full & Final settlement statement' });
    await expect(statement).toBeVisible();
    await expect(statement).toContainText('Draft');
    const blocked = statement.getByRole('alert').filter({ hasText: /cannot be computed yet/ });
    await expect(blocked).toBeVisible();
    for (const line of ['Gratuity:', 'Notice period shortfall recovery:', 'Provident fund (employee):', 'Income tax (TDS):']) {
      await expect(blocked.getByRole('listitem').filter({ hasText: line }).first()).toBeVisible();
    }
    expect(await statement.innerText()).toMatch(INR_PATTERN);
    await expectNoMadeUpValues(page, 'F&F statement');

    // Escape closes only the top layer (the reason dialog), not the statement under it.
    await statement.getByRole('button', { name: 'Waive notice recovery' }).click();
    const waive = page.getByRole('dialog', { name: 'Waive notice recovery' });
    await expect(waive).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(waive).toBeHidden();
    await expect(statement).toBeVisible();

    await statement.getByRole('button', { name: 'Waive notice recovery' }).click();
    await expect(waive.getByRole('button', { name: 'Waive recovery' })).toBeDisabled();
    await waive.getByLabel('Reason (required)').fill('Relieved early at the company’s request');
    await waive.getByRole('button', { name: 'Waive recovery' }).click();
    await expect(waive).toBeHidden();
    await expect(page.getByText('Notice recovery waived').first()).toBeVisible();
    await expect(statement.getByRole('button', { name: 'Revoke notice waiver' })).toBeVisible();

    await statement.getByRole('button', { name: 'Submit to finance' }).click();
    const submit = page.getByRole('dialog', { name: 'Submit to finance' });
    await submit.getByRole('button', { name: 'Submit' }).click();
    // Refused (FNF_NOT_FINALISABLE), listing every missing or unconfirmed item.
    const refusal = statement.getByText(/This settlement cannot be submitted: \d+ item\(s\) are missing or unconfirmed/);
    await expect(refusal).toBeVisible();
    const missing = refusal.locator('..').getByRole('listitem');
    expect(await missing.count()).toBeGreaterThan(3);
    await expect(missing.filter({ hasText: /^Gratuity:/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(statement).toContainText('Draft');
  });
});
