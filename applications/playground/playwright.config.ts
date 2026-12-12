import { defineConfig } from '@playwright/test';
import { browserTestPort } from '../../tooling/browser-test-ports.ts';

// The checkout's own ports (tooling/worktree/ports.ts), so two checkouts can run this at once.
const previewUrl = `http://127.0.0.1:${browserTestPort(4175)}`;
const staticHostUrl = `http://127.0.0.1:${browserTestPort(4177)}`;

export default defineConfig({
  testDir: './tests',
  timeout: 20_000,
  use: {
    browserName: 'chromium',
    baseURL: previewUrl,
  },
  webServer: [
    {
      command: `pnpm exec vite preview --host 127.0.0.1 --port ${browserTestPort(4175)} --strictPort`,
      url: previewUrl,
      reuseExistingServer: false,
    },
    {
      command: 'node tests/serve-static.ts',
      url: staticHostUrl,
      reuseExistingServer: false,
    },
  ],
});
