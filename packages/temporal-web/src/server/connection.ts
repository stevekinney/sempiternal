import { Client, Connection } from '@temporalio/client';
import type { ConnectionOptions } from '@temporalio/client';
import type { CallContext } from './execute.js';

export type TemporalConnection = Pick<Client, 'workflowService'> & {
  connection: Pick<Connection, 'withAbortSignal' | 'withDeadline'>;
};

/** Own a connection and close it at the host's shutdown boundary. */
export async function connectTemporal(options: ConnectionOptions) {
  const connection = await Connection.connect({ interceptors: [], ...options });
  const client = new Client({ connection });
  return { client, connection, close: () => connection.close() };
}

/** Propagate this operation's cancellation and deadline into SDK calls. */
export function scopedCall<T>(
  connection: TemporalConnection['connection'],
  context: CallContext,
  call: () => Promise<T>,
) {
  return connection.withDeadline(context.deadline, () =>
    connection.withAbortSignal(context.signal, call),
  );
}
