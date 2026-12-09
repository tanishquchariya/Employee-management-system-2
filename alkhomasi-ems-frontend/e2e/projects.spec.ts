import { expect, test, type Page } from '@playwright/test';
import { apiAs, expectNoMadeUpValues, signIn, signOut } from './support';

/*
 * Projects journey: finance adds a client, the project manager creates and
 * activates a project and staffs it (allocation follows), the employee records
 * and submits hours, the manager approves, and approved hours are locked.
 * The journeys share one database, so they run in order.
 */
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const CLIENT = `Malwa Textiles ${RUN}`;
const PROJECT = `Malwa ERP Upgrade ${RUN}`;

/** A Madhya Pradesh GSTIN with its real check character. */
function gstin(pan: string): string {
  const charset = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const first14 = `23${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = charset.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return `${first14}${charset[(36 - (sum % 36)) % 36]}`;
}

/** Today in IST, as the server means it. */
function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}
function shift(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function mondayOf(key: string): string {
  const back = (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
  return shift(key, -back);
}
const ddmm = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

async function choose(page: Page, label: string, text: string) {
  const dialog = page.getByRole('dialog');
  const select = dialog.getByLabel(label, { exact: true });
  const option = select.locator('option', { hasText: text });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute('value'))!);
}

test('finance adds a domestic client; a project manager can read clients but not add them', async ({ page }) => {
  await signIn(page, 'payrollManager', '/projects/clients');
  await expect(page.getByRole('heading', { name: 'Clients' })).toBeVisible();
  await expectNoMadeUpValues(page, 'clients');
  await page.getByRole('button', { name: 'New Client' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Client name').fill(CLIENT);
  await drawer.getByLabel('Legal name').fill(`${CLIENT} Private Limited`);
  await drawer.getByLabel('Client type').selectOption('Domestic');
  await drawer.getByLabel('Address line 1').fill('12 Palasia Square');
  await drawer.getByLabel('City').fill('Indore');
  await drawer.getByLabel('State', { exact: true }).selectOption('Madhya Pradesh');
  await drawer.getByLabel('PIN code').fill('452001');
  // A GSTIN from another state is caught while typing.
  await drawer.getByLabel(/GSTIN/).fill('27AAKCM1234K1Z5');
  await expect(drawer.getByText('A Madhya Pradesh GSTIN starts with 23.')).toBeVisible();
  await drawer.getByLabel(/GSTIN/).fill(gstin('AAKCM1234K'));
  await drawer.getByLabel('Contact name').fill('Neha Joshi');
  await drawer.getByLabel('Contact email').fill('neha.joshi@malwatextiles.in');
  // Payment terms are required, with no default.
  await expect(drawer.getByRole('button', { name: 'Create client' })).toBeDisabled();
  await drawer.getByLabel('Payment terms (days)').fill('30');
  // So is the payment-reminder choice.
  await expect(drawer.getByRole('button', { name: 'Create client' })).toBeDisabled();
  await drawer.getByLabel('Payment reminders').selectOption('on');
  await drawer.getByRole('button', { name: 'Create client' }).click();
  await expect(drawer).toBeHidden();
  const row = page.locator('tr', { hasText: CLIENT });
  await expect(row).toContainText('GST Registered');
  await expect(row).toContainText('30 days');
  await expect(row).toContainText('(23)');
  await expectNoMadeUpValues(page, 'clients after create');
  await signOut(page);

  await signIn(page, 'projectManager', '/projects/clients');
  await expect(page.locator('tr', { hasText: CLIENT })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New Client' })).toHaveCount(0);
});

test('the project manager creates, activates and staffs a project; allocation follows; over 100% is refused', async ({ page, baseURL }) => {
  await signIn(page, 'projectManager', '/projects');
  await expect(page.getByRole('heading', { name: 'Projects & Client Delivery' })).toBeVisible();
  await expectNoMadeUpValues(page, 'projects');
  await page.getByRole('button', { name: 'New Project' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Project name').fill(PROJECT);
  await choose(page, 'Client', CLIENT);
  await drawer.getByLabel('Billing model').selectOption('TimeAndMaterials');
  await drawer.getByLabel('Start date').fill(shift(istToday(), -14));
  await drawer.getByLabel('SAC code (for invoices)').fill('998314');
  await expect(drawer.getByLabel('Project manager')).toBeDisabled();
  await drawer.getByRole('button', { name: 'Create project' }).click();

  await expect(page).toHaveURL(/\/projects\/[0-9a-f]{24}$/);
  await expect(page.getByRole('heading', { name: PROJECT })).toBeVisible();
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible();
  await expectNoMadeUpValues(page, 'project draft');
  await page.getByRole('button', { name: 'Activate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Active', { exact: true }).first()).toBeVisible();

  await page.getByRole('tab', { name: /Team/ }).click();
  // David Kim is already at 100% across two projects.
  await page.getByRole('button', { name: 'Assign employee' }).click();
  let dialog = page.getByRole('dialog');
  await choose(page, 'Employee', 'David Kim');
  await dialog.getByLabel('Role on the project').fill('Developer');
  await dialog.getByLabel('Allocation (%)').fill('50');
  await dialog.getByLabel('Start date').fill(shift(istToday(), -7));
  await dialog.getByLabel('Billable').selectOption('yes');
  await dialog.getByLabel(/Hourly rate/).fill('1600');
  await dialog.getByRole('button', { name: 'Assign' }).click();
  await expect(dialog.getByRole('alert')).toContainText('over 100%');
  await expect(dialog.getByRole('alert')).toContainText('PRJ-0001');
  // Dates in the refusal read DD/MM/YYYY, and the failure is toasted once, not twice.
  await expect(dialog.getByRole('alert')).toContainText(/between \d{2}\/\d{2}\/\d{4} and /);
  await expect(dialog.getByRole('alert')).not.toContainText(/\d{4}-\d{2}-\d{2}/);
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('alert').filter({ hasText: 'over 100%' })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Back' }).click();

  // Sofia Rossi is on the bench today; assigning her makes her Allocated.
  const hr = await apiAs('hrAdmin', baseURL!);
  const before = await (await hr.get('/api/v1/employees?search=Sofia%20Rossi')).json();
  expect(before.data[0].allocationStatus).toBe('Bench');
  await page.getByRole('button', { name: 'Assign employee' }).click();
  dialog = page.getByRole('dialog');
  await choose(page, 'Employee', 'Sofia Rossi');
  await dialog.getByLabel('Role on the project').fill('Frontend developer');
  await dialog.getByLabel('Allocation (%)').fill('50');
  await dialog.getByLabel('Start date').fill(shift(istToday(), -7));
  await dialog.getByLabel('Billable').selectOption('yes');
  await dialog.getByLabel(/Hourly rate/).fill('1600');
  await dialog.getByRole('button', { name: 'Assign' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('assignment-row').filter({ hasText: 'Sofia Rossi' });
  await expect(row).toContainText('50%');
  await expect(row).toContainText('₹1,600');
  const after = await (await hr.get('/api/v1/employees?search=Sofia%20Rossi')).json();
  expect(after.data[0].allocationStatus).toBe('Allocated');
  await hr.dispose();
  await expectNoMadeUpValues(page, 'project team');

  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText(/Assigned Sofia Rossi/)).toBeVisible();
});

test('the employee records and submits hours; the manager approves; approved hours are locked', async ({ page, baseURL }) => {
  const today = istToday();
  const week = mondayOf(today);
  await signIn(page, 'employee', '/projects/timesheets');
  await expect(page.getByRole('heading', { name: 'My Timesheet' })).toBeVisible();
  await expectNoMadeUpValues(page, 'timesheet');
  const cell = page.getByLabel(new RegExp(`^PRJ-0001 \\w{3} ${ddmm(today)}$`));
  await expect(cell).toBeEnabled();
  await cell.fill('2.5');
  // Quarter hours only: 2.3 is flagged before anything is sent.
  await page.getByLabel(new RegExp(`^PRJ-0002 \\w{3} ${ddmm(today)}$`)).fill('2.3');
  await expect(page.getByText(/Hours are recorded in quarter hours/)).toBeVisible();
  await page.getByLabel(new RegExp(`^PRJ-0002 \\w{3} ${ddmm(today)}$`)).fill('');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Timesheet saved as a draft')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText('Hours submitted for approval')).toBeVisible();
  const line = page.getByTestId('timesheet-row').filter({ hasText: 'PRJ-0001' });
  await expect(line).toContainText('Submitted');
  await signOut(page);

  await signIn(page, 'projectManager', '/projects/approvals');
  await expect(page.getByRole('heading', { name: 'Timesheet Approvals' })).toBeVisible();
  const card = page.getByTestId('approval-row').filter({ hasText: 'David Kim' }).filter({ hasText: 'PRJ-0001' })
    .filter({ hasText: `${week.slice(8, 10)}/${week.slice(5, 7)}/${week.slice(0, 4)}` });
  await expect(card).toHaveCount(1);
  await expectNoMadeUpValues(page, 'approvals');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Decision recorded')).toBeVisible();
  await expect(card).toHaveCount(0);
  await signOut(page);

  await signIn(page, 'employee', '/projects/timesheets');
  const approved = page.getByTestId('timesheet-row').filter({ hasText: 'PRJ-0001' });
  await expect(approved).toContainText('Approved');
  await expect(page.getByLabel(new RegExp(`^PRJ-0001 \\w{3} ${ddmm(today)}$`))).toBeDisabled();
  // The server refuses an edit to approved hours whatever the screen allows.
  const api = await apiAs('employee', baseURL!);
  const weekData = (await (await api.get(`/api/v1/timesheets/mine?weekStart=${week}`)).json()).data;
  const p1 = weekData.timesheet.lines.find((l: { projectCode: string }) => l.projectCode === 'PRJ-0001');
  const res = await api.put(`/api/v1/timesheets/mine/${week}`, {
    data: { lines: [{ projectId: p1.projectId, note: '', entries: [{ date: today, hours: 6, note: '' }] }] },
  });
  expect(res.status()).toBe(422);
  expect((await res.json()).message).toMatch(/approved and cannot be edited/);
  await api.dispose();
  await expectNoMadeUpValues(page, 'timesheet after approval');
});

test('an employee sees only their own projects and cannot open approvals or clients', async ({ page }) => {
  await signIn(page, 'employee', '/projects');
  const cards = page.getByTestId('project-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'PRJ-0001' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'PRJ-0002' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'New Project' })).toHaveCount(0);
  await expectNoMadeUpValues(page, 'employee projects');
  for (const url of ['/projects/approvals', '/projects/clients']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'Access Forbidden' }), url).toBeVisible();
  }
});

test('a guest cannot reach projects, by menu, URL or API', async ({ page, baseURL }) => {
  await signIn(page, 'guest');
  for (const url of ['/projects', '/projects/timesheets', '/projects/clients', '/projects/approvals']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'Access Forbidden' }), url).toBeVisible();
  }
  const api = await apiAs('guest', baseURL!);
  expect((await api.get('/api/v1/projects')).status()).toBe(403);
  expect((await api.get('/api/v1/clients')).status()).toBe(403);
  await api.dispose();
});

test('finance sees export projects in their own currency, never as rupees', async ({ page }) => {
  await signIn(page, 'payrollManager', '/projects');
  const card = page.getByTestId('project-card').filter({ hasText: 'Brightwater Data Pipeline Support' });
  await expect(card).toContainText('USD 8,500');
  await expect(card.locator('[data-foreign-currency="USD"]')).toHaveCount(1);
  await expectNoMadeUpValues(page, 'projects for finance');
  await card.click();
  await expect(page.getByText('Monthly retainer')).toBeVisible();
  await expect(page.getByText('Day 1 of each month')).toBeVisible();
  await expectNoMadeUpValues(page, 'export project');
});
