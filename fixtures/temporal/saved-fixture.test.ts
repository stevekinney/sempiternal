import assert from 'node:assert/strict';
import { copyFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { bundleWorkflowCode, Worker } from '@temporalio/worker';
import {
  probeDefinition,
  startTemporalServer,
  withTemporalFixture,
} from './environment.ts';
import {
  createFixtureManifest,
  expectedProbe,
  persistentFixturePath,
  verifyFixtureProbe,
  verifySavedManifest,
  writeManifest,
} from './manifest.ts';
import type { probeWorkflow } from './workflows.ts';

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

test('restores a SQLite backup and completes the original Workflow Run', async () => {
  const directory = await persistentFixturePath();
  const database = join(directory, 'temporal.sqlite');
  const snapshot = join(directory, 'checkpoint.sqlite');
  const restoredDatabase = join(directory, 'restored.sqlite');
  const namespace = 'sqlite-recovery';
  const taskQueue = 'sqlite-recovery';
  const workflowId = 'restore-probe';

  try {
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
    });
    const checkpoint = await (async () => {
      await using server = await startTemporalServer([namespace], { database });
      const environment =
        await TestWorkflowEnvironment.createFromExistingServer({
          address: server.address,
          namespace,
        });
      try {
        const worker = await Worker.create({
          connection: environment.nativeConnection,
          namespace,
          taskQueue,
          workflowBundle,
        });
        return await worker.runUntil(async () => {
          const handle = await environment.client.workflow.start<
            typeof probeWorkflow
          >(probeDefinition.workflowType, {
            workflowId,
            taskQueue,
            args: [probeDefinition.initialValue],
          });
          const ready = await environment.connection.withDeadline(
            Date.now() + 10_000,
            () => handle.query<string>('probeState'),
          );
          assert.equal(ready, probeDefinition.initialValue);
          const history = await handle.fetchHistory();
          assert.ok(
            history.events?.some(
              (event) => event.workflowTaskCompletedEventAttributes,
            ),
          );
          return { runId: handle.firstExecutionRunId, history };
        });
      } finally {
        await environment.teardown();
      }
    })();

    {
      using source = new DatabaseSync(database, { readOnly: true });
      await backup(source, snapshot);
    }
    {
      using saved = new DatabaseSync(snapshot);
      assert.equal(
        saved.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode,
        'delete',
      );
      assert.deepEqual(
        saved
          .prepare('PRAGMA integrity_check')
          .all()
          .map((row) => row.integrity_check),
        ['ok'],
      );
    }
    await copyFile(snapshot, restoredDatabase, constants.COPYFILE_EXCL);

    await using server = await startTemporalServer([namespace], {
      database: restoredDatabase,
    });
    const environment = await TestWorkflowEnvironment.createFromExistingServer({
      address: server.address,
      namespace,
    });
    try {
      const handle = environment.client.workflow.getHandle(
        workflowId,
        checkpoint.runId,
      );
      const beforeResume = await handle.describe();
      assert.equal(beforeResume.runId, checkpoint.runId);
      assert.equal(beforeResume.status.name, 'RUNNING');
      assert.deepEqual(await handle.fetchHistory(), checkpoint.history);

      const worker = await Worker.create({
        connection: environment.nativeConnection,
        namespace,
        taskQueue,
        workflowBundle,
      });
      await worker.runUntil(async () => {
        await handle.signal(
          probeDefinition.completionSignal,
          probeDefinition.completionValue,
        );
        const result = await environment.connection.withDeadline(
          Date.now() + 10_000,
          () => handle.result(),
        );
        assert.equal(result, probeDefinition.completionValue);
      });
      const afterResume = await handle.describe();
      assert.equal(afterResume.runId, checkpoint.runId);
      assert.equal(afterResume.status.name, 'COMPLETED');
    } finally {
      await environment.teardown();
    }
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
