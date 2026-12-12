import { createHash, randomUUID } from 'node:crypto';
import type { WorkflowExecution } from '../references.js';
import { SemanticEventSchema } from './semantic-event-schema.js';
import type { SemanticEvent } from './semantic-event-schema.js';

type EventKind = SemanticEvent['kind'];
type Observation = {
  [Kind in EventKind]: Pick<
    Extract<SemanticEvent, { kind: Kind }>,
    'kind' | 'observation'
  >;
}[EventKind];

type Identity = SemanticEvent['identity'];
type NativeIdentity = Identity & {
  execution: NonNullable<Identity['execution']>;
};

export type NativeSemanticObservation = Observation & {
  identity: NativeIdentity;
  observationId: string;
  phase?: SemanticEvent['phase'];
};

type ActivityContext = {
  activityId: string;
  activityType: string;
  attempt: number;
  namespace: string;
  scheduledTimestampMs: number;
  workflowExecution?: Pick<WorkflowExecution, 'workflowId' | 'runId'>;
};

/** Build observation identity from an attached Temporal Activity's SDK context. */
export function nativeSemanticActivityIdentity(
  connectionId: string,
  context: ActivityContext,
): NativeIdentity | undefined {
  if (!context.workflowExecution) return;
  const { workflowId, runId } = context.workflowExecution;
  const execution = {
    kind: 'execution',
    engine: 'temporal',
    reference: {
      kind: 'workflow-execution',
      connectionId,
      namespace: context.namespace,
      workflowId,
      runId,
    },
  } as const;
  const operationId = createHash('sha256')
    .update(
      JSON.stringify([
        connectionId,
        context.namespace,
        workflowId,
        runId,
        context.activityId,
        context.scheduledTimestampMs,
      ]),
    )
    .digest('hex');
  return {
    execution,
    operation: {
      kind: 'operation',
      scope: connectionId,
      id: operationId,
      name: context.activityType,
      target: execution,
    },
    attempt: {
      kind: 'attempt',
      scope: connectionId,
      id: `${operationId}:${context.attempt}`,
      execution,
    },
  };
}

function metadata(input: Observation): Observation {
  switch (input.kind) {
    case 'model': {
      const { provider, model, outcome, inputTokens, outputTokens } =
        input.observation;
      return {
        kind: 'model',
        observation: { provider, model, outcome, inputTokens, outputTokens },
      };
    }
    case 'tool': {
      const { name, outcome } = input.observation;
      return { kind: 'tool', observation: { name, outcome } };
    }
    case 'approval': {
      const { approvalId, decision } = input.observation;
      return { kind: 'approval', observation: { approvalId, decision } };
    }
    case 'artifact': {
      const { artifactId, mediaType, byteLength } = input.observation;
      return {
        kind: 'artifact',
        observation: { artifactId, mediaType, byteLength },
      };
    }
  }
}

export type SemanticCaptureResult =
  'disabled' | 'captured' | 'invalid' | 'dropped';

/** Create a Worker-side metadata producer. The callback accepts an event synchronously. */
export function createNativeSemanticProducer(options?: {
  capture: 'metadata';
  accept(event: SemanticEvent): boolean;
}): { observe(input: NativeSemanticObservation): SemanticCaptureResult } {
  if (options?.capture !== 'metadata') return { observe: () => 'disabled' };
  const streamId = randomUUID();
  let sequence = 0;
  return {
    observe(input) {
      const candidate = SemanticEventSchema.safeParse({
        ...metadata(input),
        version: 1,
        eventId: `${streamId}:${sequence + 1}`,
        streamId,
        observationId: input.observationId,
        sequence: sequence + 1,
        phase: input.phase ?? 'committed',
        observedAt: new Date().toISOString(),
        identity: input.identity,
      });
      if (!candidate.success) return 'invalid';
      sequence++;
      try {
        return options.accept(candidate.data) ? 'captured' : 'dropped';
      } catch {
        return 'dropped';
      }
    },
  };
}

export type { SemanticEvent } from './semantic-event-schema.js';
