// The `temporal-ui-live-teardown` Playwright project: stops the live Temporal server and asserts
// that nothing is listening on its dedicated port afterwards. The preview servers on the two UI
// ports are Playwright `webServer` entries, which Playwright stops only after every project and
// teardown has finished, so their release is asserted by tooling/check-ui-ports-released.ts.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  liveTemporalPort,
  portAccepts,
  root,
  statePath,
  type LiveState,
} from './temporal-ui-live-state.ts';

test('stops the live Temporal server and releases its port', async () => {
  let manifest: string | undefined;
  if (existsSync(statePath)) {
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as LiveState;
    const { pid } = state;
    manifest = state.manifest;
    try {
      process.kill(pid, 'SIGTERM');
    } catch (error) {
      // The server may already have stopped; the port assertion below is what matters.
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  const port = liveTemporalPort();
  await expect
    .poll(() => portAccepts(port), {
      message: `the Temporal port ${port} is still accepting connections`,
      timeout: 30_000,
      intervals: [250],
    })
    .toBe(false);
  // Whatever the specs created, the seeded fixture must still verify against its own manifest.
  if (manifest !== undefined) {
    const verified = spawnSync(
      'pnpm',
      [
        '--filter',
        '@temporal-toolkit/temporal-fixture',
        'run',
        'verify',
        '--manifest',
        manifest,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    expect(
      verified.status,
      `fixtures verify failed:\n${verified.stdout}\n${verified.stderr}`,
    ).toBe(0);
  }
  rmSync(statePath, { force: true });
  rmSync(`${statePath}.ready`, { force: true });
});
