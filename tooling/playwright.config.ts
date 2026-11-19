import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export default defineConfig({
  testDir: '../fixtures/sveltekit/tests',
  timeout: 20_000,
  use: { browserName: 'chromium' },
  webServer: [
    {
      cwd: root,
      command:
        'pnpm --filter @temporal-toolkit/plain-svelte-fixture exec vite preview --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
    },
    {
      cwd: root,
      command:
        'pnpm --filter @temporal-toolkit/sveltekit-fixture exec vite preview --host 127.0.0.1 --port 4174 --strictPort',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
    },
  ],
});
