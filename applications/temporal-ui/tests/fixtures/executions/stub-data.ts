// The gateway answers the Executions specs share. Shapes are validated against the operation
// output schemas by the gateway stub, so a stub that drifts from the contract throws.

import {
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export const namespace = 'orders';
export const path = `/connections/local/namespaces/${namespace}/executions`;

const encode = (text: string) => Buffer.from(text, 'utf8').toString('base64');

/** A run id the schema accepts, made from a counter so a spec can name the run it means. */
export const runIdOf = (counter: number) =>
  `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;

/** A Search Attribute value as the server reports it on a row: a json/plain payload. */
export const payload = (value: unknown) => ({
  metadata: { encoding: encode('json/plain') },
  data: encode(JSON.stringify(value)),
});

type EntryOptions = {
  workflowId: string;
  run?: number;
  type?: string;
  status?:
    | 'running'
    | 'completed'
    | 'failed'
    | 'canceled'
    | 'terminated'
    | 'timed-out';
  startedSecondsAgo?: number;
  tookSeconds?: number;
  attributes?: Record<string, unknown>;
};

const statusCodes = {
  running: 1,
  completed: 2,
  failed: 3,
  canceled: 4,
  terminated: 5,
  'timed-out': 7,
} as const;

/** One `workflow.search` entry. */
export function entry(options: EntryOptions) {
  const status = options.status ?? 'running';
  const started =
    Math.floor(Date.now() / 1000) - (options.startedSecondsAgo ?? 3_600);
  return {
    execution: {
      kind: 'workflow-execution' as const,
      connectionId: 'local',
      namespace,
      workflowId: options.workflowId,
      runId: runIdOf(options.run ?? 1),
    },
    status,
    statusCode: statusCodes[status],
    workflowType: options.type ?? 'order',
    startTime: { seconds: String(started), nanos: 0 },
    ...(status === 'running'
      ? {}
      : {
          closeTime: {
            seconds: String(started + (options.tookSeconds ?? 12)),
            nanos: 0,
          },
        }),
    observation: {
      searchAttributes: {
        indexedFields: Object.fromEntries(
          Object.entries(options.attributes ?? {}).map(([name, value]) => [
            name,
            payload(value),
          ]),
        ),
      },
    },
  };
}

/** `count` orders, numbered from `from`, in a mix of statuses. */
export function orders(count: number, from = 1) {
  const statuses = [
    'running',
    'completed',
    'failed',
    'completed',
    'terminated',
  ] as const;
  return Array.from({ length: count }, (_, index) => {
    const number = from + index;
    return entry({
      workflowId: `order-${number}`,
      run: number,
      type: 'order',
      status: statuses[number % statuses.length] as (typeof statuses)[number],
      startedSecondsAgo: 600 + number * 90,
      tookSeconds: 5 + number,
    });
  });
}

export const cursorOf = (page: number) => encode(`page-${page}`);

type SearchRequest = {
  criteria: { namespace: string; query: string };
  cursor?: string;
  pageSize?: number;
};

/** `workflow.search` over pages. `pages[0]` is the first page; each page but the last has a cursor. */
export function searchPages(
  pages: readonly (readonly unknown[])[],
  calls: SearchRequest[] = [],
): StubHandlers {
  return {
    'workflow.search': (input) => {
      const request = input as SearchRequest;
      calls.push(request);
      const index =
        request.cursor === undefined
          ? 0
          : pages.findIndex(
              (_, page) => cursorOf(page + 1) === request.cursor,
            ) + 1;
      const next = index + 1 < pages.length ? cursorOf(index + 1) : undefined;
      return {
        data: {
          entries: pages[index] ?? [],
          ...(next === undefined ? {} : { cursor: next }),
        },
      };
    },
  };
}

/** `workflow.search` that answers a query with the rows a function picks, or an error. */
export function searchBy(
  answer: (query: string) => StubAnswer,
  calls: SearchRequest[] = [],
): StubHandlers {
  return {
    'workflow.search': (input) => {
      const request = input as SearchRequest;
      calls.push(request);
      return answer(request.criteria.query);
    },
  };
}

export function countHandler(
  counts: (query: string) => number = () => 42,
  calls: string[] = [],
): StubHandlers {
  return {
    'workflow.count': (input) => {
      const { criteria } = input as { criteria: { query: string } };
      calls.push(criteria.query);
      return {
        data: {
          count: String(counts(criteria.query)),
          groups: [],
          observation: {},
        },
      };
    },
  };
}

const systemAttributes = {
  WorkflowId: 'keyword',
  WorkflowType: 'keyword',
  RunId: 'keyword',
  ExecutionStatus: 'keyword',
  StartTime: 'datetime',
  CloseTime: 'datetime',
  HistoryLength: 'integer',
  TaskQueue: 'keyword',
  TemporalScheduledById: 'keyword',
  TemporalWorkerDeploymentVersion: 'keyword',
  TemporalReportedProblems: 'keyword-list',
  BuildIds: 'keyword-list',
} as const;

export const customAttributes = {
  CustomerId: 'keyword',
  OrderTotal: 'double',
  Region: 'keyword',
  OrderNotes: 'text',
  IsVip: 'boolean',
  LegacyFlag: 'unknown',
} as const;

export function attributesHandler(
  custom: Record<string, string> = customAttributes,
): StubHandlers {
  return {
    'namespace.search-attributes': () => ({
      data: {
        systemAttributes,
        customAttributes: custom,
        storageSchema: {},
        observation: {},
      },
    }),
  };
}

/**
 * `connection.capabilities` for the calls the page proposes. With `views: false` the host has no
 * views directory, which the gateway reports as host-configuration-required.
 */
export function capabilityHandler(
  options: { views?: boolean } = {},
): StubHandlers {
  const views = options.views ?? true;
  return {
    'connection.capabilities': (input) => ({
      data: {
        observedAt: Date.now(),
        checks: (input as { checks: { operation: string }[] }).checks.map(
          ({ operation }) =>
            operation.startsWith('view.') && !views
              ? {
                  operation,
                  installation: 'host-configuration-required' as const,
                  authorization: 'not-applicable' as const,
                }
              : {
                  operation,
                  installation: 'installed' as const,
                  authorization: 'allowed' as const,
                  capability: {
                    state: 'supported' as const,
                    maturity: 'stable' as const,
                  },
                  dispatch: 'direct' as const,
                },
        ),
      },
    }),
  };
}

/** The error a host with no application manifest gives `application.describe`. */
export const noManifest: StubHandlers = {
  'application.describe': () => ({
    error: {
      code: 'INVALID_INPUT',
      message: 'Unknown operation.',
      retry: 'do-not-retry',
      outcome: 'not-dispatched',
    },
  }),
};

export const manifestRevision = '2026.11.13-a41c9e2';

/** An application manifest that declares two workflow types, the first with three arguments. */
export function manifestHandler(): StubHandlers {
  const declaration = (
    workflowType: string,
    taskQueues: string[],
    description: string,
    startSchema: Record<string, unknown>,
  ) => ({
    namespace,
    taskQueues,
    description,
    workflowType,
    protocolVersion: '1',
    startSchema,
    messages: [],
  });
  return {
    'application.describe': () => ({
      data: {
        version: 1 as const,
        revision: manifestRevision,
        source: 'orders-operator.mjs',
        provenance: 'project-declared' as const,
        workflows: [
          declaration(
            'order',
            ['orders'],
            'Takes one order from payment to delivery',
            {
              type: 'array',
              items: [
                {
                  type: 'string',
                  title: 'Order ID',
                  pattern: '^ord-[0-9]+$',
                  examples: ['ord-064'],
                },
                {
                  type: 'string',
                  title: 'Customer ID',
                  examples: ['cus-2291'],
                },
                {
                  type: 'number',
                  title: 'Total in dollars',
                  minimum: 0,
                  examples: ['412.50'],
                },
              ],
              additionalItems: false,
              minItems: 3,
              maxItems: 3,
            },
          ),
          declaration(
            'subscription',
            ['billing', 'billing-eu'],
            'Bills one subscription each period',
            {
              type: 'array',
              items: [
                {
                  type: 'string',
                  title: 'Subscription ID',
                  pattern: '^sub-[0-9]+$',
                },
                { type: 'integer', title: 'Days in a period', minimum: 1 },
              ],
              additionalItems: false,
              minItems: 2,
              maxItems: 2,
            },
          ),
        ],
      },
    }),
  };
}

const standaloneStatuses = [
  ['running', 1],
  ['completed', 2],
  ['failed', 3],
] as const;

/**
 * The standalone activity and Nexus operation reads. A number says how many exist: the count
 * answers with it and the list with its first `shown` rows, with a cursor when there are more.
 * `'disabled'` is a server that has not enabled the feature, which refuses both reads.
 */
export function standaloneHandlers(
  activities: number | 'disabled',
  nexus: number | 'disabled',
  shown = 3,
): StubHandlers {
  const refused = (label: string): StubAnswer => ({
    error: {
      code: 'DISABLED',
      message: `${label} are disabled in this namespace.`,
      retry: 'do-not-retry',
      outcome: 'rejected',
    },
  });
  const counted = (value: number | 'disabled', label: string): StubAnswer =>
    value === 'disabled'
      ? refused(label)
      : { data: { count: String(value), groups: [], observation: {} } };
  const listed = (
    value: number | 'disabled',
    label: string,
    row: (index: number) => Record<string, unknown>,
  ): StubAnswer =>
    value === 'disabled'
      ? refused(label)
      : {
          data: {
            entries: Array.from(
              { length: Math.min(value, shown) },
              (_, index) => row(index),
            ),
            ...(value > shown ? { cursor: 'bmV4dA==' } : {}),
            observation: {},
          },
        };
  const scheduledAt = (index: number) => ({
    seconds: String(Math.floor(Date.now() / 1000) - 3_600 * (index + 1)),
    nanos: 0,
  });
  return {
    'standalone-activity.count': () =>
      counted(activities, 'Standalone activities'),
    'standalone-nexus.count': () =>
      counted(nexus, 'Standalone Nexus operations'),
    'standalone-activity.list': () =>
      listed(activities, 'Standalone activities', (index) => {
        const [status, statusCode] =
          standaloneStatuses[index % standaloneStatuses.length]!;
        return {
          activityId: `send-receipt-${index + 1}`,
          runId: runIdOf(300 + index),
          activityType: 'SendReceipt',
          taskQueue: 'orders',
          status,
          statusCode,
          scheduledAt: scheduledAt(index),
          ...(status === 'running'
            ? {}
            : {
                closedAt: {
                  seconds: String(
                    Number(scheduledAt(index).seconds) + 42 * (index + 1),
                  ),
                  nanos: 0,
                },
              }),
          observation: {},
        };
      }),
    'standalone-nexus.list': () =>
      listed(nexus, 'Standalone Nexus operations', (index) => {
        const [status, statusCode] =
          standaloneStatuses[index % standaloneStatuses.length]!;
        return {
          operationId: `settle-${index + 1}`,
          runId: runIdOf(400 + index),
          endpoint: 'payments',
          service: 'billing',
          operation: 'settle',
          status,
          statusCode,
          scheduledAt: scheduledAt(index),
          observation: {},
        };
      }),
  };
}

export const viewSince = 86_400;

export function savedView(name: string, query: string, sinceSeconds?: number) {
  return {
    name,
    preset: { version: 1 as const, criteria: { namespace, query } },
    ...(sinceSeconds === undefined ? {} : { sinceSeconds }),
  };
}

/** The handlers every Executions stub starts from: an orders namespace with views, no manifest. */
export function baseHandlers(overrides: StubHandlers = {}): StubHandlers {
  return {
    'namespace.list': () => ({
      data: {
        entries: ['default', namespace].map((name, index) => ({
          namespaceInfo: {
            id: `id-${index}`,
            name,
            description: '',
            ownerEmail: '',
            state: 'registered' as const,
            stateCode: 1,
          },
          isGlobal: false,
          historyArchival: { state: 'disabled' as const, stateCode: 2 },
          visibilityArchival: { state: 'disabled' as const, stateCode: 2 },
          observation: {},
        })),
        observation: {},
      },
    }),
    ...capabilityHandler(),
    ...attributesHandler(),
    ...countHandler(),
    ...noManifest,
    ...standaloneHandlers(0, 'disabled'),
    'view.list': () => ({
      data: { names: ['recent-failures', 'task-issues'] },
    }),
    ...overrides,
  };
}

/**
 * Everything the Executions page reads, with no runs, for a spec that opens the Executions route
 * as the page the shell sits around and stubs only the shell's own reads. A spec lists its own
 * handlers after these so they win.
 */
export function executionsReadHandlers(): StubHandlers {
  const { 'namespace.list': _namespaces, ...reads } = baseHandlers(
    searchPages([[]]),
  );
  return reads;
}

export type ViewCall = {
  namespace: string;
  name: string;
  pageSize?: number;
  cursor?: string;
  asOf?: number;
  enrichment?: { max: number };
};

export const builtIns = {
  'recent-failures': savedView(
    'recent-failures',
    'ExecutionStatus = "Failed"',
    86_400,
  ),
  'task-issues': savedView(
    'task-issues',
    'ExecutionStatus = "Running" AND TemporalReportedProblems IS NOT NULL',
  ),
};

export const asOf = Date.parse('2026-11-20T21:45:00Z');

/** What a view run reports as the query it ran: the view's query narrowed by its window. */
export function effectiveQueryOf(view: ReturnType<typeof savedView>) {
  const { query } = view.preset.criteria;
  if (view.sinceSeconds === undefined) return query;
  const lower = new Date(asOf - view.sinceSeconds * 1000).toISOString();
  return `(${query}) AND StartTime >= "${lower}"`;
}

/**
 * A store of saved views that `view.list`, `view.get`, `view.run`, `view.save` and `view.delete`
 * all answer from, so a save shows up in the list the way the host would show it.
 */
export function viewStore(
  custom: ReturnType<typeof savedView>[] = [],
  options: {
    rows?: (view: ReturnType<typeof savedView>, call: ViewCall) => unknown[];
    cursorFor?: (
      view: ReturnType<typeof savedView>,
      call: ViewCall,
    ) => string | undefined;
    enriched?: (rows: unknown[], call: ViewCall) => unknown[];
  } = {},
) {
  const saved = new Map(custom.map((view) => [view.name, view]));
  const calls = {
    list: 0,
    run: [] as ViewCall[],
    save: [] as unknown[],
    delete: [] as unknown[],
    export: [] as unknown[],
    import: [] as unknown[],
  };
  const find = (name: string) =>
    saved.get(name) ?? builtIns[name as keyof typeof builtIns];
  const handlers: StubHandlers = {
    'view.list': () => {
      calls.list += 1;
      return {
        data: { names: [...Object.keys(builtIns), ...saved.keys()].sort() },
      };
    },
    'view.run': (input) => {
      const call = input as ViewCall;
      calls.run.push(call);
      const view = find(call.name);
      if (view === undefined)
        return {
          error: {
            code: 'NOT_FOUND',
            message: 'Saved view was not found.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        };
      const rows = options.rows?.(view, call) ?? orders(3);
      const cursor = options.cursorFor?.(view, call);
      return {
        data: {
          entries: rows,
          ...(cursor === undefined ? {} : { cursor }),
          view,
          effectiveQuery: effectiveQueryOf(view),
          asOf: call.asOf ?? asOf,
          enriched: options.enriched?.(rows, call) ?? [],
        },
      };
    },
    'view.save': (input) => {
      calls.save.push(input);
      const view = input as ReturnType<typeof savedView>;
      saved.set(view.name, view);
      return { data: view };
    },
    'view.delete': (input) => {
      calls.delete.push(input);
      const { name } = input as { name: string };
      return { data: { deleted: saved.delete(name) } };
    },
  };
  return { handlers, calls, saved };
}
