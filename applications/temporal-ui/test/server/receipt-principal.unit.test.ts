import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createConnectionRegistry } from '../../src/lib/server/connections.js';
import { createGatewayHandler } from '../../src/lib/server/gateway.js';
import { createOperatorFactory } from '../../src/lib/server/operator-factory.js';
import { envelope, origin, post } from './support.js';

// The gateway authenticates every request as one principal and the receipt store belongs to one
// principal; a mismatch makes every receipt read FORBIDDEN, so the command journal could never load.
test('receipt.list through the gateway and the real operator factory is not refused as forbidden', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-ui-receipts-'));
  const profiles = join(directory, 'profiles.json');
  await writeFile(
    profiles,
    JSON.stringify({
      profiles: { local: { address: '127.0.0.1:1', namespace: 'default' } },
    }),
  );
  const registry = createConnectionRegistry(
    createOperatorFactory({
      TEMPORAL_UI_PROFILES_FILE: profiles,
      TEMPORAL_UI_DATA_DIRECTORY: join(directory, 'data'),
    }),
  );
  try {
    const response = await createGatewayHandler({ registry })({
      request: post(
        envelope('receipt.list', { namespace: 'default', limit: 25 }),
      ),
      connectionId: 'local',
      origin,
      sessionKey: 'key-1',
    });
    expect(await response.json()).toEqual({
      version: 1,
      ok: true,
      data: { receipts: [] },
    });
  } finally {
    await registry.closeAll();
  }
});
