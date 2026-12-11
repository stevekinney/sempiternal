import { z } from 'zod';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { decimalSchema } from '../wire.js';
import { pageInput } from '../workflow.js';
import { name, pagedRead, rawCommand } from './shared.js';

const connection = (
  _: unknown,
  { connectionId }: ConnectionContext,
): ResourceReference => ({ kind: 'connection', connectionId });

export const clusterOperations = {
  list: pagedRead(
    {
      id: 'cluster.list',
      input: z.strictObject(pageInput),
      reference: connection,
    },
    z.strictObject({
      name,
      id: name,
      address: name,
      httpAddress: name.optional(),
      initialFailoverVersion: decimalSchema,
      historyShardCount: z.int().positive(),
      connectionEnabled: z.boolean(),
      replicationEnabled: z.boolean(),
    }),
  ),
  connect: rawCommand(
    {
      id: 'cluster.connect',
      input: z.strictObject({
        address: name,
        connectionEnabled: z.boolean(),
        replicationEnabled: z.boolean(),
      }),
      reference: connection,
    },
    ['cluster.list'],
  ),
  remove: rawCommand(
    {
      id: 'cluster.remove',
      input: z.strictObject({ clusterName: name }),
      reference: connection,
    },
    ['cluster.list'],
  ),
};
