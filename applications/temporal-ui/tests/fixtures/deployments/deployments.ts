// Stubbed worker deployments and the gateway handlers that serve them, validated against each
// operation's output schema by the stub, so a drifting fixture throws. The shapes are the ones the
// gateway sends: the typed fields, and the raw `observation` for what the gateway does not name (a
// version's creation time). The numbers are examples. Every time is read against `now`, which a
// spec fixes with `page.clock.setFixedTime`.

import type { OperationOutput, deploymentOperations } from 'sempiternal-web';
import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';

export const connectionId = 'local';
export const namespace = 'default';
export const now = Date.parse('2026-11-20T21:45:00Z');

const second = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

export type StubStatus =
  'ramping' | 'current' | 'draining' | 'drained' | 'inactive';
export type StubVersion = {
  build: string;
  status: StubStatus;
  /** Runs still pinned to it and running, as Visibility counts them. */
  running: number;
  /** Runs pinned to it that failed. */
  failed: number;
  /** When it was created. */
  createdAt: string;
  /** When it drained, for a drained version. */
  drainedAt?: string;
};
export type StubDeployment = {
  name: string;
  versions: StubVersion[];
  /** The share of new runs the ramping version takes. */
  ramp: number;
  managerIdentity?: string;
  /** The task queues its versions poll. */
  taskQueues: string[];
};

export const ramping: StubVersion = {
  build: '2026.11.20',
  status: 'ramping',
  running: 38,
  failed: 2,
  createdAt: '2026-11-20T09:00:00Z',
};
export const current: StubVersion = {
  build: '2026.11.13',
  status: 'current',
  running: 212,
  failed: 5,
  createdAt: '2026-11-13T09:00:00Z',
};
export const draining: StubVersion = {
  build: '2026.11.06',
  status: 'draining',
  running: 14,
  failed: 0,
  createdAt: '2026-11-06T09:00:00Z',
};
export const drained: StubVersion = {
  build: '2026.10.30',
  status: 'drained',
  running: 0,
  failed: 0,
  createdAt: '2026-10-30T09:00:00Z',
  drainedAt: '2026-11-15T12:00:00Z',
};

/** A deployment ramping a new version, with one draining and one drained behind the current one. */
export const orders: StubDeployment = {
  name: 'orders',
  versions: [ramping, current, draining, drained],
  ramp: 25,
  taskQueues: ['orders', 'lab'],
};
export const billing: StubDeployment = {
  name: 'billing',
  versions: [{ ...current }],
  ramp: 0,
  taskQueues: ['billing'],
};
/** A deployment with no versions left: the only one that can be deleted. */
export const retired: StubDeployment = {
  name: 'retired',
  versions: [],
  ramp: 0,
  taskQueues: [],
};
/** A deployment literally named `versions`, to prove the address is not ambiguous. */
export const named: StubDeployment = {
  name: 'versions',
  versions: [{ ...current, build: 'b1' }],
  ramp: 0,
  taskQueues: ['billing'],
};
export const all = [orders, billing];

/** Every deployment, copied, so a spec that changes one leaves the next spec its own. */
export const world = (): StubDeployment[] =>
  structuredClone([orders, billing, retired, named]);

const routingOf = (deployment: StubDeployment) => {
  const target = (build: string) => ({
    type: 'version' as const,
    deployment: deployment.name,
    buildId: build,
  });
  const currentVersion = deployment.versions.find(
    (version) => version.status === 'current',
  );
  const rampingVersion = deployment.versions.find(
    (version) => version.status === 'ramping',
  );
  return {
    current:
      currentVersion === undefined
        ? { type: 'unversioned' as const }
        : target(currentVersion.build),
    ramp:
      rampingVersion === undefined || deployment.ramp === 0
        ? { type: 'inactive' as const }
        : {
            type: 'active' as const,
            target: target(rampingVersion.build),
            percentage: deployment.ramp,
          },
  };
};

const codes = {
  unspecified: 0,
  inactive: 1,
  current: 2,
  ramping: 3,
  draining: 4,
  drained: 5,
} as const;

const summaryOf = (deployment: StubDeployment, version: StubVersion) => ({
  deploymentVersion: { deployment: deployment.name, buildId: version.build },
  status: version.status,
  statusCode: codes[version.status],
  drainage:
    version.status === 'draining' || version.status === 'drained'
      ? {
          type: 'observed' as const,
          status: version.status,
          statusCode: version.status === 'draining' ? 1 : 2,
          lastChecked: second(now),
          lastChanged: second(
            Date.parse(version.drainedAt ?? version.createdAt),
          ),
        }
      : { type: 'unreported' as const },
});

export const tokenOf = (deployment: StubDeployment) =>
  Buffer.from(`token-${deployment.name}-${deployment.ramp}`).toString('base64');

export const describeData = (deployment: StubDeployment) =>
  ({
    conflictToken: tokenOf(deployment),
    workerDeploymentInfo: {
      name: deployment.name,
      ...(deployment.managerIdentity === undefined
        ? {}
        : { managerIdentity: deployment.managerIdentity }),
      versionSummaries: deployment.versions.map((version) =>
        summaryOf(deployment, version),
      ),
    },
    routing: routingOf(deployment),
    observation: {
      workerDeploymentInfo: {
        name: deployment.name,
        versionSummaries: deployment.versions.map((version) => ({
          deploymentVersion: {
            deploymentName: deployment.name,
            buildId: version.build,
          },
          createTime: second(Date.parse(version.createdAt)),
        })),
      },
    },
  }) satisfies OperationOutput<typeof deploymentOperations.describe>;

const statistics = (backlog: number) => ({
  approximateBacklogCount: String(backlog),
  tasksAddRate: 1,
  tasksDispatchRate: 1,
  rateLimitingActive: false,
  observation: {},
});

/** The tasks waiting on a deployment's queues, an example per queue. */
export const backlogOf = (taskQueue: string) =>
  taskQueue === 'orders' ? 1204 : 3;

export const versionData = (
  deployment: StubDeployment,
  version: StubVersion,
  options: { statisticsReported?: boolean } = {},
) =>
  ({
    workerDeploymentVersionInfo: {
      ...summaryOf(deployment, version),
      metadata: {},
    },
    // The first queue is read for workflows and for activities; the others for workflows only.
    taskQueues: deployment.taskQueues.flatMap((name, index) =>
      (index === 0 ? [1, 2] : [1]).map((taskType) => ({
        name,
        taskType,
        report:
          options.statisticsReported === false
            ? { state: 'unreported' as const, byPriority: {} }
            : {
                state: 'reported' as const,
                statistics: statistics(backlogOf(name)),
                byPriority: {},
              },
      })),
    ),
    observation: {},
  }) satisfies OperationOutput<typeof deploymentOperations.describeVersion>;

export const notFound = {
  error: {
    code: 'NOT_FOUND' as const,
    message: 'The deployment is not known to Temporal.',
    retry: 'do-not-retry' as const,
    outcome: 'not-dispatched' as const,
  },
} satisfies StubAnswer;

export const failure = (
  code: 'FORBIDDEN' | 'UNAVAILABLE' | 'UNSUPPORTED' | 'CONFLICT' | 'DISABLED',
  message: string,
): StubAnswer => ({
  error: {
    code,
    message,
    retry: code === 'UNAVAILABLE' ? 'safe-to-retry' : 'do-not-retry',
    outcome:
      code === 'CONFLICT' || code === 'FORBIDDEN'
        ? 'rejected'
        : 'not-dispatched',
  },
});

const listEntry = (deployment: StubDeployment) => ({
  name: deployment.name,
  routing: routingOf(deployment),
  observation: {},
});

export const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

/** The pinned and failed counts Visibility would give for one of the page's queries. */
export function countFor(
  query: string,
  deployments: StubDeployment[],
): number | undefined {
  const match =
    /^TemporalWorkerDeploymentVersion = '([^:']+):([^']+)' AND ExecutionStatus = '(Running|Failed)'$/.exec(
      query,
    );
  if (match === null) return undefined;
  const [, name, build, status] = match;
  const version = deployments
    .find((deployment) => deployment.name === name)
    ?.versions.find((candidate) => candidate.build === build);
  if (version === undefined) return 0;
  return status === 'Running' ? version.running : version.failed;
}

export type Verdict =
  | 'available'
  | 'plan-required'
  | 'forbidden'
  | 'host-configuration'
  | 'unsupported';

/** `connection.capabilities` with a verdict per operation; the rest are available on a direct host. */
export function capabilities(
  verdicts: Record<string, Verdict> = {},
  fallback: Verdict = 'available',
): StubHandlers[string] {
  return (input) => ({
    data: {
      observedAt: Date.now(),
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) => {
          const verdict = verdicts[operation] ?? fallback;
          if (verdict === 'forbidden')
            return {
              operation,
              installation: 'installed' as const,
              authorization: 'forbidden' as const,
            };
          if (verdict === 'host-configuration')
            return {
              operation,
              installation: 'host-configuration-required' as const,
              authorization: 'not-applicable' as const,
            };
          return {
            operation,
            installation: 'installed' as const,
            authorization: 'allowed' as const,
            capability:
              verdict === 'unsupported'
                ? {
                    state: 'unsupported' as const,
                    reason: 'The connected server does not support it.',
                  }
                : { state: 'supported' as const, maturity: 'stable' as const },
            ...(verdict === 'plan-required'
              ? { dispatch: 'review-plan-required' as const }
              : { dispatch: 'direct' as const }),
          };
        },
      ),
    },
  });
}

export const digest =
  '9f3ac1d27b6e4508a1f0c3de82b794a65d0e1f7c3b8a2946e5d1c07fa3b86d24';

/** The sealed plan `plan.prepare` and `plan.show` return for whichever request they were given. */
export function planHandlers(apply: StubHandlers[string]): StubHandlers {
  const plan = (request: unknown) => ({
    version: 1,
    connectionId,
    request,
    selection: { type: 'exact', count: 1 },
    preconditions: [],
    preparedAt: Date.now(),
    expiresAt: Date.now() + 5 * 60_000,
    limitations: [],
    digest,
  });
  return {
    'plan.prepare': (input) => ({
      data: plan((input as { request: unknown }).request),
    }),
    'plan.show': (input) => ({ data: (input as { plan: unknown }).plan }),
    'plan.apply': apply,
  };
}

export const accepted = () => ({
  data: { outcome: 'accepted', observation: {} },
});

/** The acknowledgement `deployment.set-ramping` answers with, which names the token it left behind. */
export const rampSet = () => ({
  data: {
    outcome: 'completed',
    conflictToken: Buffer.from('token-after').toString('base64'),
    observation: {},
  },
});

/**
 * The handlers a deployments page needs on a host that allows direct commands. Each answer is read
 * from the deployments passed in, so a spec that changes one (a ramp set, a version deleted) changes
 * what the next read returns.
 */
export function deploymentHandlers(
  deployments: StubDeployment[] = all,
): StubHandlers {
  const find = (name: string) =>
    deployments.find((deployment) => deployment.name === name);
  return {
    'connection.capabilities': capabilities(),
    'deployment.list': () => ({
      data: listing(deployments.map(listEntry)),
    }),
    'deployment.describe': (input) => {
      const { deployment } = input as { deployment: string };
      const found = find(deployment);
      return found === undefined ? notFound : { data: describeData(found) };
    },
    'deployment.describe-version': (input) => {
      const { deployment, buildId } = input as {
        deployment: string;
        buildId: string;
      };
      const found = find(deployment);
      const version = found?.versions.find(
        (candidate) => candidate.build === buildId,
      );
      return found === undefined || version === undefined
        ? notFound
        : { data: versionData(found, version) };
    },
    'workflow.count': (input) => {
      const { criteria } = input as { criteria: { query: string } };
      const count = countFor(criteria.query, deployments);
      return {
        data: {
          count: String(count ?? 0),
          groups: [],
          observation: {},
        },
      };
    },
  };
}
