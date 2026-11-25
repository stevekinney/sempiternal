import { expect, test, type Page } from '@playwright/test';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  capabilityHandler,
  listHandler,
  planHandlers,
} from '../../fixtures/namespaces/stub-data.ts';
import { visit } from '../../support/navigation.ts';

// A plan review is the child of the row it belongs to: that row is highlighted, the review opens in
// the table right under it in the same tone with no rule between them, its title names the
// resource in monospace, its facts sit one to a line, and it closes with an icon-only X.
async function open(page: Page) {
  await installGatewayStub(page, {
    ...listHandler(),
    ...capabilityHandler(),
    ...planHandlers(() => ({ data: { outcome: 'accepted' } })),
  });
  await visit(page, '/connections/local/namespaces');
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  await expect(
    page.getByRole('region', { name: /^Delete namespace lab$/ }),
  ).toBeVisible();
}

test('[plan-review] the review opens as a child row under the highlighted row, in the same tone, with no rule between', async ({
  page,
}) => {
  await open(page);
  const parent = page.locator('tr[data-reviewing]');
  const child = page.locator('tr[data-review]');
  await expect(parent).toHaveAttribute('aria-current', 'true');
  await expect(parent.getByRole('rowheader')).toContainText('lab');
  // The review is the very next row of the same table, not a sibling block below it.
  const adjacent = await parent.evaluate(
    (row) => row.nextElementSibling?.hasAttribute('data-review') === true,
  );
  expect(adjacent).toBe(true);
  const tone = (locator: typeof parent) =>
    locator.evaluate((row) => getComputedStyle(row).backgroundColor);
  const selected = await tone(parent);
  expect(selected).not.toBe('rgba(0, 0, 0, 0)');
  expect(await tone(child)).toBe(selected);
  // No line is drawn between the row and its review, and other rows are not highlighted.
  const rule = await parent.evaluate((row) =>
    [...row.children].map((cell) => getComputedStyle(cell).borderBottomColor),
  );
  for (const colour of rule) expect(colour).toBe('rgba(0, 0, 0, 0)');
  await expect(page.locator('tr[data-reviewing]')).toHaveCount(1);
  // The review sits inside the table: its left edge is the table's, not an indent of its own.
  const table = await page
    .getByRole('table', { name: 'Namespaces on this server' })
    .boundingBox();
  const panel = await page.locator('section.review').boundingBox();
  expect(panel?.x ?? 0).toBeGreaterThanOrEqual((table?.x ?? 0) - 1);
});

test('[plan-review] the title names the resource in monospace, with the Plan badge before it on the same line', async ({
  page,
}) => {
  await open(page);
  const review = page.locator('section.review');
  const title = review.getByRole('heading', { level: 3 });
  await expect(title).toHaveText('Delete namespace lab');
  const code = title.locator('code');
  await expect(code).toHaveText('lab');
  expect(
    await code.evaluate((element) => getComputedStyle(element).fontFamily),
  ).toMatch(/mono/i);
  const badge = await review.locator('.cinder-badge').first().boundingBox();
  const box = await title.boundingBox();
  expect(badge?.x ?? 0).toBeLessThan(box?.x ?? 0);
  // The badge never drops onto a line of its own above the title.
  expect(badge?.y ?? 0).toBeLessThan((box?.y ?? 0) + (box?.height ?? 0));
  expect((badge?.y ?? 0) + (badge?.height ?? 0)).toBeGreaterThan(box?.y ?? 0);
});

test('[plan-review] close is an icon-only X with an accessible name, and it closes the review', async ({
  page,
}) => {
  await open(page);
  const close = page.getByRole('button', { name: 'Close review' });
  // The face is an icon in a square: the label is for assistive technology and draws nothing.
  await expect(close.locator('svg')).toBeVisible();
  const face = await close.boundingBox();
  expect(Math.abs((face?.width ?? 0) - (face?.height ?? 1))).toBeLessThan(2);
  expect(
    await close.evaluate((button) =>
      [...button.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent?.trim())
        .join(''),
    ),
  ).toBe('');
  await close.click();
  await expect(page.locator('section.review')).toHaveCount(0);
  await expect(page.locator('tr[data-reviewing]')).toHaveCount(0);
});

test('[plan-review] the facts are a term and its value on one line where the width allows', async ({
  page,
}) => {
  await open(page);
  const review = page.locator('section.review');
  const pairs = await review
    .locator('dl > div, dl')
    .first()
    .evaluate((list) =>
      [...list.querySelectorAll('dt')].map((term) => {
        const value = term.nextElementSibling as HTMLElement;
        const a = term.getBoundingClientRect();
        const b = value.getBoundingClientRect();
        return {
          term: term.textContent?.trim() ?? '',
          sameLine: Math.abs(a.top - b.top) < 4,
          below: b.top >= a.bottom - 1,
        };
      }),
    );
  expect(pairs.map((pair) => pair.term)).toEqual([
    'Acts on',
    'Resource',
    'State',
    'Prepared',
    'Digest',
  ]);
  const wide = (page.viewportSize()?.width ?? 1280) >= 700;
  for (const pair of pairs)
    if (wide) expect(pair.sameLine, pair.term).toBe(true);
    else expect(pair.below || pair.sameLine, pair.term).toBe(true);
});

test('[plan-review] the apply control is the one filled button, and the direct command is a ghost button beside it', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...listHandler(),
    ...capabilityHandler(),
    ...planHandlers(() => ({ data: { outcome: 'accepted' } })),
  });
  await visit(page, '/connections/local/namespaces');
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  const apply = page.getByRole('button', {
    name: 'Apply plan: Delete namespace',
  });
  const direct = page.getByRole('button', { name: 'Run it directly' });
  await expect(apply).toBeVisible();
  await expect(apply).toHaveClass(/button-variant-(soft-danger|danger)/);
  await expect(direct).toHaveClass(/button-variant-ghost/);
});

test('[plan-review] a table that stacks keeps its rows on the heading edges at both ends, and the review reaches the same edges', async ({
  page,
}) => {
  await open(page);
  const edges = await page.evaluate(() => {
    const box = (element: Element | null) => {
      const found = element?.getBoundingClientRect();
      return found === undefined
        ? null
        : { left: found.left, right: found.right };
    };
    return {
      heading: box(document.querySelector('main h1')),
      column: box(document.querySelector('main')),
      rows: [...document.querySelectorAll('tbody tr')].map((row) => box(row)),
    };
  });
  // Every row of the table, the reviewed row and its review included, spans the column exactly:
  // the text starts at the heading's edge and the hairlines end at the column's.
  for (const row of edges.rows) {
    expect(
      Math.abs((row?.left ?? 0) - (edges.heading?.left ?? -9)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs((row?.right ?? 0) - (edges.column?.right ?? -9)),
    ).toBeLessThanOrEqual(1);
  }
});
