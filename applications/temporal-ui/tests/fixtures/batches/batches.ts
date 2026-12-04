// Stubbed batch jobs and the gateway handlers that serve them, validated against each operation's
// output schema by the stub, so a drifting fixture throws. `batch.list` names a job and its state;
// `batch.describe` adds the counts and the target, and the operation, the identity and the reason
// only in its raw `observation`.

import type { StubHandlers } from '../../support/gateway-stub.ts';
import { attributesHandler } from '../executions/stub-data.ts';

const second = (iso: string) => ({
  seconds: String(Date.parse(iso) / 1000),
  nanos: 0,
});
const uuid = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export type StubBatch = {
  id: string;
  operationType: number;
  state: 'running' | 'completed' | 'failed';
  total: number;
  completed: number;
  failed: number;
  startedAt: string;
  closedAt?: string;
  startedBy: string;
  reason: string;
  target:
    | { type: 'query'; query: string }
    | { type: 'exact'; count: number }
    | { type: 'unreported' };
};

const stateCode = { running: 1, completed: 2, failed: 3 } as const;

export const running: StubBatch = {
  id: 'terminate-stuck-approvals',
  operationType: 1,
  state: 'running',
  total: 60,
  completed: 40,
  failed: 1,
  startedAt: '2026-11-20T21:36:00Z',
  startedBy: 'oncall@host-3',
  reason: 'Approvals stuck behind the card-processor outage',
  target: {
    type: 'query',
    query:
      "WorkflowType = 'order' AND ExecutionStatus = 'Running' AND StartTime < '2026-11-19'",
  },
};
export const finished: StubBatch = {
  id: 'cancel-stale-subscriptions',
  operationType: 2,
  state: 'completed',
  total: 1204,
  completed: 1204,
  failed: 0,
  startedAt: '2026-11-20T14:05:00Z',
  closedAt: '2026-11-20T14:19:00Z',
  startedBy: 'pricing@host-1',
  reason: 'Quarterly price change',
  target: { type: 'exact', count: 3 },
};
export const withFailures: StubBatch = {
  ...finished,
  id: 'terminate-orphans',
  operationType: 1,
  total: 20,
  // Temporal's complete count is the runs that succeeded: 17 succeeded and 3 failed, 20 handled.
  completed: 17,
  failed: 3,
  state: 'completed',
  startedAt: '2026-11-19T10:00:00Z',
  closedAt: '2026-11-19T10:06:00Z',
};
export const all = [running, finished];

export const listEntry = (batch: StubBatch) => ({
  jobId: batch.id,
  state: batch.state,
  stateCode: stateCode[batch.state],
  startedAt: second(batch.startedAt),
  ...(batch.closedAt === undefined ? {} : { closedAt: second(batch.closedAt) }),
  observation: {},
});

export const describeData = (batch: StubBatch) => ({
  jobId: batch.id,
  state: batch.state,
  stateCode: stateCode[batch.state],
  totalOperationCount: String(batch.total),
  completeOperationCount: String(batch.completed),
  failureOperationCount: String(batch.failed),
  target:
    batch.target.type === 'query'
      ? { type: 'query' as const, query: batch.target.query }
      : batch.target.type === 'exact'
        ? {
            type: 'exact' as const,
            executions: Array.from(
              { length: batch.target.count },
              (_, index) => ({
                type: 'workflow' as const,
                typeCode: 1,
                businessId: `subscription-${index + 1}`,
                runId: uuid(index + 1),
              }),
            ),
          }
        : { type: 'unreported' as const },
  observation: {
    jobId: batch.id,
    operationType: batch.operationType,
    state: stateCode[batch.state],
    startTime: second(batch.startedAt),
    ...(batch.closedAt === undefined
      ? {}
      : { closeTime: second(batch.closedAt) }),
    identity: batch.startedBy,
    reason: batch.reason,
  },
});

export const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});
export const notFound = {
  error: {
    code: 'NOT_FOUND',
    message: 'No such batch.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
} as const;
export const accepted = () => ({
  data: { outcome: 'accepted', observation: {} },
});

export function capabilities(
  verdict:
    | { dispatch: 'direct' | 'review-plan-required' }
    | { authorization: 'forbidden' }
    | { capability: 'unsupported' },
): StubHandlers[string] {
  return (input) => ({
    data: {
      observedAt: Date.now(),
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) => ({
          operation,
          installation: 'installed' as const,
          authorization:
            'authorization' in verdict
              ? ('forbidden' as const)
              : ('allowed' as const),
          ...('authorization' in verdict
            ? {}
            : {
                capability:
                  'capability' in verdict
                    ? {
                        state: verdict.capability,
                        reason: 'The connected server does not support it.',
                      }
                    : {
                        state: 'supported' as const,
                        maturity: 'stable' as const,
                      },
              }),
          ...('dispatch' in verdict ? { dispatch: verdict.dispatch } : {}),
        }),
      ),
    },
  });
}

export const digest =
  '3b1d0c8a7e6f45d29a8b7c6d5e4f30211a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d';

type Selection =
  | { type: 'exact'; count: number }
  | { type: 'frozen-query'; count: number; query: string }
  | { type: 'live-query'; query: string };

/**
 * The sealed plan `plan.prepare` returns: a frozen query becomes the exact runs the host read, a
 * live one stays a query, and a query the host cannot freeze is refused with its own message.
 */
export function planHandlers(options: {
  apply: StubHandlers[string];
  /** How many runs a frozen query selects; `'too-large'` and `0` are the host's two refusals. */
  frozen?: number | 'too-large';
}): StubHandlers {
  const frozen = options.frozen ?? 12;
  return {
    'plan.prepare': (input) => {
      const { request, queryMode } = input as {
        request: {
          operation: string;
          input: { target?: { type: string; query?: string } };
        };
        queryMode?: 'freeze' | 'live';
      };
      const refuse = (message: string) => ({
        error: {
          code: 'INVALID_INPUT' as const,
          message,
          retry: 'do-not-retry' as const,
          outcome: 'not-dispatched' as const,
        },
      });
      let selection: Selection = { type: 'exact', count: 1 };
      let sealed: unknown = request;
      if (request.operation === 'batch.start') {
        const query = request.input.target?.query ?? '';
        if (queryMode === 'live') selection = { type: 'live-query', query };
        else {
          if (frozen === 'too-large')
            return refuse(
              'The query exceeds the bounded batch review. Narrow the query or explicitly review it as a live query.',
            );
          if (frozen === 0) return refuse('The query selected no exact runs.');
          selection = { type: 'frozen-query', count: frozen, query };
          sealed = {
            ...request,
            input: {
              ...request.input,
              target: {
                type: 'exact',
                executions: Array.from({ length: frozen }, (_, index) => ({
                  kind: 'workflow-execution',
                  connectionId: 'local',
                  namespace: 'default',
                  workflowId: `order-ord-${String(41 + index).padStart(3, '0')}`,
                  runId: uuid(index + 1),
                })),
              },
            },
          };
        }
      }
      return {
        data: {
          version: 1,
          connectionId: 'local',
          request: sealed,
          selection,
          preconditions: [],
          preparedAt: Date.now(),
          expiresAt: Date.now() + 5 * 60_000,
          limitations: [],
          digest,
        },
      };
    },
    'plan.show': (input) => ({ data: (input as { plan: unknown }).plan }),
    'plan.apply': options.apply,
  };
}

/** What the host's receipt store holds for a job. */
export type Held = 'none-found' | 'prepared' | 'accepted' | 'not-configured';
export function receiptHandlers(
  held: Held,
  batch: StubBatch = running,
): StubHandlers {
  return {
    'receipt.inspect-write': () =>
      held === 'not-configured'
        ? {
            error: {
              code: 'INVALID_INPUT',
              message: 'This host keeps no write receipts.',
              retry: 'do-not-retry',
              outcome: 'not-dispatched',
            },
          }
        : held === 'none-found'
          ? { data: { state: 'not-found' } }
          : {
              data: {
                state: held,
                observedAt: Date.now(),
                evidence: 'local-receipt',
              },
            },
    'receipt.reconcile': () => ({
      data: { state: 'observed-batch', batch: describeData(batch) },
    }),
  };
}

export function batchHandlers(batches: StubBatch[] = all): StubHandlers {
  return {
    'connection.capabilities': capabilities({
      dispatch: 'review-plan-required',
    }),
    'batch.list': () => ({ data: listing(batches.map(listEntry)) }),
    'batch.describe': (input) => {
      const { jobId } = input as { jobId: string };
      const found = batches.find((entry) => entry.id === jobId);
      return found === undefined ? notFound : { data: describeData(found) };
    },
    ...attributesHandler(),
    ...receiptHandlers('none-found'),
  };
}
