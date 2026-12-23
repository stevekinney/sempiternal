import { createHash, randomUUID } from 'node:crypto';
import {
  SemanticEventSchema,
  type SemanticEvent,
} from '@lostgradient/backchannel/semantic-events';
import {
  SemanticEventV2Schema,
  selectSemanticEventRevision,
  semanticAuthoritativeTokenUsage,
  type SemanticEventV2,
} from '@lostgradient/backchannel/semantic-events-v2';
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

/**
 * Fields every revision 2 model observation carries. Refusing them in the type keeps a
 * revision 2 observation away from the producer that would drop them without reporting it.
 */
type NotRevisionTwo = {
  observation: { billing?: never; senderClaim?: never };
};

export type NativeSemanticObservation = Observation &
  NotRevisionTwo & {
    identity: NativeIdentity;
    observationId: string;
    phase?: SemanticEvent['phase'];
  };

type ObservationV2 = {
  [Kind in EventKind]: Pick<
    Extract<SemanticEventV2, { kind: Kind }>,
    'kind' | 'observation'
  >;
}[EventKind];

/** An observation for a producer that knows which revisions its receiver reads. */
export type NativeSemanticObservationV2 = ObservationV2 & {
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

type Allowlist =
  true | readonly [Allowlist] | { readonly [field: string]: Allowlist };

const reference = { scope: true, id: true } as const;
const tokenCount = { source: true, tokens: true } as const;
const amount = { basis: true, amount: true, currency: true } as const;
const modelFieldsV2: Allowlist = {
  provider: true,
  model: true,
  outcome: true,
  billing: true,
  purpose: true,
  connection: reference,
  senderClaim: {
    runtime: true,
    enforcement: { boundary: true, gateway: reference },
    worker: reference,
  },
  usage: {
    inputTokens: tokenCount,
    outputTokens: tokenCount,
    cachedInputTokens: tokenCount,
    reasoningTokens: tokenCount,
  },
  charge: amount,
  modeledRetailValue: amount,
  quota: {
    unit: true,
    currency: true,
    remaining: true,
    limit: true,
    window: { minutes: true },
    observedAt: true,
    resetsAt: true,
  },
  evidence: [{ kind: true, reference }],
};

/** Copy listed fields only. A value of the wrong shape is left for the schema to refuse. */
function allowed(value: unknown, list: Allowlist): unknown {
  if (list === true || typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(list)) {
    return Array.isArray(value)
      ? value.map((item) => allowed(item, list[0]))
      : value;
  }
  if (Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(list).flatMap(([field, nested]) => {
      const entry = (value as Record<string, unknown>)[field];
      return entry === undefined ? [] : [[field, allowed(entry, nested)]];
    }),
  );
}

/** Evidence that can stand behind an actual charge. A meter or price list cannot. */
const receiptEvidence = new Set([
  'provider-response',
  'provider-usage-report',
  'gateway-record',
]);

/** Model fields that revision 1 has no place for, in the order they are reported. */
const revisionTwoModelFields = [
  'billing',
  'purpose',
  'connection',
  'senderClaim',
  'charge',
  'modeledRetailValue',
  'quota',
  'evidence',
] as const;

function downgrade(event: SemanticEventV2) {
  const omittedFields: string[] = [];
  if (event.kind !== 'model') {
    return { event: { ...event, version: 1 }, omittedFields };
  }
  const { observation } = event;
  const { provider, model, outcome } = observation;
  // Revision 1 counts carry no source, so only a provider's committed report may fill them.
  const { inputTokens, outputTokens } = semanticAuthoritativeTokenUsage(event);
  omittedFields.push(
    ...revisionTwoModelFields.filter(
      (field) => observation[field] !== undefined,
    ),
    'usage.cachedInputTokens',
    'usage.reasoningTokens',
  );
  if (inputTokens === undefined) omittedFields.push('usage.inputTokens');
  if (outputTokens === undefined) omittedFields.push('usage.outputTokens');
  return {
    event: {
      ...event,
      version: 1,
      observation: { provider, model, outcome, inputTokens, outputTokens },
    },
    omittedFields,
  };
}

export type SemanticCaptureResult =
  'disabled' | 'captured' | 'invalid' | 'dropped';

/** Why a revision 2 producer sent nothing for a valid observation. */
export type SemanticProducerLoss = 'unsupported-revision';

type ProducerOptions = {
  capture: 'metadata';
  receiverVersions?: never;
  onDowngrade?: never;
  accept(event: SemanticEvent): boolean;
};

type RevisionTwoProducerOptions = {
  capture: 'metadata';
  /** The revisions the receiver reads, read for each event. No list means revision 1. */
  receiverVersions: readonly number[] | undefined;
  accept(event: SemanticEvent | SemanticEventV2): boolean;
  /** Names the fields a revision 1 event could not carry, never their values. */
  onDowngrade(omittedFields: readonly string[]): void;
  onLoss(reason: SemanticProducerLoss, count: number): void;
};

function notify(callback: () => void) {
  try {
    callback();
  } catch {
    // A caller's notification hook cannot change Workflow or Activity behavior.
  }
}

function eventStream() {
  const streamId = randomUUID();
  let sequence = 0;
  return {
    envelope(
      input: Pick<
        NativeSemanticObservation,
        'identity' | 'observationId' | 'phase'
      >,
    ) {
      return {
        eventId: `${streamId}:${sequence + 1}`,
        streamId,
        observationId: input.observationId,
        sequence: sequence + 1,
        phase: input.phase ?? 'committed',
        observedAt: new Date().toISOString(),
        identity: input.identity,
      };
    },
    send<Event>(
      event: Event,
      accept: (event: Event) => boolean,
    ): 'captured' | 'dropped' {
      sequence++;
      try {
        return accept(event) ? 'captured' : 'dropped';
      } catch {
        return 'dropped';
      }
    },
  };
}

function revisionTwoProducer(options: RevisionTwoProducerOptions) {
  const stream = eventStream();
  function build(input: NativeSemanticObservationV2) {
    try {
      const content =
        input.kind === 'model'
          ? {
              kind: input.kind,
              observation: allowed(input.observation, modelFieldsV2),
            }
          : metadata(input);
      const parsed = SemanticEventV2Schema.safeParse({
        ...content,
        ...stream.envelope(input),
        version: 2,
      });
      if (!parsed.success) return;
      const event = parsed.data;
      if (
        event.kind === 'model' &&
        event.observation.charge &&
        !event.observation.evidence?.some(({ kind }) =>
          receiptEvidence.has(kind),
        )
      ) {
        return;
      }
      return event;
    } catch {
      // Unreadable input is invalid, and its error may repeat application content.
      return;
    }
  }
  return {
    observe(
      input: NativeSemanticObservationV2,
    ): SemanticCaptureResult | SemanticProducerLoss {
      const candidate = build(input);
      if (!candidate) return 'invalid';
      const revision = selectSemanticEventRevision(options.receiverVersions);
      if (revision === undefined) {
        notify(() => options.onLoss('unsupported-revision', 1));
        return 'unsupported-revision';
      }
      const accept = (event: SemanticEvent | SemanticEventV2) =>
        options.accept(event);
      if (revision === 2) return stream.send(candidate, accept);
      const { event, omittedFields } = downgrade(candidate);
      const checked = SemanticEventSchema.safeParse(event);
      if (!checked.success) return 'invalid';
      const result = stream.send(checked.data, accept);
      if (result === 'captured' && omittedFields.length > 0) {
        notify(() => options.onDowngrade(omittedFields));
      }
      return result;
    },
  };
}

/**
 * Create a Worker-side metadata producer for a receiver that may read revision 2. The callbacks
 * run synchronously. A receiver without revision 2 gets a revision 1 event.
 */
export function createNativeSemanticProducer(
  options: RevisionTwoProducerOptions,
): {
  observe(
    input: NativeSemanticObservationV2,
  ): SemanticCaptureResult | SemanticProducerLoss;
};
/** Create a Worker-side metadata producer. The callback accepts an event synchronously. */
export function createNativeSemanticProducer(options?: ProducerOptions): {
  observe(input: NativeSemanticObservation): SemanticCaptureResult;
};
export function createNativeSemanticProducer(
  options?: ProducerOptions | RevisionTwoProducerOptions,
) {
  if (options?.capture !== 'metadata') {
    return { observe: (): SemanticCaptureResult => 'disabled' };
  }
  // A literal `receiverVersions: undefined` type-checks as either form, so the key cannot tell.
  // A list is honored even without `onDowngrade`, which only untyped callers can leave out.
  const { receiverVersions, onDowngrade } =
    options as Partial<RevisionTwoProducerOptions>;
  if (Array.isArray(receiverVersions) || typeof onDowngrade === 'function') {
    return revisionTwoProducer(options as RevisionTwoProducerOptions);
  }
  const stream = eventStream();
  return {
    observe(input: NativeSemanticObservation): SemanticCaptureResult {
      const candidate = SemanticEventSchema.safeParse({
        ...metadata(input),
        ...stream.envelope(input),
        version: 1,
      });
      if (!candidate.success) return 'invalid';
      return stream.send(candidate.data, (event) => options.accept(event));
    },
  };
}

export type { SemanticEvent } from '@lostgradient/backchannel/semantic-events';
export type { SemanticEventV2 } from '@lostgradient/backchannel/semantic-events-v2';
