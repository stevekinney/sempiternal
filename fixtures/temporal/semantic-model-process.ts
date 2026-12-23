import { setInterval } from 'node:timers';
import { heartbeat } from '@temporalio/activity';
import { NativeConnection, Worker } from '@temporalio/worker';
import {
  createNativeSemanticTransport,
  type SemanticEvent,
  type SemanticEventV2,
} from 'sempiternal-web/server';
import { collectorEndpoint, forwardTo } from './semantic-model-collector.ts';
import { callModel, createModelReporter } from './semantic-model-dispatch.ts';

/**
 * A Worker process for model Activities that the test can kill. In `hold` mode the Activity never
 * returns and nothing is flushed. In `complete` mode the host flushes once the test says to stop.
 */
const [address, taskQueue, providerUrl, collectorUrl, mode] =
  process.argv.slice(2);
const apiKey = process.env.FIXTURE_PROVIDER_KEY;
const token = process.env.FIXTURE_INGEST_TOKEN;
if (
  !address ||
  !taskQueue ||
  !providerUrl ||
  !collectorUrl ||
  !apiKey ||
  !token ||
  !['hold', 'complete'].includes(mode ?? '') ||
  !process.send
) {
  throw new Error('Expected the owned fixture addresses, credentials and mode');
}
const send = process.send.bind(process);
// The test requires this line from both pipes before it searches them for secrets.
for (const stream of [process.stdout, process.stderr]) {
  stream.write('semantic-model-process output\n');
}

const losses: [string, number][] = [];
const observed: (SemanticEvent | SemanticEventV2)[] = [];
const transport = createNativeSemanticTransport({
  endpoint: collectorEndpoint,
  token,
  retryDelayMs: 0,
  onLoss: (reason, count) => losses.push([reason, count]),
  fetch: forwardTo(collectorUrl),
});
const report = createModelReporter(2, (event) => {
  observed.push(event);
  return transport.accept(event);
});

const connection = await NativeConnection.connect({ address });
try {
  const worker = await Worker.create({
    connection,
    taskQueue,
    activities: {
      async replacedModelCall(prompt: string) {
        await callModel({
          provider: { url: providerUrl, apiKey },
          report,
          call: 'a',
          prompt,
        });
        if (mode === 'hold') {
          send({ type: 'observed', observed });
          await new Promise(() => setInterval(() => heartbeat(), 500));
        }
        return 'model-result';
      },
    },
  });
  process.once('message', () => worker.shutdown());
  const running = worker.run();
  send({ type: 'ready' });
  await running;
  const flushed = await transport.flush();
  send({ type: 'flushed', flushed, losses, observed });
} finally {
  await connection.close();
}
process.disconnect?.();
