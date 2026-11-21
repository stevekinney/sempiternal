import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { startTemporalServer, withTemporalFixture } from './environment.ts';
import {
  createFixtureManifest,
  expectedProbe,
  persistentFixturePath,
  verifyFixtureProbe,
  verifySavedManifest,
  writeManifest,
} from './manifest.ts';

test('reopens an owned database and checks saved History and Visibility expectations', async () => {
  const directory = await persistentFixturePath();
  try {
    const manifest = await withTemporalFixture(
      async ({
        environment,
        probe,
        prefix,
        namespace,
        handlerNamespace,
        taskQueue,
      }) => {
        const ownership = { prefix, namespace, handlerNamespace, taskQueue };
        return createFixtureManifest({
          profile: 'smoke',
          ownership,
          probe,
          observations: {
            probe: await verifyFixtureProbe(
              environment,
              ownership,
              probe,
              expectedProbe,
            ),
          },
        });
      },
      { database: join(directory, 'temporal.sqlite') },
    );
    const path = await writeManifest(directory, manifest);
    assert.deepEqual(await verifySavedManifest(path), {
      profile: 'smoke',
      probe: manifest.probe,
      observation: manifest.observations.probe,
    });

    await writeFile(
      path,
      JSON.stringify({
        ...manifest,
        expectedProbe: { ...manifest.expectedProbe, firstEventId: '2' },
      }),
    );
    await assert.rejects(
      verifySavedManifest(path),
      /Probe first History event ID/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the public harness seeds a running server and shares one shutdown promise', async () => {
  const workflowId = 'public-harness-seed';
  let runId: string | undefined;
  await using server = await startTemporalServer(['seed-fixture'], {
    async seed({ client }) {
      const handle = await client.workflow.start('probeWorkflow', {
        workflowId,
        taskQueue: 'seed-queue',
      });
      runId = (await handle.describe()).runId;
    },
  });
  assert.ok(runId);
  const closing = server.close();
  assert.equal(server.close(), closing);
  await closing;
});
