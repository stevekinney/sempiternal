import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import type { SemanticEvent } from 'sempiternal-web/server';
import {
  startTemporalServer,
  type TemporalServerOptions,
} from 'sempiternal-web/testing/server';
import { createModelActivities } from './activities.ts';
import type { nativeModelWorkflow } from './workflow.ts';

const namespace = 'native-model-demo';
const taskQueue = 'native-model-demo';
export const demoAccountRef = 'account-demo';

export async function withNativeModelExample<T>(
  options: {
    demoKey?: string;
    demoResponse?: string;
    resolveKey?(secretRef: string): string | undefined;
    serverExecutable?: TemporalServerOptions['serverExecutable'];
    captureMetadata?: boolean;
  },
  run: (example: {
    client: Client;
    taskQueue: string;
    observations: readonly SemanticEvent[];
    providerCalls(): number;
    providerAddress: string;
    temporalAddress: string;
  }) => Promise<T>,
): Promise<T> {
  // A generated fixture value stands in for a secret stored on the Worker.
  const demoKey = options.demoKey ?? randomUUID();
  // Stands in for model output, which the Activity never reads or records.
  const demoResponse = options.demoResponse ?? randomUUID();
  let calls = 0;
  const provider = createServer((request, response) => {
    calls++;
    const authorized =
      request.method === 'POST' &&
      request.url === '/model' &&
      request.headers.authorization === `Bearer ${demoKey}`;
    request.resume();
    if (!authorized) {
      response.writeHead(401).end();
      return;
    }
    response
      .writeHead(200, {
        'x-fixture-receipt': `receipt_${randomUUID().replaceAll('-', '')}`,
      })
      .end(demoResponse);
  });
  // Declare the async disposer before binding so startup errors also clean up.
  await using providerLifetime = provider;
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const address = providerLifetime.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing loopback address.');
  const providerAddress = `127.0.0.1:${address.port}`;

  await using server = await startTemporalServer([namespace], {
    port: 0,
    serverExecutable: options.serverExecutable,
  });
  const connection = await Connection.connect({ address: server.address });
  try {
    const workerConnection = await NativeConnection.connect({
      address: server.address,
    });
    try {
      const observations: SemanticEvent[] = [];
      const localSecrets = new Map([['loopback-key', demoKey]]);
      const activities = createModelActivities({
        accounts: new Map([
          [
            demoAccountRef,
            {
              endpoint: `http://${providerAddress}/model`,
              secretRef: 'loopback-key',
            },
          ],
        ]),
        resolveKey:
          options.resolveKey ?? ((secretRef) => localSecrets.get(secretRef)),
        acceptObservation: options.captureMetadata
          ? (event) => {
              observations.push(event);
              return true;
            }
          : undefined,
      });
      const worker = await Worker.create({
        connection: workerConnection,
        namespace,
        taskQueue,
        activities,
        workflowsPath: fileURLToPath(new URL('./workflow.ts', import.meta.url)),
      });
      const client = new Client({ connection, namespace });
      return await worker.runUntil(() =>
        run({
          client,
          taskQueue,
          observations,
          providerCalls: () => calls,
          providerAddress,
          temporalAddress: server.address,
        }),
      );
    } finally {
      await workerConnection.close();
    }
  } finally {
    await connection.close();
  }
}

if (import.meta.main) {
  await withNativeModelExample({ captureMetadata: true }, async (demo) => {
    const receipt = await demo.client.workflow.execute<
      typeof nativeModelWorkflow
    >('nativeModelWorkflow', {
      taskQueue: demo.taskQueue,
      workflowId: `native-model-${randomUUID()}`,
      workflowExecutionTimeout: '30 seconds',
      args: [demoAccountRef, 'demo-operation', 'hello'],
    });
    console.log(
      JSON.stringify({
        receipt,
        providerCalls: demo.providerCalls(),
        observations: demo.observations.length,
      }),
    );
  });
}
