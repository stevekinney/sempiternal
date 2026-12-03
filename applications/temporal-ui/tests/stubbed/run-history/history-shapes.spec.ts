import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  eventCount,
  historyPath,
  long,
  rich,
} from '../../fixtures/run-history/history-stubs.ts';

// A page that is still reading draws a placeholder. No spec measures that placeholder against the
// loaded page; these check that it is drawn, that it draws the loaded page's row count, and that a
// run of a few items fits its timeline region.

const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let height = -1;
        let still = 0;
        const frame = () => {
          const next = document.documentElement.scrollHeight;
          still = next === height ? still + 1 : 0;
          height = next;
          if (still >= 10) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
  );

/** How many rows the log draws: the placeholder's, or the loaded table's or list's. */
const rowsDrawn = (page: Page) =>
  page.evaluate(() => {
    const placeholder = document.querySelector('[data-history-loading]');
    if (placeholder !== null) {
      const wide = placeholder.querySelector('.wide');
      const list = wide !== null && getComputedStyle(wide).display !== 'none';
      return placeholder.querySelectorAll(list ? '.wide .row' : '.narrow .item')
        .length;
    }
    const table = document.querySelectorAll('[data-run-history] tbody tr');
    if (table.length > 0) return table.length;
    return document.querySelectorAll(
      '[data-run-history] .cinder-grouped-list-item',
    ).length;
  });

const shapes: { name: string; scenario: RunScenario }[] = [
  { name: 'a closed run', scenario: rich },
  { name: 'an open run', scenario: { ...rich, status: 'running' } },
  { name: 'a closed run of 200 events', scenario: long },
  {
    name: 'a closed run of more than a page, which ends in a footer',
    scenario: { status: 'completed', extraActivities: 200 },
  },
  {
    name: 'a run that has only started',
    scenario: { status: 'running', bare: true },
  },
];

for (const { name, scenario } of shapes) {
  test(`[run-history] the placeholder of ${name} draws the row count of the loaded page at 390 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = runHandlers(scenario);
    const answer = stub.handlers['history.page'];
    if (answer === undefined) throw new Error('no history.page handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async (input) => {
        await release.released;
        return answer(input);
      },
    });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, historyPath());
      await expect(page.locator('[data-history-loading]')).toBeVisible();
      await animationsFinished(page.locator('body'));
      const placeholderRows = await rowsDrawn(page);
      release.release();
      await expect(page.locator('[data-history-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-history]')).toBeVisible();
      await settled(page);
      const loadedRows = await rowsDrawn(page);
      expect(
        placeholderRows,
        `${width}px: the placeholder draws the loaded page's row count`,
      ).toBe(loadedRows);
      expect(loadedRows).toBe(Math.min(eventCount(scenario), 500));
      Object.assign(release, hold());
    }
  });
}

test('[run-history] the placeholder of the timeline lens is a chart placeholder with no log rows', async ({
  page,
}) => {
  const release = hold();
  const stub = runHandlers(rich);
  const answer = stub.handlers['history.page'];
  if (answer === undefined) throw new Error('no history.page handler');
  await installGatewayStub(page, {
    ...stub.handlers,
    'history.page': async (input) => {
      await release.released;
      return answer(input);
    },
  });
  await visit(page, `${historyPath()}?lens=timeline`);
  await expect(page.locator('[data-history-loading="timeline"]')).toBeVisible();
  await expect(page.locator('[data-history-loading] .row')).toHaveCount(0);
  release.release();
  await expect(page.locator('[data-history-loading]')).toHaveCount(0);
  await expect(page.locator('[data-frontier]')).toBeVisible();
});

test('[run-history] a run of a few items fits its timeline region without scrolling inside it, and a run that needs more lanes scrolls the chart and not the page', async ({
  page,
}) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [scenario, longRun] of [
      [rich, false],
      [long, true],
    ] as const) {
      const stub = runHandlers(scenario);
      await installGatewayStub(page, stub.handlers);
      await visit(page, `${historyPath()}?lens=timeline`);
      await expect(page.locator('[data-frontier]')).toBeVisible();
      await settled(page);
      const chart = await page.evaluate(() => {
        const element = document.querySelector('[data-frontier] .chart');
        return element === null
          ? null
          : { client: element.clientHeight, scroll: element.scrollHeight };
      });
      expect(chart, `${width}px chart`).not.toBeNull();
      const coarse = await page.evaluate(
        () => matchMedia('(pointer: coarse)').matches,
      );
      // A touch draws lanes a finger tall, so its 200-event run needs more room than the region has.
      if (longRun && coarse)
        expect(chart?.scroll, `${width}px long run`).toBeGreaterThan(
          chart?.client ?? 0,
        );
      if (!longRun)
        expect(chart?.scroll, `${width}px short run`).toBeLessThanOrEqual(
          chart?.client ?? 0,
        );
    }
  }
});
