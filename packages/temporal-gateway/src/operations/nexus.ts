import { z } from 'zod';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { runIdSchema, workflowExecutionSchema } from '../references.js';
import {
  decimalSchema,
  eventIdSchema,
  messageInputSchema,
  payloadSchema,
  wireRecordSchema,
} from '../wire.js';
import {
  acknowledgementSchema,
  historyEventSchema,
  pageInput,
} from '../workflow.js';
import {
  criteria,
  durationSchema,
  name,
  namespaceInput,
  namespaceReference,
  pagedRead,
  rawCommand,
  rawRead,
  requestId,
} from './shared.js';

const endpointSpec = {
  name,
  targetNamespace: name,
  taskQueue: name,
  description: payloadSchema.optional(),
};
const endpoint = { endpointId: name };
const endpointVersion = { ...endpoint, version: decimalSchema };
const endpointReference = (
  { endpointId }: { endpointId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({ kind: 'nexus-endpoint', connectionId, endpointId });
const connectionReference = (
  _: unknown,
  { connectionId }: ConnectionContext,
): ResourceReference => ({ kind: 'connection', connectionId });
const workflowTarget = {
  execution: workflowExecutionSchema,
  scheduledEventId: eventIdSchema,
};
const attachedReference = ({
  execution,
  scheduledEventId,
}: z.infer<
  ReturnType<typeof z.strictObject<typeof workflowTarget>>
>): ResourceReference => ({
  ...execution,
  kind: 'attached-nexus',
  scheduledEventId,
});
const standalone = { ...namespaceInput, operationId: name, runId: runIdSchema };
const standaloneReference = (
  {
    namespace,
    operationId,
    runId,
  }: { namespace: string; operationId: string; runId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'standalone-nexus',
  connectionId,
  namespace,
  operationId,
  runId,
});
const invalidates = [
  'standalone-nexus.describe',
  'standalone-nexus.list',
  'standalone-nexus.count',
];

export const nexusOperations = {
  listEndpoints: pagedRead({
    id: 'nexus-endpoint.list',
    input: z.strictObject({ ...pageInput, name: name.optional() }),
    reference: connectionReference,
  }),
  describeEndpoint: rawRead({
    id: 'nexus-endpoint.describe',
    input: z.strictObject(endpoint),
    reference: endpointReference,
  }),
  createEndpoint: rawCommand(
    {
      id: 'nexus-endpoint.create',
      input: z.strictObject(endpointSpec),
      reference: connectionReference,
    },
    ['nexus-endpoint.list'],
  ),
  updateEndpoint: rawCommand(
    {
      id: 'nexus-endpoint.update',
      input: z.strictObject({ ...endpointVersion, ...endpointSpec }),
      reference: endpointReference,
    },
    ['nexus-endpoint.list', 'nexus-endpoint.describe'],
    'operation-specific',
  ),
  deleteEndpoint: rawCommand(
    {
      id: 'nexus-endpoint.delete',
      input: z.strictObject(endpointVersion),
      reference: endpointReference,
    },
    ['nexus-endpoint.list', 'nexus-endpoint.describe'],
    'operation-specific',
  ),
  attached: defineOperation({
    id: 'attached-nexus.describe',
    family: 'attached-nexus',
    behavior: 'read',
    input: z.strictObject(workflowTarget),
    output: z.strictObject({
      events: z.array(historyEventSchema),
      historyIncomplete: z.boolean(),
      pending: wireRecordSchema.optional(),
    }),
    reference: attachedReference,
  }),
  start: defineOperation({
    id: 'standalone-nexus.start',
    family: 'standalone-nexus',
    behavior: 'command',
    idempotency: 'request-id',
    input: z.strictObject({
      ...namespaceInput,
      ...requestId,
      operationId: name,
      endpoint: name,
      service: name,
      operation: name,
      input: messageInputSchema,
      scheduleToCloseTimeout: durationSchema,
      scheduleToStartTimeout: durationSchema.optional(),
      startToCloseTimeout: durationSchema.optional(),
    }),
    output: acknowledgementSchema.extend({
      runId: runIdSchema,
      started: z.boolean(),
    }),
    reference: namespaceReference,
    invalidates,
    correlation: ({ requestId }) => ({ requestId }),
  }),
  list: pagedRead({
    id: 'standalone-nexus.list',
    input: z.strictObject(criteria),
    reference: namespaceReference,
  }),
  count: rawRead({
    id: 'standalone-nexus.count',
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  describe: rawRead({
    id: 'standalone-nexus.describe',
    input: z.strictObject({
      ...standalone,
      includeInput: z.boolean().optional(),
      includeOutcome: z.boolean().optional(),
    }),
    reference: standaloneReference,
  }),
  result: defineOperation({
    id: 'standalone-nexus.result',
    family: 'standalone-nexus',
    behavior: 'observation',
    input: z.strictObject(standalone),
    output: wireRecordSchema,
    reference: standaloneReference,
  }),
  cancel: rawCommand(
    {
      id: 'standalone-nexus.cancel',
      input: z.strictObject({ ...standalone, ...requestId, reason: name }),
      reference: standaloneReference,
    },
    invalidates,
    'request-id',
  ),
  terminate: rawCommand(
    {
      id: 'standalone-nexus.terminate',
      input: z.strictObject({ ...standalone, ...requestId, reason: name }),
      reference: standaloneReference,
    },
    invalidates,
    'request-id',
  ),
  delete: rawCommand(
    {
      id: 'standalone-nexus.delete',
      input: z.strictObject(standalone),
      reference: standaloneReference,
    },
    invalidates,
  ),
};
