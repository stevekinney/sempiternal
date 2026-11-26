import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  runPath,
  scenarios,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';

// A page that is still reading holds the shape of what is coming. For Now the shape is known once
// the run's description has answered, so it is measured then: the placeholder's blocks are found by
// the same `data-shape-block` names the loaded page's blocks carry, and each is compared with its
// loaded self. The first block of the column must stand within 2px of where the loaded one does,
// and every block must be within 3% of its loaded height, at phone, tablet and laptop widths.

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

const versioning = {
  deployment: 'orders',
  buildId: '2026.11.13',
  behavior: 'pinned',
} as const;

const shapes: {
  name: string;
  shape: 'open' | 'closed' | 'closed-failed';
  scenario: RunScenario;
  held: string;
  first: string;
}[] = [
  {
    name: 'an open run',
    shape: 'open',
    scenario: { status: 'running', blocker: 'timer', versioning },
    held: 'history.page',
    first: 'headline',
  },
  {
    name: 'a closed run',
    shape: 'closed',
    scenario: { ...scenarios.completed, versioning },
    held: 'workflow.result',
    first: 'result',
  },
  {
    name: 'a closed run that failed',
    shape: 'closed-failed',
    scenario: { ...scenarios.failed, versioning },
    held: 'workflow.result',
    first: 'result',
  },
];

for (const { name, shape, scenario, held, first } of shapes) {
  test(`[run-now] the placeholder of ${name} holds the shape of the loaded page: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = runHandlers(scenario);
    const answer = stub.handlers[held];
    if (answer === undefined) throw new Error(`no ${held} handler`);
    await installGatewayStub(page, {
      ...stub.handlers,
      [held]: async (input) => {
        await release.released;
        return answer(input);
      },
    });
    const problems: string[] = [];
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, runPath());
      await expect(page.locator(`[data-now-loading="${shape}"]`)).toBeVisible();
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      release.release();
      await expect(page.locator('[data-now-loading]')).toHaveCount(0);
      await expect(page.locator('[data-run-body]')).toBeVisible();
      await page.evaluate(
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
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain(first);
      const firstTop = Math.abs(
        (loading[first]?.top ?? 0) - (loaded[first]?.top ?? 0),
      );
      if (firstTop > 2)
        problems.push(
          `${width}px ${first}: top is ${firstTop.toFixed(1)}px off`,
        );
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
        if (!(key in loading) && !key.startsWith('disclosure-'))
          problems.push(
            `${width}px ${key}: the loaded page has a block the placeholder does not`,
          );
      // Held again for the next width.
      Object.assign(release, hold());
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
