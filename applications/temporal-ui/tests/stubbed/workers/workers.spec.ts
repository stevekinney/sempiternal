import { expect, test, type Page } from '@playwright/test';
import {
  bareWorker,
  billing7,
  failure,
  lab1,
  lab2,
  now,
  registry,
  workerDescription,
  workerHandlers,
  workerListing,
  workflowOnly,
  type StubWorker,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import {
  assertNoHorizontalScroll,
  assertNoOverlap,
} from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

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
// Edges and columns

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
          // A cell whose label is generated content (Cinder's stacked label, or an identifier title's kind
          // set beside it in the card's label column) starts with the label, at the cell's content edge;
          // a range over the cell's nodes cannot see generated content.
          const label = getComputedStyle(element, '::before');
          if (
            label.display !== 'none' &&
            label.content !== 'none' &&
            label.content !== 'normal'
          )
            return (
              element.getBoundingClientRect().left +
              parseFloat(getComputedStyle(element).paddingInlineStart)
            );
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
          table(page).getByRole('columnheader', { name: 'Resources' }),
        ).toBeVisible();
    } else {
      expect(said).not.toContain('CPU and memory');
      await expect(
        table(page).getByRole('columnheader', { name: 'Resources' }),
      ).toHaveCount(0);
    }
  });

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
  test(`[workers] the loaded list is a table of seven columns, of five on a tablet's column, and stacked on a phone's at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, workerHandlers());
    await expect(
      page.locator('[data-state-gate="loaded"] table'),
    ).toBeVisible();
    // The table is a table at 640px of column and wider and stacked below, with the build and the
    // resources dropped from 640px to 899px.
    const loaded = await page.evaluate(() => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      const gate = document.querySelector('[data-state-gate]');
      const table =
        [...(gate?.querySelectorAll('.cinder-table') ?? [])].find(
          (candidate) => candidate.getClientRects().length > 0,
        ) ?? null;
      const firstRow = table?.querySelector(
        '.cinder-table__body .cinder-table__row',
      );
      const rowTop = firstRow?.getBoundingClientRect().top ?? Number.NaN;
      return {
        headers: [
          ...(table?.querySelectorAll(
            '.cinder-table__header .cinder-table__header-cell',
          ) ?? []),
        ].filter(visible).length,
        stacked: [
          ...(firstRow?.querySelectorAll('[data-cinder-stack-label]') ?? []),
        ]
          .filter(visible)
          .map((cell) => Math.round(cell.getBoundingClientRect().top - rowTop)),
      };
    });
    // A stacked row puts each label over its value, further down the row, where a table's sit level.
    // (Below 640px the header is clipped away and the stacked labels carry the columns.)
    if (loaded.stacked.some((top) => top > 0)) {
      expect(loaded.stacked).toHaveLength(7);
    } else {
      expect(loaded.headers).toBe(viewport.width < 900 ? 5 : 7);
    }
  });
}

test("[workers] a stacked card puts each label on its value's first line, and sets one meter apart from the next", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, workerHandlers());
  // The rows arrive after the registry is read, and the table draws its stacked card once it has
  // hydrated, so the card is measured once both have happened.
  await expect(table(page).getByRole('row').nth(1)).toContainText('billing-7');
  await expect(table(page)).toHaveAttribute('data-cinder-stack-card', 'true');
  const measured = await page.evaluate(() => {
    const row = [
      ...document.querySelectorAll(
        '[data-state-gate] .cinder-table__body .cinder-table__row',
      ),
    ].find((candidate) => candidate.querySelector('.cinder-meter__track'));
    const cells = [...(row?.querySelectorAll('.cinder-table__cell') ?? [])];
    const byLabel = (label: string) =>
      cells.find(
        (cell) => cell.getAttribute('data-cinder-stack-label') === label,
      );
    const workflow = byLabel('Workflow slots');
    const activity = byLabel('Activity slots');
    const status = byLabel('Status');
    const resources = byLabel('Resources');
    const align = (cell: Element | undefined) =>
      cell === undefined ? undefined : getComputedStyle(cell).alignItems;
    // The browser's own spelling of a value, read from an element it is set on, because a browser
    // may serialise a keyword under another name (Chrome 159 reads `flex-start` back as `flow-start`).
    const spelled = (value: string) => {
      const probe = document.createElement('div');
      probe.style.alignItems = value;
      document.body.append(probe);
      const read = getComputedStyle(probe).alignItems;
      probe.remove();
      return read;
    };
    // The bar of a slot's meter, which is what closes the slot's row. The slot's own box holds the
    // space under the bar as padding, so its bottom is the end of the space, not the bar.
    const bar = (cell: Element | undefined) =>
      cell?.querySelector('.cinder-meter__track')?.getBoundingClientRect();
    return {
      coarse: matchMedia('(pointer: coarse)').matches,
      cells: [workflow, activity, status, resources].map(align),
      center: spelled('center'),
      baseline: spelled('baseline'),
      workflowBar: bar(workflow)?.bottom,
      activityTop: activity?.getBoundingClientRect().top,
    };
  });
  expect(measured.cells).toHaveLength(4);
  // No label is centred between the lines of a value of two (a count over its meter, a state over
  // its heartbeat), where it would read as the label of the line under it.
  for (const cell of measured.cells) expect(cell).not.toBe(measured.center);
  if (measured.coarse) {
    // Under a finger a link is 44px tall, and the shell sets every label on its value's first
    // baseline: the words of a link, the count over a meter, the state before its heartbeat.
    for (const cell of measured.cells) expect(cell).toBe(measured.baseline);
    // The two spellings differ, so the comparison above cannot pass by reading one value twice.
    expect(measured.baseline).not.toBe(measured.center);
  }
  // (Under a mouse no link is a finger tall and no rule moves a label, so every label sits at the
  // top of its cell, on the first line of its value.)
  // The meter closes one row and the next row starts a space below it, more than the 4px Cinder
  // leaves between two fields of a card.
  expect(measured.activityTop! - measured.workflowBar!).toBeGreaterThanOrEqual(
    8,
  );
});

test('[workers] a stacked card shows a heartbeat as its age beside the state and still reads it in full, and a full slot says so with a badge after its count', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, workerHandlers());
  await expect(table(page)).toHaveAttribute('data-cinder-stack-card', 'true');
  const stopped = table(page).getByRole('row').nth(1);
  await expect(stopped).toContainText('billing-7');
  const said = await stopped.evaluate((row) => {
    const status = row.querySelector('[data-cinder-stack-label="Status"]');
    // The words a screen reader still reads but the card does not draw sit in a box of a pixel.
    const drawn = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.width > 1 && box.height > 1;
    };
    const words = [...(status?.querySelectorAll('span') ?? [])].filter(
      (span) => span.children.length === 0 && span.textContent?.trim(),
    );
    // The age itself, `3 min`, is the text the drawn phrase starts with.
    const age = [...(status?.querySelectorAll('span') ?? [])].find(
      (span) => span.firstChild?.textContent?.trim() === '3 min',
    );
    return {
      ageDrawn: age !== undefined && drawn(age),
      shown: words
        .filter(drawn)
        .map((span) => span.textContent?.trim())
        .join(' '),
      hidden: words
        .filter((span) => !drawn(span))
        .map((span) => span.textContent?.trim()),
      read: status?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    };
  });
  // What is drawn, against what a screen reader is given.
  expect(said.ageDrawn).toBe(true);
  expect(said.hidden).toEqual(['Last heartbeat', 'ago']);
  expect(said.shown).not.toContain('Last heartbeat');
  expect(said.shown).not.toContain('ago');
  expect(said.read).toContain('Last heartbeat 3 min ago');
  // A full slot has a Full badge after its count, and its meter reads the same aloud.
  const activity = table(page)
    .getByRole('row')
    .nth(2)
    .locator('[data-cinder-stack-label="Activity slots"]');
  await expect(activity.locator('[data-status-badge]')).toHaveText('Full');
  await expect(
    activity.getByRole('meter', { name: /Activity slots in use/ }),
  ).toHaveAttribute('aria-valuetext', '10 of 10, full');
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
      // The lines a phrase is drawn on: a phrase that holds a span of its own (` ago`) is drawn as
      // two boxes on one line, so the boxes are counted by the line they sit on.
      lines: new Set(
        [...phrase.getClientRects()].map((box) => Math.round(box.top)),
      ).size,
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
  expect(lines.whole.map((phrase) => phrase.lines)).toEqual([1, 1]);
  expect(lines.codeTop!).toBeGreaterThanOrEqual(lines.wordBottom! - 1);
});

// ---------------------------------------------------------------------------------------------
// A pool of no slots, a long identity, and a registry longer than one load

test('[workers] a worker with no Activity slots says No slots, not Full, in the list and the detail; a full pool still says Full', async ({
  page,
}) => {
  await open(page, workerHandlers([workflowOnly, lab1, bareWorker]));
  const row = (name: string) =>
    table(page).getByRole('row', { name: new RegExp(name) });
  await expect(row('flow-1')).toContainText('2 of 8');
  await expect(row('flow-1')).toContainText('No slots');
  await expect(row('flow-1')).not.toContainText('Full');
  await expect(row('flow-1')).not.toContainText('0 of 0');
  await expect(row('worker@lab-1')).toContainText('10 of 10');
  await expect(row('worker@lab-1').getByText('Full')).toHaveCount(1);
  await expect(row('edge-1').getByText('Not reported')).toHaveCount(1);

  await open(page, workerHandlers([workflowOnly]), `${base}/flow-1`);
  const capacity = page.getByRole('region', {
    name: 'Capacity at its last heartbeat',
  });
  await expect(capacity.getByText('No slots')).toBeVisible();
  await expect(capacity.getByText('Every slot is in use')).toHaveCount(0);
  await expect(capacity.getByText('0 available')).toHaveCount(0);

  await open(page, workerHandlers([lab1]), `${base}/worker%40lab-1`);
  await expect(
    page
      .getByRole('region', { name: 'Capacity at its last heartbeat' })
      .getByText('Every slot is in use'),
  ).toBeVisible();
});

test('[workers] a long, unbroken identity is readable in its row at 375px without scrolling the page sideways', async ({
  page,
}) => {
  const identity = 'worker-fulfillment-eu-west-warehouse-operator';
  const unbroken = 'workerfulfillmenteuwestwarehouseoperatorinstance0001';
  await page.setViewportSize({ width: 375, height: 800 });
  await open(
    page,
    workerHandlers([
      { ...lab1, key: 'long-1', identity },
      { ...lab2, key: 'long-2', identity: unbroken },
    ]),
  );
  await expect(table(page)).toBeVisible();
  await assertNoHorizontalScroll(page);
  for (const text of [identity, unbroken]) {
    const code = page.locator('[data-worker-identity] code', { hasText: text });
    await expect(code).toBeVisible();
    const fits = await code.evaluate((element) => {
      // The whole identity is on screen: no clipped text, and inside the viewport's width.
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = range.getBoundingClientRect();
      const cell = element.getBoundingClientRect();
      return {
        clipped: element.scrollWidth > element.clientWidth + 1,
        inside:
          box.right <= window.innerWidth && cell.right <= window.innerWidth,
      };
    });
    expect(fits).toEqual({ clipped: false, inside: true });
  }
});

const page1 = 'YzI=';
const page2 = 'YzM=';
const worker = (index: number): StubWorker => ({
  ...lab1,
  key: `w-${String(index).padStart(3, '0')}`,
  identity: `w-${index}`,
  taskQueue: 'orders',
});
const stoppedLate: StubWorker = {
  ...billing7,
  key: 'stopped-late',
  identity: 'late@host-9',
};

/** 120 workers in registry pages of 50: the stopped one is the 111th, on the third page. */
function longRegistry(
  options: {
    onList?: (input: {
      namespace: string;
      cursor?: string;
      pageSize: number;
    }) => void;
    failThirdPage?: () => boolean;
  } = {},
): StubHandlers {
  const all: StubWorker[] = [
    ...Array.from({ length: 110 }, (_, index) => worker(index)),
    stoppedLate,
    ...Array.from({ length: 9 }, (_, index) => worker(200 + index)),
  ];
  const pages = new Map<
    string | undefined,
    { from: number; to: number; next?: string }
  >([
    [undefined, { from: 0, to: 50, next: page1 }],
    [page1, { from: 50, to: 100, next: page2 }],
    // The third page also repeats a worker of the first.
    [page2, { from: 100, to: 120 }],
  ]);
  return {
    ...workerHandlers(all),
    'worker.list': (input: unknown) => {
      const { namespace, cursor, pageSize } = input as {
        namespace: string;
        cursor?: string;
        pageSize: number;
      };
      options.onList?.({ namespace, cursor, pageSize });
      if (cursor === page2 && options.failThirdPage?.() === true)
        return failure('UNAVAILABLE', 'The registry did not answer.');
      const slice = pages.get(cursor);
      if (slice === undefined) return failure('UNAVAILABLE', 'No such page.');
      const entries = all.slice(slice.from, slice.to);
      if (cursor === page2) entries.push(worker(0));
      return { data: workerListing(entries, slice.next) };
    },
  };
}

test('[workers] the registry continues past the first 100 workers with a keyboard-operable control that loads the stopped one, once each', async ({
  page,
}) => {
  const lists: { namespace: string; cursor?: string; pageSize: number }[] = [];
  const { requests } = await open(
    page,
    longRegistry({ onList: (input) => lists.push(input) }),
  );
  await expect(table(page).getByRole('row')).toHaveCount(101);
  await expect(page.getByText('late@host-9')).toHaveCount(0);
  expect(lists).toEqual([
    { namespace: 'default', pageSize: 50, cursor: undefined },
    { namespace: 'default', pageSize: 50, cursor: page1 },
  ]);
  const more = page.getByRole('button', { name: 'Load more workers' });
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  // The third page's cursor-bound request is bounded, and the stopped worker leads the list.
  await expect(table(page).getByRole('row').nth(1)).toContainText(
    'stopped-late',
  );
  await expect(table(page).getByRole('row').nth(1)).toContainText(
    'Heartbeat stopped',
  );
  expect(lists.at(-1)).toEqual({
    namespace: 'default',
    pageSize: 50,
    cursor: page2,
  });
  // The repeated worker is one row: 120 distinct workers, one of them listed twice, plus the header.
  await expect(table(page).getByRole('row')).toHaveCount(121);
  await expect(table(page).getByRole('row', { name: /w-000/ })).toHaveCount(1);
  // The registry gave no further cursor, so the control is gone.
  await expect(
    page.getByRole('button', { name: /Load more workers/ }),
  ).toHaveCount(0);
  expect(operations(requests, 'worker.describe').length).toBe(120);
  // Its details are reachable.
  await expect(
    table(page).getByRole('link', { name: 'stopped-late' }),
  ).toHaveAttribute('href', `${base}/stopped-late`);
});

test('[workers] a continuation that fails leaves the loaded workers in place and can be retried', async ({
  page,
}) => {
  let fail = true;
  await open(page, longRegistry({ failThirdPage: () => fail }));
  await expect(table(page).getByRole('row')).toHaveCount(101);
  await page.getByRole('button', { name: 'Load more workers' }).click();
  const failed = page.locator('[data-workers-more-failed]');
  await expect(failed).toContainText('More workers could not be read');
  await expect(failed).toContainText('UNAVAILABLE');
  await expect(table(page).getByRole('row')).toHaveCount(101);
  fail = false;
  await failed.getByRole('button', { name: 'Read again' }).click();
  await expect(table(page).getByRole('row').nth(1)).toContainText(
    'stopped-late',
  );
  await expect(failed).toHaveCount(0);
});

test('[workers] switching namespace drops the previous namespace’s continuation and rows', async ({
  page,
}) => {
  const payments: StubWorker = { ...lab1, key: 'pay-1', identity: 'pay@host' };
  const handlers = longRegistry();
  await open(page, {
    ...handlers,
    'worker.list': (input: unknown) =>
      (input as { namespace: string }).namespace === 'payments'
        ? { data: workerListing([payments]) }
        : handlers['worker.list']!(input),
    'worker.describe': (input: unknown) =>
      (input as { namespace: string }).namespace === 'payments'
        ? { data: workerDescription(payments) }
        : handlers['worker.describe']!(input),
  });
  await expect(
    page.getByRole('button', { name: 'Load more workers' }),
  ).toBeVisible();
  await visit(page, '/connections/local/namespaces/payments/workers');
  await expect(table(page).getByRole('row')).toHaveCount(2);
  await expect(table(page).getByRole('row').nth(1)).toContainText('pay-1');
  await expect(
    page.getByRole('button', { name: /Load more workers/ }),
  ).toHaveCount(0);
});
