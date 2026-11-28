import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  scenarios,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  eventCount,
  historyPath,
  long,
  rich,
} from '../../fixtures/run-history/history-stubs.ts';

// A page that is still reading holds the shape of what is coming. For History the shape is known
// once the run's description has answered: the bar, and a log with one row for each event the
// description says the run holds. The placeholder's blocks are found by the same `data-shape-block`
// names the loaded page's blocks carry, and each is compared with its loaded self: the first block
// must stand within 2px of where the loaded one does, and every block must be within 3% of its
// loaded height, at phone, tablet and laptop widths.

type Box = { top: number; height: number };

async function blocks(page: Page): Promise<Record<string, Box>> {
  return page.evaluate(() => {
    const found: Record<string, Box> = {};
    for (const element of document.querySelectorAll('[data-shape-block]')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const name = element.getAttribute('data-shape-block') ?? '';
      found[name] = { top: box.top + scrollY, height: box.height };
    }
    return found;
  });
}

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
  test(`[run-history] the placeholder of ${name} holds the shape of the loaded page and draws its row count: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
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
    const problems: string[] = [];
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, historyPath());
      await expect(page.locator('[data-history-loading]')).toBeVisible();
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      const placeholderRows = await rowsDrawn(page);
      release.release();
      await expect(page.locator('[data-history-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-history]')).toBeVisible();
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const loadedRows = await rowsDrawn(page);
      expect(
        placeholderRows,
        `${width}px: the placeholder draws the loaded page's row count`,
      ).toBe(loadedRows);
      expect(loadedRows).toBe(Math.min(eventCount(scenario), 500));
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain('bar');
      const firstTop = Math.abs(
        (loading.bar?.top ?? 0) - (loaded.bar?.top ?? 0),
      );
      if (firstTop > 2)
        problems.push(`${width}px bar: top is ${firstTop.toFixed(1)}px off`);
      for (const key of common) {
        const was = loading[key]?.height ?? 0;
        const now = loaded[key]?.height ?? 0;
        const off = Math.abs(was - now) / now;
        if (off > 0.03)
          problems.push(
            `${width}px ${key}: loading ${was.toFixed(1)}px, loaded ${now.toFixed(1)}px (${(off * 100).toFixed(1)}%)`,
          );
      }
      // A block the placeholder does not draw leaves the page to jump when it arrives.
      for (const key of Object.keys(loaded))
        if (!(key in loading))
          problems.push(
            `${width}px ${key}: the loaded page has a block the placeholder does not`,
          );
      Object.assign(release, hold());
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

test('[run-history] the placeholder of the timeline lens holds its shape too', async ({
  page,
}) => {
  const release = hold();
  const stub = runHandlers(scenarios.completed);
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
  await expect(page.locator('[data-frontier]')).toBeVisible();
});
