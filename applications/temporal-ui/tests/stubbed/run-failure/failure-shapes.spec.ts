import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  failurePath,
  failureRun,
  type FailureOptions,
} from '../../fixtures/run-failure/failure-stubs.ts';

// A page that is still reading holds the shape of what is coming. For Failure the shape is known
// once the run is known to have failed: the root cause (its status, the one focal value, the line
// under it and the event that records it), then the layers that wrapped it. The placeholder's
// blocks are found by the same `data-shape-block` names the loaded page's blocks carry, and each
// is compared with its loaded self at phone, tablet and laptop widths: the first block must stand
// within 2px of where the loaded one does, and every block must be within 3% of its loaded height.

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

const shapes: { name: string; options: FailureOptions }[] = [
  { name: 'a failure raised in an activity, with its stack', options: {} },
  {
    name: 'a failure raised in an activity that cannot be retried',
    options: { nonRetryable: true },
  },
];

for (const { name, options } of shapes) {
  test(`[run-failure] the placeholder of ${name} holds the shape of the loaded page: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = failureRun(options);
    const answer = stub.handlers['workflow.result'];
    if (answer === undefined) throw new Error('no workflow.result handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'workflow.result': async (input) => {
        await release.released;
        return answer(input);
      },
    });
    const problems: string[] = [];
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, failurePath());
      await expect(page.locator('[data-failure-loading]')).toBeVisible();
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      release.release();
      await expect(page.locator('[data-failure-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-failure]')).toBeVisible();
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain('root');
      const firstTop = Math.abs(
        (loading.root?.top ?? 0) - (loaded.root?.top ?? 0),
      );
      if (firstTop > 2)
        problems.push(`${width}px root: top is ${firstTop.toFixed(1)}px off`);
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

test('[run-failure] a failure deeper than the placeholder grows at the end of the page and never moves the root cause that was already drawn', async ({
  page,
}) => {
  const release = hold();
  const stub = failureRun({
    layers: ['child', 'timeout', 'activity', 'application'],
  });
  const answer = stub.handlers['workflow.result'];
  if (answer === undefined) throw new Error('no workflow.result handler');
  await installGatewayStub(page, {
    ...stub.handlers,
    'workflow.result': async (input) => {
      await release.released;
      return answer(input);
    },
  });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, failurePath());
    await expect(page.locator('[data-failure-loading]')).toBeVisible();
    await animationsFinished(page.locator('body'));
    const loading = await blocks(page);
    release.release();
    await expect(page.locator('[data-run-failure]')).toBeVisible();
    await settled(page);
    const loaded = await blocks(page);
    // Only what sits below the first block may change: nothing above or at the root cause moves.
    expect(
      Math.abs((loading.root?.top ?? 0) - (loaded.root?.top ?? 0)),
      `${width}px root top`,
    ).toBeLessThanOrEqual(2);
    Object.assign(release, hold());
  }
});
