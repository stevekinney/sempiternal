import { expect, test, type ConsoleMessage } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import {
  readLiveState,
  scratchBundlePath,
} from '../../../../../tooling/temporal-ui-live-state.ts';
import {
  collectErrors,
  expectBuiltPage,
  fixtureKeys as shippedKeys,
  inAppLinks,
  routeOf,
} from '../../support/link-audit.ts';
import { visitLoaded } from '../../support/navigation.ts';

// The live link audit (M5-C). Starting from every list page of the seeded namespace, the crawl
// follows links until it holds one real address for every route the standard seed provides: its
// route fixture. Every in-app link on every fixture is then opened, and each must answer 200 with
// a heading, no placeholder for an unbuilt page, and no console error. Every page is read once it
// has loaded its data, because a list's rows, and the links in them, arrive after hydration.

/**
 * The routes the standard seed has an address for. The seed has no schedules, Nexus endpoints,
 * standalone activities or Nexus operations, workers or deployments, so the detail pages of those
 * routes (and a detail address nothing links to) are covered by the stubbed crawl in
 * `tests/stubbed/audit/link-crawl.spec.ts`, which has data for every route. `domain-view` is one of
 * them: the Messages tab links to it only for a workflow type whose manifest declares the `decision`
 * query and the versioned `decide` update (`contractOf`). The standard seed's one contract,
 * `approvalWorkflow`, is exactly that, but the live server installs `application.describe` only when
 * its operator options carry an `applicationManifest`, and `applications/temporal-ui`'s operator
 * factory sets none and no profile field supplies one, so the live host has no manifest to describe
 * (the page reads that answer as no manifest) and no run links to the domain view. The first test fails
 * if any route named here is not reached, and if a name here is not a shipped route.
 */
const seededKeys = [
  'connections',
  'namespaces',
  'nexus-endpoints list',
  'clusters',
  'command-journal',
  'attention',
  'project-status',
  'executions',
  'workflow-chain',
  'run-now',
  'run-history',
  'run-failure',
  'run-messages',
  'run-payloads',
  'run-actions',
  'schedules list',
  'task-queues',
  'task-queue',
  'workers list',
  'deployment-list',
  'batches list',
  'batches',
  'namespace-settings',
];
const fixtureKeys = seededKeys.filter((key) => shippedKeys.includes(key));

const connection = 'live';
const fixtures = new Map<string, string>();
const linksOf = new Map<string, Set<string>>();
const checked = new Set<string>();

test.describe.configure({ mode: 'serial' });

let scratch: Awaited<ReturnType<typeof openScratch>> | undefined;

test.afterAll(async () => {
  await scratch?.close();
});

test.beforeAll(async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const { fixture, address } = readLiveState();
  // The seed leaves no worker polling, and the Task Queues page lists the queues the worker
  // registry knows, so the crawl runs a worker of its own for the length of the crawl, and starts
  // only once that page names its queue.
  scratch = await openScratch(address, 'default');
  await scratch.worker(scratchBundlePath);
  const listing = await browser.newPage();
  let queueLink: string | undefined;
  try {
    const listPath = `/connections/${connection}/namespaces/default/task-queues`;
    await expect
      .poll(
        async () => {
          await visitLoaded(listing, listPath);
          queueLink = (await inAppLinks(listing)).find((link) =>
            link.includes(`/task-queues/${scratch!.taskQueue}/`),
          );
          return queueLink !== undefined;
        },
        { timeout: 120_000, intervals: [2_000] },
      )
      .toBe(true);
  } finally {
    await listing.close();
  }
  const namespacePath = `/connections/${connection}/namespaces/${fixture.namespace}`;
  // The list is read again by the crawl below, and a loaded runner can answer that read before the
  // row arrives, so the address the poll already found goes straight onto the crawl's queue.
  const queue = [
    queueLink!,
    '/connections',
    `/connections/${connection}/namespaces`,
    `/connections/${connection}/nexus-endpoints`,
    `/connections/${connection}/clusters`,
    `/connections/${connection}/command-journal`,
    namespacePath,
    ...[
      'status',
      'executions',
      'schedules',
      'task-queues',
      'workers',
      'deployments',
      'batches',
      'settings',
    ].map((page) => `${namespacePath}/${page}`),
  ];
  const visited = new Set<string>();
  const page = await browser.newPage();
  try {
    while (queue.length > 0 && fixtures.size < fixtureKeys.length) {
      const address = queue.shift()!;
      if (visited.has(address)) continue;
      visited.add(address);
      const route = routeOf(new URL(address, 'http://x').pathname);
      if (route === undefined || !fixtureKeys.includes(route)) continue;
      const response = await visitLoaded(page, address);
      if (!response?.ok()) continue;
      if (!fixtures.has(route)) fixtures.set(route, address);
      const links = await inAppLinks(page);
      linksOf.set(address, new Set(links));
      for (const link of links) {
        const target = routeOf(new URL(link, 'http://x').pathname);
        if (
          target !== undefined &&
          fixtureKeys.includes(target) &&
          !fixtures.has(target)
        )
          queue.push(link);
      }
    }
  } finally {
    await page.close();
  }
});

test('[link audit] the crawl finds a fixture for every route the seed provides', () => {
  expect(
    seededKeys.filter((key) => !shippedKeys.includes(key)),
    'names in seededKeys that are not shipped routes',
  ).toEqual([]);
  const missing = fixtureKeys.filter((key) => !fixtures.has(key));
  expect(missing, 'routes the seeded namespace never linked to').toEqual([]);
});

/**
 * A gateway failure is an answer the page reads: a refused family (the cluster family under local
 * trust, 403), a host with no project manifest, which answers `application.describe` with
 * INVALID_INPUT (400), or a feature the namespace has not enabled (409). Each has a designed state,
 * and the browser logs the 4xx as a console error of its own ("Failed to load resource"). That one
 * message, for a gateway call, is expected, as the stubbed crawl expects it. A 5xx from the
 * gateway, any other failed resource, and any page or script error still fail.
 */
const gatewayAnswer = (message: ConsoleMessage) =>
  /^Failed to load resource: .* status of 4\d\d\b/.test(message.text()) &&
  /\/temporal\/[^/]+$/.test(message.location().url);

for (const key of fixtureKeys) {
  test(`[link audit] every in-app link on the ${key} fixture opens a built page with no console error`, async ({
    page,
  }) => {
    const fixture = fixtures.get(key);
    expect(fixture, `${key} has a fixture`).toBeDefined();
    const links = [...(linksOf.get(fixture!) ?? [])].filter(
      (link) => !checked.has(link),
    );
    // Each link is one page load; the default 30 seconds covers a page, not a list of them.
    test.setTimeout(30_000 + links.length * 10_000);
    const errors = collectErrors(page, gatewayAnswer);
    for (const link of links) {
      checked.add(link);
      await expectBuiltPage(page, link, errors);
    }
  });
}
