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

// A page that is still reading holds the shape of what is coming. For Payloads the shape is known
// once the run's description has answered: the count line and the list, with one row for each
// payload the run is likely to hold (a run records about two payloads for every six events, which
// its description counts). The placeholder's blocks are found by the same `data-shape-block` names
// the loaded page's blocks carry, and each is compared with its loaded self at phone, tablet and
// laptop widths: the first block within 2px, every block within 3% of its loaded height.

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
  test(`[run-payloads] the placeholder of ${name} holds the shape of the loaded page and draws the row count of the run: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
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
    const problems: string[] = [];
    const expected = payloadEvents(options).filter((event) =>
      [
        'workflow-execution-started',
        'workflow-execution-completed',
        'activity-task-scheduled',
        'activity-task-completed',
      ].includes(event.type),
    ).length;
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, payloadsPath());
      await expect(page.locator('[data-payloads-loading]')).toBeVisible();
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      const placeholderRows = await rowsDrawn(page);
      release.release();
      await expect(page.locator('[data-payloads-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-payloads]')).toBeVisible();
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const loadedRows = await rowsDrawn(page);
      expect(loadedRows, `${width}px: the loaded list`).toBe(expected);
      expect(
        placeholderRows,
        `${width}px: the placeholder draws the row count of the run`,
      ).toBe(loadedRows);
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain('heading');
      const firstTop = Math.abs(
        (loading.heading?.top ?? 0) - (loaded.heading?.top ?? 0),
      );
      if (firstTop > 2)
        problems.push(
          `${width}px heading: top is ${firstTop.toFixed(1)}px off`,
        );
      for (const key of common) {
        const was = loading[key]?.height ?? 0;
        const now = loaded[key]?.height ?? 0;
        const off = Math.abs(was - now) / now;
        if (off > 0.03)
          problems.push(
            `${width}px ${key}: loading ${was.toFixed(1)}px, loaded ${now.toFixed(1)}px (${(off * 100).toFixed(1)}%)`,
          );
        const top = Math.abs(
          (loading[key]?.top ?? 0) - (loaded[key]?.top ?? 0),
        );
        if (top > 2)
          problems.push(`${width}px ${key}: top is ${top.toFixed(1)}px off`);
      }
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
