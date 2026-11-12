import { expect, test } from '@playwright/test';

test('mobile: bottom tab bar and Today view', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('sara@demo.local');
  await page.getByLabel('Password').fill('agent1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/today/);
  const tabbar = page.locator('nav.fixed');
  for (const t of ['Board', 'Today', 'Chats']) await expect(tabbar.getByRole('link', { name: t })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});
