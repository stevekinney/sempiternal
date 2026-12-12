import { expect, test } from '@playwright/test';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  asked,
  contrastOf,
  fontFamilies,
  openRun,
} from '../../fixtures/run-now/open-run.ts';
import { messageRun } from '../../fixtures/run-messages/message-stubs.ts';
import {
  actionRun,
  openActions,
} from '../../fixtures/run-actions/action-stubs.ts';
import {
  runHandlers,
  runPath,
  scenarios,
  workflowId,
  runId,
  type RunScenario,
  type Status,
} from '../../fixtures/run-now/run-stubs.ts';

const header = (page: import('@playwright/test').Page) =>
  page.locator('[data-run-header]');
const tabs = (page: import('@playwright/test').Page) =>
  page.getByRole('navigation', { name: 'Run sections' });

test('[run-frame] the header says one status for the run, and every tab says the same word', async ({
  page,
}) => {
  const words: [RunScenario, string][] = [
    [scenarios.open, 'Running'],
    [scenarios.noWorker, 'Running'],
    [scenarios.paused, 'Paused'],
    [scenarios.completed, 'Completed'],
    [scenarios.failed, 'Failed'],
    [scenarios.continuedAsNew, 'Continued as new'],
    [scenarios.terminated, 'Terminated'],
  ];
  for (const [scenario, word] of words) {
    // Actions reads the reset points, the host's word on each call and the queue's pollers, beside the run.
    const { handlers: actionHandlers } = actionRun({ run: scenario });
    await openRun(page, scenario, {
      handlers: Object.fromEntries(
        [
          'workflow.reset-points',
          'connection.capabilities',
          'task-queue.section',
        ].map((operation) => [operation, actionHandlers[operation]!]),
      ),
    });
    await expect(header(page)).toContainText(word);
    // Another tab is inside the same frame, with the same word: moved to by its link, so the frame is
    // the one that was read.
    await tabs(page).getByRole('link', { name: 'Actions' }).click();
    await expect(page.locator('[data-run-actions]')).toBeVisible();
    await expect(header(page)).toContainText(word);
    await expect(header(page).locator('.cinder-badge')).toHaveCount(1);
  }
});

test('[run-frame] the title names its kind in a muted line above the monospace workflow type, and the accessible name carries both once', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveAccessibleName('Workflow type order');
  // The kind line sits above the heading, hidden from a screen reader, which the heading's own
  // accessible name replaces; Cinder then places the inline status level with the type.
  const parts = await title.evaluate((element) => {
    const kind = document.querySelector('[data-run-header] .kind');
    const type = element.querySelector('code');
    if (!kind || !type) return undefined;
    const probe = document.createElement('span');
    probe.style.color = 'var(--cinder-text-muted)';
    document.body.appendChild(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    return {
      kind: kind.textContent?.trim(),
      kindColor: getComputedStyle(kind).color,
      muted,
      typeFont: getComputedStyle(type).fontFamily,
      kindFont: getComputedStyle(kind).fontFamily,
      kindAbove:
        kind.getBoundingClientRect().bottom <=
        type.getBoundingClientRect().top + 1,
    };
  });
  expect(parts?.kind).toBe('Workflow type');
  expect(parts?.kindColor).toBe(parts?.muted);
  expect(parts?.typeFont).toMatch(/mono/i);
  expect(parts?.kindFont).not.toMatch(/mono/i);
  expect(parts?.kindAbove).toBe(true);
});

test('[run-frame] the status badge is level with the workflow type beside the title, and under the type on a phone, never beside the kind line', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const measure = () =>
    page.evaluate(() => {
      const title = document.querySelector('[data-run-header] h1');
      const type = title?.querySelector('code')?.getBoundingClientRect();
      const kind = document
        .querySelector('[data-run-header] .kind')
        ?.getBoundingClientRect();
      const badge = document
        .querySelector('[data-run-header] .cinder-badge')
        ?.getBoundingClientRect();
      if (!type || !kind || !badge) return undefined;
      return {
        middle: badge.top + badge.height / 2,
        typeTop: type.top,
        typeBottom: type.bottom,
        kindBottom: kind.bottom,
        badgeTop: badge.top,
      };
    });
  await page.setViewportSize({ width: 1280, height: 800 });
  const wide = await measure();
  expect(wide).toBeDefined();
  if (wide === undefined) return;
  // Level with the type: the badge's centre is within a quarter of the type's height of the type's
  // centre, so a badge beside the muted kind line above it fails.
  const typeMiddle = (wide.typeTop + wide.typeBottom) / 2;
  expect(Math.abs(wide.middle - typeMiddle)).toBeLessThanOrEqual(
    (wide.typeBottom - wide.typeTop) / 4,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await measure();
  expect(narrow).toBeDefined();
  if (narrow === undefined) return;
  // Cinder gives a phone's badge a line of its own under the title: under the type, not beside the
  // muted kind line.
  expect(narrow.badgeTop).toBeGreaterThanOrEqual(narrow.typeBottom - 2);
});

test('[run-frame] the status is derived once: an open run with no worker is Running in the header and warned about in the body, and a paused run is Paused in both', async ({
  page,
}) => {
  await openRun(page, scenarios.noWorker);
  await expect(header(page)).toContainText('Running');
  await expect(page.getByText(/No worker polls/)).toBeVisible();
  await openRun(page, scenarios.paused);
  await expect(header(page)).toContainText('Paused');
  await expect(page.getByText('This run is paused')).toBeVisible();
  // A closed run says its outcome and never a worker warning.
  await openRun(page, scenarios.completed);
  await expect(header(page)).toContainText('Completed');
  await expect(page.getByText(/No worker polls/)).toHaveCount(0);
  await expect(page.locator('[data-run-frame]')).toHaveAttribute(
    'data-run-state',
    'closed',
  );
});

test('[run-frame] the tabs are real links to the same run on another tab, and the current one is marked', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const base = runPath();
  const links = tabs(page).getByRole('link');
  await expect(links).toHaveText([
    'Now',
    'History',
    'Messages',
    'Payloads',
    'Actions',
  ]);
  await expect(links.nth(0)).toHaveAttribute('href', base);
  await expect(links.nth(1)).toHaveAttribute('href', `${base}/history`);
  await expect(links.nth(2)).toHaveAttribute('href', `${base}/messages`);
  await expect(links.nth(3)).toHaveAttribute('href', `${base}/payloads`);
  await expect(links.nth(4)).toHaveAttribute('href', `${base}/actions`);
  await expect(links.nth(0)).toHaveAttribute('aria-current', 'page');
  await expect(links.nth(1)).not.toHaveAttribute('aria-current', 'page');
  await visit(page, `${base}/payloads`);
  await expect(
    tabs(page).getByRole('link', { name: 'Payloads' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('[run-frame] navigating among the tabs keeps the frame mounted and reads the run once', async ({
  page,
}) => {
  // Messages reads the manifest, the queue, the worker's metadata and the host's word on a call, and
  // Actions reads the reset points.
  const { handlers: messageHandlers } = messageRun({ metadata: 'observed' });
  const { handlers: actionHandlers } = actionRun({ run: scenarios.open });
  const { stub } = await openRun(page, scenarios.open, {
    handlers: Object.fromEntries(
      [
        'application.describe',
        'workflow.metadata',
        'task-queue.section',
        'connection.capabilities',
        'workflow.reset-points',
      ].flatMap((operation) => {
        const handler = messageHandlers[operation] ?? actionHandlers[operation];
        return handler === undefined ? [] : [[operation, handler]];
      }),
    ),
  });
  // The frame element is tagged, and the tag is still on it after each move.
  await page.locator('[data-run-frame]').evaluate((element) => {
    element.setAttribute('data-test-tag', 'mounted');
  });
  for (const name of ['History', 'Messages', 'Payloads', 'Actions', 'Now']) {
    await tabs(page).getByRole('link', { name }).click();
    await expect(tabs(page).getByRole('link', { name })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(
      page.locator('[data-run-frame][data-test-tag="mounted"]'),
    ).toHaveCount(1);
  }
  await expect(page.getByText(/^Waiting on activity/)).toBeVisible();
  expect(asked(stub, 'workflow.describe')).toHaveLength(1);
  expect(asked(stub, 'workflow.explain')).toHaveLength(1);
});

test('[run-frame] has no Example Select, and the breadcrumbs link to the namespace, Executions and the workflow chain', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  await expect(page.getByLabel('Example run')).toHaveCount(0);
  await expect(page.getByText(/^Example/)).toHaveCount(0);
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  // At phone width the trail is a back link to the chain and the run; wider it is the whole trail.
  const wide = (page.viewportSize()?.width ?? 0) >= 640;
  if (wide) {
    await expect(
      crumbs.getByRole('link', { name: 'Namespace default' }),
    ).toHaveAttribute('href', '/connections/local/namespaces/default');
    await expect(
      crumbs.getByRole('link', { name: 'Executions' }),
    ).toHaveAttribute(
      'href',
      '/connections/local/namespaces/default/executions',
    );
  }
  await expect(
    crumbs.getByRole('link', {
      name: wide ? `Workflow ${workflowId}` : `Back to Workflow ${workflowId}`,
    }),
  ).toHaveAttribute(
    'href',
    `/connections/local/namespaces/default/workflows/${workflowId}`,
  );
  await expect(crumbs.getByText(/^Run …/)).toHaveText(
    `Run …${runId.slice(-6)}`,
  );
});

test('[run-frame] identifiers in the breadcrumbs and the title are monospace', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const title = await fontFamilies(page, 'h1 code');
  expect(title.family).toBe(title.monospace);
  const wide = (page.viewportSize()?.width ?? 0) >= 640;
  const current = await fontFamilies(page, '.cinder-breadcrumbs__current');
  expect(current.family).toBe(current.monospace);
  const chain = await fontFamilies(
    page,
    wide
      ? '.cinder-breadcrumbs__item:nth-child(3) a'
      : '.cinder-breadcrumbs__back-label',
  );
  expect(chain.family).toBe(chain.monospace);
});

test('[run-frame] the Failure tab is offered only to a run that closed with a failure, and its address opens Now for any other run', async ({
  page,
}) => {
  const statuses: Status[] = [
    'running',
    'paused',
    'completed',
    'canceled',
    'terminated',
    'continued-as-new',
    'timed-out',
  ];
  for (const status of statuses) {
    await openRun(page, { status });
    await expect(tabs(page).getByRole('link')).toHaveText([
      'Now',
      'History',
      'Messages',
      'Payloads',
      'Actions',
    ]);
  }
  await openRun(page, scenarios.failed);
  await expect(tabs(page).getByRole('link')).toHaveText([
    'Now',
    'History',
    'Failure',
    'Messages',
    'Payloads',
    'Actions',
  ]);
  // The address of the Failure tab of a run that did not fail opens Now, inside the same frame.
  await openRun(page, scenarios.completed, {
    path: `${runPath()}/failure`,
    unread: true,
  });
  await expect(page).toHaveURL(runPath());
  await expect(page.getByText(/^Completed after/)).toBeVisible();
  // A failed run keeps the tab and its address.
  await openRun(page, scenarios.failed, { path: `${runPath()}/failure` });
  await expect(page).toHaveURL(`${runPath()}/failure`);
  await expect(
    tabs(page).getByRole('link', { name: 'Failure' }),
  ).toHaveAttribute('aria-current', 'page');
  // The Failure page is built: it draws inside the same frame.
  await expect(page.locator('[data-run-failure]')).toBeVisible();
});

test('[run-frame] on a phone the tabs fill the strip in rows of three, and from 768px they keep one row', async ({
  page,
}) => {
  for (const [name, scenario] of [
    ['open', scenarios.open],
    ['failed', scenarios.failed],
  ] as const) {
    await openRun(page, scenario);
    for (const width of [320, 375, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const links = tabs(page).getByRole('link');
      for (const link of await links.all()) {
        await expect(
          link,
          `${name} run at ${width}px: ${await link.textContent()} is fully visible`,
        ).toBeInViewport({ ratio: 1 });
      }
      // The strip clips its links when they overflow it, so it must not need to scroll.
      expect(
        await page
          .locator('.cinder-segmented-control-container:has(#run-tabs)')
          .evaluate((strip) => strip.scrollWidth <= strip.clientWidth),
        `${name} run at ${width}px: the tab strip does not scroll sideways`,
      ).toBe(true);
      const rows = await tabs(page)
        .getByRole('link')
        .evaluateAll((links) =>
          links.map((link) => {
            const box = link.getBoundingClientRect();
            return { top: Math.round(box.top), right: Math.round(box.right) };
          }),
        );
      expect(
        new Set(rows.map((row) => row.top)).size,
        `${name} run at ${width}px: number of tab rows`,
      ).toBe(width < 480 ? 2 : 1);
      if (width < 480) {
        // Each row spans the strip: no empty cell and no unused width beside the tabs.
        const spans = await page.evaluate(() => {
          const frame = document.querySelector('[data-run-frame]');
          const strip = document.querySelector('#run-tabs');
          if (frame === null || strip === null) return [];
          const right = frame.getBoundingClientRect().right;
          const rows = new Map<number, number>();
          for (const link of strip.querySelectorAll('a')) {
            const box = link.getBoundingClientRect();
            const top = Math.round(box.top);
            rows.set(top, Math.max(rows.get(top) ?? 0, box.right));
          }
          return [...rows.values()].map((end) => right - end);
        });
        for (const gap of spans)
          expect(
            gap,
            `${name} run at ${width}px: each row of tabs reaches the end of the strip`,
          ).toBeLessThanOrEqual(4);
      }
      expect(
        Math.max(...rows.map((row) => row.right)),
        `${name} run at ${width}px: inside the screen`,
      ).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    }
  }
});

test('[run-frame] the content and the rail start on the same row from 1100px, and below it the rail gives way to the Run details disclosure', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  await page.setViewportSize({ width: 1280, height: 900 });
  const body = page.locator('[data-run-body]');
  const top = (selector: string) =>
    body
      .locator(selector)
      .first()
      .evaluate((element) => element.getBoundingClientRect().top);
  expect(
    Math.abs(
      (await top('.content [data-shape-block]')) -
        (await top('.rail [data-shape-block]')),
    ),
  ).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole('complementary', { name: 'Run details' }),
  ).toBeVisible();
  await expect(page.locator('[data-run-details="disclosure"]')).toBeHidden();
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(
    page.getByRole('complementary', { name: 'Run details' }),
  ).toBeHidden();
  const disclosure = page.locator('[data-run-details="disclosure"]');
  await expect(disclosure).toBeVisible();
  await disclosure.getByRole('button', { name: 'Run details' }).click();
  await expect(disclosure.getByText('Events', { exact: true })).toBeVisible();
  await expect(
    disclosure.getByRole('heading', { name: 'Task queue' }),
  ).toBeVisible();
  await expect(
    disclosure.getByRole('heading', { name: 'Versioning' }),
  ).toBeVisible();
});

test('[run-frame] the Running badge text meets 4.5:1 against its tint in light and dark', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  // Colours ease between the schemes, so they are measured at rest, not part way.
  await page.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; }',
  });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const contrast = await contrastOf(page, '[data-run-header] .cinder-badge');
    expect(contrast, `Running in ${colorScheme}`).toBeGreaterThanOrEqual(4.5);
  }
  // The Completed badge is measured the same way, so the Running one is judged against a known pass.
  await openRun(page, scenarios.completed);
  await page.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; }',
  });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(
      await contrastOf(page, '[data-run-header] .cinder-badge'),
    ).toBeGreaterThanOrEqual(4.5);
  }
});

test('[run-frame] at phone width the back link and the run label are on separate lines, never one string', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  await page.setViewportSize({ width: 390, height: 844 });
  const back = page.locator('.cinder-breadcrumbs__back');
  const label = page.locator('.cinder-breadcrumbs__current');
  const first = await back.boundingBox();
  const second = await label.boundingBox();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  if (first === null || second === null) return;
  // The label starts below the bottom of the link, so the two boxes share no line.
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 2);
  await assertNoOverlap(page);
  // Stacked, the trail draws no separator on a line of its own between the two.
  const lines = await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .evaluate((element: HTMLElement) =>
      element.innerText.split('\n').map((line: string) => line.trim()),
    );
  expect(lines).not.toContain('/');
});

test('[run-frame] at phone width a long workflow id wraps inside the back link, and the page never scrolls sideways', async ({
  page,
}) => {
  const longId = `invoice-reconciliation/2026-12/tenant-${'northwind-'.repeat(12)}000000000042`;
  await page.setViewportSize({ width: 375, height: 812 });
  await openRun(page, scenarios.open, { path: runPath(runId, longId) });
  const back = page.getByRole('link', { name: `Back to Workflow ${longId}` });
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

test('[run-frame] a long workflow type wraps where its words meet, and its text and accessible name are unchanged', async ({
  page,
}) => {
  const workflowType = 'deferredActivityWorkflowWithLongName';
  await page.setViewportSize({ width: 375, height: 812 });
  await openRun(page, { ...scenarios.open, workflowType });
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveAccessibleName(`Workflow type ${workflowType}`);
  await expect(title.locator('code')).toHaveText(workflowType);
  // Every line of the type starts at a word: a capital, never a letter cut from the word before.
  const starts = await title.locator('code').evaluate((code) => {
    const range = document.createRange();
    const text = code.textContent ?? '';
    const tops = new Map<number, number>();
    let offset = 0;
    for (const node of code.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const value = node.textContent ?? '';
      for (let index = 0; index < value.length; index += 1) {
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        if (!tops.has(top)) tops.set(top, offset + index);
      }
      offset += value.length;
    }
    return [...tops.values()].map((index) => text[index]);
  });
  expect(starts.length).toBeGreaterThan(1);
  for (const start of starts) expect(start).toMatch(/[A-Za-z]/);
  for (const start of starts.slice(1)) expect(start).toMatch(/[A-Z]/);
});

test('[run-frame] while the run is being read the frame is already there: its title is a placeholder and its breadcrumbs and tabs are real', async ({
  page,
}) => {
  const release = hold();
  const stub = runHandlers(scenarios.open);
  const answer = stub.handlers['workflow.describe'];
  if (answer === undefined) throw new Error('no describe handler');
  await installGatewayStub(page, {
    ...stub.handlers,
    'workflow.describe': async (input) => {
      await release.released;
      return answer(input);
    },
  });
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, runPath());
    // The breadcrumbs, the title and the tabs are real while the description is in flight.
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /^Workflow type\s+Loading run$/,
      }),
    ).toBeVisible();
    await expect(tabs(page).getByRole('link', { name: 'Now' })).toBeVisible();
    // The title slot holds a placeholder at the title's size, never the workflow id: that is in the
    // breadcrumbs already.
    const title = page.getByRole('heading', { level: 1 });
    await expect(title).not.toContainText(workflowId);
    await expect(title.locator('.cinder-skeleton')).toBeVisible();
    release.release();
    await expect(
      page.getByRole('heading', { level: 1, name: 'order' }),
    ).toBeVisible();
    // Held again for the next width.
    const next = hold();
    Object.assign(release, next);
  }
});

// Every page of the design is built now, so no route reaches the placeholder any more; the sentence
// it names an unbuilt page with is read in the unbuilt route's own component test.
test('[run-frame] no run tab is drawn by the placeholder any more', async ({
  page,
}) => {
  await openActions(page, { run: scenarios.open });
  await expect(page.locator('[data-run-actions]')).toBeVisible();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});
