import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 20_000,
  use: {
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:4175',
  },
  webServer: [
    {
      command:
        'pnpm exec vite preview --host 127.0.0.1 --port 4175 --strictPort',
      url: 'http://127.0.0.1:4175',
      reuseExistingServer: false,
    },
    {
      command: 'node tests/serve-static.ts',
      url: 'http://127.0.0.1:4177',
      reuseExistingServer: false,
    },
  ],
});
