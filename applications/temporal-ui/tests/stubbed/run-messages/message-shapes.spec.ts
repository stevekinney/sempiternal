import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  messageRun,
  messagesPath,
  type MessageStubOptions,
} from '../../fixtures/run-messages/message-stubs.ts';

// A page that is still reading holds the shape of what is coming. For Messages the shape depends on
// the run (open, closed, no worker) and on where the forms come from (the manifest, the worker's
// metadata, a refusal), and the placeholder follows what each read has answered. It is the loaded
// page's own markup, held in its own metrics, so the loaded blocks are measured by the same
// `data-shape-block` names and compared at phone, tablet and laptop widths: the first block within
// 2px of its loaded top, every block within 3% of its loaded height. The read that is held is the
// host's answer about the call, which only decides whether Send is offered, so every read that
// decides the shape has answered while the placeholder is measured.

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

const scenarios: {
  name: string;
  options: MessageStubOptions;
  /** The reads the shape depends on, which must have answered before the placeholder is measured. */
  reads: string[];
}[] = [
  {
    name: 'an open run with a project manifest',
    options: { manifest: 'declared' },
    reads: ['application.describe', 'workflow.explain'],
  },
  {
    name: 'a closed run with a project manifest',
    options: { run: { status: 'completed' }, manifest: 'declared' },
    reads: ['application.describe', 'task-queue.section'],
  },
  {
    name: 'an open run whose worker lists its handlers',
    options: { metadata: 'observed' },
    reads: ['application.describe', 'workflow.metadata'],
  },
  {
    name: 'an open run whose worker rejects the metadata',
    options: { metadata: 'rejected' },
    reads: ['application.describe', 'workflow.metadata'],
  },
  {
    name: 'a host with no manifest and no answer from the worker',
    options: { metadata: 'fails' },
    reads: ['application.describe', 'workflow.metadata'],
  },
  {
    name: 'an open run with no worker polling',
    options: {
      run: { status: 'running', workers: 'none' },
      manifest: 'declared',
    },
    reads: ['application.describe', 'workflow.explain'],
  },
  {
    name: 'a closed run with no worker polling',
    options: {
      run: { status: 'completed' },
      manifest: 'declared',
      pollers: 0,
    },
    reads: ['application.describe', 'task-queue.section'],
  },
];

for (const { name, options, reads } of scenarios) {
  test(`[run-messages] the placeholder of ${name} holds the shape of the loaded page: the first block within 2px and each block within 3% at 390, 768 and 1280`, async ({
    page,
  }) => {
    const release = hold();
    const stub = messageRun(options);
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
          stub.calls.filter((c) => c.operation === read).length,
        ]),
      );
      await page.setViewportSize({ width, height: 900 });
      await visit(page, messagesPath());
      await expect(page.locator('[data-messages-loading]')).toBeVisible();
      // Every read that decides the shape has answered; only the host's word on the call is held.
      for (const read of reads)
        await expect
          .poll(() => stub.calls.filter((c) => c.operation === read).length, {
            message: read,
          })
          .toBeGreaterThan(before[read] ?? 0);
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loading = await blocks(page);
      release.release();
      await expect(page.locator('[data-messages-loading]')).toHaveCount(0);
      await expect(
        page.locator('[data-run-messages]:not([data-messages-covered])'),
      ).toBeVisible();
      await settled(page);
      await animationsFinished(page.locator('body'));
      const loaded = await blocks(page);
      const common = Object.keys(loading).filter((key) => key in loaded);
      expect(
        common,
        `${width}px: the placeholder names blocks the page also has`,
      ).toContain('intro');
      const firstTop = Math.abs(
        (loading.intro?.top ?? 0) - (loaded.intro?.top ?? 0),
      );
      if (firstTop > 2)
        problems.push(`${width}px intro: top is ${firstTop.toFixed(1)}px off`);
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

test('[run-messages] before the worker has listed its handlers the placeholder draws the commonest shape, a query and two signals, which a worker listing two signals fills exactly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const release = hold();
  const stub = messageRun({ metadata: 'observed' });
  const metadata = stub.handlers['workflow.metadata'];
  if (metadata === undefined) throw new Error('no metadata handler');
  const { requests } = await installGatewayStub(page, {
    ...stub.handlers,
    'workflow.metadata': async (input) => {
      await release.released;
      return metadata(input);
    },
  });
  await visit(page, messagesPath());
  await expect(page.locator('[data-messages-loading]')).toBeVisible();
  await expect
    .poll(
      () => requests.filter((r) => r.operation === 'workflow.metadata').length,
    )
    .toBe(1);
  await settled(page);
  const loading = await blocks(page);
  // The placeholder is the loaded markup held inert and hidden, with a skeleton over each block.
  await expect(page.locator('[data-messages-loading] [inert]')).toHaveCount(2);
  await expect(
    page.locator('[data-messages-loading] .cinder-skeleton').first(),
  ).toBeVisible();
  release.release();
  await expect(page.locator('[data-messages-loading]')).toHaveCount(0);
  await settled(page);
  const loaded = await blocks(page);
  for (const key of ['intro', 'send']) {
    const was = loading[key]?.height ?? 0;
    const now = loaded[key]?.height ?? 0;
    expect(Math.abs(was - now) / now, key).toBeLessThanOrEqual(0.03);
  }
});
