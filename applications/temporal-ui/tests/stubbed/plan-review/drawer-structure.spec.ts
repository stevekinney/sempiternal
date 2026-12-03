import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  accepted as clusterAccepted,
  clusterHandlers,
  planHandlers as clusterPlans,
} from '../../fixtures/clusters/clusters.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler as namespaceList,
  planHandlers as namespacePlans,
} from '../../fixtures/namespaces/stub-data.ts';
import {
  accepted as endpointAccepted,
  endpointHandlers,
  planHandlers as endpointPlans,
} from '../../fixtures/nexus-endpoints/endpoints.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { animationsFinished } from '../../support/animation.ts';
import { visit } from '../../support/navigation.ts';

// A review is a drawer beside the list, never a form expanded inside a table row, and selection
// marks a row, never a region. These assertions are structural, so they hold on every page that
// places a review and fail the moment one is placed inside a table or tinted as a region.

type Page_ = {
  id: string;
  path: string;
  caption: string;
  row: string;
  opener: string;
  handlers: () => StubHandlers;
  /** A column the review hides while it is open, so the table stays a table. */
  optionalColumn: string;
  rows: number;
};

const pages: Page_[] = [
  {
    id: 'namespaces',
    path: '/connections/local/namespaces',
    caption: 'Namespaces on this server',
    row: 'lab',
    opener: 'Review delete of lab',
    handlers: () => ({
      ...namespaceList(),
      ...namespaceCapabilities(),
      ...namespacePlans(() => ({ data: { outcome: 'accepted' } })),
    }),
    optionalColumn: 'Archives to',
    rows: 4,
  },
  {
    id: 'nexus-endpoints',
    path: '/connections/local/nexus-endpoints',
    caption: 'Nexus endpoints',
    row: 'payments',
    opener: 'Review delete of payments',
    handlers: () => ({
      ...namespaceListHandler(['default', 'payments']),
      ...endpointHandlers(),
      ...endpointPlans(() => ({ data: endpointAccepted() })),
    }),
    optionalColumn: 'Handled by',
    rows: 2,
  },
  {
    id: 'clusters',
    path: '/connections/local/clusters',
    caption: 'Clusters',
    row: 'standby-west',
    opener: 'Review removal of standby-west',
    handlers: () => ({
      ...namespaceListHandler(['default']),
      ...clusterHandlers(),
      ...clusterPlans(() => ({ data: clusterAccepted() })),
    }),
    optionalColumn: 'Replication',
    rows: 3,
  },
];

async function open(page: Page, target: Page_) {
  await installGatewayStub(page, target.handlers());
  await visit(page, target.path);
  const table = page.getByRole('table', { name: target.caption });
  await expect(table).toBeVisible();
  const before = await table.locator('tbody tr').count();
  await page.getByRole('button', { name: target.opener }).click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toBeVisible();
  await expect(
    review.getByRole('button', { name: /^Apply plan:/ }),
  ).toBeVisible();
  // The panel slides in, so measure it once it has stopped moving.
  await animationsFinished(review);
  return { table, review, before };
}

/** The background a plain surface or a tint resolves to, read from a probe in the page. */
async function surfaces(page: Page) {
  return page.evaluate(() => {
    const read = (token: string) => {
      const probe = document.createElement('div');
      probe.style.background = `var(${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    };
    return {
      // A non-modal panel is Cinder's inset surface and a modal sheet is its raised surface.
      raised: read('--cinder-surface-raised'),
      inset: read('--cinder-surface-inset'),
      selected: read('--cinder-selected-background'),
      transparent: 'rgba(0, 0, 0, 0)',
    };
  });
}

for (const target of pages) {
  test(`[plan-review] on ${target.id} the review is not inside any table`, async ({
    page,
  }) => {
    const { review, table } = await open(page, target);
    const inside = await review.evaluate(
      (element) =>
        element.closest(
          'table, [role="table"], [role="grid"], [role="row"], [role="cell"], tr, td, th',
        ) !== null,
    );
    expect(inside).toBe(false);
    // No row of the table holds a review, and the table has no row besides the data rows.
    await expect(table.locator('[data-plan-review]')).toHaveCount(0);
    await expect(table.locator('tbody tr[data-review]')).toHaveCount(0);
    await expect(page.locator('[data-plan-review]')).toHaveCount(1);
  });

  test(`[plan-review] on ${target.id} the review sits on the drawer's normal surface and only one row is marked`, async ({
    page,
  }) => {
    const { review, table } = await open(page, target);
    const colours = await surfaces(page);
    // The review and every ancestor up to the drawer are transparent or the raised surface, never a tint.
    const chain = await review.evaluate((element) => {
      const found: string[] = [];
      const body = element.querySelector('.review') ?? element;
      for (
        let node: Element | null = body;
        node !== null;
        node = node.parentElement
      ) {
        found.push(getComputedStyle(node).backgroundColor);
        if (node === element) break;
      }
      return found;
    });
    const modal = (await review.getAttribute('data-cinder-modal')) === 'true';
    const normal = modal ? colours.raised : colours.inset;
    for (const colour of chain) {
      expect([colours.transparent, normal]).toContain(colour);
      expect(colour).not.toBe(colours.selected);
    }
    const panel = await review
      .locator('.cinder-drawer__panel')
      .first()
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(panel).toBe(normal);
    // Exactly one row of the table has a surface of its own: the row under review, as the current
    // row. A table draws its row's tint on the row; a stacked row (a phone) draws it on the row's
    // `::after`, which reaches one gutter past the row's start.
    const painted = await table.locator('tbody tr').evaluateAll((rows) =>
      rows.map((row) => ({
        reviewing: row.hasAttribute('data-reviewing'),
        painted:
          getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)' ||
          getComputedStyle(row, '::after').backgroundColor !==
            'rgba(0, 0, 0, 0)',
      })),
    );
    expect(painted.filter((row) => row.painted)).toEqual([
      { reviewing: true, painted: true },
    ]);
    await expect(table.locator('tr[data-reviewing]')).toHaveCount(1);
    await expect(table.locator('tr[data-reviewing]')).toContainText(target.row);
    // Nothing else in the main region is tinted as a region around the review or the table.
    const tinted = await page.evaluate((selected) => {
      const found: string[] = [];
      for (const element of document.querySelectorAll(
        'main *:not(tr):not(td):not(th):not(button):not(span)',
      ))
        if (getComputedStyle(element).backgroundColor === selected)
          found.push(element.tagName.toLowerCase());
      return found;
    }, colours.selected);
    expect(tinted).toEqual([]);
  });

  test(`[plan-review] on ${target.id} the table keeps its rows and the opener becomes a pressed Under review`, async ({
    page,
  }) => {
    const { table, before } = await open(page, target);
    await expect(table.locator('tbody tr')).toHaveCount(before);
    expect(before).toBe(target.rows);
    const row = table.locator('tr[data-reviewing]');
    const pressed = row.getByRole('button', { name: 'Under review' });
    await expect(pressed).toHaveAttribute('aria-pressed', 'true');
    await expect(pressed).toHaveAttribute('aria-current', 'true');
    // The action that opened the review is not offered again as if it were closed.
    await expect(row.getByRole('button', { name: target.opener })).toHaveCount(
      0,
    );
    await expect(row.getByRole('button', { name: /^Review / })).toHaveCount(0);
    // Closing returns the opener.
    await page.getByRole('button', { name: 'Close review' }).click();
    await expect(page.locator('[data-plan-review]')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: target.opener }),
    ).toBeVisible();
    await expect(page.locator('tr[data-reviewing]')).toHaveCount(0);
  });

  test(`[plan-review] on ${target.id} at 1000px the table stays a table and hides its low-value columns`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    const { table, before } = await open(page, target);
    await expect(table.locator('tbody tr')).toHaveCount(before);
    expect(
      await table.evaluate((element) => ({
        stacked: element.hasAttribute('data-cinder-stacked'),
        display: getComputedStyle(element).display,
      })),
    ).toEqual({ stacked: false, display: expect.stringMatching(/table/) });
    const hidden = await table.locator('thead th').evaluateAll((cells) =>
      cells.map((cell) => ({
        text: cell.textContent?.trim() ?? '',
        hidden: getComputedStyle(cell).display === 'none',
      })),
    );
    expect(hidden.find((cell) => cell.text === target.optionalColumn)).toEqual({
      text: target.optionalColumn,
      hidden: true,
    });
    // The first column and the actions stay.
    expect(hidden[0]?.hidden).toBe(false);
    expect(hidden.at(-1)?.hidden).toBe(false);
    // The table fits its room: it does not scroll inside its frame, and every row's last control
    // stays clear of the table's edge instead of touching it.
    const fit = await page.evaluate(() => {
      const table = document.querySelector('table') as HTMLElement;
      const frame = table.closest('.cinder-table-scroll') as HTMLElement | null;
      const edge = (frame ?? table).getBoundingClientRect().right;
      return {
        scrolls: frame !== null && frame.scrollWidth > frame.clientWidth,
        gaps: [...table.querySelectorAll('tbody tr')].map((row) => {
          const button = row.querySelector(
            'td:last-child button, th:last-child button',
          );
          return button === null
            ? null
            : edge - button.getBoundingClientRect().right;
        }),
      };
    });
    expect(fit.scrolls).toBe(false);
    for (const gap of fit.gaps)
      if (gap !== null) expect(gap).toBeGreaterThanOrEqual(8);
    // Nothing scrolls sideways and no row of the table is covered by the drawer.
    const covered = await page.evaluate(() => {
      const drawer = document
        .querySelector('[data-plan-review] .cinder-drawer__panel')
        ?.getBoundingClientRect();
      const table = document.querySelector('table')?.getBoundingClientRect();
      return drawer === undefined || table === undefined
        ? null
        : table.right - drawer.left;
    });
    expect(covered).not.toBeNull();
    expect(covered as number).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });

  test(`[plan-review] on ${target.id} at 768px the table is whole with no review open: it does not scroll and no row action touches its edge and no cell clips its text`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await installGatewayStub(page, target.handlers());
    await visit(page, target.path);
    const table = page.getByRole('table', { name: target.caption });
    await expect(table).toBeVisible();
    await expect(
      page.getByRole('button', { name: target.opener }),
    ).toBeVisible();
    const fit = await page.evaluate(() => {
      const table = document.querySelector('table') as HTMLElement;
      const frame = table.closest('.cinder-table-scroll') as HTMLElement | null;
      const edge = (frame ?? table).getBoundingClientRect().right;
      return {
        stacked: table.hasAttribute('data-cinder-stacked'),
        scrolls:
          frame !== null &&
          (frame.scrollWidth > frame.clientWidth ||
            table.scrollWidth > table.clientWidth),
        clipped: [...table.querySelectorAll('tbody td, tbody th')]
          .filter((cell) => getComputedStyle(cell).display !== 'none')
          .flatMap((cell) =>
            [...cell.querySelectorAll('*')]
              .filter(
                (element) =>
                  element.getBoundingClientRect().right >
                  cell.getBoundingClientRect().right + 1,
              )
              .map((element) => element.textContent?.trim() ?? ''),
          ),
        gaps: [...table.querySelectorAll('tbody tr')].map((row) => {
          const button = row.querySelector(
            'td:last-child button, th:last-child button',
          );
          return button === null
            ? null
            : edge - button.getBoundingClientRect().right;
        }),
      };
    });
    expect(fit.clipped).toEqual([]);
    expect(fit.stacked).toBe(false);
    expect(fit.scrolls).toBe(false);
    for (const gap of fit.gaps)
      if (gap !== null) expect(gap).toBeGreaterThanOrEqual(8);
  });

  test(`[plan-review] on ${target.id} at 1000px the table is whole with no review open: no row action touches its edge and no cell clips its text`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await installGatewayStub(page, target.handlers());
    await visit(page, target.path);
    await expect(
      page.getByRole('button', { name: target.opener }),
    ).toBeVisible();
    const fit = await page.evaluate(() => {
      const table = document.querySelector('table') as HTMLElement;
      const frame = table.closest('.cinder-table-scroll') as HTMLElement | null;
      const edge = (frame ?? table).getBoundingClientRect().right;
      return {
        scrolls:
          frame !== null &&
          (frame.scrollWidth > frame.clientWidth ||
            table.scrollWidth > table.clientWidth),
        clipped: [...table.querySelectorAll('tbody td, tbody th')]
          .filter((cell) => getComputedStyle(cell).display !== 'none')
          .flatMap((cell) =>
            [...cell.querySelectorAll('*')]
              .filter(
                (element) =>
                  element.getBoundingClientRect().right >
                  cell.getBoundingClientRect().right + 1,
              )
              .map((element) => element.textContent?.trim() ?? ''),
          ),
        gaps: [...table.querySelectorAll('tbody tr')].map((row) => {
          const button = row.querySelector(
            'td:last-child button, th:last-child button',
          );
          return button === null
            ? null
            : edge - button.getBoundingClientRect().right;
        }),
      };
    });
    expect(fit.scrolls).toBe(false);
    expect(fit.clipped).toEqual([]);
    for (const gap of fit.gaps)
      if (gap !== null) expect(gap).toBeGreaterThanOrEqual(8);
  });

  test(`[plan-review] on ${target.id} each row's identifier is monospace at regular weight, as on the other tables`, async ({
    page,
  }) => {
    await open(page, target);
    const identifiers = await page
      .getByRole('table', { name: target.caption })
      .locator('tbody th[scope="row"]')
      .evaluateAll((headers) =>
        headers.map((header) => {
          const code = header.querySelector('code');
          return {
            text: code?.textContent?.trim() ?? '',
            family: code === null ? '' : getComputedStyle(code).fontFamily,
            headerWeight: getComputedStyle(header).fontWeight,
            codeWeight: code === null ? '' : getComputedStyle(code).fontWeight,
            linkWeight: (() => {
              const link = header.querySelector('a');
              return link === null ? '400' : getComputedStyle(link).fontWeight;
            })(),
          };
        }),
      );
    expect(identifiers).toHaveLength(target.rows);
    for (const identifier of identifiers) {
      expect(identifier.text).not.toBe('');
      expect(identifier.family).toMatch(/mono/i);
      expect(identifier.headerWeight).toBe('400');
      expect(identifier.codeWeight).toBe('400');
      expect(identifier.linkWeight).toBe('400');
    }
  });
}

test('[plan-review] the review is a panel beside the list at 900px and wider, and a modal sheet below', async ({
  page,
}) => {
  const target = pages[0] as Page_;
  const { review, table } = await open(page, target);
  const wide = (page.viewportSize()?.width ?? 1280) >= 900;
  const panel = review.locator('.cinder-drawer__panel').first();
  await expect(panel).toHaveAttribute(
    'data-cinder-placement',
    wide ? 'right' : 'bottom',
  );
  const box = await panel.boundingBox();
  const viewport = page.viewportSize() as { width: number; height: number };
  if (wide) {
    // 448px at 1280 and wider, 384px below, on the right edge, beside the table.
    expect(Math.round(box?.width ?? 0)).toBe(
      viewport.width >= 1280 ? 448 : 384,
    );
    expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBe(viewport.width);
    const tableBox = await table.boundingBox();
    expect((tableBox?.x ?? 0) + (tableBox?.width ?? 0)).toBeLessThanOrEqual(
      (box?.x ?? 0) + 1,
    );
  } else {
    expect(Math.round(box?.width ?? 0)).toBe(viewport.width);
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeLessThanOrEqual(
      viewport.height,
    );
  }
});

function pagesRail(page: Page): { rail: Locator; menu: Locator } {
  return {
    rail: page.locator('.rail'),
    menu: page.getByRole('button', { name: 'Pages' }),
  };
}

test('[plan-review] while a review is open the page rail folds into the menu below 1500px and stays at 1500px and wider', async ({
  page,
}) => {
  const target = pages[0] as Page_;
  for (const width of [1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    await installGatewayStub(page, target.handlers());
    await visit(page, target.path);
    const { rail, menu } = pagesRail(page);
    // Closed: the rail shows at 900px and wider, and the menu button is not shown.
    await expect(menu).toBeHidden();
    await expect(rail).toBeVisible();
    await page.getByRole('button', { name: target.opener }).click();
    await expect(page.locator('[data-plan-review]')).toBeVisible();
    if (width < 1500) {
      await expect(menu).toBeVisible();
      await expect(rail).toBeHidden();
    } else {
      await expect(menu).toBeHidden();
      await expect(rail).toBeVisible();
    }
    // The page leaves the drawer its room: the main column ends before the drawer begins.
    const gap = await page.evaluate(() => {
      const drawer = document
        .querySelector('[data-plan-review] .cinder-drawer__panel')
        ?.getBoundingClientRect();
      const main = document.querySelector('main')?.getBoundingClientRect();
      return drawer === undefined || main === undefined
        ? null
        : drawer.left - main.right;
    });
    expect(gap).not.toBeNull();
    expect(gap as number).toBeGreaterThanOrEqual(0);
    await page.getByRole('button', { name: 'Close review' }).click();
    await expect(page.locator('[data-plan-review]')).toHaveCount(0);
    await expect(rail).toBeVisible();
  }
});

test('[plan-review] opening another row while a review is open moves the review and keeps the page made room for it', async ({
  page,
}) => {
  const target = pages[0] as Page_;
  const { table } = await open(page, target);
  const wide = (page.viewportSize()?.width ?? 1280) >= 900;
  // Beside the list another row's opener is reachable; a modal sheet covers it, so close it first.
  if (!wide) await page.getByRole('button', { name: 'Close review' }).click();
  await page.getByRole('button', { name: 'Review delete of orders' }).click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toHaveCount(1);
  await expect(
    review.getByRole('heading', { level: 2, name: 'Delete namespace orders' }),
  ).toBeVisible();
  await expect(table.locator('tr[data-reviewing]')).toHaveCount(1);
  await expect(table.locator('tr[data-reviewing]')).toContainText('orders');
  // The row that was under review is offered again, and the new one reads Under review.
  await expect(
    page.getByRole('button', { name: 'Review delete of lab' }),
  ).toBeVisible();
  await expect(
    table
      .locator('tr[data-reviewing]')
      .getByRole('button', { name: 'Under review' }),
  ).toBeVisible();
  // The shell still leaves the drawer its room, and below 1500px still keeps the pages in the menu.
  if (wide) {
    await expect(page.locator('.shell[data-review]')).toHaveCount(1);
    const width = page.viewportSize()?.width ?? 1280;
    const rail = page.locator('.shell > .body > .rail');
    if (width < 1500) await expect(rail).toBeHidden();
    else await expect(rail).toBeVisible();
  }
});

test('[plan-review] the Clusters table hides Role and Replication below 1100px and shows them from 1100px, closed', async ({
  page,
}) => {
  const target = pages[2] as Page_;
  const hiddenColumns = async () =>
    (
      await page
        .getByRole('table', { name: target.caption })
        .locator('thead th')
        .evaluateAll((cells) =>
          cells
            .filter((cell) => getComputedStyle(cell).display === 'none')
            .map((cell) => cell.textContent?.trim() ?? ''),
        )
    ).sort();
  await page.setViewportSize({ width: 1100, height: 800 });
  await installGatewayStub(page, target.handlers());
  await visit(page, target.path);
  await expect(page.getByRole('table', { name: target.caption })).toBeVisible();
  expect(await hiddenColumns()).toEqual([]);
  await page.setViewportSize({ width: 1099, height: 800 });
  await expect.poll(hiddenColumns).toEqual(['Replication', 'Role']);
});
