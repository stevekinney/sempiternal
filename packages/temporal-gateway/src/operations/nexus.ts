import { nexusSummarySchema } from '../execution-information.js';
import { nexusEndpointSchema } from '../nexus-endpoint.js';
import {
  nexusInformationSchema,
  pendingNexusInformationSchema,
} from '../execution-information.js';
import { z } from 'zod';
import { temporalFailureSchema } from '../failure.js';
import { visibilityCountSchema } from '../visibility.js';
import { singlePayloadOutcomeSchema } from '../execution-outcome.js';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { runIdSchema, workflowExecutionSchema } from '../references.js';
import {
  decimalSchema,
  eventIdSchema,
  messageInputSchema,
  payloadSchema,
  wireRecordSchema,
  base64Schema,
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
  operationalPage,
  pagedRead,
  rawCommand,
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
const observedExecution = z.strictObject({
  runId: runIdSchema,
  outcome: singlePayloadOutcomeSchema.optional(),
  info: nexusInformationSchema,
  input: payloadSchema.optional(),
  lastAttemptFailure: temporalFailureSchema.optional(),
  longPollToken: base64Schema.optional(),
  completionCallbacks: z.array(wireRecordSchema),
  propagatedNexusSerializationContext: wireRecordSchema.optional(),
});
const pollIdentity = {
  runId: runIdSchema,
  waitStage: z.number().int(),
  operationToken: z.string().min(1).optional(),
  propagatedNexusSerializationContext: wireRecordSchema.optional(),
};
const polledResult = z.discriminatedUnion('state', [
  z.strictObject({
    ...pollIdentity,
    state: z.literal('pending'),
    waitStage: pollIdentity.waitStage.refine(
      (stage) => stage !== 2,
      'A closed Nexus operation requires an outcome.',
    ),
  }),
  z.strictObject({
    ...pollIdentity,
    state: z.literal('completed'),
    outcome: singlePayloadOutcomeSchema,
  }),
]);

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
  listEndpoints: defineOperation({
    id: 'nexus-endpoint.list',
    family: 'nexus-endpoint',
    behavior: 'read',
    output: operationalPage.extend({ entries: z.array(nexusEndpointSchema) }),
    input: z.strictObject({ ...pageInput, name: name.optional() }),
    reference: connectionReference,
  }),
  describeEndpoint: defineOperation({
    id: 'nexus-endpoint.describe',
    family: 'nexus-endpoint',
    behavior: 'read',
    output: z.strictObject({
      endpoint: nexusEndpointSchema,
      observation: wireRecordSchema,
    }),
    input: z.strictObject(endpoint),
    reference: endpointReference,
  }),
  createEndpoint: defineOperation({
    id: 'nexus-endpoint.create',
    family: 'nexus-endpoint',
    behavior: 'command',
    input: z.strictObject(endpointSpec),
    output: acknowledgementSchema.extend({ endpoint: nexusEndpointSchema }),
    reference: connectionReference,
    invalidates: ['nexus-endpoint.list'],
  }),
  updateEndpoint: defineOperation({
    id: 'nexus-endpoint.update',
    family: 'nexus-endpoint',
    behavior: 'command',
    idempotency: 'operation-specific',
    input: z.strictObject({ ...endpointVersion, ...endpointSpec }),
    output: acknowledgementSchema.extend({ endpoint: nexusEndpointSchema }),
    reference: endpointReference,
    invalidates: ['nexus-endpoint.list', 'nexus-endpoint.describe'],
  }),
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
      pending: pendingNexusInformationSchema.optional(),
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
      disposition: z.enum(['started', 'reused']),
    }),
    reference: namespaceReference,
    invalidates,
    correlation: ({ requestId }) => ({ requestId }),
  }),
  list: pagedRead(
    {
      id: 'standalone-nexus.list',
      input: z.strictObject(criteria),
      reference: namespaceReference,
    },
    nexusSummarySchema,
  ),
  count: defineOperation({
    id: 'standalone-nexus.count',
    family: 'standalone-nexus',
    behavior: 'read',
    output: visibilityCountSchema,
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  describe: defineOperation({
    id: 'standalone-nexus.describe',
    family: 'standalone-nexus',
    behavior: 'read',
    input: z.strictObject({
      ...standalone,
      includeInput: z.boolean().optional(),
      includeOutcome: z.boolean().optional(),
      longPollToken: base64Schema.min(1).optional(),
    }),
    output: observedExecution,
    reference: standaloneReference,
  }),
  result: defineOperation({
    id: 'standalone-nexus.result',
    family: 'standalone-nexus',
    behavior: 'observation',
    input: z.strictObject(standalone),
    output: polledResult,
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
