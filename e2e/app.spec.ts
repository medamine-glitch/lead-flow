import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('admin sees the Kanban board with stages and can open a lead', async ({ page }) => {
  await login(page, 'admin@demo.local', 'admin1234');
  await expect(page).toHaveURL(/\/board/);
  for (const stage of ['New', 'To call', 'In follow-up', 'Won', 'Lost']) {
    await expect(page.getByRole('region', { name: stage })).toBeVisible();
  }
  await page.getByRole('region', { name: 'In follow-up' }).getByRole('button').first().click();
  await expect(page.getByRole('region', { name: 'Situation' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Timeline/ })).toBeVisible();
});

test('agent logs a "no answer" call in a few clicks and gets a next follow-up', async ({ page }) => {
  await login(page, 'sara@demo.local', 'agent1234');
  await expect(page).toHaveURL(/\/today/);
  await page.getByRole('link', { name: 'Board' }).first().click();
  await page.getByRole('region', { name: 'To call' }).getByRole('button').first().click();
  const drawer = page.getByRole('dialog').filter({ has: page.getByRole('region', { name: 'Situation' }) });
  await drawer.getByRole('button', { name: 'Log call', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Log a call' });
  await dialog.getByRole('button', { name: 'No answer' }).click();
  await dialog.getByPlaceholder('One-line note (optional)').fill('voicemail');
  await dialog.getByRole('button', { name: 'Save call' }).click();
  await expect(page.getByText(/Call logged/)).toBeVisible();
});

test('agents cannot reach finance (UI redirect + API 403)', async ({ page }) => {
  await login(page, 'sara@demo.local', 'agent1234');
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByRole('link', { name: 'Finance' })).toHaveCount(0);
  await page.goto('/finance');
  await expect(page).toHaveURL(/\/today/);
  const status = await page.evaluate(async () => (await fetch('/api/finance?from=2025-01-01&to=2025-12-31')).status);
  expect(status).toBe(403);
});

test('admin dashboard shows the click-to-message rate', async ({ page }) => {
  await login(page, 'admin@demo.local', 'admin1234');
  await page.goto('/dashboard');
  await expect(page.getByText('Click → message').first()).toBeVisible();
  await expect(page.getByText('Revenue').first()).toBeVisible();
});
