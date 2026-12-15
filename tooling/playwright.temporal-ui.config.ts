import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import {
  liveApplicationPort,
  liveProfilePath,
  stubApplicationPort,
  stubProfilePath,
  writeBrowserTestProfile,
} from './temporal-ui-live-state.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const preview = (port: number, profiles: string, dataDirectory: string) => ({
  cwd: root,
  command: `pnpm --filter temporal-ui exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
  url: `http://127.0.0.1:${port}/connections`,
  // A stale server on the port would serve a stale build, so a reused server is an error.
  reuseExistingServer: false,
  env: {
    TEMPORAL_UI_PROFILES_FILE: writeBrowserTestProfile(profiles),
    TEMPORAL_UI_DATA_DIRECTORY: dataDirectory,
    // Serves the harness-only host pages under /harness.
    TEMPORAL_UI_HARNESS: '1',
  },
});

// Projects use glob `testMatch` patterns, so a milestone adds specs without editing this file.
export default defineConfig({
  testDir: root,
  // Stubbed and visual tests keep the 20 s test timeout of the existing configuration.
  timeout: 20_000,
  use: { browserName: 'chromium' },
  webServer: [
    preview(
      stubApplicationPort,
      stubProfilePath,
      `${root}.toolkit/temporal-ui/data-stub`,
    ),
    preview(
      liveApplicationPort,
      liveProfilePath,
      `${root}.toolkit/temporal-ui/data-live`,
    ),
  ],
  projects: [
    {
      name: 'temporal-ui-live-setup',
      testMatch: 'tooling/temporal-ui-live-setup.ts',
      teardown: 'temporal-ui-live-teardown',
    },
    {
      name: 'temporal-ui-live-teardown',
      testMatch: 'tooling/temporal-ui-live-teardown.ts',
    },
    {
      name: 'temporal-ui-live',
      testMatch: 'applications/temporal-ui/tests/live/**/*.spec.ts',
      dependencies: ['temporal-ui-live-setup'],
      // A live test starts a workflow and polls Visibility and History, so it gets 60 s. Individual
      // waits stay bounded by `expect.poll` with explicit intervals and a 15 s ceiling, and the
      // server cold start lives in the setup project. This is a new project with its own design,
      // not a raised limit on an existing one.
      timeout: 60_000,
      use: { baseURL: `http://127.0.0.1:${liveApplicationPort}` },
    },
    {
      name: 'temporal-ui-stubbed',
      testMatch: 'applications/temporal-ui/tests/stubbed/**/*.spec.ts',
      use: { baseURL: `http://127.0.0.1:${stubApplicationPort}` },
    },
    {
      // The same stubbed specs on a 390x844 touch phone, so the phone layout (a closed navigation
      // drawer, stacked tables) has a gate. A spec that sets its own viewport keeps it. A test
      // tagged `@own-device` sets its whole device (viewport, touch and mobile) itself, so it
      // would run here exactly as it runs in `temporal-ui-stubbed`, and runs only there.
      name: 'temporal-ui-stubbed-phone',
      testMatch: 'applications/temporal-ui/tests/stubbed/**/*.spec.ts',
      grepInvert: /@own-device/,
      use: {
        baseURL: `http://127.0.0.1:${stubApplicationPort}`,
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'temporal-ui-visual',
      testMatch: 'applications/temporal-ui/tests/visual/**/*.spec.ts',
      use: { baseURL: `http://127.0.0.1:${stubApplicationPort}` },
    },
  ],
});
