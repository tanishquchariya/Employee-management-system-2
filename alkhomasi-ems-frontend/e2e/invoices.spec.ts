import fs from 'fs';
import { expect, test } from '@playwright/test';
import { apiAs, expectNoMadeUpValues, mainNav, signIn, signOut, withDb } from './support';

/*
 * Invoicing journey on a fresh install: the project manager drafts a T&M
 * invoice from approved hours; finance (another person) meets the GST / bank
 * gate when issuing; once the configuration is confirmed (GST sign-off in the
 * database, GSTIN and bank through Settings) finance issues it, prints it,
 * records a partial payment and TDS until it is paid, and settles a credit
 * note. Runs in order on the shared database.
 */
test.describe.configure({ mode: 'serial' });

function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}
function shiftDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
function fyShort(key: string): string {
  const [y, m] = key.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}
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

let invoiceUrl = '';

test('the project manager drafts a T&M invoice from approved hours and submits it', async ({ page }) => {
  await signIn(page, 'projectManager', '/billing/invoices');
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  await expectNoMadeUpValues(page, 'invoices (PM)');
  await page.getByRole('button', { name: 'New invoice' }).click();
  await page.getByTestId('invoice-project-option').filter({ hasText: 'Narmada ERP Rollout' }).click();

  const hours = page.getByTestId('unbilled-hours');
  await expect(hours).toBeVisible();
  await expect(hours).toContainText('David Kim');
  await expect(hours).toContainText('₹');
  await expectNoMadeUpValues(page, 'unbilled hours');
  await page.getByRole('button', { name: /^All unbilled/ }).click();
  await page.getByRole('button', { name: /Review/ }).click();
  await expect(page.getByTestId('invoice-review')).toContainText('Approved hours from');
  await page.getByRole('button', { name: 'Save draft' }).click();

  await expect(page).toHaveURL(/\/billing\/invoices\/[0-9a-f]{24}$/);
  invoiceUrl = new URL(page.url()).pathname;
  await expect(page.getByTestId('invoice-ref')).toHaveText('Draft · PRJ-0001');
  const lines = page.getByTestId('invoice-line');
  await expect(lines.first()).toContainText(/\d+(\.\d+)? h × ₹[\d,]+\.\d{2}/);
  await expect(page.getByTestId('tax-summary')).toContainText('Rate not confirmed');
  await expect(page.getByTestId('issue-gate')).toContainText('GST rates are not signed off');
  await expectNoMadeUpValues(page, 'draft invoice');
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText('Awaiting approval').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
});

test('finance approves, and meets the GST, GSTIN and bank gate when issuing on a fresh install', async ({ page }) => {
  await signIn(page, 'payrollManager', invoiceUrl);
  await expect(page.getByTestId('invoice-ref')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Invoice approved')).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(page.getByText(/cannot be issued: \d+ item\(s\) are missing/).first()).toBeVisible();
  const gate = page.getByTestId('issue-gate');
  await expect(gate).toContainText('GST rates are not signed off');
  await expect(gate).toContainText('GSTIN is not set');
  await expect(gate).toContainText('remittance bank account number is not set');
  await expect(page.getByTestId('invoice-ref')).toHaveText('Draft · PRJ-0001');
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
  await expectNoMadeUpValues(page, 'issue gate');

  // Settings › Invoicing shows the gate's other half: GST not signed off, bank blank.
  await signOut(page);
  await signIn(page, 'superAdmin', '/settings');
  await page.getByRole('button', { name: 'Invoicing' }).click();
  await expect(page.getByTestId('gst-status')).toContainText('Not signed off');
  await expect(page.getByLabel('Invoice prefix')).toHaveValue('AK');
  await expect(page.getByLabel('Account number')).toHaveValue('');
  await expect(page.getByLabel('LUT ARN')).toHaveValue('');
  await expectNoMadeUpValues(page, 'settings invoicing');
});

test('with GST, GSTIN and bank confirmed, finance issues it; the print view shows the GST split and amount in words', async ({ page, baseURL }) => {
  // Test setup only: finance's GST sign-off as the sign-off script records it.
  await withDb(async (db) => {
    const sacs = ['998311', '998313', '998314', '998315', '998316', '998319'];
    await db.collection('gstsignoffs').insertOne({
      confirmed: true, source: 'E2E test sign-off', rates: sacs.map((sacCode) => ({ sacCode, ratePercent: 18 })),
      confirmedBy: 'E2E Finance', confirmedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
    });
  });
  const admin = await apiAs('superAdmin', baseURL!);
  const settings = (await (await admin.get('/api/v1/settings')).json()).data;
  const org = { ...settings.organization, gstin: gstin('AAKCA4321B') };
  delete org._id;
  expect((await admin.put('/api/v1/settings/organization', { data: org })).status()).toBe(200);
  const invoicing = { ...settings.invoicing, bankAccountName: 'AL KHOMASI SOFTWARE PRIVATE LIMITED', bankName: 'E2E Test Bank', bankAccountNumber: '123456789012', bankIfsc: 'TEST0001234', bankBranch: 'Gwalior' };
  delete invoicing._id;
  expect((await admin.put('/api/v1/settings/invoicing', { data: invoicing })).status()).toBe(200);
  await admin.dispose();

  await signIn(page, 'payrollManager', invoiceUrl);
  await expect(page.getByTestId('issue-gate')).toHaveCount(0);
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  const number = `AK/${fyShort(istToday())}/0001`;
  await expect(page.getByTestId('invoice-ref')).toHaveText(number);
  await expect(page.getByText('Issued', { exact: true }).first()).toBeVisible();
  const summary = page.getByTestId('tax-summary');
  await expect(summary).toContainText('CGST');
  await expect(summary).toContainText('SGST');
  await expect(summary).toContainText(/Rupees .+ Only/);
  await expect(page.getByTestId('party-supplier')).toContainText(gstin('AAKCA4321B'));
  await expect(page.getByTestId('party-recipient')).toContainText(/23[A-Z]{5}\d{4}[A-Z]\d[A-Z][0-9A-Z]/);
  await expectNoMadeUpValues(page, 'issued invoice');

  // The PDF, through the signed-in client: a real file named after the number.
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  const pdf = await pdfDownload;
  expect(pdf.suggestedFilename()).toBe(`${number.replace(/\//g, '-')}.pdf`);
  const bytes = fs.readFileSync(await pdf.path());
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(1024);

  await page.getByRole('tab', { name: 'Print view' }).click();
  const doc = page.frameLocator('iframe[title="Invoice document"]');
  await expect(doc.getByText('Tax Invoice').first()).toBeVisible();
  await expect(doc.getByText(number).first()).toBeVisible();
  await expect(doc.getByText('CGST').first()).toBeVisible();
  await expect(doc.getByText('SGST').first()).toBeVisible();
  await expect(doc.getByText(/Rupees .+ Only/)).toBeVisible();
  await expect(doc.getByText('IFSC: TEST0001234')).toBeVisible();
});

test('a partial payment and TDS make it Partially paid, the rest makes it Paid', async ({ page, baseURL }) => {
  const api = await apiAs('payrollManager', baseURL!);
  const id = invoiceUrl.split('/').pop();
  const inv = (await (await api.get(`/api/v1/invoices/${id}`)).json()).data;
  await api.dispose();
  const firstPart = Math.round(inv.totals.total / 2);
  const tds = Math.round(inv.totals.taxable * 0.1);
  const rest = Math.round((inv.totals.total - firstPart - tds) * 100) / 100;
  const today = istToday();

  await signIn(page, 'payrollManager', invoiceUrl);
  await page.getByRole('button', { name: 'Record payment' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Payment date').fill(today);
  await dialog.getByLabel('Amount (INR)').fill(String(firstPart));
  await dialog.getByLabel('Mode').selectOption('NEFT');
  await dialog.getByLabel(/^Reference/).fill('UTR-E2E-0001');
  await dialog.getByRole('button', { name: 'Record payment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Partially paid').first()).toBeVisible();

  await page.getByRole('button', { name: 'Record TDS' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Section').fill('194J');
  await dialog.getByLabel('Rate (%)').fill('10');
  await dialog.getByLabel(/Amount deducted/).fill(String(tds));
  await dialog.getByLabel('Deducted on').fill(today);
  await dialog.getByLabel(/Certificate/).selectOption('Pending');
  await dialog.getByRole('button', { name: 'Record TDS' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Partially paid').first()).toBeVisible();

  await page.getByRole('button', { name: 'Record payment' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Payment date').fill(today);
  await dialog.getByLabel('Amount (INR)').fill(String(rest));
  await dialog.getByLabel('Mode').selectOption('RTGS');
  await dialog.getByLabel(/^Reference/).fill('UTR-E2E-0002');
  await dialog.getByRole('button', { name: 'Record payment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  await page.getByRole('tab', { name: /Payments & TDS/ }).click();
  await expect(page.getByTestId('balance-due')).toContainText('₹0.00');
  await expect(page.getByText('UTR-E2E-0002')).toBeVisible();
  await expect(page.getByText('194J')).toBeVisible();
  await expectNoMadeUpValues(page, 'paid invoice');
});

test('a full credit note, approved and issued by someone else, cancels the invoice and frees its milestone', async ({ page, baseURL }) => {
  // Arrange: issue the seeded milestone draft (PM submits, finance approves and issues).
  const pm = await apiAs('projectManager', baseURL!);
  const fin = await apiAs('payrollManager', baseURL!);
  const drafts = (await (await pm.get('/api/v1/invoices?status=Draft')).json()).data as { id: string; projectCode: string; billingModel: string }[];
  const milestone = drafts.find((d) => d.billingModel === 'FixedPrice');
  expect(milestone, 'the seeded milestone draft').toBeTruthy();
  expect((await pm.post(`/api/v1/invoices/${milestone!.id}/submit`, { data: {} })).status()).toBe(200);
  expect((await fin.post(`/api/v1/invoices/${milestone!.id}/approve`, { data: {} })).status()).toBe(200);
  const issued = await fin.post(`/api/v1/invoices/${milestone!.id}/issue`, { data: {} });
  expect(issued.status()).toBe(200);
  const issuedInvoice = (await issued.json()).data;
  await pm.dispose();
  await fin.dispose();

  await signIn(page, 'payrollManager', `/billing/invoices/${milestone!.id}`);
  await expect(page.getByTestId('invoice-ref')).toHaveText(issuedInvoice.number);
  await expect(page.getByTestId('tax-summary')).toContainText('IGST');
  await page.getByRole('button', { name: 'Credit note' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption('Full');
  await dialog.getByLabel(/Reason/).fill('Milestone re-baselined with the client; invoice withdrawn');
  await dialog.getByRole('button', { name: 'Raise credit note' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/billing/credit-notes');
  const row = page.getByTestId('credit-note-row').filter({ hasText: issuedInvoice.number });
  await expect(row).toContainText('Awaiting approval');
  await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expectNoMadeUpValues(page, 'credit notes (raiser)');
  await signOut(page);

  await signIn(page, 'superAdmin', '/billing/credit-notes');
  const pending = page.getByTestId('credit-note-row').filter({ hasText: issuedInvoice.number });
  await pending.getByRole('button', { name: 'Approve' }).click();
  await expect(pending).toContainText('Approved');
  await pending.getByRole('button', { name: 'Issue credit note' }).click();
  await expect(pending).toContainText(`AK/CN/${fyShort(istToday())}/0001`);
  await expect(pending).toContainText('Issued');
  await expectNoMadeUpValues(page, 'credit notes (approver)');
  const notePdf = page.waitForEvent('download');
  await pending.getByRole('button', { name: 'Download PDF' }).click();
  const noteFile = await notePdf;
  expect(noteFile.suggestedFilename()).toBe(`AK-CN-${fyShort(istToday())}-0001.pdf`);
  expect(fs.readFileSync(await noteFile.path()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

  await page.goto(`/billing/invoices/${milestone!.id}`);
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  const admin = await apiAs('superAdmin', baseURL!);
  const project = (await (await admin.get(`/api/v1/projects/${issuedInvoice.projectId}`)).json()).data;
  const released = project.milestones.find((m: { id: string }) => m.id === issuedInvoice.lines[0].milestoneId);
  expect(released.status).toBe('Completed');
  await admin.dispose();
});

test('payment reminders: Send now fails visibly without mail, client opt-out shows, finance pauses with a reason', async ({ page, baseURL }) => {
  // Arrange: an open invoice — finance drafts a manual invoice, another finance user approves and issues it.
  const fin = await apiAs('payrollManager', baseURL!);
  const admin = await apiAs('superAdmin', baseURL!);
  const projects = (await (await admin.get('/api/v1/projects?limit=100')).json()).data as { id: string; name: string; clientId: string }[];
  const project = projects.find((x) => x.name === 'Narmada HR Portal Phase 1');
  expect(project, 'the seeded completed project').toBeTruthy();
  const draft = await fin.post('/api/v1/invoices/draft', { data: {
    projectId: project!.id, source: 'Manual',
    manualLines: [{ description: 'Post-go-live support, 10 hours', sacCode: '998314', quantity: 10, unit: 'hours', rate: 2200, reason: 'Support outside the fixed-price scope' }],
  } });
  expect(draft.status()).toBe(201);
  const draftId = (await draft.json()).data.id as string;
  expect((await fin.post(`/api/v1/invoices/${draftId}/submit`, { data: {} })).status()).toBe(200);
  expect((await admin.post(`/api/v1/invoices/${draftId}/approve`, { data: {} })).status()).toBe(200);
  const issued = await admin.post(`/api/v1/invoices/${draftId}/issue`, { data: {} });
  expect(issued.status()).toBe(200);
  const number = (await issued.json()).data.number as string;
  await fin.dispose();
  await admin.dispose();

  await signIn(page, 'payrollManager', `/billing/invoices/${draftId}`);
  await expect(page.getByTestId('invoice-ref')).toHaveText(number);
  await page.getByRole('tab', { name: 'Reminders' }).click();
  const panel = page.getByTestId('reminders-panel');
  await expect(panel.getByTestId('reminder-next')).toContainText('Next reminder:');
  await expect(panel).toContainText('Email: not configured');
  await expect(panel).toContainText('The finance mailbox is not set');
  await expectNoMadeUpValues(page, 'reminders panel');

  // Send now with mail unconfigured: a clear error, and the attempt is in the history as Failed.
  await panel.getByRole('button', { name: 'Send reminder now' }).click();
  await expect(panel.getByTestId('send-now-error')).toContainText('mail service is not configured');
  const history = panel.getByTestId('reminder-row');
  await expect(history).toHaveCount(1);
  await expect(history.first()).toContainText('Failed');
  await expect(history.first()).toContainText('mail service is not configured');
  await expect(history.first()).toContainText('Rachel Green');
  await expectNoMadeUpValues(page, 'reminder failed');

  // The client opts out (with a reason): the invoice says so.
  await page.goto('/projects/clients');
  await page.getByRole('button', { name: 'Edit Narmada Infotech Solutions' }).click();
  let drawer = page.getByRole('dialog');
  await drawer.getByLabel('Payment reminders').selectOption('off');
  await expect(drawer.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await drawer.getByLabel('Reason for no reminders').fill('Pays on a fixed monthly cycle');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer).toBeHidden();
  const clientRow = page.locator('tr', { hasText: 'Narmada Infotech Solutions' });
  await expect(clientRow).toContainText('Opted out');
  await expect(clientRow).toContainText('Pays on a fixed monthly cycle');
  await page.goto(`/billing/invoices/${draftId}`);
  await page.getByRole('tab', { name: 'Reminders' }).click();
  await expect(panel.getByTestId('reminder-next')).toContainText('opted out of payment reminders: Pays on a fixed monthly cycle');
  await expect(panel.getByRole('button', { name: 'Send reminder now' })).toBeDisabled();
  await expect(page.getByTestId('reminder-flags')).toContainText('Client opted out of reminders');

  // Back on, then finance pauses this invoice with a reason.
  await page.goto('/projects/clients');
  await page.getByRole('button', { name: 'Edit Narmada Infotech Solutions' }).click();
  drawer = page.getByRole('dialog');
  await drawer.getByLabel('Payment reminders').selectOption('on');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator('tr', { hasText: 'Narmada Infotech Solutions' })).not.toContainText('Opted out');
  await page.goto(`/billing/invoices/${draftId}`);
  await page.getByRole('tab', { name: 'Reminders' }).click();
  await panel.getByRole('button', { name: 'Pause reminders' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Reason/).fill('Client disputes the support hours');
  await dialog.getByRole('button', { name: 'Pause reminders' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByTestId('reminder-next')).toContainText('Reminders paused');
  await expect(panel.getByTestId('reminder-next')).toContainText('Client disputes the support hours');
  await expect(panel.getByTestId('reminder-next')).toContainText('Paused by Rachel Green');
  await expect(panel.getByRole('button', { name: 'Send reminder now' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Resume reminders' })).toBeVisible();
  await page.getByRole('tab', { name: 'Approval trail' }).click();
  await expect(page.getByRole('tabpanel').getByText('Payment reminders paused')).toBeVisible();
  await expectNoMadeUpValues(page, 'reminders paused');

  await page.goto('/billing/receivables');
  await expect(page.getByTestId('receivable-row').filter({ hasText: number })).toContainText('Reminders paused');
});

test('receivables and the dashboards show the figures', async ({ page }) => {
  await signIn(page, 'payrollManager', '/billing/receivables');
  await expect(page.getByRole('heading', { name: 'Receivables' })).toBeVisible();
  await expectNoMadeUpValues(page, 'receivables');
  // Every rupee figure in the ageing table carries its paise, like the invoices it sums.
  const ageing = (await page.getByTestId('ageing-table').innerText()).match(/₹[\d,.]+/g) ?? [];
  expect(ageing.length).toBeGreaterThan(0);
  expect(ageing.filter((a) => !/\.\d{2}$/.test(a))).toEqual([]);
  await page.goto('/');
  await expect(page.getByTestId('finance-invoicing-card')).toContainText('outstanding');
  // Billing figures on the dashboard follow the billing rule: always with paise.
  const financeFigures = (await page.getByTestId('finance-invoicing-card').innerText()).match(/₹[\d,.]+/g) ?? [];
  expect(financeFigures.length).toBeGreaterThan(0);
  expect(financeFigures.filter((a) => !/\.\d{2}$/.test(a))).toEqual([]);
  await expectNoMadeUpValues(page, 'finance dashboard');
  await signOut(page);
  await signIn(page, 'projectManager', '/');
  await expect(page.getByTestId('pm-unbilled-card')).toContainText('approved, not invoiced');
  const unbilledFigures = (await page.getByTestId('pm-unbilled-card').innerText()).match(/₹[\d,.]+/g) ?? [];
  expect(unbilledFigures.filter((a) => !/\.\d{2}$/.test(a))).toEqual([]);
  await expectNoMadeUpValues(page, 'PM dashboard');
});

test('the new-invoice wizard explains a project it cannot bill and refuses a future period', async ({ page, baseURL }) => {
  const admin = await apiAs('superAdmin', baseURL!);
  const projects = (await (await admin.get('/api/v1/projects?limit=100')).json()).data as { id: string; name: string; status: string }[];
  await admin.dispose();
  const draft = projects.find((p) => p.status === 'Draft');
  const tm = projects.find((p) => p.name === 'Narmada ERP Rollout');
  expect(draft && tm, 'seeded draft and T&M projects').toBeTruthy();

  await signIn(page, 'projectManager', `/billing/invoices/new?projectId=${draft!.id}`);
  await expect(page.getByRole('alert').filter({ hasText: 'cannot be invoiced by you' })).toBeVisible();
  await page.getByRole('button', { name: 'Choose a project' }).click();
  await expect(page.getByTestId('invoice-project-option').first()).toBeVisible();

  await page.goto(`/billing/invoices/new?projectId=${tm!.id}`);
  await page.getByLabel('Period from').fill(shiftDays(istToday(), -30));
  await page.getByLabel('Period to').fill(shiftDays(istToday(), 5));
  await expect(page.getByText('The billing period cannot end in the future.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Review/ })).toBeDisabled();
  await page.getByLabel('Period to').fill(istToday());
  await expect(page.getByRole('button', { name: /Review/ })).toBeEnabled();
});

test('an employee cannot see invoices, by menu, URL or API', async ({ page, baseURL }) => {
  await signIn(page, 'employee');
  await expect(mainNav(page).getByText('Billing')).toHaveCount(0);
  for (const url of ['/billing/invoices', '/billing/credit-notes', '/billing/receivables', '/billing/invoices/new']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'Access Forbidden' }), url).toBeVisible();
  }
  const api = await apiAs('employee', baseURL!);
  expect((await api.get('/api/v1/invoices')).status()).toBe(403);
  expect((await api.get('/api/v1/credit-notes')).status()).toBe(403);
  expect((await api.get('/api/v1/invoices/receivables')).status()).toBe(403);
  await api.dispose();
});
