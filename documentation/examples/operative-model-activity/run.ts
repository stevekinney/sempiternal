/**
 * Runs the Operative plan Activity on the native example's Workflow, with a simulated issuer and
 * a loopback provider. No ChatGPT account, live authorization or network access is involved.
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
  createSubscriptionConnection,
} from '../native-model-activity/subscription.ts';
import type { subscriptionModelWorkflow } from '../native-model-activity/subscription-workflow.ts';
import { createOperativeSubscriptionActivities } from './activities.ts';

const namespace = 'operative-subscription-demo';
const taskQueue = 'operative-subscription-demo';
const connectionId = 'chatgpt-plan';

export async function runOperativeSubscriptionExample() {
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
    const events = [
      // Operative builds its result from finished items, not from text deltas.
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: 'Hello.', annotations: [] }],
        },
      },
      {
        type: 'response.completed',
        response: {
          id: `resp_${randomUUID().replaceAll('-', '')}`,
          status: 'completed',
        },
      },
    ];
    response
      .writeHead(200, { 'content-type': 'text/event-stream' })
      .end(
        events
          .map(
            (event) =>
              `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
          )
          .join(''),
      );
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
        activities: createOperativeSubscriptionActivities({
          temporalConnectionId: 'local-demo',
          connections: new Map([[connectionId, connection]]),
        }),
        // The native example's Workflow, unmodified.
        workflowsPath: fileURLToPath(
          new URL(
            '../native-model-activity/subscription-workflow.ts',
            import.meta.url,
          ),
        ),
      });
      const agentRunId = await worker.runUntil(() =>
        new Client({ connection: client, namespace }).workflow.execute<
          typeof subscriptionModelWorkflow
        >('subscriptionModelWorkflow', {
          taskQueue,
          workflowId: `operative-subscription-${randomUUID()}`,
          workflowExecutionTimeout: '30 seconds',
          args: [reference, 'demo-operation', 'hello'],
        }),
      );
      return { agentRunId, planRequests, meteredRequests };
    } finally {
      await workerConnection.close();
    }
  } finally {
    await client.close();
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(await runOperativeSubscriptionExample()));
}
