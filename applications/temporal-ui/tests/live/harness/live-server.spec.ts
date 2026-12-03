import { expect, test } from '@playwright/test';
import {
  liveTemporalPort,
  portAccepts,
  readLiveState,
} from '../../../../../tooling/temporal-ui-live-state.ts';

// Proves the setup project left a seeded, reachable server for the specs that follow it.
test('the live setup left a seeded Temporal server on the dedicated port', async () => {
  const state = readLiveState();
  expect(state.address).toBe(`127.0.0.1:${liveTemporalPort()}`);
  expect(state.namespaces).toEqual(
    expect.arrayContaining([
      'default',
      state.fixture.namespace,
      state.fixture.handlerNamespace,
    ]),
  );
  expect(await portAccepts(liveTemporalPort())).toBe(true);
});
