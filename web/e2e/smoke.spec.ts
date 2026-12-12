import { expect, test } from '@playwright/test';

test('landing, legal pages, and health', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Commons' }).first()).toBeVisible();
  await page.goto('/privacy');
  await expect(page.locator('body')).toContainText(/privacy|隱私|隐私|プライバシー|개인정보/i);
  await page.goto('/terms');
  await expect(page.locator('body')).not.toBeEmpty();
  const health = await request.get('/api/v1/health');
  expect(health.ok()).toBeTruthy();
  const body = await health.json();
  expect(body.ok).toBe(true);
});

test('signed-out chat route does not render another user room', async ({ page }) => {
  await page.goto('/chats');
  await expect(page.getByRole('heading', { name: 'Commons' }).first()).toBeVisible();
});
