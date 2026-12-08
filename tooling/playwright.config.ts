import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import {
  kitPreviewPort,
  kitPreviewUrl,
  plainSveltePreviewPort,
  plainSveltePreviewUrl,
} from './browser-test-ports.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
export default defineConfig({
  testDir: '../fixtures/sveltekit/tests',
  timeout: 20_000,
  use: { browserName: 'chromium' },
  webServer: [
    {
      cwd: root,
      command: `pnpm --filter @temporal-toolkit/plain-svelte-fixture exec vite preview --host 127.0.0.1 --port ${plainSveltePreviewPort} --strictPort`,
      url: plainSveltePreviewUrl,
      reuseExistingServer: false,
    },
    {
      cwd: root,
      command: `pnpm --filter @temporal-toolkit/sveltekit-fixture exec vite preview --host 127.0.0.1 --port ${kitPreviewPort} --strictPort`,
      url: kitPreviewUrl,
      reuseExistingServer: false,
    },
  ],
});
