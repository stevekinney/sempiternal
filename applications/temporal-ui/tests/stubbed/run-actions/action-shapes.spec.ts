import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  actionRun,
  actionsPath,
  type ActionStubOptions,
} from '../../fixtures/run-actions/action-stubs.ts';

// A page that is still reading holds the shape of what is coming. For Actions the shape is the list
// of actions beside the panel of the chosen one, and the placeholder is the loaded page's own markup,
// held in its own metrics, so the loaded blocks are measured by the same `data-shape-block` names and
// compared at phone, tablet and laptop widths: the first block within 2px of its loaded top, every
// block within 3% of its loaded height. The read that is held is the host's answer about the calls,
// which only decides whether a row says it is held back, so every read that decides the shape (the
// run, the reset points, the History, the builds and who polls them) has answered while the
// placeholder is measured.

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

const versioned = {
  deployment: 'orders',
  buildId: '2026.11.2',
  behavior: 'auto-upgrade',
} as const;

const scenarios: {
  name: string;
  options: ActionStubOptions;
  search?: string;
  /** The reads the shape depends on, which must have answered before the placeholder is measured. */
  reads: string[];
}[] = [
  {
    name: 'an open run on Reset',
    options: { run: { status: 'running', versioning: versioned } },
    reads: ['workflow.reset-points', 'history.page', 'workflow.explain'],
  },
  {
    name: 'a closed run on Reset',
    options: { run: { status: 'completed' } },
    reads: ['workflow.reset-points', 'history.page', 'workflow.describe'],
  },
  {
    name: 'an open run on the version change',
    options: { run: { status: 'running', versioning: versioned } },
    search: '?action=version',
    reads: [
      'workflow.reset-points',
      'history.page',
      'deployment.describe',
      'task-queue.section',
    ],
  },
  {
    name: 'a closed run on Pause',
    options: { run: { status: 'completed' } },
    search: '?action=pause',
    reads: ['workflow.reset-points', 'history.page', 'workflow.describe'],
  },
  {
    name: 'an open run on Terminate',
    options: { run: { status: 'running', versioning: versioned } },
    search: '?action=terminate',
    reads: ['workflow.reset-points', 'history.page', 'workflow.explain'],
  },
  {
    name: 'an open run on Export',
    options: { run: { status: 'running', versioning: versioned } },
    search: '?action=export',
    reads: ['workflow.reset-points', 'history.page', 'workflow.explain'],
  },
];

for (const { name, options, search, reads } of scenarios) {
  test(`[run-actions] the placeholder of ${name} holds the shape of the loaded page: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = actionRun(options);
    const capabilities = stub.handlers['connection.capabilities'];
    if (capabilities === undefined) throw new Error('no capabilities handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'connection.capabilities': async (input) => {
        await release.released;
        return capabilities(input);
      },
    });
    const problems: string[] = [];
    for (const width of [390, 768, 1280]) {
      const before = Object.fromEntries(
        reads.map((read) => [
          read,
          stub.calls.filter((call) => call.operation === read).length,
        ]),
      );
      await page.setViewportSize({ width, height: 900 });
      await visit(page, actionsPath(search));
      await expect(page.locator('[data-actions-loading]')).toBeVisible();
      // Every read that decides the shape has answered; only the host's word on the calls is held.
      for (const read of reads)
        await expect
          .poll(
            () => stub.calls.filter((call) => call.operation === read).length,
            { message: read },
          )
          .toBeGreaterThan(before[read] ?? 0);
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      release.release();
      await expect(page.locator('[data-actions-loading]')).toHaveCount(0);
      await expect(
        page.locator('[data-run-actions]:not([data-actions-covered])'),
      ).toBeVisible();
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain('list');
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

test('[run-actions] the placeholder is the loaded markup held inert and hidden, with a skeleton over each of its two blocks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const release = hold();
  const stub = actionRun({});
  const capabilities = stub.handlers['connection.capabilities'];
  if (capabilities === undefined) throw new Error('no capabilities handler');
  await installGatewayStub(page, {
    ...stub.handlers,
    'connection.capabilities': async (input) => {
      await release.released;
      return capabilities(input);
    },
  });
  await visit(page, actionsPath());
  await expect(page.locator('[data-actions-loading]')).toBeVisible();
  await expect(page.locator('[data-actions-loading] [inert]')).toHaveCount(2);
  await expect(
    page.locator('[data-actions-loading] .cinder-skeleton').first(),
  ).toBeVisible();
  // Nothing in the placeholder can be pressed.
  await expect(
    page
      .locator('[data-actions-loading]')
      .getByRole('button', { name: 'Prepare a reset plan' }),
  ).toHaveCount(0);
  release.release();
  await expect(page.locator('[data-actions-loading]')).toHaveCount(0);
});

test('[run-actions] before the first reset points have answered the placeholder holds the shape a run commonly has, which a run with four reset points fills exactly', async ({
  page,
}) => {
  const release = hold();
  const stub = actionRun({
    run: { status: 'running', versioning: versioned },
  });
  const points = stub.handlers['workflow.reset-points'];
  if (points === undefined) throw new Error('no reset points handler');
  const { requests } = await installGatewayStub(page, {
    ...stub.handlers,
    'workflow.reset-points': async (input) => {
      await release.released;
      return points(input);
    },
  });
  const problems: string[] = [];
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, actionsPath());
    await expect(page.locator('[data-actions-loading]')).toBeVisible();
    await expect
      .poll(
        () =>
          requests.filter(
            (request) => request.operation === 'workflow.reset-points',
          ).length,
      )
      .toBeGreaterThan(0);
    await settled(page);
    await animationsFinished(page.locator('body'));
    const loading = await blocks(page);
    release.release();
    await expect(page.locator('[data-actions-loading]')).toHaveCount(0);
    await settled(page);
    await animationsFinished(page.locator('body'));
    const loaded = await blocks(page);
    for (const key of ['list', 'panel']) {
      const was = loading[key]?.height ?? 0;
      const now = loaded[key]?.height ?? 0;
      if (Math.abs(was - now) / now > 0.03)
        problems.push(
          `${width}px ${key}: loading ${was.toFixed(1)}px, loaded ${now.toFixed(1)}px`,
        );
    }
    Object.assign(release, hold());
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
