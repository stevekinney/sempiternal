// The `temporal-ui-live-teardown` Playwright project: stops the live Temporal server and asserts
// that nothing is listening on its dedicated port afterwards. The preview servers on the two UI
// ports are Playwright `webServer` entries, which Playwright stops only after every project and
// teardown has finished, so their release is asserted by tooling/check-ui-ports-released.ts.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  liveTemporalPort,
  portAccepts,
  statePath,
  type LiveState,
} from './temporal-ui-live-state.ts';

test('stops the live Temporal server and releases its port', async () => {
  if (existsSync(statePath)) {
    const { pid } = JSON.parse(readFileSync(statePath, 'utf8')) as LiveState;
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
  rmSync(statePath, { force: true });
  rmSync(`${statePath}.ready`, { force: true });
});
