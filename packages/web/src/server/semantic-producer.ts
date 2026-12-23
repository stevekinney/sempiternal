import { createHash, randomUUID } from 'node:crypto';
import {
  SemanticEventSchema,
  type SemanticEvent,
} from '@lostgradient/backchannel/semantic-events';
import type { WorkflowExecution } from '../references.js';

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

type AttachedActivityIdentity = NativeIdentity & {
  operation: NonNullable<Identity['operation']>;
  attempt: NonNullable<Identity['attempt']>;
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

function stableId(parts: readonly (string | number)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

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
  const operationId = stableId([
    connectionId,
    context.namespace,
    workflowId,
    runId,
    context.activityId,
    context.scheduledTimestampMs,
  ]);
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

/**
 * Correlate an opaque logical call key and a physical request key with an
 * attached Activity. Use a fresh dispatch key for every actual provider request.
 */
export function nativeSemanticModelDispatchIdentity(
  connectionId: string,
  context: ActivityContext,
  keys: {
    callKey: string;
    dispatchKey: string;
    crossRunCorrelationKey?: string;
  },
):
  | {
      identity: AttachedActivityIdentity;
      dispatchId: string;
      crossRunCorrelationId?: string;
    }
  | undefined {
  const activity = nativeSemanticActivityIdentity(connectionId, context);
  if (!activity?.operation || !activity.attempt) return;
  const { callKey, dispatchKey, crossRunCorrelationKey } = keys;
  const operationId = stableId(['model-call', activity.operation.id, callKey]);
  const attemptId = `${operationId}:${context.attempt}`;
  return {
    identity: {
      ...activity,
      operation: { ...activity.operation, id: operationId },
      attempt: { ...activity.attempt, id: attemptId },
    },
    dispatchId: stableId(['model-dispatch', attemptId, dispatchKey]),
    ...(crossRunCorrelationKey === undefined
      ? {}
      : {
          crossRunCorrelationId: stableId([
            'model-cross-run',
            connectionId,
            context.namespace,
            activity.execution.reference.workflowId,
            crossRunCorrelationKey,
          ]),
        }),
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

export type { SemanticEvent } from '@lostgradient/backchannel/semantic-events';
export type { SemanticEventV2 } from '@lostgradient/backchannel/semantic-events-v2';
