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

test('signed-out app routes return to the landing', async ({ page }) => {
  for (const path of ['/chats', '/settings', '/admin', '/onboarding', '/notifications', '/chat/x', '/community/x']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Commons' }).first()).toBeVisible();
    await expect(page.getByText('請先登入。')).toHaveCount(0);
  }
});

test('unknown paths use the localized 404', async ({ page }) => {
  await page.context().addCookies([{ name: 'commons_locale', value: 'zh-Hant', url: 'http://127.0.0.1:3000' }]);
  await page.goto('/missing-page');
  await expect(page.getByRole('heading', { name: '找不到這個頁面' })).toBeVisible();
});

test('privacy copy does not name a Google subject', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.locator('body')).not.toContainText(/subject/i);
});

test('the download button follows the latest release', async ({ request }) => {
  const res = await request.get('/download', { maxRedirects: 0 });
  expect([302, 307]).toContain(res.status());
  expect(res.headers().location || '').toMatch(/github\.com\/illusd-com\/commons\/releases/);
});
