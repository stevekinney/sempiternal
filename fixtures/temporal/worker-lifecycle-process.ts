import { NativeConnection, Runtime, Worker } from '@temporalio/worker';

const [address, namespace, taskQueue, heartbeats] = process.argv.slice(2);
if (
  !address ||
  !namespace ||
  !taskQueue ||
  !['on', 'off'].includes(heartbeats ?? '')
) {
  throw new Error(
    'Expected the owned server address, namespace, queue, and heartbeat mode',
  );
}
Runtime.install({ workerHeartbeatInterval: heartbeats === 'on' ? '1s' : 0 });
const connection = await NativeConnection.connect({
  address,
});
try {
  const worker = await Worker.create({
    connection,
    namespace,
    taskQueue,
    identity: taskQueue,
    activities: { lifecycleEcho: async () => taskQueue },
  });
  await worker.run();
} finally {
  await connection.close();
}
