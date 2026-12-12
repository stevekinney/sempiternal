import { isDeepStrictEqual } from 'node:util';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import { payloadSchema } from 'sempiternal-web';
import type { ConnectionContext } from 'sempiternal-web';
import { createHttpCodec } from 'sempiternal-web/codecs';
import { normalizeMessage } from 'sempiternal-web/server';
import type { TemporalOperatorOptions } from 'sempiternal-web/server';

export const encodedInputFieldPath = [
  'workflowExecutionStartedEventAttributes',
  'input',
  'payloads',
  0,
];
const { Payload } = proto.temporal.api.common.v1;

/** Install the fixture's decoder and read the selected input from real Temporal History. */
export function encodedInputOperator(
  {
    client,
    identity,
    scope,
    namespace,
  }: {
    client: Client;
    identity: string;
    scope: ConnectionContext;
    namespace: string;
  },
  { endpoint, workflowId }: { endpoint: string; workflowId: string },
): TemporalOperatorOptions {
  const decoder = createHttpCodec({
    endpoint,
    provenance: {
      configurationId: 'encoded-input-fixture',
      context: { ...scope, namespace },
      mode: 'server-http',
    },
  });
  return {
    identity,
    payloads: {
      decoder: () => decoder,
      async resolve({ resource, fieldPath: requested }, { signal }) {
        if (
          resource.kind !== 'workflow-execution' ||
          resource.namespace !== namespace ||
          resource.workflowId !== workflowId ||
          !isDeepStrictEqual(requested, encodedInputFieldPath)
        )
          return undefined;
        const response = await client.connection.withAbortSignal(signal, () =>
          client.workflowService.getWorkflowExecutionHistory({
            namespace,
            execution: resource,
            maximumPageSize: 1,
          }),
        );
        const payload =
          response.history?.events?.[0]?.workflowExecutionStartedEventAttributes
            ?.input?.payloads?.[0];
        return (
          payload &&
          payloadSchema.parse(
            normalizeMessage(Payload, Payload.create(payload)),
          )
        );
      },
    },
  };
}
