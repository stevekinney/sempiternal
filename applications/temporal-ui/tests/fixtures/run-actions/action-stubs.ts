// The runs the Actions specs act on: a run (open, paused, closed), what the host says about each call,
// the reset points the History pages into, the builds of the run's deployment and who polls them, a
// sealed plan for each reviewed action, and what each command does to the run. A command the stub
// accepts changes what the next `workflow.describe` answers (a terminated run reads Terminated, a
// paused one reads Paused), so "seen in Describe" is a fact the page observes and not one a spec
// asserts. Every answer is validated against the gateway's own schemas.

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
  resetRunId,
  runHandlers,
  runId,
  runPath,
  timelineOf,
  workflowId,
  type RunScenario,
  type RunStub,
} from '../run-now/run-stubs.ts';

export const actionsPath = (query = '') => `${runPath()}/actions${query}`;

const execution = (id = runId) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId,
  runId: id,
});

export const digest = 'e'.repeat(64);
export const reason = 'Requested from the Temporal UI';
const planMinutes = 5 * 60_000;

/** The calls the page asks the host about, by operation. */
export type CallKind =
  | 'disabled'
  | 'unsupported'
  | 'forbidden'
  | 'host-configuration-required'
  | 'plan-required';

export type CommandOutcome = 'ok' | 'unknown' | 'refused' | 'disabled';

export type ActionStubOptions = {
  run?: RunScenario;
  /** What `connection.capabilities` says for every call that is not named in `held`. */
  dispatch?: 'direct' | 'review-plan-required';
  /** A call the host holds back, by operation id. */
  held?: Record<string, CallKind>;
  /** What a sealed plan does when it is applied. */
  plan?: 'ok' | 'expired' | 'changed';
  /** How each command answers. */
  commands?: Record<string, CommandOutcome>;
  /** The builds of the run's deployment the polling workers are on. */
  pollerBuilds?: string[];
  /** The task queue's pollers cannot be read (`fails`), or are read and name no build (`unnamed`). */
  pollers?: 'fails' | 'unnamed';
  /** The builds the deployment lists, as `[build, status]`. */
  builds?: [string, string][];
  /** The reset points call fails with this code. */
  resetPointsFail?: string;
  /** The History call fails with this code, after the reset points answered. */
  historyFail?: string;
  /** Exports fail with this code. */
  exportFail?: string;
};

type Mutable = {
  status: RunScenario['status'];
  deleted: boolean;
  resetRunId: string | undefined;
  override:
    | { type: 'none' }
    | { type: 'auto-upgrade' }
    | { type: 'pinned' | 'one-time'; buildId: string };
  buildId: string;
};

export type ActionStub = RunStub & {
  /** Every request, in order, so a spec reads what the page sent. */
  sent(operation: string): unknown[];
  /** What the stub holds as the run's state now. */
  state: Mutable;
};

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

const cursorOf = (eventId: string) => Buffer.from(eventId).toString('base64');
const afterOf = (cursor: string | undefined) =>
  cursor === undefined ? 0 : Number(Buffer.from(cursor, 'base64').toString());

export const defaultBuilds: [string, string][] = [
  ['2026.11.3', 'current'],
  ['2026.11.2', 'draining'],
  ['2026.10.9', 'drained'],
];
const statusCodes: Record<string, number> = {
  inactive: 1,
  current: 2,
  ramping: 3,
  draining: 4,
  drained: 5,
};

/** Handlers for a run that takes actions. */
export function actionRun(options: ActionStubOptions = {}): ActionStub {
  const initial: RunScenario = options.run ?? {
    status: 'running',
    versioning: {
      deployment: 'orders',
      buildId: '2026.11.2',
      behavior: 'auto-upgrade',
    },
  };
  const seeded = initial.versioning;
  const state: Mutable = {
    status: initial.status,
    deleted: false,
    resetRunId: initial.resetRunId,
    override:
      seeded?.override === 'auto-upgrade'
        ? { type: 'auto-upgrade' }
        : seeded?.override === 'pinned' || seeded?.override === 'one-time'
          ? {
              type: seeded.override,
              buildId: seeded.overrideBuild ?? seeded.buildId,
            }
          : { type: 'none' },
    buildId: seeded?.buildId ?? '2026.11.2',
  };
  const calls: RunStub['calls'] = [];
  const record = (operation: string, input: unknown) =>
    calls.push({ operation, input });

  // The run as it stands now: the stub's own reading of the scenario, re-made when a command changes it.
  const stubs = new Map<string, RunStub>();
  const scenarioNow = (): RunScenario => ({
    ...initial,
    status: state.status,
    ...(state.status === 'paused' ? { blocker: 'paused' as const } : {}),
    ...(state.resetRunId === undefined ? {} : { resetRunId: state.resetRunId }),
    ...(initial.versioning === undefined
      ? {}
      : {
          versioning: {
            deployment: initial.versioning.deployment,
            behavior: initial.versioning.behavior,
            buildId: state.buildId,
            ...(state.override.type === 'none'
              ? {}
              : state.override.type === 'auto-upgrade'
                ? { override: 'auto-upgrade' as const, overrideBy: 'you' }
                : {
                    override: state.override.type,
                    overrideBuild: state.override.buildId,
                    overrideBy: 'you',
                  }),
          },
        }),
  });
  const stubNow = () => {
    const scenario = scenarioNow();
    const key = JSON.stringify(scenario);
    let found = stubs.get(key);
    if (found === undefined) {
      found = runHandlers(scenario);
      stubs.set(key, found);
    }
    return found;
  };
  const base = runHandlers(initial);
  const delegated = Object.fromEntries(
    Object.keys(base.handlers)
      .filter((operation) => operation !== 'namespace.list')
      .map((operation) => [
        operation,
        async (input: unknown) => {
          record(operation, input);
          if (state.deleted && operation === 'workflow.describe')
            return refuse('NOT_FOUND', 'Workflow execution not found.');
          const handler = stubNow().handlers[operation];
          if (handler === undefined) throw new Error(`no ${operation}`);
          return handler(input);
        },
      ]),
  ) as StubHandlers;

  const outcome = (operation: string): CommandOutcome =>
    options.commands?.[operation] ?? 'ok';
  const direct =
    (operation: string, apply: (input: any) => void): StubHandlers[string] =>
    (input) => {
      record(operation, input);
      const how = outcome(operation);
      if (how === 'unknown')
        return refuse(
          'UNKNOWN_OUTCOME',
          'The server did not answer in time.',
          'unknown',
        );
      if (how === 'refused')
        return refuse('FORBIDDEN', 'This call is not allowed.');
      if (how === 'disabled')
        return refuse(
          'DISABLED',
          'Workflow pause is disabled for this namespace.',
          'rejected',
        );
      apply(input);
      return { data: { outcome: 'accepted' as const, observation: {} } };
    };

  const open = () => state.status === 'running' || state.status === 'paused';
  const plan = (request: unknown) => {
    const expired = options.plan === 'expired';
    const preparedAt = expired ? Date.now() - 2 * planMinutes : Date.now();
    return {
      version: 1,
      connectionId,
      request,
      selection: { type: 'exact', count: 1 },
      preconditions: [],
      preparedAt,
      expiresAt: preparedAt + planMinutes,
      limitations: [],
      digest,
    };
  };
  const timeline = () => timelineOf(scenarioNow());
  const eligible = new Set([6, 7, 8, 9]);
  const header = (event: ReturnType<typeof timelineOf>['events'][number]) => ({
    eventId: event.eventId,
    type: event.type,
    eventType: event.eventType,
    eventTime: event.eventTime,
  });

  const handlers: StubHandlers = {
    ...delegated,
    'workflow.reset-points': (input) => {
      record('workflow.reset-points', input);
      if (options.resetPointsFail !== undefined)
        return refuse(options.resetPointsFail, 'The server did not answer.');
      const asked = input as { cursor?: string; pageSize?: number };
      const { events } = timeline();
      const after = afterOf(asked.cursor);
      const page = events
        .filter((event) => Number(event.eventId) > after)
        .slice(0, asked.pageSize ?? 10);
      const last = page.at(-1);
      const more =
        last !== undefined &&
        Number(last.eventId) < Number(events.at(-1)?.eventId);
      return {
        data: {
          execution: execution(),
          points: page.flatMap((event, index) =>
            eligible.has(event.eventType)
              ? [
                  {
                    boundary: header(event),
                    ...(page[index - 1] === undefined
                      ? {}
                      : { previous: header(page[index - 1]!) }),
                    ...(page[index + 1] === undefined
                      ? {}
                      : { next: header(page[index + 1]!) }),
                  },
                ]
              : [],
          ),
          ...(more && last !== undefined
            ? { cursor: cursorOf(last.eventId) }
            : {}),
        },
      };
    },
    'history.page': (input) => {
      const handler = stubNow().handlers['history.page'];
      record('history.page', input);
      if (options.historyFail !== undefined)
        return refuse(options.historyFail, 'The server did not answer.');
      if (handler === undefined) throw new Error('no history');
      return handler(input);
    },
    'connection.capabilities': (input) => {
      record('connection.capabilities', input);
      return {
        data: {
          observedAt: Date.now(),
          checks: (input as { checks: { operation: string }[] }).checks.map(
            ({ operation }) => {
              const kind = options.held?.[operation];
              if (kind === 'host-configuration-required')
                return {
                  operation,
                  installation: kind,
                  authorization: 'not-applicable' as const,
                };
              const installed = {
                operation,
                installation: 'installed' as const,
              };
              if (kind === 'forbidden')
                return { ...installed, authorization: 'forbidden' as const };
              if (kind === 'disabled' || kind === 'unsupported')
                return {
                  ...installed,
                  authorization: 'allowed' as const,
                  capability: {
                    state: kind,
                    reason:
                      kind === 'disabled'
                        ? 'The host turned this call off.'
                        : 'The server does not support it.',
                  },
                };
              return {
                ...installed,
                authorization: 'allowed' as const,
                capability: {
                  state: 'supported' as const,
                  maturity: 'stable' as const,
                },
                dispatch:
                  kind === 'plan-required'
                    ? ('review-plan-required' as const)
                    : (options.dispatch ?? ('direct' as const)),
              };
            },
          ),
        },
      };
    },
    'plan.prepare': (input) => {
      record('plan.prepare', input);
      return { data: plan((input as { request: unknown }).request) };
    },
    'plan.show': (input) => {
      record('plan.show', input);
      return { data: (input as { plan: unknown }).plan };
    },
    'plan.apply': (input) => {
      record('plan.apply', input);
      if (options.plan === 'changed')
        return refuse(
          'CONFLICT',
          'The reviewed state changed before apply.',
          'not-dispatched',
        );
      const { plan: applied } = input as {
        plan: { request: { operation: string } };
      };
      const operation = applied.request.operation;
      if (operation === 'workflow.terminate') state.status = 'terminated';
      if (operation === 'workflow.delete') state.deleted = true;
      return { data: { outcome: 'accepted' as const, observation: {} } };
    },
    'workflow.reset-plan': (input) => {
      record('workflow.reset-plan', input);
      const asked = input as {
        execution: ReturnType<typeof execution>;
        requestId: string;
        reason: string;
        workflowTaskFinishEventId: string;
      };
      const boundary = timeline().events.find(
        (event) => event.eventId === asked.workflowTaskFinishEventId,
      );
      if (boundary === undefined)
        return refuse('INVALID_INPUT', 'No such event.');
      const expired = options.plan === 'expired';
      const observedAt = expired ? Date.now() - 2 * planMinutes : Date.now();
      return {
        data: {
          version: 1,
          prepared: {
            source: execution(),
            current: execution(),
            currentStatus: open() ? 'running' : state.status,
            currentStatusCode: open() ? 1 : 2,
            boundary: {
              eventId: boundary.eventId,
              eventType: boundary.eventType,
              eventTime: boundary.eventTime,
            },
            input: { ...asked, observedCurrentRunId: runId },
            observedAt,
            capability: { state: 'supported', maturity: 'stable' },
            authorization: 'allowed',
            guaranteed: [
              'A successful reset creates a new run at the selected Workflow Task boundary.',
            ],
            unknown: [
              'The current run can change between the final check and dispatch.',
              'Future handler and external effects depend on the new execution.',
            ],
          },
          expiresAt: observedAt + planMinutes,
          digest,
        },
      };
    },
    'workflow.apply-reset-plan': (input) => {
      record('workflow.apply-reset-plan', input);
      // The reset gateway's own sentence, which is not the one `plan.apply` sends.
      if (options.plan === 'changed')
        return refuse(
          'CONFLICT',
          'The Workflow state changed after the plan was prepared.',
          'not-dispatched',
        );
      state.resetRunId = resetRunId;
      if (open()) state.status = 'terminated';
      return {
        data: {
          outcome: 'accepted' as const,
          observation: {},
          execution: execution(resetRunId),
        },
      };
    },
    'workflow.reset': (input) => {
      record('workflow.reset', input);
      state.resetRunId = resetRunId;
      if (open()) state.status = 'terminated';
      return {
        data: {
          outcome: 'accepted' as const,
          observation: {},
          execution: execution(resetRunId),
        },
      };
    },
    'workflow.request-cancellation': direct(
      'workflow.request-cancellation',
      () => undefined,
    ),
    'workflow.terminate': direct('workflow.terminate', () => {
      state.status = 'terminated';
    }),
    'workflow.delete': direct('workflow.delete', () => {
      state.deleted = true;
    }),
    'workflow.pause': direct('workflow.pause', () => {
      state.status = 'paused';
    }),
    'workflow.resume': direct('workflow.resume', () => {
      state.status = 'running';
    }),
    'workflow.change-version': direct(
      'workflow.change-version',
      (input: {
        override:
          | { type: 'clear' }
          | { type: 'auto-upgrade' }
          | { type: 'pinned' | 'one-time'; buildId: string };
      }) => {
        const { override } = input;
        if (override.type === 'clear') state.override = { type: 'none' };
        else if (override.type === 'auto-upgrade')
          state.override = { type: 'auto-upgrade' };
        else if (override.type === 'pinned')
          state.override = { type: 'pinned', buildId: override.buildId };
        // A one-time move clears itself once a workflow task has run on the build.
        else if (
          (options.pollerBuilds ?? defaultPollers).includes(override.buildId)
        ) {
          state.override = { type: 'none' };
          state.buildId = override.buildId;
        } else state.override = { type: 'one-time', buildId: override.buildId };
      },
    ),
    'history.export': (input) => {
      record('history.export', input);
      if (options.exportFail !== undefined)
        return refuse(options.exportFail, 'The server did not answer.');
      return {
        data: {
          version: 1 as const,
          mode: 'encoded' as const,
          execution: execution(),
          metadata: {
            workflowBundle: 'orders@2026.11.3',
            dataConverter: 'default',
            sdkVersion: 'typescript-1.11.0',
          },
          history: {
            events: timeline().events.map((event) => ({ ...event })),
          },
        },
      };
    },
    'history.export-diagnostic': (input) => {
      record('history.export-diagnostic', input);
      if (options.exportFail !== undefined)
        return refuse(options.exportFail, 'The server did not answer.');
      return {
        data: {
          version: 1 as const,
          mode: 'redacted-diagnostic' as const,
          replayable: false as const,
          execution: execution(),
          source: 'history' as const,
          manifest: {
            strategy: 'allowlisted-event-metadata' as const,
            retainedEventFields: ['eventId', 'eventType', 'eventTime'] as [
              'eventId',
              'eventType',
              'eventTime',
            ],
          },
          timeline: timeline().events.map((event) => ({
            eventId: event.eventId,
            eventType: event.eventType,
            eventTime: event.eventTime,
          })),
        },
      };
    },
    'deployment.describe': (input) => {
      record('deployment.describe', input);
      const listed = options.builds ?? defaultBuilds;
      return {
        data: {
          conflictToken: Buffer.from('token').toString('base64'),
          workerDeploymentInfo: {
            name: 'orders',
            versionSummaries: listed.map(([build, status]) => ({
              deploymentVersion: { deployment: 'orders', buildId: build },
              status,
              statusCode: statusCodes[status] ?? 0,
              drainage: { type: 'unreported' as const },
            })),
          },
          routing: {
            current: {
              type: 'version' as const,
              deployment: 'orders',
              buildId:
                listed.find(([, status]) => status === 'current')?.[0] ??
                '2026.11.3',
            },
            ramp: { type: 'inactive' as const },
          },
          observation: {},
        },
      };
    },
    'task-queue.section': (input) => {
      record('task-queue.section', input);
      if (options.pollers === 'fails')
        return refuse('UNAVAILABLE', 'The server did not answer.');
      if (options.pollers === 'unnamed')
        return {
          data: {
            section: 'pollers' as const,
            pollers: [
              { identity: 'worker@lab-1', ratePerSecond: 0, observation: {} },
            ],
          },
        };
      return {
        data: {
          section: 'pollers' as const,
          pollers: (options.pollerBuilds ?? defaultPollers).map(
            (build, index) => ({
              identity: `worker@lab-${index + 1}`,
              ratePerSecond: 0,
              observation: { deploymentOptions: { buildId: build } },
            }),
          ),
        },
      };
    },
    ...namespaceList(),
  };
  return {
    ...base,
    handlers,
    calls,
    state,
    sent: (operation) =>
      calls
        .filter((call) => call.operation === operation)
        .map((call) => call.input),
  };
}

const defaultPollers = ['2026.11.2', '2026.11.3'];

function namespaceList(): StubHandlers {
  return {
    'namespace.list': () => ({
      data: {
        entries: [
          {
            namespaceInfo: {
              id: 'id-0',
              name: namespace,
              description: '',
              ownerEmail: '',
              state: 'registered',
              stateCode: 1,
            },
            isGlobal: false,
            historyArchival: { state: 'disabled', stateCode: 1 },
            visibilityArchival: { state: 'disabled', stateCode: 1 },
            observation: {},
          },
        ],
        observation: {},
      },
    }),
  };
}

/** Opens the Actions tab of a run the stubbed application reads. */
export async function openActions(
  page: Page,
  options: ActionStubOptions & { search?: string } = {},
): Promise<{ stub: ActionStub; requests: Envelope[] }> {
  const { search, ...rest } = options;
  const stub = actionRun(rest);
  const installed = await installGatewayStub(page, stub.handlers);
  await visit(page, actionsPath(search));
  return { stub, requests: installed.requests };
}

/** The requests of one operation a page has sent so far, in order. */
export const requestsOf = (requests: readonly Envelope[], operation: string) =>
  requests.filter((request) => request.operation === operation);
