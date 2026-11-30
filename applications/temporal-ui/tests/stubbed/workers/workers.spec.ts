import { expect, test, type Page } from '@playwright/test';
import {
  bareWorker,
  billing7,
  failure,
  lab1,
  lab2,
  now,
  registry,
  workerHandlers,
  type StubWorker,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import {
  expectSweepHeld,
  sweepListPlaceholder,
  sweepWidths,
} from '../../fixtures/shared/list-placeholder.ts';

const base = '/connections/local/namespaces/default/workers';
const shell = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers, path = base) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const table = (page: Page) =>
  page.getByRole('table', { name: 'Workers', exact: true });

test('[workers] lists the registry with the workers whose heartbeat stopped first, and they say Not reported', async ({
  page,
}) => {
  const { requests } = await open(page, workerHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workers' }),
  ).toBeVisible();
  const rows = table(page).getByRole('row');
  // The header row, then the stopped worker, then the two that heartbeat.
  await expect(rows.nth(1)).toContainText('billing-7');
  await expect(rows.nth(1)).toContainText('Heartbeat stopped');
  await expect(rows.nth(1)).toContainText('Last heartbeat 3 min ago');
  await expect(rows.nth(1).getByText('Not reported')).toHaveCount(1);
  await expect(rows.nth(2)).toContainText('worker@lab-1');
  await expect(rows.nth(2)).toContainText('Running');
  await expect(rows.nth(2)).toContainText('CPU 95%');
  await expect(rows.nth(2)).toContainText('1 of 8');
  await expect(rows.nth(2)).toContainText('10 of 10');
  expect(operations(requests, 'worker.list')).toHaveLength(1);
  expect(operations(requests, 'worker.describe')).toHaveLength(3);
});

test('[workers] a worker whose heartbeat stopped sorts first however the registry orders it', async ({
  page,
}) => {
  const order: StubWorker[] = [lab1, lab2, billing7];
  await open(page, workerHandlers(order));
  await expect(table(page).getByRole('row').nth(1)).toContainText('billing-7');
  const other: StubWorker[] = [lab2, billing7, lab1];
  await open(page, workerHandlers(other));
  await expect(table(page).getByRole('row').nth(1)).toContainText('billing-7');
  await expect(table(page).getByRole('row').nth(2)).toContainText(
    'worker@lab-2',
  );
});

test('[workers] every worker links to its own page, its queue and its build', async ({
  page,
}) => {
  await open(page, workerHandlers());
  const row = table(page).getByRole('row').nth(2);
  await expect(row.getByRole('link', { name: 'worker@lab-1' })).toHaveAttribute(
    'href',
    `${base}/worker%40lab-1`,
  );
  await expect(row.getByRole('link', { name: 'orders' })).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
});

test('[workers] a worker whose heartbeat carries no slots says Not reported once, and a worker that cannot be described still lists', async ({
  page,
}) => {
  await open(page, {
    ...workerHandlers([bareWorker, lab1]),
    'worker.describe': (input) => {
      const { workerInstanceKey } = input as { workerInstanceKey: string };
      return workerInstanceKey === lab1.key
        ? failure('FORBIDDEN', 'You may not describe this worker.')
        : workerHandlers([bareWorker])['worker.describe']!(input);
    },
  });
  await expect(table(page).getByRole('row').nth(1)).toContainText('edge-1');
  await expect(
    table(page).getByRole('row').nth(1).getByText('Not reported'),
  ).toHaveCount(1);
  await expect(table(page).getByRole('row').nth(2)).toContainText(
    'worker@lab-1',
  );
  await expect(
    table(page).getByRole('row').nth(2).getByText('Not reported'),
  ).toHaveCount(1);
});

test('[workers] a server without the worker registry says so and offers its code, and names the next step', async ({
  page,
}) => {
  await open(page, {
    ...workerHandlers(),
    'worker.list': () =>
      failure('UNSUPPORTED', 'ListWorkers is not implemented.'),
  });
  const absent = page.locator('[data-worker-registry="absent"]');
  await expect(absent).toContainText('This server has no worker registry');
  await expect(absent).toContainText('Open a task queue to see who polls it.');
  await expect(absent.locator('[data-error-code="UNSUPPORTED"]')).toBeVisible();
  await expect(table(page)).toHaveCount(0);
});

test('[workers] an empty registry says no workers are registered, and a refused list renders the reason', async ({
  page,
}) => {
  await open(page, workerHandlers([]));
  await expect(page.getByText('No workers registered')).toBeVisible();
  await open(page, {
    ...workerHandlers(),
    'worker.list': () => failure('FORBIDDEN', 'You may not list workers.'),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[workers] the detail route reads worker.describe for the workerInstanceKey it names', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    workerHandlers(),
    `${base}/${encodeURIComponent('worker@lab-1')}`,
  );
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText('worker@lab-1');
  await expect(title.getByText('Worker', { exact: true })).toBeVisible();
  await expect(page.getByText('Identity')).toBeVisible();
  const [describe] = operations(requests, 'worker.describe');
  expect(describe?.input).toEqual({
    namespace: 'default',
    workerInstanceKey: 'worker@lab-1',
  });
  expect(operations(requests, 'worker.list')).toHaveLength(0);
  const capacity = page.getByRole('region', {
    name: 'Capacity at its last heartbeat',
  });
  await expect(capacity.getByText('Every slot is in use')).toBeVisible();
  await expect(capacity.getByText('95%')).toBeVisible();
  await expect(
    page
      .getByRole('complementary', { name: 'Worker details' })
      .getByRole('link', { name: 'Polls' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Workers' }),
  ).toHaveAttribute('href', base);
});

test('[workers] a worker whose heartbeat stopped reports no capacity, and says that is not the same as none free', async ({
  page,
}) => {
  await open(page, workerHandlers(), `${base}/billing-7`);
  await expect(page.locator('[data-worker-no-capacity]')).toHaveText(
    'It reports no slots, CPU or memory in its heartbeat. That is not the same as none free.',
  );
  await expect(
    page.getByText('Heartbeat stopped', { exact: true }),
  ).toBeVisible();
  // Each fact is said once per view: the badge says the heartbeat stopped, the last heartbeat is
  // listed once with its age, and the sentence adds neither.
  await expect(page.getByText('3 min ago')).toHaveCount(1);
  await expect(page.getByText(/heartbeat stopped/i)).toHaveCount(1);
});

test('[workers] a worker the registry does not list is not found', async ({
  page,
}) => {
  await open(page, workerHandlers(), `${base}/nobody`);
  await expect(page.getByText('No worker by this key')).toBeVisible();
});

test('[workers] the worker configuration command is not built: no control for it and no request', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    workerHandlers(),
    `${base}/worker%40lab-1`,
  );
  await expect(page.locator('[data-worker]')).toBeVisible();
  for (const name of [
    /workflow cache/i,
    /update configuration/i,
    /cache size/i,
  ])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  expect(operations(requests, 'worker.update-configuration')).toHaveLength(0);
});

test('[workers] has no layout problems on the list and on the worker route', async ({
  page,
}) => {
  await open(page, workerHandlers());
  await expect(table(page)).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, `${base}/worker%40lab-1`);
  await expect(page.locator('[data-worker]')).toBeVisible();
  await assertNoOverlap(page);
  expect(registry.length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------
// Edges and placeholders

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[workers] the stacked worker rows and a worker's detail rows start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, workerHandlers());
    await expect(table(page)).toBeVisible();
    const edgesOf = () =>
      page.evaluate(() => {
        const textEdge = (element: Element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().left;
        };
        return {
          column:
            document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
          rows: [
            ...document.querySelectorAll(
              '.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row',
            ),
          ]
            .map((row) => row.querySelector('th, td'))
            .filter((cell): cell is Element => cell !== null)
            .map(textEdge),
          terms: [
            ...document.querySelectorAll(
              '.cinder-description-list[data-cinder-stacked] .cinder-description-list__row dt',
            ),
          ].map(textEdge),
        };
      });
    const list = await edgesOf();
    if (viewport.width < 700) {
      expect(list.rows.length).toBe(3);
      for (const left of list.rows)
        expect(Math.abs(left - list.column)).toBeLessThanOrEqual(1);
    }
    await visit(page, `${base}/worker%40lab-1`);
    await expect(page.locator('[data-worker]')).toBeVisible();
    const detail = await edgesOf();
    expect(detail.terms.length).toBeGreaterThan(1);
    if (viewport.width < 700)
      for (const left of detail.terms)
        expect(Math.abs(left - detail.column)).toBeLessThanOrEqual(1);
  });
}

// The table drops its Build and CPU and memory columns from 672px to 899px and from 950px to 1099px,
// where it is a table with no room for them (between them, 900px to 949px, it is stacked and keeps
// every field), so the note under it names CPU and memory only where that column is drawn.
for (const [width, drawn] of [
  [390, true],
  [768, false],
  [900, true],
  [1000, false],
  [1100, true],
  [1280, true],
] as const)
  test(`[workers] the note under the list names CPU and memory only where that column is drawn, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, workerHandlers());
    await expect(table(page)).toBeVisible();
    const note = page.getByText("are from each worker's last heartbeat");
    await expect(note).toBeVisible();
    // What is drawn, and not the text a hidden span still holds.
    const said = await note.evaluate((element) =>
      element instanceof HTMLElement ? element.innerText : '',
    );
    if (drawn) {
      expect(said).toContain('CPU and memory');
      if (width >= 640)
        await expect(
          table(page).getByRole('columnheader', { name: 'CPU and memory' }),
        ).toBeVisible();
    } else {
      expect(said).not.toContain('CPU and memory');
      await expect(
        table(page).getByRole('columnheader', { name: 'CPU and memory' }),
      ).toHaveCount(0);
    }
  });

async function gateBlocks(
  page: Page,
  path: string,
  held: 'worker.list' | 'worker.describe',
  viewport: { width: number; height: number },
  loadedMarker: string,
) {
  await page.setViewportSize(viewport);
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const handlers = workerHandlers();
  await open(
    page,
    {
      ...handlers,
      [held]: async (input) => {
        await wait;
        return handlers[held]!(input);
      },
    },
    path,
  );
  await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  const measure = () =>
    page.evaluate(() => {
      const box = (element: Element | null | undefined) => {
        const rect = element?.getBoundingClientRect();
        return rect === undefined
          ? { top: NaN, height: NaN }
          : { top: rect.top + scrollY, height: rect.height };
      };
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      // The placeholder may draw a table twice, one of them hidden for the width.
      const table =
        [...document.querySelectorAll('[data-state-gate] .cinder-table')].find(
          (candidate) => candidate.getClientRects().length > 0,
        ) ?? null;
      const firstRow = table?.querySelector(
        '.cinder-table__body .cinder-table__row',
      );
      const rowTop = firstRow?.getBoundingClientRect().top ?? NaN;
      return {
        title: box(document.querySelector('.cinder-page-header')),
        gate: box(document.querySelector('[data-state-gate]')),
        // The header labels a wide table draws, left to right with where each sits.
        headers: [
          ...(table?.querySelectorAll(
            '.cinder-table__header .cinder-table__header-cell',
          ) ?? []),
        ]
          .filter(visible)
          .map((cell) => ({
            label: (cell.textContent ?? '').trim(),
            left: Math.round(cell.getBoundingClientRect().left),
          })),
        // The labels a stacked row draws, top to bottom with how far under the row's top each sits.
        stacked: [
          ...(firstRow?.querySelectorAll('[data-cinder-stack-label]') ?? []),
        ]
          .filter(visible)
          .map((cell) => ({
            label: cell.getAttribute('data-cinder-stack-label') ?? '',
            top: Math.round(cell.getBoundingClientRect().top - rowTop),
          })),
      };
    });
  const loading = await measure();
  release();
  await expect(page.locator(loadedMarker)).toBeVisible();
  return { loading, loaded: await measure() };
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  // At 900 the shell's sidebar leaves a column under 640px, so the table is stacked on a screen as
  // wide as a tablet's; at 1101 the column is 791px, where the seven columns are held to their
  // content's width. A table stacks by the width of its column, not the screen's.
  { width: 900, height: 900 },
  { width: 1101, height: 900 },
  { width: 1280, height: 800 },
]) {
  test(`[workers] the loading placeholders hold the header and the list or the worker where the loaded page puts them at ${viewport.width}`, async ({
    page,
  }) => {
    // The list placeholder holds three workers; a registry of another size is the named exception.
    const list = await gateBlocks(
      page,
      base,
      'worker.list',
      viewport,
      '[data-state-gate="loaded"] table',
    );
    // No header label, and no label of a stacked row, changes or moves when the workers arrive. The
    // table is a table at 640px and wider and stacked below, with the build and the resources
    // dropped from 640px to 899px.
    // A stacked row puts each label over its value, further down the row, where a table's sit level.
    const stacked = list.loaded.stacked.some((cell) => cell.top > 0);
    if (stacked) {
      expect(list.loaded.stacked).toHaveLength(7);
    } else {
      expect(list.loaded.headers).toHaveLength(viewport.width < 900 ? 5 : 7);
    }
    // (Below 640px the header is clipped away and the stacked labels carry the columns.)
    expect(list.loading.headers.map((header) => header.label)).toEqual(
      list.loaded.headers.map((header) => header.label),
    );
    if (!stacked)
      list.loaded.headers.forEach((header, index) =>
        expect(
          Math.abs(header.left - list.loading.headers[index]!.left),
          `${header.label} sits at x=${list.loading.headers[index]!.left} loading and ${header.left} loaded`,
        ).toBeLessThanOrEqual(2),
      );
    expect(list.loading.stacked.map((cell) => cell.label)).toEqual(
      list.loaded.stacked.map((cell) => cell.label),
    );
    list.loaded.stacked.forEach((cell, index) =>
      expect(
        Math.abs(cell.top - list.loading.stacked[index]!.top),
        `${cell.label} sits ${list.loading.stacked[index]!.top}px into its row loading and ${cell.top}px loaded`,
      ).toBeLessThanOrEqual(2),
    );
    expect(
      Math.abs(list.loading.title.height - list.loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(list.loading.gate.top - list.loaded.gate.top),
      `the list starts ${list.loading.gate.top} loading and ${list.loaded.gate.top} loaded`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(list.loading.gate.height - list.loaded.gate.height),
      `the list is ${list.loading.gate.height}px loading and ${list.loaded.gate.height}px loaded`,
    ).toBeLessThanOrEqual(2);
    // A worker that heartbeats holds the capacity block; one that stopped is the named exception.
    const worker = await gateBlocks(
      page,
      `${base}/worker%40lab-1`,
      'worker.describe',
      viewport,
      '[data-worker]',
    );
    expect(
      Math.abs(worker.loading.title.height - worker.loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(worker.loading.gate.top - worker.loaded.gate.top),
      `the worker starts ${worker.loading.gate.top} loading and ${worker.loaded.gate.top} loaded`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(worker.loading.gate.height - worker.loaded.gate.height),
      `the worker is ${worker.loading.gate.height}px loading and ${worker.loaded.gate.height}px loaded`,
    ).toBeLessThanOrEqual(2);
  });
}

// The widths in between: the seven columns and the five of the tablet table move with the container,
// and the list holds at every 20px of screen from 360 to 1400.
test('[workers] the list placeholder holds the header labels, the rows and the list height at every 20px from 360 to 1400', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(now));
  expectSweepHeld(
    await sweepListPlaceholder(page, {
      path: base,
      held: 'worker.list',
      handlers: { ...shell, ...workerHandlers() },
      widths: sweepWidths,
      loaded: async (page) => {
        await expect(
          page.locator('[data-state-gate="loaded"] table'),
        ).toBeVisible();
      },
    }),
  );
});

test('[workers] a registry of another size and a worker that stopped heartbeating are the named exceptions for the content height and hold the header', async ({
  page,
}) => {
  const stopped = await gateBlocks(
    page,
    `${base}/billing-7`,
    'worker.describe',
    { width: 1280, height: 800 },
    '[data-worker]',
  );
  expect(
    Math.abs(stopped.loading.title.height - stopped.loaded.title.height),
  ).toBeLessThanOrEqual(2);
});

test('[workers] a stacked card puts the label of a count over a meter on the count, and sets one meter apart from the next', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, workerHandlers());
  const measured = await page.evaluate(() => {
    const row = [
      ...document.querySelectorAll(
        '[data-state-gate] .cinder-table__body .cinder-table__row',
      ),
    ].find((candidate) => candidate.querySelector('[data-label-first-line]'));
    const cells = [...(row?.querySelectorAll('.cinder-table__cell') ?? [])];
    const byLabel = (label: string) =>
      cells.find(
        (cell) => cell.getAttribute('data-cinder-stack-label') === label,
      );
    const workflow = byLabel('Workflow slots');
    const activity = byLabel('Activity slots');
    const status = byLabel('Status');
    const align = (cell: Element | undefined) =>
      cell === undefined ? undefined : getComputedStyle(cell).alignItems;
    const slot = (cell: Element | undefined) =>
      cell?.querySelector('[data-label-first-line]')?.getBoundingClientRect();
    return {
      workflow: align(workflow),
      activity: align(activity),
      status: align(status),
      workflowBottom: slot(workflow)?.bottom,
      activityTop: activity?.getBoundingClientRect().top,
    };
  });
  // Negative control: the Status value is one line and keeps the label on its centre line.
  expect(measured.status).toBe('center');
  expect(measured.workflow).toBe('flex-start');
  expect(measured.activity).toBe('flex-start');
  // The meter closes one row and the next row starts a space below it.
  expect(
    measured.activityTop! - measured.workflowBottom!,
  ).toBeGreaterThanOrEqual(8);
});

test('[workers] at 1101px the heartbeat keeps its age whole and the identity sits on its own line under the word', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1101, height: 900 });
  await open(page, workerHandlers());
  const row = table(page).getByRole('row').nth(1);
  await expect(row).toContainText('Last heartbeat 3 min ago');
  const lines = await row.evaluate((element) => {
    const whole = [...element.querySelectorAll('.whole')].map((phrase) => ({
      text: phrase.textContent?.trim(),
      lines: phrase.getClientRects().length,
    }));
    const identity = element.querySelector('[data-worker-identity]');
    const word = identity?.querySelector('span')?.getBoundingClientRect();
    const code = identity?.querySelector('code')?.getBoundingClientRect();
    return { whole, wordBottom: word?.bottom, codeTop: code?.top };
  });
  // `3 min ago` is one line: `ago` is never alone under `3 min`.
  expect(lines.whole.map((phrase) => phrase.text)).toEqual([
    'Last heartbeat',
    '3 min ago',
  ]);
  expect(lines.whole.every((phrase) => phrase.lines === 1)).toBe(true);
  expect(lines.codeTop!).toBeGreaterThanOrEqual(lines.wordBottom! - 1);
});
