// The runs the Payloads specs read: a completed run whose History records real payloads (the
// workflow's input, each activity's input and result, a signal and the workflow's result), built
// as a run of the shape Temporal records (a workflow task, then an activity scheduled, started and
// completed), so the count of events and the count of payloads move together. Every answer is
// validated against the gateway's own schemas.

import type { Page } from '@playwright/test';
import {
  installGatewayStub,
  type Envelope,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  connectionId,
  namespace,
  runHandlers,
  runPath,
  type RunStub,
} from '../run-now/run-stubs.ts';

export const payloadsPath = (query = '') => `${runPath()}/payloads${query}`;

const text = (value: string) => Buffer.from(value).toString('base64');
export const jsonPayload = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});
/** A payload a codec has sealed: the page cannot read it as what it says it is. */
export const encryptedPayload = {
  metadata: { encoding: text('binary/encrypted') },
  data: Buffer.from('8f3a9c01d4e7b2a95510c3d6e8f1a2b37c41e9', 'hex').toString(
    'base64',
  ),
};

const start = Date.UTC(2026, 10, 6, 17, 0, 0) / 1000;
const time = (seconds: number) => ({
  seconds: String(Math.floor(start + seconds)),
  nanos: Math.round((start + seconds - Math.floor(start + seconds)) * 1e9),
});

export type PayloadRunOptions = {
  /** How many activities ran; each is a workflow task, then an activity with an input and a result. */
  activities?: number;
  /** The workflow's input payloads. */
  input?: unknown[];
  /** A signal the run received, with its input. */
  signal?: { name: string; input: unknown };
  /** The workflow's own result. */
  result?: unknown;
  /** Leave every payload out: a run that recorded none. */
  none?: boolean;
};

type Event = {
  type: string;
  eventId: string;
  eventType: number;
  eventTime: { seconds: string; nanos: number };
  metadata: Record<string, never>;
  attributes: Record<string, unknown>;
};

/** The History of a payload run, and the payloads each event holds, in order. */
export function payloadEvents(options: PayloadRunOptions = {}): Event[] {
  const events: Event[] = [];
  const add = (
    type: string,
    eventType: number,
    attributes: Record<string, unknown> = {},
  ) => {
    const eventId = String(events.length + 1);
    events.push({
      type,
      eventId,
      eventType,
      eventTime: time(events.length * 0.1),
      metadata: {},
      attributes,
    });
    return eventId;
  };
  const wrap = (values: unknown[] | undefined) =>
    options.none === true || values === undefined
      ? {}
      : {
          payloads: values.map((value) =>
            typeof value === 'object' &&
            value !== null &&
            'metadata' in (value as object)
              ? value
              : jsonPayload(value),
          ),
        };
  const withPayloads = (key: string, values: unknown[] | undefined) =>
    options.none === true || values === undefined
      ? {}
      : { [key]: wrap(values) };
  add('workflow-execution-started', 1, {
    workflowType: { name: 'order' },
    taskQueue: { name: 'orders' },
    ...withPayloads('input', options.input ?? [{ orderId: 'o-4f2a' }]),
  });
  const cycle = () => {
    const scheduled = add('workflow-task-scheduled', 5, {
      taskQueue: { name: 'orders' },
    });
    const taskStarted = add('workflow-task-started', 6, {
      scheduledEventId: scheduled,
    });
    add('workflow-task-completed', 7, {
      scheduledEventId: scheduled,
      startedEventId: taskStarted,
    });
  };
  if (options.signal !== undefined) {
    add('workflow-execution-signaled', 26, {
      signalName: options.signal.name,
      ...withPayloads('input', [options.signal.input]),
    });
  }
  for (let index = 0; index < (options.activities ?? 2); index += 1) {
    cycle();
    const scheduled = add('activity-task-scheduled', 10, {
      activityId: String(index + 1),
      activityType: { name: index === 0 ? 'reserveStock' : `step${index}` },
      ...withPayloads('input', [{ step: index + 1 }]),
    });
    const activityStarted = add('activity-task-started', 11, {
      scheduledEventId: scheduled,
      attempt: 1,
    });
    add('activity-task-completed', 12, {
      scheduledEventId: scheduled,
      startedEventId: activityStarted,
      ...withPayloads('result', [{ ok: true, step: index + 1 }]),
    });
  }
  cycle();
  add('workflow-execution-completed', 2, {
    ...withPayloads('result', [options.result ?? { order: 'paid' }]),
  });
  return events;
}

const refuse = (code: string, message: string): StubAnswer => ({
  error: {
    code: code as never,
    message,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
});

export type DecodeOutcome =
  | { kind: 'decoded'; value: unknown }
  | { kind: 'refused' }
  | { kind: 'too-large' }
  | { kind: 'failed' }
  | { kind: 'held'; release: Promise<void> }
  /** The first decode waits for `release`; every later one answers at once. Each answers its run's ID. */
  | { kind: 'first-held'; release: Promise<void> };

export type PayloadStubOptions = PayloadRunOptions & {
  /** What `payload.decode` answers. */
  decode?: DecodeOutcome;
  /**
   * What `connection.capabilities` says about `payload.decode`. A host that has the call but was
   * not given a codec says `host-configuration-required` (what the toolkit's host answers without
   * its `payloads` option); a host that has never heard of the call says `unknown-operation`.
   */
  decodeInstallation?: 'unknown-operation' | 'host-configuration-required';
  /** The History's first page holds this many events, and the page after it fails. */
  historyFailsAfter?: number;
  handlers?: StubHandlers;
};

const bigValue = { text: 'x'.repeat(70 * 1024) };

/** Handlers for a completed run with payloads. */
export function payloadRun(options: PayloadStubOptions = {}): RunStub {
  const events = payloadEvents(options);
  /** How many decodes this stub has answered or is answering, for `first-held`. */
  let decodes = 0;
  const stub = runHandlers({ status: 'completed' });
  const describe = stub.handlers['workflow.describe'];
  if (describe === undefined) throw new Error('the run stub has no describe');
  const record = (operation: string, input: unknown) =>
    stub.calls.push({ operation, input });
  const handlers: StubHandlers = {
    ...stub.handlers,
    'workflow.describe': async (input) => {
      const answer = await describe(input);
      if (!('data' in answer)) return answer;
      const data = answer.data as {
        observation: { workflowExecutionInfo: Record<string, unknown> };
      };
      return {
        data: {
          ...data,
          observation: {
            ...data.observation,
            workflowExecutionInfo: {
              ...data.observation.workflowExecutionInfo,
              historyLength: String(events.length),
            },
          },
        },
      };
    },
    'history.page': (input) => {
      record('history.page', input);
      const limit = options.historyFailsAfter;
      if (
        limit !== undefined &&
        (input as { cursor?: string }).cursor !== undefined
      )
        return refuse('UNAVAILABLE', 'The server did not answer.');
      return {
        data: {
          // The run that was asked about, so a spec can move to another run.
          execution: (input as { execution: unknown }).execution,
          source: 'history' as const,
          entries: limit === undefined ? events : events.slice(0, limit),
          ...(limit === undefined || limit >= events.length
            ? {}
            : { cursor: Buffer.from(String(limit)).toString('base64') }),
        },
      };
    },
    'connection.capabilities': (input) => ({
      data: {
        observedAt: Date.now(),
        checks: (input as { checks: { operation: string }[] }).checks.map(
          ({ operation }) =>
            options.decodeInstallation === undefined
              ? {
                  operation,
                  installation: 'installed' as const,
                  authorization: 'allowed' as const,
                  capability: {
                    state: 'supported' as const,
                    maturity: 'stable' as const,
                  },
                  dispatch: 'direct' as const,
                }
              : {
                  operation,
                  installation: options.decodeInstallation,
                  authorization: 'not-applicable' as const,
                },
        ),
      },
    }),
    'payload.decode': async (input) => {
      record('payload.decode', input);
      const asked = input as {
        resource: Record<string, unknown>;
        fieldPath: (string | number)[];
      };
      const outcome = options.decode ?? {
        kind: 'decoded',
        value: { orders: 12, region: 'us-west', window: '2026-11-19' },
      };
      if (outcome.kind === 'refused')
        return refuse(
          'FORBIDDEN',
          'Codec access to this namespace was denied.',
        );
      if (outcome.kind === 'failed')
        return refuse(
          'CODEC',
          'The codec could not transform this payload batch.',
        );
      if (outcome.kind === 'held') await outcome.release;
      if (outcome.kind === 'first-held' && decodes++ === 0)
        await outcome.release;
      const decoded = jsonPayload(
        outcome.kind === 'too-large'
          ? bigValue
          : outcome.kind === 'decoded'
            ? outcome.value
            : outcome.kind === 'first-held'
              ? { decodedFor: asked.resource.runId }
              : null,
      );
      return {
        data: {
          original: {
            resource: asked.resource,
            fieldPath: asked.fieldPath,
            payload: encryptedPayload,
          },
          decoded,
          provenance: {
            configurationId: 'configured-codec',
            context: {
              connectionId,
              authorizationKey: 'local',
              namespace,
            },
            mode: 'server-http' as const,
          },
        },
      };
    },
    ...options.handlers,
  };
  return { ...stub, handlers };
}

/** Opens the Payloads tab of a completed run the stubbed application reads. */
export async function openPayloads(
  page: Page,
  options: PayloadStubOptions & { query?: string } = {},
): Promise<{
  stub: RunStub;
  /** Every request the page has sent, kept up to date as it sends more. */
  requests: Envelope[];
}> {
  const stub = payloadRun(options);
  const installed = await installGatewayStub(page, stub.handlers);
  await visit(page, payloadsPath(options.query));
  return { stub, requests: installed.requests };
}

/** The number of operations of one id a page has sent so far. */
export const sent = (requests: readonly Envelope[], operation: string) =>
  requests.filter((request) => request.operation === operation).length;
