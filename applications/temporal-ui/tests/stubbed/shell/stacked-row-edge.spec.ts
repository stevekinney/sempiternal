import { expect, test, type Page } from '@playwright/test';
import {
  baseHandlers,
  orders,
  path as executionsPath,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import {
  activityHandlers,
  path as activityPath,
} from '../../fixtures/standalone-activity/activity.ts';
import {
  operationHandlers,
  path as operationPath,
} from '../../fixtures/standalone-nexus/operation.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  chainHandlers,
  chainPath,
  shortChain,
} from '../../fixtures/workflow-chain/stub-data.ts';

// Rows that stack on a phone share the page's left edge: the text of a stacked table row and of a
// stacked detail row starts where the page heading starts, so one pattern serves every page. A row
// with a surface of its own (a linked or reviewed row) keeps a step of padding by design and is not
// measured.
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  timezoneId: 'UTC',
  locale: 'en-US',
});

const shell = namespaceListHandler(['default', 'payments']);

/** The left edge of the content column and of every stacked row's first text, in the page. */
async function edges(page: Page) {
  return page.evaluate(() => {
    const column = document.querySelector('h1')?.getBoundingClientRect().left;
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
    const rows = [
      ...document.querySelectorAll(
        '.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row:not([data-linked]):not([data-reviewing])',
      ),
    ]
      .map((row) =>
        row.querySelector(
          'th, td:not([data-cinder-stack-empty]):not(.cinder-table__cell--selection)',
        ),
      )
      .filter((cell): cell is Element => cell !== null)
      .map((cell) => ({ kind: 'table row', left: textEdge(cell) }));
    const details = [
      ...document.querySelectorAll(
        '.cinder-description-list[data-cinder-stacked] .cinder-description-list__row dt',
      ),
    ].map((term) => ({ kind: 'detail row', left: textEdge(term) }));
    return { column, found: [...rows, ...details] };
  });
}

const pages: {
  name: string;
  path: string;
  handlers: StubHandlers;
  kinds: string[];
}[] = [
  {
    name: 'Executions',
    path: executionsPath,
    handlers: baseHandlers(searchPages([orders(5)])),
    kinds: ['table row'],
  },
  {
    name: 'workflow chain',
    path: chainPath,
    handlers: chainHandlers({ runs: shortChain }),
    kinds: ['detail row'],
  },
  {
    name: 'standalone activity',
    path: activityPath,
    handlers: { ...shell, ...activityHandlers() },
    kinds: ['detail row'],
  },
  {
    name: 'standalone Nexus operation',
    path: operationPath,
    handlers: { ...shell, ...operationHandlers() },
    kinds: ['detail row'],
  },
];

for (const { name, path, handlers, kinds } of pages) {
  test(`[shell] ${name}: every stacked row's left edge equals the content column's at 390 @own-device`, async ({
    page,
  }) => {
    await installGatewayStub(page, handlers);
    await visit(page, path);
    await expect(page.locator('h1')).toBeVisible();
    await expect
      .poll(async () => (await edges(page)).found.length)
      .toBeGreaterThan(0);
    const { column, found } = await edges(page);
    for (const kind of kinds)
      expect(found.some((entry) => entry.kind === kind)).toBe(true);
    for (const entry of found)
      expect(
        Math.abs(entry.left - (column ?? 0)),
        `a ${entry.kind} starts at ${entry.left}, the column at ${column}`,
      ).toBeLessThanOrEqual(0.5);
  });
}
