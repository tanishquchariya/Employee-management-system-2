import { expect, test, type Page } from '@playwright/test';
import { expectNoMadeUpValues, futureWeekday, signIn, signOut } from './support';

const toDisplay = (key: string) => key.split('-').reverse().join('/');

/** YYYY-MM-DD in IST, `days` from today (negative for the past). */
function istDay(days: number): string {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The most recent IST weekday at least `minDaysAgo` in the past. */
function pastWeekday(minDaysAgo: number): string {
  let n = minDaysAgo;
  for (;;) {
    const key = istDay(-n);
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) return key;
    n += 1;
  }
}

async function applyForLeave(page: Page, opts: { type: string; start: string; end?: string; half?: string; reason: string }) {
  await page.getByRole('button', { name: 'Apply for Leave' }).click();
  const dialog = page.getByRole('dialog', { name: 'Apply For Leave' });
  await expect(dialog.getByLabel('Leave Category').locator('option', { hasText: opts.type })).toHaveCount(1);
  const option = dialog.getByLabel('Leave Category').locator('option', { hasText: opts.type });
  await dialog.getByLabel('Leave Category').selectOption((await option.getAttribute('value')) ?? '');
  await dialog.getByLabel('Start Date').fill(opts.start);
  await dialog.getByLabel('End Date').fill(opts.end ?? opts.start);
  if (opts.half) await dialog.getByLabel('Duration Shift').selectOption(opts.half);
  await dialog.getByLabel('Reason for Leave').fill(opts.reason);
  await dialog.getByRole('button', { name: 'Submit Leave Request' }).click();
  return dialog;
}

const rowFor = (page: Page, reasonOrDate: string) => page.locator('table tbody tr', { hasText: reasonOrDate });

test.describe('leave', () => {
  test.describe.configure({ mode: 'serial' });
  const halfDay = futureWeekday(12);
  const cancelDay = futureWeekday(26);

  test('employee applies for a half day; an overlapping request is refused', async ({ page }) => {
    await signIn(page, 'employee', '/leave');
    await expect(page.getByText('Accrued YTD: d')).toHaveCount(0);
    await expect(page.getByText(/Carry-forward limit/).first()).toBeVisible();

    const dialog = await applyForLeave(page, { type: 'Sick Leave', start: halfDay, half: 'First Half', reason: 'E2E half day' });
    await expect(page.getByText(/Leave request submitted \(0\.5 days/).first()).toBeVisible();
    await expect(dialog).toBeHidden();
    const row = rowFor(page, toDisplay(halfDay)).first();
    await expect(row).toContainText('0.5');
    await expect(row).toContainText('Pending');

    const again = await applyForLeave(page, { type: 'Casual Leave', start: halfDay, reason: 'E2E overlap' });
    await expect(page.getByText(/overlap/i).first()).toBeVisible();
    await expect(again).toBeVisible();
    await again.getByRole('button', { name: 'Cancel' }).click();
    await expectNoMadeUpValues(page, 'leave');
  });

  test('a weekend-only range previews zero days instead of a made-up half day', async ({ page }) => {
    await signIn(page, 'employee', '/leave');
    let saturday = futureWeekday(30);
    while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6) {
      saturday = new Date(new Date(`${saturday}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10);
    }
    const sunday = new Date(new Date(`${saturday}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10);
    await page.getByRole('button', { name: 'Apply for Leave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Apply For Leave' });
    await dialog.getByLabel('Start Date').fill(saturday);
    await dialog.getByLabel('End Date').fill(sunday);
    await expect(dialog.getByText(/all weekends or holidays/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  test('posting a comment keeps the request (it used to withdraw it)', async ({ page }) => {
    await signIn(page, 'employee', '/leave');
    const row = rowFor(page, toDisplay(halfDay)).first();
    await row.getByRole('button', { name: /^Details/ }).click();
    const details = page.getByRole('dialog', { name: /Leave Application Details/ });
    await details.getByLabel('Add a comment').fill('E2E: cover arranged with the team');
    await details.getByRole('button', { name: 'Post' }).click();
    await expect(page.getByText('Comment posted').first()).toBeVisible();
    await expect(details.getByText('E2E: cover arranged with the team')).toBeVisible();
    await expect(details.getByText('Pending').first()).toBeVisible();
    await details.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(rowFor(page, toDisplay(halfDay)).first()).toContainText('Pending');
  });

  test('employee withdraws a pending request after confirming', async ({ page }) => {
    await signIn(page, 'employee', '/leave');
    await applyForLeave(page, { type: 'Casual Leave', start: cancelDay, reason: 'E2E to cancel' });
    await expect(page.getByText(/Leave request submitted/).first()).toBeVisible();
    const row = rowFor(page, toDisplay(cancelDay)).first();
    await row.getByRole('button', { name: /^Details/ }).click();
    const details = page.getByRole('dialog', { name: /Leave Application Details/ });
    await details.getByRole('button', { name: 'Cancel Request' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'Withdraw this leave request?' });
    await confirm.getByRole('button', { name: 'Withdraw Request' }).click();
    await expect(details).toBeHidden();
    await expect(rowFor(page, toDisplay(cancelDay)).first()).toContainText('Withdrawn');

    // The status filter now filters.
    await page.getByLabel('Status').selectOption('Cancelled');
    await expect(rowFor(page, toDisplay(cancelDay))).toHaveCount(1);
    await expect(rowFor(page, toDisplay(halfDay))).toHaveCount(0);
    await page.getByLabel('Status').selectOption('Pending');
    await expect(rowFor(page, toDisplay(cancelDay))).toHaveCount(0);
    await expect(rowFor(page, toDisplay(halfDay))).toHaveCount(1);
  });

  test("the department manager approves the employee's half day", async ({ page }) => {
    await signIn(page, 'deptManager', '/leave?tab=approvals');
    await expect(page.getByRole('tab', { name: /Approvals/ })).toHaveAttribute('aria-selected', 'true');
    await signIn(page, 'deptManager', '/leave');
    const row = rowFor(page, toDisplay(halfDay)).filter({ hasText: 'David Kim' }).first();
    await row.getByRole('button', { name: /^Details/ }).click();
    const details = page.getByRole('dialog', { name: /Leave Application Details/ });
    await expect(details.getByText('E2E: cover arranged with the team')).toBeVisible();
    await details.getByRole('button', { name: /^Approve/ }).click();
    await expect(details).toBeHidden();
    await expect(rowFor(page, toDisplay(halfDay)).filter({ hasText: 'David Kim' }).first()).toContainText(/Approved/);

    await signOut(page);
    await signIn(page, 'employee', '/leave');
    await expect(rowFor(page, toDisplay(halfDay)).first()).toContainText(/Approved/);
    await rowFor(page, toDisplay(halfDay)).first().getByRole('button', { name: /^Details/ }).click();
    const mine = page.getByRole('dialog', { name: /Leave Application Details/ });
    // Single-level approval: the HR step reads "Not required", never "Rejected".
    await expect(mine.getByText('Not required')).toBeVisible();
    await expect(mine.getByText('Rejected')).toHaveCount(0);
    await expect(mine.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  });

  test('a role that can only apply (Payroll Manager) still sees its own leave', async ({ page }) => {
    await signIn(page, 'payrollManager', '/leave');
    await expect(page.getByText(/Failed to load|lacks 'leave.view'/)).toHaveCount(0);
    // The header button; an empty list offers a second one in its empty state.
    await expect(page.getByRole('button', { name: 'Apply for Leave' }).first()).toBeVisible();
  });

  test("the dashboard's View All opens the leave list filtered to pending; filters live in the URL", async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await page.getByRole('button', { name: 'View All' }).click();
    await expect(page).toHaveURL(/\/leave\?status=Pending$/);
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('Pending');
    const rows = page.locator('table tbody tr');
    await expect(rows.first()).toContainText('Pending');
    await expect(rows.filter({ hasText: /Rejected|Withdrawn|Approved/ })).toHaveCount(0);

    // A deep link sets every control; changing one rewrites the URL.
    await page.goto('/leave?status=Rejected&search=nobody-matches-this');
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('Rejected');
    await expect(page.getByRole('textbox', { name: 'Search leave requests' })).toHaveValue('nobody-matches-this');
    await page.getByRole('combobox', { name: 'Status' }).selectOption('All');
    await expect(page).toHaveURL(/\/leave\?search=nobody-matches-this$/);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Search leave requests' })).toHaveValue('nobody-matches-this');
  });
});

test.describe('attendance', () => {
  test.describe.configure({ mode: 'serial' });
  const overtimeDay = pastWeekday(20);

  test('clock in, then clock out', async ({ page }) => {
    await signIn(page, 'hrExecutive', '/attendance');
    const clockIn = page.getByRole('button', { name: /^Clock In/ });
    const clockOut = page.getByRole('button', { name: /^Clock Out/ });
    await expect(clockIn.or(clockOut).first()).toBeVisible();
    if (await clockIn.isEnabled()) {
      await clockIn.click();
      await expect(page.getByText(/Clocked in at \d{2}:\d{2} (AM|PM)/).first()).toBeVisible();
    }
    await clockOut.click();
    await expect(page.getByText(/clocked out|Clock-out recorded|Shift complete/i).first()).toBeVisible();
    await expectNoMadeUpValues(page, 'attendance');
  });

  test('an employee clocks in, takes a break and clocks out (the self-service routes)', async ({ page }) => {
    await signIn(page, 'employee', '/attendance');
    await expect(page.getByRole('tab', { name: 'Late Entries' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Monthly Report' })).toHaveCount(0);

    const clockIn = page.getByRole('button', { name: /^Clock In/ });
    await expect(clockIn).toBeEnabled();
    await clockIn.click();
    await expect(page.getByText(/Clocked in at \d{2}:\d{2} (AM|PM)/).first()).toBeVisible();
    await expect(page.getByText(/permission/i)).toHaveCount(0);

    await page.getByRole('button', { name: /Take Break/ }).click();
    await expect(page.getByText(/Break started at/).first()).toBeVisible();
    await page.getByRole('button', { name: /End Break/ }).click();
    await expect(page.getByText(/Break ended after \d+ minute/).first()).toBeVisible();

    await page.getByRole('button', { name: /^Clock Out/ }).click();
    await expect(page.getByText(/Clocked out at/).first()).toBeVisible();
    await expect(page.getByText(/Shift complete/)).toBeVisible();
    await expect(rowFor(page, toDisplay(istDay(0))).first()).toBeVisible();
    await expectNoMadeUpValues(page, 'attendance (employee)');
  });

  test('an employee requests a correction and HR approves it into the record', async ({ page }) => {
    await signIn(page, 'employee', '/attendance');
    const today = rowFor(page, toDisplay(istDay(0))).first();
    await today.getByRole('button', { name: /Request a correction/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Request Attendance Correction' });
    await dialog.getByLabel('Actual check-in').fill('09:10');
    await dialog.getByLabel('Actual check-out').fill('18:20');
    await dialog.getByLabel('Reason').fill('E2E badge reader was offline');
    await dialog.getByRole('button', { name: 'Submit Request' }).click();
    await expect(page.getByText(/Correction for .* sent for approval/).first()).toBeVisible();

    await signOut(page);
    await signIn(page, 'hrAdmin', '/attendance?tab=approvals');
    await page.getByRole('tab', { name: /Attendance Corrections/ }).click();
    const card = page.locator('div', { hasText: 'E2E badge reader was offline' }).filter({ has: page.getByRole('button', { name: /Approve Correction/ }) }).last();
    await card.getByRole('button', { name: /Approve Correction/ }).click();
    const confirm = page.getByRole('dialog', { name: 'Approve request' });
    await expect(confirm.getByText(/recalculated/)).toBeVisible();
    await confirm.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(/the attendance record was updated/).first()).toBeVisible();

    await signOut(page);
    await signIn(page, 'employee', '/attendance');
    await expect(rowFor(page, toDisplay(istDay(0))).first()).toContainText('09:10 AM');
    await expect(rowFor(page, toDisplay(istDay(0))).first()).toContainText('06:20 PM');
    await page.getByRole('tab', { name: 'My Corrections' }).click();
    await expect(page.getByText('E2E badge reader was offline')).toBeVisible();
    await expect(page.getByText(/Approved by Marcus Sterling/).first()).toBeVisible();
  });

  test('an overtime claim is decided by an attendance manager, never by its owner', async ({ page }) => {
    await signIn(page, 'employee', '/attendance?tab=overtime');
    await page.getByRole('button', { name: 'Claim Overtime' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Claim Overtime' });
    await expect(dialog.getByLabel('Overtime hours')).toHaveValue('');
    await dialog.getByLabel('Date worked').fill(overtimeDay);
    await dialog.getByLabel('Overtime hours').fill('1.5');
    await dialog.getByLabel('Work done').fill('E2E release support');
    await dialog.getByRole('button', { name: 'Submit Claim' }).click();
    await expect(page.getByText(/Overtime claim for .* \(1\.5 h\) sent for approval/).first()).toBeVisible();
    const mine = rowFor(page, 'E2E release support').first();
    await expect(mine).toContainText('Awaiting an attendance manager');
    await expect(mine.getByRole('button', { name: /Approve/ })).toHaveCount(0);

    await signOut(page);
    await signIn(page, 'hrAdmin', '/attendance?tab=overtime');
    const row = rowFor(page, 'E2E release support').first();
    await row.getByRole('button', { name: /Approve/ }).click();
    const confirm = page.getByRole('dialog', { name: 'Approve request' });
    await confirm.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(/David Kim's overtime for .* approved/).first()).toBeVisible();
    await expect(rowFor(page, 'E2E release support').first()).toContainText('Approved');
    await expect(rowFor(page, 'E2E release support').first()).toContainText('By Marcus Sterling');
  });

  test('a department manager sees team requests read-only', async ({ page }) => {
    await signIn(page, 'deptManager', '/attendance?tab=approvals');
    await expect(page.getByText(/decided by HR/)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create Shift' })).toHaveCount(0);
  });

  test('HR creates, edits and deletes an overnight shift', async ({ page }) => {
    await signIn(page, 'hrAdmin', '/attendance?tab=shifts');
    await page.getByRole('button', { name: 'Create Shift' }).click();
    const form = page.getByRole('dialog', { name: 'Create Shift' });
    await form.getByLabel('Shift name').fill('E2E Night Desk');
    await form.getByLabel('Shift code').fill('E2E-NGT');
    await form.getByLabel('Start time').fill('22:00');
    await form.getByLabel('End time').fill('06:00');
    await expect(form.getByText('Ends the next day (overnight).')).toBeVisible();
    await form.getByLabel('Grace period (min)').fill('10');
    await form.getByLabel('Scheduled break (min)').fill('30');
    await form.getByRole('button', { name: 'Create Shift' }).click();
    await expect(page.getByText('Shift "E2E Night Desk" created').first()).toBeVisible();

    await page.reload();
    const card = page.locator('div.rounded-xl', { hasText: 'E2E Night Desk' }).filter({ hasText: 'E2E-NGT' }).first();
    await expect(card).toContainText('Overnight');
    await expect(card).toContainText('10:00 PM – 06:00 AM');

    await page.getByRole('button', { name: 'Edit E2E Night Desk' }).click();
    const edit = page.getByRole('dialog', { name: /Edit E2E Night Desk/ });
    await edit.getByLabel('Grace period (min)').fill('20');
    await edit.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText('Shift "E2E Night Desk" updated').first()).toBeVisible();
    await expect(card).toContainText('20 min');

    await page.getByRole('button', { name: 'Delete E2E Night Desk' }).click();
    await page.getByRole('dialog').filter({ hasText: 'Delete shift?' }).getByRole('button', { name: 'Delete Shift' }).click();
    await expect(page.getByText('Shift "E2E Night Desk" deleted').first()).toBeVisible();
    await expect(page.getByText('E2E-NGT')).toHaveCount(0);
  });

  test('the attendance page fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await signIn(page, 'employee', '/attendance?tab=calendar');
    await expect(page.getByText('My attendance')).toBeVisible();
    const overflow = await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
