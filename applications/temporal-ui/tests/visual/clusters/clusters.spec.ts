import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  clusterHandlers,
  listing,
  notReplicating,
  planHandlers,
  thisCluster,
} from '../../fixtures/clusters/clusters.ts';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { defineTouchTargetChecks } from '../../support/touch-targets.ts';

// Four checks per route: a phone and a desktop width, each in light and dark. The titles are
// written out so the design audit can find each one verbatim.
const checks = [
  {
    title: '[clusters] has no layout problems at 390x844 in light',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    name: 'phone-light',
  },
  {
    title: '[clusters] has no layout problems at 390x844 in dark',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    name: 'phone-dark',
  },
  {
    title: '[clusters] has no layout problems at 1280x800 in light',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    name: 'desktop-light',
  },
  {
    title: '[clusters] has no layout problems at 1280x800 in dark',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    name: 'desktop-dark',
  },
] as const;

async function fixture(page: Page) {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'payments']),
    ...clusterHandlers(),
    ...planHandlers(accepted),
  });
}

defineTouchTargetChecks({
  routeId: 'clusters',
  path: '/connections/local/clusters',
  fixture,
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'Clusters', exact: true }),
    ).toBeVisible();
  },
});

for (const { title, viewport, colorScheme, name } of checks) {
  test.describe(title, () => {
    test.use({ viewport, colorScheme });
    test(title, async ({ page }, testInfo) => {
      await fixture(page);
      await visit(page, '/connections/local/clusters');
      await expect(
        page.getByRole('table', { name: 'Clusters', exact: true }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Review removal of standby-west' })
        .click();
      await expect(
        page.getByRole('button', { name: 'Apply plan: Remove cluster' }),
      ).toBeVisible();
      // The review slides in, so it is measured and captured once it has stopped moving.
      await animationsFinished(page.locator('body'));
      await assertNoOverlap(page);
      await page.screenshot({
        path: testInfo.outputPath(`clusters-${name}.png`),
        fullPage: true,
      });
    });
  });
}

// The bands the list can show instead of, or above, its rows. They share the width and the place
// for a button with the other routes, so each is drawn at both widths and checked the same way.
const unavailable = {
  error: {
    code: 'UNAVAILABLE',
    message: 'Temporal is down.',
    retry: 'safe-to-retry',
    outcome: 'not-dispatched',
  },
} as const;
const bands: { state: string; handlers: StubHandlers; text: string }[] = [
  {
    state: 'empty',
    handlers: { 'cluster.list': () => ({ data: listing([]) }) },
    text: 'No clusters are listed',
  },
  {
    state: 'failed',
    handlers: { 'cluster.list': () => unavailable },
    text: 'Clusters could not be read',
  },
  {
    state: 'forbidden',
    handlers: {
      'cluster.list': () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'No access.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
    text: 'You are not allowed to do this here',
  },
  {
    state: 'partway',
    handlers: {
      'cluster.list': (input: unknown) =>
        (input as { cursor?: string }).cursor === undefined
          ? { data: listing([thisCluster, notReplicating], 'same') }
          : {
              error: {
                code: 'INVALID_RESPONSE',
                message:
                  'Temporal returned a cluster cursor that did not advance.',
                retry: 'do-not-retry',
                outcome: 'rejected',
              },
            },
    },
    text: 'The cluster list stopped partway',
  },
  {
    state: 'unknown-server',
    handlers: { 'server.cluster-info': () => unavailable },
    text: 'This server has not said which cluster it is',
  },
];

for (const { state, handlers, text } of bands) {
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    const title = `[clusters] the ${state} band has no layout problems at ${width}x${height} in light`;
    test.describe(title, () => {
      test.use({ viewport: { width, height }, colorScheme: 'light' });
      test(title, async ({ page }, testInfo) => {
        await installGatewayStub(page, {
          ...namespaceListHandler(['default', 'payments']),
          ...clusterHandlers(),
          ...handlers,
        });
        await visit(page, '/connections/local/clusters');
        await expect(page.getByText(text)).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`clusters-${state}-${width}.png`),
          fullPage: true,
        });
        await assertNoOverlap(page);
        // Every band, a refusal of access included, takes the width of the content column. The
        // empty state is not a band.
        if (state !== 'empty') {
          const column = await page.locator('main').boundingBox();
          const band = await page
            .getByText(text)
            .locator(
              'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " cinder-callout ")][1]',
            )
            .boundingBox();
          expect(band?.width).toBeGreaterThan(
            (column?.width ?? Infinity) * 0.9,
          );
        }
      });
    });
  }
}
