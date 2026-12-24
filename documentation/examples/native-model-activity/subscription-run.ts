/**
 * Runs the plan Activity with a simulated issuer and a loopback provider. No ChatGPT account,
 * live authorization or network access is involved.
 */
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createExampleHost } from '@lostgradient/chatgpt-sign-in/testing';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { startTemporalServer } from 'sempiternal-web/testing/server';
import {
  createSelectionLedger,
  createSubscriptionActivities,
  createSubscriptionConnection,
} from './subscription.ts';
import type { subscriptionModelWorkflow } from './subscription-workflow.ts';

const namespace = 'native-subscription-demo';
const taskQueue = 'native-subscription-demo';
const connectionId = 'chatgpt-plan';

export async function runSubscriptionExample() {
  const issuer = await createExampleHost();
  let planRequests = 0;
  let meteredRequests = 0;
  const provider = createServer((request, response) => {
    request.resume();
    const token = request.headers.authorization?.replace(/^Bearer /, '');
    if (!token || !issuer.issuer.issuedTokens.includes(token)) {
      // Anything but a plan token would be billed to a key.
      meteredRequests++;
      response.writeHead(401).end();
      return;
    }
    planRequests++;
    const completed = {
      type: 'response.completed',
      response: { id: `resp_${randomUUID().replaceAll('-', '')}` },
    };
    response
      .writeHead(200, { 'content-type': 'text/event-stream' })
      .end(`data: ${JSON.stringify(completed)}\n\n`);
  });
  // Declare the async disposer before binding so startup errors also clean up.
  await using providerLifetime = provider;
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const address = providerLifetime.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing loopback address.');

  const connection = createSubscriptionConnection({
    ledger: createSelectionLedger(),
    connectionId,
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    model: 'fixture-model',
    signIn: {
      store: issuer.store,
      fetch: issuer.issuer.fetch,
      listen: issuer.listen,
      now: () => issuer.clock.time,
    },
  });
  // The simulated issuer plays the browser. A real host opens the authorization URL.
  const begun = await connection.account.begin();
  issuer.listeners.at(-1)!.deliver(issuer.redirect(begun.authorizationUrl));
  const signedIn = await begun.completion;
  if (signedIn.status !== 'completed')
    throw new Error('The simulated sign-in was refused.');
  const reference = await connection.select();

  await using server = await startTemporalServer([namespace], { port: 0 });
  const client = await Connection.connect({ address: server.address });
  try {
    const workerConnection = await NativeConnection.connect({
      address: server.address,
    });
    try {
      const worker = await Worker.create({
        connection: workerConnection,
        namespace,
        taskQueue,
        activities: createSubscriptionActivities({
          temporalConnectionId: 'local-demo',
          connections: new Map([[connectionId, connection]]),
        }),
        workflowsPath: fileURLToPath(
          new URL('./subscription-workflow.ts', import.meta.url),
        ),
      });
      const responseId = await worker.runUntil(() =>
        new Client({ connection: client, namespace }).workflow.execute<
          typeof subscriptionModelWorkflow
        >('subscriptionModelWorkflow', {
          taskQueue,
          workflowId: `native-subscription-${randomUUID()}`,
          workflowExecutionTimeout: '30 seconds',
          args: [reference, 'demo-operation', 'hello'],
        }),
      );
      return { responseId, planRequests, meteredRequests };
    } finally {
      await workerConnection.close();
    }
  } finally {
    await client.close();
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(await runSubscriptionExample()));
}
