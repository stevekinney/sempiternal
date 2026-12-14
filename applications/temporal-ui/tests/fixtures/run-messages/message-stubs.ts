// The runs the Messages specs read: a run (open, closed or with no worker), the project manifest or
// the worker's metadata that names its handlers, the receipt store, and what each message answers.
// A signal or an update the stub accepts is recorded in the run's History, so "seen in the history"
// is a fact the page observes and not one the spec asserts. Every answer is validated against the
// gateway's own schemas.

import type { Page } from '@playwright/test';
import {
  installGatewayStub,
  type Envelope,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { decisionMessages } from '../domain-view/domain-view.ts';
import {
  connectionId,
  namespace,
  queue,
  runHandlers,
  runId,
  runPath,
  workflowId,
  type RunScenario,
  type RunStub,
} from '../run-now/run-stubs.ts';

export const messagesPath = (query = '') => `${runPath()}/messages${query}`;

const text = (value: string) => Buffer.from(value).toString('base64');
const jsonPayload = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});
const execution = () => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId,
  runId,
});

const refuse = (
  code: string,
  message: string,
  outcome: 'not-dispatched' | 'unknown' | 'rejected' = 'not-dispatched',
): StubAnswer => ({
  error: {
    code: code as never,
    message,
    retry: outcome === 'unknown' ? 'reconcile-first' : 'do-not-retry',
    outcome,
  },
});

/** The handlers the project manifest declares for the `order` workflow. */
export const manifestMessages = [
  {
    kind: 'query' as const,
    name: 'status',
    description: "The order's status and who decided it",
    inputSchema: { type: 'array', items: [], minItems: 0 },
    outputSchema: { type: 'object' },
  },
  {
    kind: 'signal' as const,
    name: 'approve',
    description: 'A manager approves the order',
    inputSchema: {
      type: 'array',
      minItems: 1,
      items: [
        {
          type: 'string',
          title: 'Approver',
          pattern: '^[a-z][a-z-]{2,31}$',
          examples: ['dana'],
        },
      ],
    },
  },
  {
    kind: 'signal' as const,
    name: 'reject',
    description: 'A manager rejects the order',
    inputSchema: { type: 'array', items: [], minItems: 0 },
  },
  {
    kind: 'update' as const,
    name: 'amend',
    description: 'Change the order before it ships',
    inputSchema: {
      type: 'array',
      minItems: 1,
      items: [{ type: 'string', title: 'Note', examples: ['gift wrap'] }],
    },
    outputSchema: { type: 'object' },
  },
];

/** What the worker's own metadata query lists. */
export const metadataDefinition = {
  type: 'order',
  queryDefinitions: [
    { name: 'progress', description: 'How far the run has got' },
  ],
  signalDefinitions: [
    { name: 'nudge', description: 'Wake the workflow' },
    { name: 'pause-intake', description: 'Stop taking new orders' },
  ],
  updateDefinitions: [{ name: 'amend', description: 'Change the order' }],
};

export type MessageStubOptions = {
  run?: RunScenario;
  /** What `application.describe` says. */
  manifest?:
    | 'declared'
    | 'none'
    | 'unreadable'
    | 'other-type'
    /** Declared, with the contract a domain view needs: the approval protocol's state Query and decide Update. */
    | 'contract';
  /** What `workflow.metadata` says. */
  metadata?: 'observed' | 'rejected' | 'fails';
  /** What the host's receipt store holds for an Update ID before the page sends. */
  receipt?:
    | 'none-found'
    | 'accepted'
    | 'prepared'
    | 'not-configured'
    /** The store belongs to another caller, so reading it is forbidden. */
    | 'forbidden';
  /** How the server answers `workflow.update`. */
  update?:
    | 'accepted'
    | 'completed'
    | 'rejected'
    /** The workflow accepted it, which the History records, and then failed it. */
    | 'failed-after-accepted'
    | 'conflict'
    | 'unknown';
  /** `unknown-recorded` loses the answer but records the Signal in the History all the same. */
  signal?: 'ok' | 'unknown' | 'unknown-slow' | 'unknown-recorded' | 'fails';
  /** The task queue's pollers, for a run the explanation did not cover. */
  pollers?: number;
  /** A capability kind that holds `workflow.signal` and `workflow.update` back. */
  held?: 'host-configuration-required' | 'disabled';
  /** The query answers with this value, or fails. */
  query?: { value: unknown } | { fails: string };
  handlers?: StubHandlers;
};

export type MessageStub = RunStub & {
  /** Every request, in order, so a spec reads what the page sent. */
  sent(operation: string): unknown[];
};

/** Handlers for a run that takes messages. */
export function messageRun(options: MessageStubOptions = {}): MessageStub {
  const scenario = options.run ?? { status: 'running' };
  const stub = runHandlers(scenario);
  const describe = stub.handlers['workflow.describe'];
  if (describe === undefined) throw new Error('the run stub has no describe');
  const record = (operation: string, input: unknown) =>
    stub.calls.push({ operation, input });
  let receipt = options.receipt ?? 'none-found';
  const manifest = options.manifest ?? 'none';

  const handlers: StubHandlers = {
    ...stub.handlers,
    // The description names the task queue, which a closed run is asked about.
    'workflow.describe': async (input) => {
      const answer = await describe(input);
      if (!('data' in answer)) return answer;
      const data = answer.data as { observation: Record<string, unknown> };
      return {
        data: {
          ...data,
          observation: {
            ...data.observation,
            executionConfig: { taskQueue: { name: queue } },
          },
        },
      };
    },
    'application.describe': (input) => {
      record('application.describe', input);
      if (manifest === 'none')
        return refuse('INVALID_INPUT', 'Unknown operation.');
      if (manifest === 'unreadable')
        return refuse('UNAVAILABLE', 'The host could not read its manifest.');
      return {
        data: {
          version: 1 as const,
          revision: '2026.11.3',
          source: 'workflows/manifest.ts',
          provenance: 'project-declared' as const,
          workflows: [
            {
              namespace,
              taskQueues: [queue],
              workflowType: manifest === 'other-type' ? 'invoice' : 'order',
              protocolVersion: '1',
              startSchema: { type: 'array', items: [] },
              messages:
                manifest === 'contract'
                  ? [...decisionMessages, ...manifestMessages]
                  : manifestMessages,
            },
          ],
        },
      };
    },
    'workflow.metadata': (input) => {
      record('workflow.metadata', input);
      if (options.metadata === 'fails')
        return refuse('UNAVAILABLE', 'The server did not answer.');
      return {
        data: {
          execution: execution(),
          queryName: '__temporal_workflow_metadata' as const,
          state:
            options.metadata === 'rejected'
              ? ('rejected' as const)
              : ('observed' as const),
          result:
            options.metadata === 'rejected'
              ? []
              : [
                  {
                    metadata: { encoding: text('json/protobuf') },
                    data: text(
                      JSON.stringify({ definition: metadataDefinition }),
                    ),
                  },
                ],
          observation: {},
        },
      };
    },
    'task-queue.section': (input) => {
      record('task-queue.section', input);
      return {
        data: {
          section: 'pollers' as const,
          pollers: Array.from({ length: options.pollers ?? 1 }, (_, index) => ({
            identity: `worker@lab-${index + 1}`,
            ratePerSecond: 0,
            observation: {},
          })),
        },
      };
    },
    'connection.capabilities': (input) => {
      record('connection.capabilities', input);
      return {
        data: {
          observedAt: Date.now(),
          checks: (input as { checks: { operation: string }[] }).checks.map(
            ({ operation }) =>
              options.held === undefined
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
                : options.held === 'disabled'
                  ? {
                      operation,
                      installation: 'installed' as const,
                      authorization: 'allowed' as const,
                      capability: {
                        state: 'disabled' as const,
                        reason: 'The host turned this call off.',
                      },
                    }
                  : {
                      operation,
                      installation: options.held,
                      authorization: 'not-applicable' as const,
                    },
          ),
        },
      };
    },
    'history.reverse-page': async (input) => {
      record('history.reverse-page', input);
      const page = stub.handlers['history.page'];
      if (page === undefined) throw new Error('the run stub has no history');
      const answer = await page({ execution: execution(), pageSize: 1000 });
      if (!('data' in answer)) return answer;
      const data = answer.data as { entries: unknown[] };
      const size = (input as { pageSize?: number }).pageSize ?? 100;
      return {
        data: {
          execution: execution(),
          source: 'history' as const,
          order: 'newest-first' as const,
          entries: [...data.entries].reverse().slice(0, size),
        },
      };
    },
    'workflow.query': (input) => {
      record('workflow.query', input);
      const query = options.query ?? {
        value: { status: 'fulfilled', decision: 'approved by dana' },
      };
      if ('fails' in query)
        return refuse(query.fails, 'The worker did not answer the query.');
      return {
        data: { result: [jsonPayload(query.value)], observation: {} },
      };
    },
    'workflow.signal': async (input) => {
      record('workflow.signal', input);
      // `unknown-slow` answers unknown only after a second, so the page can be changed meanwhile.
      if (options.signal === 'unknown-slow')
        await new Promise((resolve) => setTimeout(resolve, 1000));
      if (options.signal === 'fails')
        return refuse('FORBIDDEN', 'This signal is not allowed.');
      if (options.signal === 'unknown' || options.signal === 'unknown-slow')
        return refuse(
          'UNKNOWN_OUTCOME',
          'The server did not answer in time.',
          'unknown',
        );
      if (options.signal === 'unknown-recorded') {
        stub.follow.push('workflow-execution-signaled', {
          signalName: (input as { name: string }).name,
        });
        return refuse(
          'UNKNOWN_OUTCOME',
          'The server did not answer in time.',
          'unknown',
        );
      }
      stub.follow.push('workflow-execution-signaled', {
        signalName: (input as { name: string }).name,
      });
      return { data: { outcome: 'accepted' as const, observation: {} } };
    },
    'workflow.update': (input) => {
      record('workflow.update', input);
      const asked = input as { updateId: string };
      const mode = options.update ?? 'accepted';
      if (mode === 'conflict')
        return refuse(
          'CONFLICT',
          'The write identity is already bound to different inputs.',
        );
      if (mode === 'unknown')
        return refuse(
          'UNKNOWN_OUTCOME',
          'The server did not answer in time.',
          'unknown',
        );
      if (mode === 'rejected' || mode === 'failed-after-accepted') {
        if (mode === 'failed-after-accepted')
          stub.follow.push('workflow-execution-update-accepted', {
            protocolInstanceId: asked.updateId,
          });
        return {
          data: {
            stage: 'completed' as const,
            execution: execution(),
            updateId: asked.updateId,
            observation: {},
            outcome: {
              type: 'failure' as const,
              failure: {
                message: 'The order has already shipped.',
                info: { type: 'unspecified' as const },
              },
            },
          },
        };
      }
      if (receipt === 'none-found') receipt = 'accepted';
      stub.follow.push('workflow-execution-update-accepted', {
        protocolInstanceId: asked.updateId,
      });
      return {
        data:
          mode === 'completed'
            ? {
                stage: 'completed' as const,
                execution: execution(),
                updateId: asked.updateId,
                observation: {},
                outcome: {
                  type: 'success' as const,
                  payloads: [jsonPayload({ amended: true })],
                },
              }
            : {
                stage: 'accepted' as const,
                execution: execution(),
                updateId: asked.updateId,
                observation: {},
              },
      };
    },
    'receipt.inspect-write': (input) => {
      record('receipt.inspect-write', input);
      if (receipt === 'not-configured')
        return refuse('INVALID_INPUT', 'Unknown operation.');
      if (receipt === 'forbidden')
        return refuse(
          'FORBIDDEN',
          'This receipt store belongs to another principal.',
        );
      return {
        data:
          receipt === 'none-found'
            ? { state: 'not-found' as const }
            : {
                state: receipt,
                observedAt: Date.UTC(2026, 10, 6, 17, 5, 0),
                evidence: 'local-receipt' as const,
              },
      };
    },
    'receipt.reconcile': (input) => {
      record('receipt.reconcile', input);
      const asked = input as { receipt: { updateId: string } };
      return {
        data:
          receipt === 'prepared'
            ? { state: 'unresolved' as const, reason: 'not-found' as const }
            : {
                state: 'observed-update' as const,
                update: {
                  stage: 'completed' as const,
                  execution: execution(),
                  updateId: asked.receipt.updateId,
                  observation: {},
                  outcome: { type: 'success' as const, payloads: [] },
                },
              },
      };
    },
    ...options.handlers,
  };
  return {
    ...stub,
    handlers,
    sent: (operation) =>
      stub.calls
        .filter((call) => call.operation === operation)
        .map((call) => call.input),
  };
}

/** Opens the Messages tab of a run the stubbed application reads. */
export async function openMessages(
  page: Page,
  options: MessageStubOptions & { search?: string } = {},
): Promise<{ stub: MessageStub; requests: Envelope[] }> {
  const { search, ...rest } = options;
  const stub = messageRun(rest);
  const installed = await installGatewayStub(page, stub.handlers);
  await visit(page, messagesPath(search));
  return { stub, requests: installed.requests };
}

/** The number of operations of one id a page has sent so far. */
export const sent = (requests: readonly Envelope[], operation: string) =>
  requests.filter((request) => request.operation === operation).length;
