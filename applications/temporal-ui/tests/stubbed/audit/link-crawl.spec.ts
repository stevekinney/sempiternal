import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { attentionStub, busyState } from '../../fixtures/attention/stubs.ts';
import {
  all as batchesList,
  batchHandlers,
} from '../../fixtures/batches/batches.ts';
import { clusterHandlers } from '../../fixtures/clusters/clusters.ts';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import { handlersFor as connectionHandlers } from '../../fixtures/connections/stub.ts';
import {
  deploymentHandlers,
  now as deploymentsNow,
  ramping,
  world as deploymentsWorld,
} from '../../fixtures/deployments/deployments.ts';
import {
  domainHandlers,
  now as domainNow,
  world as domainWorld,
} from '../../fixtures/domain-view/domain-view.ts';
import {
  baseHandlers as executionsHandlers,
  orders,
  path as executionsPath,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import {
  baseNamespace,
  settingsHandlers,
} from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler as namespaceList,
} from '../../fixtures/namespaces/stub-data.ts';
import { endpointHandlers } from '../../fixtures/nexus-endpoints/endpoints.ts';
import {
  scenario as statusScenario,
  statusHandlers,
} from '../../fixtures/project-status/stubs.ts';
import {
  actionRun,
  actionsPath,
} from '../../fixtures/run-actions/action-stubs.ts';
import {
  failurePath,
  failureRun,
} from '../../fixtures/run-failure/failure-stubs.ts';
import { historyPath, rich } from '../../fixtures/run-history/history-stubs.ts';
import {
  messageRun,
  messagesPath,
} from '../../fixtures/run-messages/message-stubs.ts';
import {
  payloadRun,
  payloadsPath,
} from '../../fixtures/run-payloads/payload-stubs.ts';
import {
  runHandlers,
  runId as stubbedRunId,
  workflowId as stubbedWorkflowId,
  runPath,
  scenarios,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  hourly,
  neverRun,
  nightly,
  now as schedulesNow,
  quarterly,
  scheduleHandlers,
} from '../../fixtures/schedules/schedules.ts';
import {
  activityHandlers,
  path as activityPath,
} from '../../fixtures/standalone-activity/activity.ts';
import {
  operationHandlers,
  path as operationPath,
} from '../../fixtures/standalone-nexus/operation.ts';
import {
  now as queuesNow,
  queueHandlers,
  queues,
  registry,
  workerHandlers,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  buildMoves,
  chainHandlers,
  chainPath,
} from '../../fixtures/workflow-chain/stub-data.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import {
  collectErrors,
  expectBuiltPage,
  fixtureKeys,
  inAppLinks,
} from '../../support/link-audit.ts';

// The stubbed link audit (M5-C). The live crawl can only reach the routes the standard seed has
// data for, so this one opens one data-rich address of every shipped route (the list and the detail
// where a route has both) on the stubbed application, with the gateway answers the route's own
// specs install. Every in-app link on that page is then opened, and each must answer 200 with a
// heading, no placeholder for an unbuilt page, and no console error. A linked page asks for reads
// the starting route's stubs do not cover; the stub answers each of them with a valid NOT_FOUND
// error (`unstubbed: 'not-found'`) instead of throwing, so the page lands on its own error state.
//
// It runs on the desktop project only. Every route's phone layout is already measured by the
// visual project and by `temporal-ui-stubbed-phone` running the route's own specs; a link is the
// same anchor at any width, and the phone's closed navigation drawer would hide the shell's links
// from this audit rather than test anything new.

type Start = {
  path: string;
  handlers: () => StubHandlers;
  /** The time to freeze, for a page that reads the clock to word its rows. */
  now?: number;
  /** Anything a page needs in the browser before it loads. */
  before?: (page: Page) => Promise<void>;
};

/**
 * The run page's own handlers, answering for whichever run a request names. The run stubs describe
 * one run; the chain links to nine, and a page that is handed another run's answers keeps waiting
 * for its own, so each answer is given the workflow and run IDs the request asked about.
 */
function forRequestedRun(handlers: StubHandlers): StubHandlers {
  return Object.fromEntries(
    Object.entries(handlers).map(([operation, handler]) => [
      operation,
      async (input: unknown) => {
        const answer = await handler(input);
        const asked = input as {
          execution?: { workflowId?: string; runId?: string };
          selector?: { workflowId?: string; runId?: string };
        };
        const target = asked.execution ?? asked.selector;
        if (target === undefined || !('data' in answer)) return answer;
        let text = JSON.stringify(answer.data);
        if (target.runId !== undefined)
          text = text.replaceAll(stubbedRunId, target.runId);
        if (target.workflowId !== undefined)
          text = text.replaceAll(stubbedWorkflowId, target.workflowId);
        return { data: JSON.parse(text) as unknown };
      },
    ]),
  );
}

const base = '/connections/local/namespaces/default';
const shell = namespaceListHandler(['default', 'payments']);
const signal = { name: 'approve', input: { by: 'ops' } };

const starts: Record<string, Start> = {
  connections: {
    path: '/connections',
    handlers: () => connectionHandlers({ namespaces: ['default', 'payments'] }),
  },
  namespaces: {
    path: '/connections/local/namespaces',
    handlers: () => ({ ...namespaceList(), ...namespaceCapabilities() }),
  },
  'nexus-endpoints list': {
    path: '/connections/local/nexus-endpoints',
    handlers: () => endpointHandlers(),
  },
  'nexus-endpoints': {
    path: '/connections/local/nexus-endpoints/endpoint-payments',
    handlers: () => endpointHandlers(),
  },
  clusters: {
    path: '/connections/local/clusters',
    handlers: () => clusterHandlers(),
  },
  'command-journal': {
    path: journalPath,
    handlers: () => {
      const attention = attentionStub(busyState());
      return {
        ...attention,
        // The Attention page's batch rows link to batches this stub has no record of.
        'batch.describe': () => ({
          error: {
            code: 'NOT_FOUND',
            message: 'No such batch.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        }),
        ...journalHandlers(),
        // The journal's own capability answer covers only its receipts; the pages the shell links
        // to ask about more, and wait for an answer to each, so every check gets one.
        'connection.capabilities': attention['connection.capabilities']!,
      };
    },
    before: (page) => seedTabCommands(page),
  },
  attention: {
    path: base,
    handlers: () => attentionStub(busyState()),
  },
  'project-status': {
    path: `${base}/status`,
    handlers: () => statusHandlers(statusScenario()),
  },
  executions: {
    path: executionsPath,
    handlers: () => executionsHandlers(searchPages([orders(25)])),
  },
  'workflow-chain': {
    path: chainPath,
    // A run the chain links to is read by the run page, which the chain's own stubs do not cover.
    handlers: () => {
      const runs = forRequestedRun(runHandlers(scenarios.completed).handlers);
      const chain = chainHandlers({ runs: buildMoves });
      return {
        ...runs,
        ...chain,
        // The chain's own description is read for the chain itself; a run's page needs the fuller
        // description the run stubs give, which the chain stubs do not carry.
        'workflow.describe': (input) =>
          (input as { selector: { kind: string } }).selector.kind ===
          'workflow-chain'
            ? chain['workflow.describe']!(input)
            : runs['workflow.describe']!(input),
      };
    },
  },
  'run-now': {
    path: runPath(),
    handlers: () => runHandlers(scenarios.open).handlers,
  },
  'run-history': {
    path: historyPath(),
    handlers: () => runHandlers(rich).handlers,
  },
  'run-failure': {
    path: failurePath(),
    handlers: () => failureRun({}).handlers,
  },
  'run-messages': {
    path: messagesPath(),
    // The run's type registers a contract, so its Messages tab links to the domain view, which
    // reads the same manifest and then its own runs.
    handlers: () => {
      const { 'application.describe': _manifest, ...domainReads } =
        domainHandlers([{ ...domainWorld()[0]!, name: 'order' }]).handlers;
      return messageRun({ manifest: 'contract', handlers: domainReads })
        .handlers;
    },
  },
  'run-payloads': {
    path: payloadsPath(),
    handlers: () => payloadRun({ activities: 3, signal }).handlers,
  },
  'run-actions': {
    path: actionsPath(),
    handlers: () =>
      actionRun({
        run: {
          status: 'running',
          versioning: {
            deployment: 'orders',
            buildId: '2026.11.2',
            behavior: 'auto-upgrade',
          },
        },
      }).handlers,
  },
  'standalone-activity': {
    path: activityPath,
    handlers: () => activityHandlers(),
  },
  'standalone-nexus': {
    path: operationPath,
    handlers: () => operationHandlers(),
  },
  'schedules list': {
    path: `${base}/schedules`,
    handlers: () => scheduleHandlers([nightly, hourly, quarterly, neverRun]),
    now: schedulesNow,
  },
  schedules: {
    path: `${base}/schedules/nightly-reconcile`,
    handlers: () => scheduleHandlers([nightly, hourly, quarterly, neverRun]),
    now: schedulesNow,
  },
  'task-queues': {
    path: `${base}/task-queues`,
    handlers: () => queueHandlers({ queues, workers: registry }),
    now: queuesNow,
  },
  'task-queue': {
    path: `${base}/task-queues/orders/activity`,
    handlers: () => queueHandlers({ queues, workers: registry }),
    now: queuesNow,
  },
  'workers list': {
    path: `${base}/workers`,
    handlers: () => workerHandlers(registry),
    now: queuesNow,
  },
  workers: {
    path: `${base}/workers/${encodeURIComponent('worker@lab-1')}`,
    handlers: () => workerHandlers(registry),
    now: queuesNow,
  },
  'deployment-list': {
    path: `${base}/deployments`,
    handlers: () => deploymentHandlers(deploymentsWorld()),
    now: deploymentsNow,
  },
  deployments: {
    path: `${base}/deployments/orders/versions/${encodeURIComponent(ramping.build)}`,
    handlers: () => deploymentHandlers(deploymentsWorld()),
    now: deploymentsNow,
  },
  'batches list': {
    path: `${base}/batches`,
    handlers: () => batchHandlers(batchesList),
  },
  batches: {
    path: `${base}/batches/${batchesList[0]!.id}`,
    handlers: () => batchHandlers(batchesList),
  },
  'namespace-settings': {
    path: `${base}/settings`,
    handlers: () => settingsHandlers(baseNamespace()),
  },
  'domain-view': {
    path: `${base}/workflow-types/approvalRequestWorkflow`,
    handlers: () => domainHandlers(domainWorld()).handlers,
    now: domainNow,
  },
};

// The phone project runs every stubbed spec; this audit is for the desktop project (see above).
test.skip(
  ({ isMobile }) => isMobile,
  'The link audit runs on the desktop project; the phone layout has its own gates.',
);

/**
 * A gateway failure answer is a 4xx, and the browser logs each one as a console error of its own
 * ("Failed to load resource"). The stubs send those on purpose: NOT_FOUND for the reads they have no
 * data for, and the refusals some fixtures give (a host with no manifest, for one). So exactly that
 * message, for a gateway call, is expected. Any other console error, and any page error, still fails.
 */
const stubbedNotFound = (message: ConsoleMessage) =>
  /^Failed to load resource: .* status of 4\d\d/.test(message.text()) &&
  /\/temporal\/[^/]+$/.test(message.location().url);

const checked = new Set<string>();

test('[stubbed link audit] every shipped route has a starting address', () => {
  expect(
    fixtureKeys.filter((key) => starts[key] === undefined),
    'shipped routes with no starting address',
  ).toEqual([]);
  expect(
    Object.keys(starts).filter((key) => !fixtureKeys.includes(key)),
    'starting addresses that are not shipped routes',
  ).toEqual([]);
});

for (const key of fixtureKeys) {
  const start = starts[key];
  if (start === undefined) continue;
  test(`[stubbed link audit] every in-app link on the ${key} page opens a built page with no console error`, async ({
    page,
  }) => {
    if (start.now !== undefined)
      await page.clock.setFixedTime(new Date(start.now));
    await start.before?.(page);
    await installGatewayStub(
      page,
      { ...shell, ...start.handlers() },
      { unstubbed: 'not-found' },
    );
    const errors = collectErrors(page, stubbedNotFound);
    await expectBuiltPage(page, start.path, errors);
    checked.add(start.path);
    const links = (await inAppLinks(page)).filter((link) => !checked.has(link));
    // Each link is one page load; the default 20 seconds covers a page, not a list of them.
    test.setTimeout(20_000 + links.length * 5_000);
    for (const link of links) {
      checked.add(link);
      await expectBuiltPage(page, link, errors);
    }
    // Recorded so the report names how much each page contributed.
    test.info().annotations.push({
      type: 'links checked',
      description: String(links.length),
    });
  });
}
