import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  payloadEvents,
  payloadRun,
  payloadsPath,
  type PayloadStubOptions,
} from '../../fixtures/run-payloads/payload-stubs.ts';

// A page that is still reading draws a placeholder with one row for each payload the run is likely to
// hold. No spec measures that placeholder against the loaded page; these check how many rows it draws.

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

/** How many rows the list draws: the placeholder's, or the loaded list's. */
const rowsDrawn = (page: Page) =>
  page.evaluate(() => {
    const placeholder = document.querySelector('[data-payloads-loading]');
    if (placeholder !== null) {
      const wide = placeholder.querySelector('.wide');
      const shown = wide !== null && getComputedStyle(wide).display !== 'none';
      return placeholder.querySelectorAll(
        shown
          ? '.wide .cinder-selectable-row'
          : '.narrow .cinder-grouped-list-item',
      ).length;
    }
    const rows = document.querySelectorAll(
      '[data-run-payloads] nav .cinder-selectable-row',
    );
    if (rows.length > 0) return rows.length;
    return document.querySelectorAll(
      '[data-run-payloads] .cinder-grouped-list-item',
    ).length;
  });

const runs: { name: string; options: PayloadStubOptions }[] = [
  { name: 'a run of five activities', options: { activities: 5 } },
  { name: 'a run of twelve activities', options: { activities: 12 } },
  {
    name: 'a run with an encrypted input',
    options: {
      activities: 6,
      input: [
        {
          metadata: {
            encoding: Buffer.from('binary/encrypted').toString('base64'),
          },
          data: Buffer.from('sealed').toString('base64'),
        },
      ],
    },
  },
];

for (const { name, options } of runs) {
  test(`[run-payloads] the placeholder of ${name} draws the row count of the run at 390 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = payloadRun(options);
    const answer = stub.handlers['history.page'];
    if (answer === undefined) throw new Error('no history.page handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async (input) => {
        await release.released;
        return answer(input);
      },
    });
    const expected = payloadEvents(options).filter((event) =>
      [
        'workflow-execution-started',
        'workflow-execution-completed',
        'activity-task-scheduled',
        'activity-task-completed',
      ].includes(event.type),
    ).length;
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, payloadsPath());
      await expect(page.locator('[data-payloads-loading]')).toBeVisible();
      await animationsFinished(page.locator('body'));
      const placeholderRows = await rowsDrawn(page);
      release.release();
      await expect(page.locator('[data-payloads-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-payloads]')).toBeVisible();
      await settled(page);
      const loadedRows = await rowsDrawn(page);
      expect(loadedRows, `${width}px: the loaded list`).toBe(expected);
      expect(
        placeholderRows,
        `${width}px: the placeholder draws the row count of the run`,
      ).toBe(loadedRows);
      Object.assign(release, hold());
    }
  });
}

test('[run-payloads] the placeholder draws more rows for a longer run and fewer for a shorter one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const counts: number[] = [];
  for (const activities of [2, 8]) {
    const release = hold();
    const stub = payloadRun({ activities });
    const answer = stub.handlers['history.page'];
    if (answer === undefined) throw new Error('no history.page handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async (input) => {
        await release.released;
        return answer(input);
      },
    });
    await visit(page, payloadsPath());
    await expect(page.locator('[data-payloads-loading]')).toBeVisible();
    counts.push(await rowsDrawn(page));
    release.release();
    await expect(page.locator('[data-run-payloads]')).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect(counts[1]).toBeGreaterThan(counts[0] ?? 0);
  expect(counts).toEqual([6, 18]);
});
