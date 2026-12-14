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
const moreButton = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: /^More run sections/ });

/** Opens a run section: its tab in the strip, or, on a phone, its item in the More menu. */
async function openSection(
  page: import('@playwright/test').Page,
  name: string,
): Promise<void> {
  const link = tabs(page).getByRole('link', { name });
  if (await link.isVisible()) return link.click();
  await moreButton(page).click();
  await page.getByRole('menuitemradio', { name }).click();
}

/** Every section a run offers, in order: the strip's tabs, then those in the More menu. */
async function sectionNames(
  page: import('@playwright/test').Page,
): Promise<string[]> {
  const strip = await tabs(page).getByRole('link').allTextContents();
  if (!(await moreButton(page).isVisible()))
    return strip.map((name) => name.trim());
  await moreButton(page).click();
  const rest = await page.getByRole('menuitemradio').allTextContents();
  await page.keyboard.press('Escape');
  return [...strip, ...rest].map((name) => name.trim());
}

/** The open section is the strip's current tab, or, on a phone, the name on the More button. */
async function expectOpenSection(
  page: import('@playwright/test').Page,
  name: string,
): Promise<void> {
  const link = tabs(page).getByRole('link', { name });
  if ((await link.count()) > 0 && (await link.isVisible()))
    await expect(link).toHaveAttribute('aria-current', 'page');
  else await expect(moreButton(page)).toHaveText(name);
}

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
    await openSection(page, 'Actions');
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

test('[run-frame] the status badge is level with the workflow type beside the title at every width, never beside the kind line', async ({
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
  // On a phone too the badge sits beside the type, on its line, so the header is a line shorter.
  expect(narrow.middle).toBeGreaterThan(narrow.typeTop);
  expect(narrow.middle).toBeLessThan(narrow.typeBottom);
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
  // On a phone the strip holds the first three, and the More menu the rest (its own test covers it).
  const phone = await moreButton(page).isVisible();
  const links = tabs(page).getByRole('link');
  const hrefs = [
    ['Now', base],
    ['History', `${base}/history`],
    ['Messages', `${base}/messages`],
    ['Payloads', `${base}/payloads`],
    ['Actions', `${base}/actions`],
  ].slice(0, phone ? 3 : 5);
  await expect(links).toHaveText(hrefs.map(([name]) => name!));
  for (const [index, [, href]] of hrefs.entries())
    await expect(links.nth(index)).toHaveAttribute('href', href!);
  await expect(links.nth(0)).toHaveAttribute('aria-current', 'page');
  await expect(links.nth(1)).not.toHaveAttribute('aria-current', 'page');
  await visit(page, `${base}/payloads`);
  await expectOpenSection(page, 'Payloads');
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
    await openSection(page, name);
    await expectOpenSection(page, name);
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
    expect(await sectionNames(page)).toEqual([
      'Now',
      'History',
      'Messages',
      'Payloads',
      'Actions',
    ]);
  }
  await openRun(page, scenarios.failed);
  expect(await sectionNames(page)).toEqual([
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

test('[run-frame] on a phone the strip holds the first three sections and a More menu holds the rest, in one row; from 480px every section is a tab in one row', async ({
  page,
}) => {
  for (const [name, scenario, all] of [
    [
      'open',
      scenarios.open,
      ['Now', 'History', 'Messages', 'Payloads', 'Actions'],
    ],
    [
      'failed',
      scenarios.failed,
      ['Now', 'History', 'Failure', 'Messages', 'Payloads', 'Actions'],
    ],
  ] as const) {
    await openRun(page, scenario);
    for (const width of [320, 375, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const phone = width < 480;
      const links = tabs(page).getByRole('link');
      await expect(
        links,
        `${name} run at ${width}px: the tabs in the strip`,
      ).toHaveText(phone ? all.slice(0, 3) : [...all]);
      const more = page.getByRole('button', { name: /^More run sections/ });
      const controls = phone
        ? [...(await links.all()), more]
        : await links.all();
      if (phone) await expect(more).toBeVisible();
      else await expect(more).toBeHidden();
      for (const control of controls)
        await expect(
          control,
          `${name} run at ${width}px: ${await control.textContent()} is fully visible`,
        ).toBeInViewport({ ratio: 1 });
      // One row: every control's middle lies within the first control's height.
      const boxes = await Promise.all(
        controls.map(async (control) => (await control.boundingBox())!),
      );
      const first = boxes[0]!;
      for (const box of boxes)
        expect(
          Math.abs(box.y + box.height / 2 - (first.y + first.height / 2)),
          `${name} run at ${width}px: the sections share one row`,
        ).toBeLessThanOrEqual(first.height / 2);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      if (phone) {
        await more.click();
        await expect(
          page.getByRole('menuitemradio'),
          `${name} run at ${width}px: the More menu`,
        ).toHaveText(all.slice(3));
        await page.keyboard.press('Escape');
      }
    }
  }
});

test('[run-frame] on a phone the More button takes the name of the open section it holds, and its menu opens a section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await openRun(page, scenarios.open);
  const more = page.getByRole('button', { name: /^More run sections/ });
  await expect(more).toHaveText('More');
  await more.click();
  await page.getByRole('menuitemradio', { name: 'Payloads' }).click();
  await expect(page).toHaveURL(/\/payloads$/);
  await expect(more).toHaveText('Payloads');
  await expect(more).toHaveAccessibleName('More run sections, Payloads open');
  await more.click();
  await expect(
    page.getByRole('menuitemradio', { name: 'Payloads' }),
  ).toBeChecked();
});

test('[run-frame] on a phone the header is three short lines: the trail, the title with its status, and the copy buttons', async ({
  page,
}) => {
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await openRun(page, scenarios.failed);
    const header = page.locator('[data-run-header]');
    const back = header.locator('.cinder-breadcrumbs__back');
    const current = header.locator('.cinder-breadcrumbs__current');
    const backBox = (await back.boundingBox())!;
    const currentBox = (await current.boundingBox())!;
    // One line: the label starts after the link ends and the two boxes overlap top to bottom (the
    // two are aligned on their baseline, so their tops differ by a few pixels with the font).
    expect(
      currentBox.x,
      `at ${width}px the run label follows the back link`,
    ).toBeGreaterThanOrEqual(backBox.x + backBox.width);
    expect(currentBox.y, `at ${width}px the trail is one line`).toBeLessThan(
      backBox.y + backBox.height,
    );
    expect(backBox.y).toBeLessThan(currentBox.y + currentBox.height);
    const title = (await header
      .getByRole('heading', { level: 1 })
      .boundingBox())!;
    const status = (await header
      .getByText('Failed', { exact: true })
      .boundingBox())!;
    expect(
      status.y + status.height / 2,
      `at ${width}px the status sits beside the title`,
    ).toBeLessThan(title.y + title.height);
    await expect(header.locator('.kind')).toBeHidden();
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

test('[run-frame] at phone width the back link and the run label share one line and one baseline with a separator, and never overlap', async ({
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
  // One line: the label starts after the link ends.
  expect(second.x).toBeGreaterThanOrEqual(first.x + first.width);
  // And on one baseline. The link's words and the run's label are set in the same face and size,
  // so their text sits on one baseline exactly when the boxes of their glyphs share a top and a
  // bottom. (Their element boxes do not: the link also holds a chevron.)
  const glyphs = await page.evaluate(() =>
    ['.cinder-breadcrumbs__back-label', '.cinder-breadcrumbs__current'].map(
      (selector) => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(selector)!);
        const box = range.getClientRects()[0]!;
        return { top: box.top, bottom: box.bottom };
      },
    ),
  );
  expect(Math.abs(glyphs[0]!.bottom - glyphs[1]!.bottom)).toBeLessThanOrEqual(
    0.5,
  );
  expect(Math.abs(glyphs[0]!.top - glyphs[1]!.top)).toBeLessThanOrEqual(0.5);
  await assertNoOverlap(page);
  // A separator stands between them, so the two never read as one string.
  const text = await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .evaluate((element: HTMLElement) => element.innerText.replace(/\s+/g, ' '));
  expect(text).toMatch(/Workflow \S+ \/ Run …/);
});

test('[run-frame] at phone width a long workflow id wraps inside the back link with its chevron on the first line, and the page never scrolls sideways', async ({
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
  // The id wraps, and the chevron sits beside its first line, centred on it, not on the middle of
  // the wrapped block.
  const chevron = await back.evaluate((link) => {
    const label = link.querySelector('.cinder-breadcrumbs__back-label')!;
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = [...range.getClientRects()];
    const icon = link.querySelector('svg')!.getBoundingClientRect();
    return {
      lines: new Set(lines.map((line) => Math.round(line.top))).size,
      iconMiddle: icon.top + icon.height / 2,
      firstLineMiddle: lines[0]!.top + lines[0]!.height / 2,
    };
  });
  expect(chevron.lines).toBeGreaterThan(1);
  expect(
    Math.abs(chevron.iconMiddle - chevron.firstLineMiddle),
  ).toBeLessThanOrEqual(2);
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

test('[run-frame] the status stands just after a long workflow type that wraps, never at the far edge of the room the title was given', async ({
  page,
}) => {
  const workflowType =
    'InvoiceReconciliationWorkflowForEuropeanTenantsWithLongName';
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await openRun(page, { ...scenarios.open, workflowType });
    await expect(
      header(page).getByText('Running', { exact: true }),
    ).toBeVisible();
    const gap = await page.evaluate(() => {
      const code = document.querySelector('.run-title code');
      const status = document.querySelector(
        '.run-title .cinder-page-header__status',
      );
      if (code === null || status === null) return null;
      const range = document.createRange();
      range.selectNodeContents(code);
      const lines = [...range.getClientRects()].filter(
        (rectangle) => rectangle.width > 0,
      );
      const tops = new Set(lines.map((rectangle) => Math.round(rectangle.top)));
      return {
        wraps: tops.size > 1,
        gap:
          status.getBoundingClientRect().left -
          Math.max(...lines.map((rectangle) => rectangle.right)),
      };
    });
    expect(gap?.wraps, `${width}px: the type wraps`).toBe(true);
    // Cinder's gap between the title and its status is 12px; a little more is rounding.
    expect(
      gap?.gap,
      `${width}px: the status follows the type`,
    ).toBeLessThanOrEqual(16);
    expect(
      gap?.gap,
      `${width}px: the status does not overlap the type`,
    ).toBeGreaterThanOrEqual(0);
  }
});

test('[run-frame] a long workflow type is shown whole on as many lines as it needs, never cut with an ellipsis', async ({
  page,
}) => {
  const workflowType =
    'InvoiceReconciliationWorkflowForEuropeanTenantsWithLongName';
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await openRun(page, { ...scenarios.open, workflowType });
    const title = page.getByRole('heading', { level: 1 });
    await expect(title.locator('code')).toHaveText(workflowType);
    const cut = await title.evaluate(
      (heading) => heading.scrollHeight > heading.clientHeight + 1,
    );
    expect(cut, `${width}px: the type is not cut`).toBe(false);
  }
});

test('[run-frame] a focused breadcrumb draws its whole ring, never cut by the trail it sits in', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await openRun(page, scenarios.open);
  const trail = page.getByRole('navigation', { name: /breadcrumb/i });
  const first = trail.getByRole('link').first();
  await first.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  // The ring is a box-shadow spread around the link; each clipping ancestor cuts what reaches past
  // its padding box and its overflow-clip-margin (which only `overflow: clip` honours).
  const cuts = await first.evaluate((link) => {
    // Each outset layer's last length is its spread; an inset layer is drawn inside the link.
    const spread = Math.max(
      0,
      ...getComputedStyle(link)
        .boxShadow.split(/,(?![^(]*\))/)
        .filter((layer) => !layer.includes('inset'))
        .map((layer) =>
          Number([...layer.matchAll(/(-?[\d.]+)px/g)].at(-1)?.[1] ?? 0),
        ),
    );
    const ring = link.getBoundingClientRect();
    const found: string[] = [];
    for (let box = link.parentElement; box; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (style.overflowX === 'visible' && style.overflowY === 'visible')
        continue;
      const margin =
        style.overflowX === 'clip' && style.overflowY === 'clip'
          ? Number.parseFloat(style.overflowClipMargin) || 0
          : 0;
      const edge = box.getBoundingClientRect();
      const reach = {
        left: edge.left - margin - (ring.left - spread),
        right: ring.right + spread - (edge.right + margin),
        top: edge.top - margin - (ring.top - spread),
        bottom: ring.bottom + spread - (edge.bottom + margin),
      };
      for (const [side, past] of Object.entries(reach))
        if (past > 0.5)
          found.push(
            `${box.className} cuts ${past.toFixed(1)}px on the ${side}`,
          );
    }
    return { spread, found };
  });
  expect(cuts.spread, 'the focused link draws a ring').toBeGreaterThan(0);
  expect(cuts.found).toEqual([]);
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
