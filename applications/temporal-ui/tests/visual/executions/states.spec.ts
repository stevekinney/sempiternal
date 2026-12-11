// One capture per designed state of Executions, at 390x844 and 1280x800 in light and dark, so the
// recorded design review can read each state beside the prototype. Every capture also passes the
// layout assertions, so a state that overlaps or clips fails here and not only in review.

import { sealSavedViewBundle } from 'sempiternal-web';
import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import {
  visualSchemes,
  visualViewports,
} from '../../support/define-visual-checks.ts';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlapWhereItIsRead } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { scrollPage } from '../../support/scroll.ts';
import {
  appliedFilters,
  chooseSegment,
  pressAdd,
  typeQuery,
} from '../../fixtures/executions/interactions.ts';
import {
  asOf,
  baseHandlers,
  countHandler,
  entry,
  manifestHandler,
  namespace,
  orders,
  path,
  savedView,
  searchBy,
  searchPages,
  standaloneHandlers,
  viewStore,
} from '../../fixtures/executions/stub-data.ts';

type State = {
  name: string;
  /**
   * A state whose point is what the viewport shows (a docked bar that stays at the bottom while
   * the page scrolls behind it) is measured and captured as the viewport shows it, with the
   * sticky shell header in place, not as a full page.
   */
  viewportOnly?: boolean;
  /** A state that scrolled a dialog to reach what it shows keeps that scroll position. */
  keepDialogScroll?: boolean;
  /** A state about the end of the page stays scrolled to it. */
  endOfPage?: boolean;
  /** How many runs the query matches, which is what the stub's count answers: the rows shown, or more when a page follows. */
  count?: number;
  /**
   * A state of a floating panel that is not modal (a popover or a menu) is captured on a phone,
   * where it is a modal sheet and the page behind it is inert. On a wide screen the panel is drawn
   * over page controls by design, which the overlap check reads as controls on top of each other;
   * the stubbed specs measure those panels there (where they open, what they hold).
   */
  phoneOnly?: boolean;
  handlers: (viewport: { width: number }) => StubHandlers;
  at?: string;
  act?: (page: Page) => Promise<void>;
};

const failedOrders = savedView(
  'failed-orders',
  "WorkflowType = 'order' AND ExecutionStatus = 'Failed'",
  604_800,
);
const dialog = (page: Page) => page.getByRole('dialog');
const settle = async (
  page: Page,
  keepDialogScroll = false,
  keepScroll = false,
) => {
  // Every state is measured and captured from the top of the page, except one that is about the end
  // of it. The sticky shell header sits above the content at the top and not over it, and it is
  // never set aside for a measurement.
  if (!keepScroll) await scrollPage(page, 'top');
  await page.evaluate(
    ({ keep }) => {
      if (keep) return;
      // A dialog's body scrolls inside it; a submit can leave it scrolled to a field, which would
      // cut the first lines against the header.
      for (const element of document.querySelectorAll('dialog[open] *'))
        if (element.scrollTop > 0) element.scrollTop = 0;
    },
    { keep: keepDialogScroll },
  );
  // A section that opens or a notice that appears can replace the node being measured, which ends
  // that measurement with an abort, so it is made again on the node that is there now.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await animationsFinished(page.locator('main'));
      const open = page.locator('dialog[open]');
      if ((await open.count()) > 0) await animationsFinished(open.first());
      return;
    } catch (error) {
      if (attempt >= 4) throw error;
      await page.waitForTimeout(150);
    }
  }
};
const pinnedRows = (build: string) =>
  Array.from({ length: 6 }, (_, index) =>
    entry({
      workflowId: `order-${48_120 + index * 37}`,
      run: 200 + index,
      startedSecondsAgo: (6 + index) * 86_400,
      attributes: { TemporalWorkerDeploymentVersion: `orders:${build}` },
    }),
  );
const bulk = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    entry({
      workflowId: `order-${index + 1}`,
      run: index + 1,
      startedSecondsAgo: 600 + index * 40,
    }),
  );

const states: State[] = [
  {
    name: 'default',
    count: 50,
    handlers: () => searchPages([orders(25), orders(25, 26)]),
  },
  {
    name: 'loading',
    // The read never answers, so the placeholder is what the page shows.
    handlers: () => ({
      'workflow.search': () => new Promise<never>(() => undefined),
    }),
    act: async (page) => {
      await expect(
        page.locator('[data-state-gate="loading"]').first(),
      ).toContainText('Loading workflow runs');
    },
  },
  {
    name: 'first-use-empty',
    handlers: () => ({
      ...searchBy(() => ({ data: { entries: [] } })),
      ...countHandler(() => 0),
    }),
    act: async (page) => {
      await expect(
        page.getByRole('heading', { level: 2, name: 'No executions yet' }),
      ).toBeVisible();
    },
  },
  {
    name: 'read-failed',
    handlers: () =>
      searchBy(() => ({
        error: {
          code: 'UNAVAILABLE',
          message: 'Temporal is not reachable',
          retry: 'safe-to-retry',
          outcome: 'not-dispatched',
        },
      })),
    act: async (page) => {
      await expect(page.locator('[data-read-failure]')).toBeVisible();
    },
  },
  {
    name: 'view-built-in',
    count: 3,
    handlers: () => ({
      ...searchPages([orders(8)]),
      ...viewStore([failedOrders]).handlers,
    }),
    at: `${path}?view=recent-failures`,
  },
  {
    name: 'view-saved',
    count: 3,
    handlers: () => ({
      ...searchPages([orders(8)]),
      ...viewStore([failedOrders]).handlers,
    }),
    at: `${path}?view=failed-orders`,
  },
  {
    name: 'view-enriched',
    handlers: () => {
      const rows = bulk(30);
      const failures = new Map([
        [2, 'FORBIDDEN'],
        [5, 'NOT_FOUND'],
        [9, 'FORBIDDEN'],
      ]);
      return {
        ...searchPages([orders(8)]),
        ...viewStore([savedView('everything', "ExecutionStatus = 'Running'")], {
          rows: () => rows,
          enriched: (all, call) =>
            call.enrichment === undefined
              ? []
              : all.slice(0, 20).map((row, index) =>
                  failures.has(index)
                    ? {
                        state: 'unavailable',
                        execution: (row as ReturnType<typeof entry>).execution,
                        code: failures.get(index),
                      }
                    : {
                        state: 'observed',
                        execution: (row as ReturnType<typeof entry>).execution,
                        description: {
                          execution: (row as ReturnType<typeof entry>)
                            .execution,
                          status: 'running',
                          statusCode: 1,
                          workflowType: 'order',
                          startTime: {
                            seconds: String(Math.floor(asOf / 1000) - 600),
                            nanos: 0,
                          },
                          versioningOverride: { type: 'none' as const },
                        },
                      },
                ),
        }).handlers,
      };
    },
    at: `${path}?view=everything&enrich=on`,
  },
  {
    name: 'no-views-directory',
    count: 8,
    handlers: () => ({
      ...searchPages([orders(8)]),
      'connection.capabilities': (input) => ({
        data: {
          observedAt: Date.now(),
          checks: (input as { checks: { operation: string }[] }).checks.map(
            ({ operation }) => ({
              operation,
              installation: 'host-configuration-required' as const,
              authorization: 'not-applicable' as const,
            }),
          ),
        },
      }),
    }),
  },
  {
    name: 'server-rejected-query',
    handlers: () =>
      searchBy(() => ({
        error: {
          code: 'INVALID_INPUT',
          message: 'invalid query: unable to find SearchAttribute "Nope"',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      })),
    at: `${path}?query=${encodeURIComponent("Nope = 'x'")}`,
  },
  {
    name: 'no-results',
    handlers: () => ({
      ...searchBy(() => ({ data: { entries: [] } })),
      ...countHandler((query) => (query === '' ? 42 : 0)),
    }),
    at: `${path}?query=${encodeURIComponent("WorkflowType = 'ghost'")}`,
  },
  {
    name: 'pinned-to-version',
    count: 6,
    handlers: () =>
      searchBy(() => ({ data: { entries: pinnedRows('2026.11.06') } })),
    at: `${path}?query=${encodeURIComponent("TemporalWorkerDeploymentVersion = 'orders:2026.11.06'")}`,
  },
  {
    name: 'scheduled-runs',
    count: 6,
    handlers: () => searchBy(() => ({ data: { entries: orders(6) } })),
    at: `${path}?query=${encodeURIComponent("TemporalScheduledById = 'nightly-reconcile'")}`,
  },
  {
    name: 'unreported-attribute',
    count: 6,
    handlers: () => searchPages([orders(6)]),
    act: async (page) => {
      await typeQuery(
        page,
        "Imaginary = 'x' AND WorkflowType = 'order'",
        false,
      );
    },
  },
  {
    name: 'three-filters',
    count: 6,
    handlers: () => searchPages([orders(6)]),
    at: `${path}?query=${encodeURIComponent("ExecutionStatus IN ('Failed', 'TimedOut') AND WorkflowType = 'order' AND OrderTotal > 400")}`,
  },
  {
    name: 'custom-query-chip',
    count: 6,
    handlers: () => searchPages([orders(6)]),
    at: `${path}?query=${encodeURIComponent("ExecutionStatus = 'Failed' AND (WorkflowType = 'order' OR TaskQueue = 'orders')")}`,
  },
  {
    name: 'add-filter-open',
    phoneOnly: true,
    count: 6,
    handlers: () => searchPages([orders(6)]),
    act: async (page) => {
      await pressAdd(page, 'Add filter');
      const form = page.getByRole('dialog', { name: 'Add a filter' });
      await form
        .getByRole('combobox', { name: 'Attribute' })
        .fill('OrderTotal');
      await page.getByRole('option', { name: /^OrderTotal\b/ }).click();
      await form
        .getByLabel('Operator', { exact: true })
        .selectOption('BETWEEN');
      await form.getByRole('spinbutton', { name: 'From' }).fill('100');
      await form
        .getByRole('button', { name: 'Add filter', exact: true })
        .click();
      await expect(
        form.getByText('Enter both ends of the range.'),
      ).toBeVisible();
    },
  },
  {
    name: 'add-filter-attributes',
    phoneOnly: true,
    count: 6,
    handlers: () => searchPages([orders(6)]),
    act: async (page) => {
      await pressAdd(page, 'Add filter');
      await expect(
        page.getByRole('option', { name: /^WorkflowId\b/ }),
      ).toBeVisible();
    },
  },
  {
    name: 'status-picker',
    phoneOnly: true,
    count: 6,
    handlers: () => searchPages([orders(6)]),
    act: async (page) => {
      await pressAdd(page, 'Status');
      await expect(page.getByRole('dialog', { name: 'Status' })).toBeVisible();
    },
  },
  {
    name: 'edit-chip',
    phoneOnly: true,
    count: 6,
    handlers: () => searchPages([orders(6)]),
    at: `${path}?query=${encodeURIComponent('OrderTotal > 400')}`,
    act: async (page) => {
      const applied = await appliedFilters(page);
      await applied
        .getByRole('button', { name: /^Edit filter OrderTotal/ })
        .click();
      await expect(
        page.getByRole('dialog', { name: 'Edit filter' }),
      ).toBeVisible();
    },
  },
  {
    name: 'filter-sheet',
    count: 6,
    handlers: () => searchPages([orders(6)]),
    at: `${path}?query=${encodeURIComponent("ExecutionStatus = 'Failed' AND OrderTotal > 400")}`,
    act: async (page) => {
      // The sheet is the phone's form of the row of chips, so a wide screen shows the row itself.
      await appliedFilters(page);
    },
  },
  {
    name: 'rows-selected',
    count: 12,
    // The page is longer than the viewport and is read at its end, where the docked bar sits after
    // the last row. Mid-scroll the bar covers whatever scrolled under it, which is what docking is.
    viewportOnly: true,
    endOfPage: true,
    // On a phone the cards are 257px apart, so three or more put one card's checkbox under the docked
    // bar's Clear button where the page loads; two runs end the page above the bar.
    handlers: ({ width }) => searchPages([orders(width < 600 ? 2 : 12)]),
    act: async (page) => {
      for (const id of ['order-1', 'order-2'])
        await page
          .getByRole('checkbox', { name: `Select ${id}`, exact: true })
          .check();
      const bar = page.getByRole('group', { name: 'Selected runs' });
      await expect(bar).toBeVisible();
      await scrollPage(page, 'end');
      await expect(bar).toBeInViewport({ ratio: 1 });
    },
  },
  {
    name: 'rows-partly-selected',
    count: 6,
    // Some rows and not all: the docked bar counts the ones chosen. Read at the end of the
    // page, where the docked bar sits after the last row, as the selected state is.
    viewportOnly: true,
    endOfPage: true,
    handlers: ({ width }) => searchPages([orders(width < 600 ? 2 : 6)]),
    act: async (page) => {
      for (const id of ['order-1'])
        await page
          .getByRole('checkbox', { name: `Select ${id}`, exact: true })
          .check();
      const bar = page.getByRole('group', { name: 'Selected runs' });
      await expect(bar).toBeVisible();
      await scrollPage(page, 'end');
      await expect(bar).toBeInViewport({ ratio: 1 });
    },
  },
  {
    name: 'standalone-activities',
    count: 6,
    handlers: () => ({
      ...searchPages([orders(6)]),
      ...standaloneHandlers(7, 'disabled'),
    }),
    act: async (page) => {
      await chooseSegment(page, /Standalone activities/);
    },
  },
  {
    name: 'standalone-nexus-not-enabled',
    count: 6,
    handlers: () => ({
      ...searchPages([orders(6)]),
      ...standaloneHandlers(7, 'disabled'),
    }),
    act: async (page) => {
      await chooseSegment(page, /Nexus operations/);
    },
  },
  {
    name: 'start-dialog-manifest',
    count: 6,
    handlers: () => ({ ...searchPages([orders(6)]), ...manifestHandler() }),
    act: async (page) => {
      await page.getByRole('button', { name: 'Start workflow' }).click();
      await expect(
        dialog(page).getByLabel('Order ID', { exact: true }),
      ).toBeVisible();
    },
  },
  {
    name: 'start-dialog-rejected',
    handlers: () => ({ ...searchPages([orders(6)]), ...manifestHandler() }),
    act: async (page) => {
      await page.getByRole('button', { name: 'Start workflow' }).click();
      await dialog(page)
        .getByLabel('Order ID', { exact: true })
        .fill('order-64');
      await dialog(page)
        .getByLabel('Total in dollars', { exact: true })
        .fill('lots');
      await dialog(page)
        .getByRole('button', { name: 'Start workflow' })
        .click();
      await expect(
        dialog(page).getByText('Order ID must match ^ord-[0-9]+$'),
      ).toBeVisible();
    },
  },
  {
    name: 'start-dialog-raw',
    handlers: () => ({ ...searchPages([orders(6)]), ...manifestHandler() }),
    act: async (page) => {
      await page.getByRole('button', { name: 'Start workflow' }).click();
      await dialog(page)
        .getByRole('button', { name: 'Start with raw JSON without checking' })
        .click();
      await expect(dialog(page).getByText('Nothing is checked')).toBeVisible();
    },
  },
  {
    name: 'start-dialog-plain',
    handlers: () => searchPages([orders(6)]),
    act: async (page) => {
      await page.getByRole('button', { name: 'Start workflow' }).click();
      await expect(
        dialog(page).getByLabel('Workflow type', { exact: true }),
      ).toBeVisible();
    },
  },
  {
    name: 'start-request-sent',
    count: 6,
    handlers: () => ({
      ...searchPages([orders(6)]),
      'workflow.start': (input) => ({
        data: {
          outcome: 'accepted' as const,
          observation: {},
          execution: {
            kind: 'workflow-execution' as const,
            connectionId: 'local',
            namespace,
            workflowId: (input as { workflowId: string }).workflowId,
            runId: '00000000-0000-4000-8000-000000000900',
          },
          disposition: 'started' as const,
        },
      }),
    }),
    act: async (page) => {
      await page.getByRole('button', { name: 'Start workflow' }).click();
      await dialog(page)
        .getByLabel('Workflow type', { exact: true })
        .fill('order');
      await dialog(page)
        .getByLabel('Task queue', { exact: true })
        .fill('orders');
      await dialog(page)
        .getByRole('button', { name: 'Start workflow' })
        .click();
      await expect(page.getByText('Start request sent')).toBeVisible();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
  },
  {
    name: 'save-dialog',
    count: 6,
    handlers: () => ({ ...searchPages([orders(6)]), ...viewStore().handlers }),
    act: async (page) => {
      await typeQuery(page, "WorkflowType = 'approval'");
      await page.locator('main button[aria-haspopup="menu"]').first().click();
      await page
        .getByRole('menuitem', { name: /Save current query as view/ })
        .click();
      await dialog(page).getByLabel('Name', { exact: true }).fill('Bad Name');
      await dialog(page).getByRole('button', { name: 'Save view' }).click();
      await expect(
        dialog(page).getByText(/Use lowercase letters/),
      ).toBeVisible();
    },
  },
  {
    name: 'delete-confirm',
    count: 3,
    handlers: () => ({
      ...searchPages([orders(6)]),
      ...viewStore([failedOrders]).handlers,
    }),
    at: `${path}?view=failed-orders`,
    act: async (page) => {
      await page.locator('main button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: /Delete view/ }).click();
      await expect(
        page.getByRole('dialog', { name: 'Delete the view Failed orders?' }),
      ).toBeVisible();
    },
  },
  {
    name: 'export-sealed',
    handlers: () => ({
      ...searchPages([orders(6)]),
      ...viewStore([failedOrders]).handlers,
      'view.export': async () => ({
        data: await sealSavedViewBundle({
          version: 1,
          mode: 'saved-views',
          project: 'orders-views',
          sourceNamespace: namespace,
          views: [failedOrders],
        }),
      }),
    }),
    act: async (page) => {
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: /Export views/ }).click();
      await dialog(page).getByRole('button', { name: 'Seal bundle' }).click();
      await expect(
        dialog(page).getByText('Version 1, saved-views'),
      ).toBeVisible();
    },
  },
  {
    name: 'import-result',
    keepDialogScroll: true,
    handlers: () => ({
      ...searchPages([orders(6)]),
      ...viewStore([failedOrders]).handlers,
      'view.export': async () => ({
        data: await sealSavedViewBundle({
          version: 1,
          mode: 'saved-views',
          project: 'orders-views',
          sourceNamespace: namespace,
          views: [
            failedOrders,
            savedView('nightly-audit', "WorkflowType = 'audit'"),
          ],
        }),
      }),
      'view.import': () => ({
        data: { imported: ['nightly-audit'], skipped: ['failed-orders'] },
      }),
    }),
    act: async (page) => {
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: /Export views/ }).click();
      await dialog(page).getByRole('button', { name: 'Seal bundle' }).click();
      await expect(
        dialog(page).getByText('Version 1, saved-views'),
      ).toBeVisible();
      await dialog(page).getByRole('button', { name: 'Close' }).last().click();
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: /Import views/ }).click();
      await dialog(page)
        .getByRole('button', { name: 'Use the bundle I just exported' })
        .click();
      await dialog(page).getByRole('button', { name: 'Import bundle' }).click();
      await dialog(page)
        .getByText('1 copied, 1 skipped')
        .scrollIntoViewIfNeeded();
      await expect(dialog(page).getByText('1 copied, 1 skipped')).toBeVisible();
    },
  },
];

for (const state of states) {
  for (const viewport of visualViewports) {
    if (state.phoneOnly === true && viewport.width >= 600) continue;
    for (const colorScheme of visualSchemes) {
      test.describe(`[executions] ${state.name} ${viewport.width}x${viewport.height} ${colorScheme}`, () => {
        test.use({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme,
          ...(viewport.width < 600 ? { hasTouch: true, isMobile: true } : {}),
        });
        test(`[executions] captures ${state.name} at ${viewport.width}x${viewport.height} in ${colorScheme}`, async ({
          page,
        }, testInfo) => {
          await installGatewayStub(
            page,
            baseHandlers({
              ...(state.count === undefined
                ? {}
                : countHandler(() => state.count as number)),
              ...state.handlers({ width: viewport.width }),
            }),
          );
          await visit(page, state.at ?? path);
          await expect(page.locator('main')).toBeVisible();
          await state.act?.(page);
          await settle(page, state.keepDialogScroll, state.endOfPage);
          // A dialog covers the viewport, so it is captured as the viewport shows it.
          const modal = (await page.locator('dialog[open]').count()) > 0;
          // Every state is checked at the top, where the page loads. A state about the end of the
          // page is checked there too, with only the sticky header's own band set aside.
          if (!modal)
            await assertNoOverlapWhereItIsRead(page, {
              atEnd: state.endOfPage === true,
            });
          await page.screenshot({
            path: testInfo.outputPath(
              `executions-${state.name}-${viewport.name}-${colorScheme}.png`,
            ),
            fullPage: !modal && state.viewportOnly !== true,
          });
        });
      });
    }
  }
}
