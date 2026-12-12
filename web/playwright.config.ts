import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://127.0.0.1:3000' },
  webServer: {
    command: 'npm run start -- -H 0.0.0.0 -p 3000',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: false,
    env: {
      AUTH_SECRET: 'ci-auth-secret-not-a-real-secret',
      TURSO_DATABASE_URL: 'file:.data/e2e.db',
      PORT: '3000',
    },
  },
});
