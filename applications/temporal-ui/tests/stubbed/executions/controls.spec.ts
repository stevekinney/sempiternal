import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  baseHandlers,
  countHandler,
  entry,
  orders,
  path,
  payload,
  searchBy,
  savedView,
  searchPages,
  standaloneHandlers,
  viewStore,
} from '../../fixtures/executions/stub-data.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { assertTouchTargets } from '../../support/touch-targets.ts';
import { visit, visitServerRendered } from '../../support/navigation.ts';
import { open, rowCount, table } from './support.ts';

// The control area above the rows, one spec per design row it is held to. The wide checks run at
// 1280 and the phone checks at 390 on a touch screen, whichever project runs the file, so a row
// that is about one width is measured at that width and not at whatever the project happens to be.

const three =
  "ExecutionStatus IN ('Failed', 'TimedOut') AND WorkflowType = 'order' AND OrderTotal > 400";
const withQuery = (query: string) =>
  `${path}?query=${encodeURIComponent(query)}`;

const rowOfChips = (page: Page) =>
  page.getByRole('group', { name: 'Execution filters' });
const queryBox = (page: Page) =>
  page.getByRole('textbox', { name: 'Visibility query' });
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('The element is not drawn');
  return found;
};
const popoverEdge = (page: Page) =>
  page.evaluate(() => {
    const panel = [...document.querySelectorAll('[role="dialog"]')].find(
      (node) => node.getBoundingClientRect().height > 0,
    );
    const field = document.querySelector('#visibility-query');
    const from = panel?.getBoundingClientRect();
    const to = field?.getBoundingClientRect();
    return {
      panelTop: from?.top ?? -1,
      panelLeft: from?.left ?? -1,
      panelWidth: from?.width ?? -1,
      queryBottom: to?.bottom ?? -1,
    };
  });

test.describe('on a wide screen @own-device', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    hasTouch: false,
    isMobile: false,
  });

  test('[executions] the header holds the title, the count as its status, Views, More and Start workflow on one line', async ({
    page,
  }) => {
    await open(page, searchPages([orders(25)]));
    await expect(rowCount(page)).toHaveCount(25);
    const heading = await box(page.getByRole('heading', { level: 1 }));
    const status = await box(
      page.getByRole('status').filter({ hasText: /\d+ runs?/ }),
    );
    const views = await box(
      page.locator('main button[aria-haspopup="menu"]').first(),
    );
    const more = await box(page.getByRole('button', { name: 'More' }));
    const start = await box(
      page.getByRole('button', { name: 'Start workflow' }),
    );
    const centre = (found: { y: number; height: number }) =>
      found.y + found.height / 2;
    for (const other of [status, views, more, start])
      expect(Math.abs(centre(other) - centre(heading))).toBeLessThan(14);
    // In the order the design draws them, the actions at the end.
    expect(heading.x).toBeLessThan(status.x);
    expect(views.x).toBeLessThan(more.x);
    expect(more.x).toBeLessThan(start.x);
  });

  test('[executions] the kinds show Workflows, Activities and Nexus with their counts, zero included', async ({
    page,
  }) => {
    await open(page, {
      ...searchPages([orders(3)]),
      ...standaloneHandlers(0, 0),
    });
    await expect(rowCount(page)).toHaveCount(3);
    const kinds = page.getByRole('radiogroup', { name: 'Show' });
    await expect(kinds.getByRole('radio')).toHaveText([
      /Workflows\W+42/,
      /Activities\W+0/,
      /Nexus\W+0/,
    ]);
    await expect(
      kinds.getByRole('radio', { name: 'Standalone activities, 0' }),
    ).toBeVisible();
    await expect(
      kinds.getByRole('radio', { name: 'Nexus operations, 0' }),
    ).toBeVisible();
  });

  test('[executions] the applied chips come first in query order, then the shortcuts, then Add filter, always last and visible', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]), withQuery(three));
    await expect(rowOfChips(page)).toHaveAttribute('data-measured', '');
    await expect(
      rowOfChips(page).getByRole('button', { name: 'Add filter', exact: true }),
    ).toBeVisible();
    // Every chip the row draws, in the order the row draws them: what is applied, then the
    // shortcuts that still fit, then Add filter.
    const kinds = await rowOfChips(page).evaluate((row) =>
      [...row.querySelectorAll<HTMLElement>('[data-chip]')]
        .filter((chip) => getComputedStyle(chip).visibility !== 'hidden')
        .map((chip) => ({
          kind: chip.dataset.chip,
          text: chip.textContent?.replace(/\s+/g, ' ').trim(),
        })),
    );
    expect(kinds.map((chip) => chip.kind)).toEqual([
      'applied',
      'applied',
      'applied',
      ...kinds.filter((chip) => chip.kind === 'shortcut').map(() => 'shortcut'),
      'add',
    ]);
    expect(kinds.slice(0, 3).map((chip) => chip.text)).toEqual([
      'Status: Failed, Timed out',
      'Type: order',
      'OrderTotal: is above 400',
    ]);
    expect(kinds.at(-1)?.text).toBe('Add filter');
    const add = rowOfChips(page).getByRole('button', {
      name: 'Add filter',
      exact: true,
    });
    const last = await box(add);
    const buttons = rowOfChips(page).getByRole('button');
    for (const other of await buttons.all()) {
      if (!(await other.isVisible())) continue;
      expect((await box(other)).x).toBeLessThanOrEqual(last.x);
    }
    // Nothing is above the row it shares with the first chip.
    const first = await box(buttons.first());
    expect(Math.abs(last.y - first.y)).toBeLessThan(12);
  });

  test('[executions] a shortcut that does not fit drops out of the row, nothing folds into a menu, and Add filter still reaches every attribute', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await open(page, searchPages([orders(3)]), withQuery(three));
    await expect(rowOfChips(page)).toHaveAttribute('data-measured', '');
    const row = rowOfChips(page);
    await expect(
      row.getByRole('button', { name: 'Add filter', exact: true }),
    ).toBeVisible();
    // No icon-only menu button holds what dropped out.
    await expect(row.getByRole('button', { name: /^Filter$/ })).toHaveCount(0);
    await expect(row.locator('[aria-haspopup="menu"]')).toHaveCount(0);
    const hidden = await row.evaluate(
      (element) =>
        [...element.querySelectorAll('[data-chip="shortcut"]')].filter(
          (chip) => getComputedStyle(chip).visibility === 'hidden',
        ).length,
    );
    expect(hidden).toBeGreaterThan(0);
    // The attribute a hidden shortcut stood for is one search away in Add filter.
    await row.getByRole('button', { name: 'Add filter', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a filter' });
    await dialog.getByRole('combobox', { name: 'Attribute' }).fill('StartTime');
    await expect(
      page.getByRole('option', { name: /^StartTime/ }),
    ).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Attribute' })
      .fill('WorkflowId');
    await expect(
      page.getByRole('option', { name: /^WorkflowId/ }),
    ).toBeVisible();
  });

  test('[executions] a wide applied chip is capped with an ellipsis, and Add filter stays on the first row', async ({
    page,
  }) => {
    const long =
      "ExecutionStatus = 'Failed' AND (WorkflowType = 'order' OR WorkflowType = 'refund-with-a-very-long-name' OR TaskQueue = 'queue-with-a-long-name')";
    await open(page, searchPages([orders(3)]), withQuery(long));
    const row = rowOfChips(page);
    // The row is measured once it is on the page: until then it wraps, so nothing clips.
    await expect(row).toHaveAttribute('data-measured', '');
    const add = await box(
      row.getByRole('button', { name: 'Add filter', exact: true }),
    );
    const first = await box(
      row.getByRole('button', { name: /^Edit filter Status/ }),
    );
    expect(Math.abs(add.y - first.y)).toBeLessThan(12);
    const custom = row.getByRole('button', {
      name: /^Edit filter Custom query/,
    });
    // The chip's value is cut at an ellipsis where it is wider than the room.
    const cut = await custom.evaluate((button) => {
      const value = button.querySelector('.shown');
      return value === null
        ? undefined
        : {
            overflows: value.scrollWidth > value.clientWidth,
            ellipsis: getComputedStyle(value).textOverflow,
          };
    });
    expect(cut).toEqual({ overflows: true, ellipsis: 'ellipsis' });
    // A short chip keeps its whole text beside the wide one: only the chip wider than 10rem gives way.
    const short = await row
      .getByRole('button', { name: /^Edit filter Status/ })
      .evaluate((button) => {
        const value = button.querySelector('.shown');
        return value === null
          ? undefined
          : value.scrollWidth <= value.clientWidth;
      });
    expect(short).toBe(true);
    // Only the label gives way: the remove control and its cross keep the size an uncapped chip has.
    const crosses = await row
      .getByRole('button', { name: /^Remove filter/ })
      .evaluateAll((buttons) =>
        buttons.map((button) => ({
          width: button.getBoundingClientRect().width,
          cross: button.querySelector('svg')?.getBoundingClientRect().width,
        })),
      );
    expect(crosses.length).toBeGreaterThan(1);
    for (const control of crosses) {
      expect(control.width).toBeGreaterThanOrEqual(24);
      expect(control.cross).toBeGreaterThanOrEqual(11);
    }
    // The whole text is in the query box, and in the chip's editor.
    await expect(queryBox(page)).toHaveValue(long);
    await custom.click();
    await expect(
      page.getByRole('textbox', { name: 'Custom query' }),
    ).toHaveValue(
      "(WorkflowType = 'order' OR WorkflowType = 'refund-with-a-very-long-name' OR TaskQueue = 'queue-with-a-long-name')",
    );
  });

  test('[executions] the query box is a full-width monospace field, editing it updates the chips and editing a chip updates it', async ({
    page,
  }) => {
    const calls: { criteria: { query: string } }[] = [];
    await open(page, searchPages([orders(3)], calls as never));
    const field = queryBox(page);
    const main = await box(page.locator('main'));
    const found = await box(field);
    expect(found.width).toBeGreaterThan(main.width - 40);
    expect(
      await field.evaluate((node) => getComputedStyle(node).fontFamily),
    ).toMatch(/mono/i);
    // Typing a clause and pressing Enter makes the same chip the picker would.
    await field.fill("ExecutionStatus = 'Failed'");
    await field.press('Enter');
    const row = rowOfChips(page);
    await expect(
      row.getByRole('button', { name: 'Edit filter Status: Failed' }),
    ).toBeVisible();
    // Removing the chip removes exactly that clause.
    await row
      .getByRole('button', { name: 'Remove filter Status: Failed' })
      .click();
    await expect(field).toHaveValue('');
    await expect(row.getByRole('button', { name: /^Edit filter/ })).toHaveCount(
      0,
    );
    // Editing a chip rewrites its clause in the box.
    await field.fill("WorkflowId STARTS_WITH 'order-'");
    await field.press('Enter');
    await row.getByRole('button', { name: /^Edit filter Workflow ID/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit filter' });
    const value = dialog.getByRole('combobox', { name: 'Value' });
    await value.fill('refund-');
    await value.press('Enter');
    await expect(field).toHaveValue("WorkflowId STARTS_WITH 'refund-'");
    await expect
      .poll(() => calls.at(-1)?.criteria.query)
      .toBe("WorkflowId STARTS_WITH 'refund-'");
  });

  test('[executions] the Status picker has one layout and one anchor, below the query box, whether the chip is applied or not, with muted counts apart from their names', async ({
    page,
  }) => {
    await open(page, {
      ...searchPages([orders(3)]),
      'workflow.count': (input) => {
        const { criteria } = input as { criteria: { query: string } };
        return {
          data: {
            count: '42',
            groups: criteria.query.includes('GROUP BY ExecutionStatus')
              ? [
                  { count: '30', groupValues: [payload('Completed')] },
                  { count: '12', groupValues: [payload('Failed')] },
                ]
              : [],
            observation: {},
          },
        };
      },
    });
    await rowOfChips(page)
      .getByRole('button', { name: 'Status', exact: true })
      .click();
    const unapplied = await popoverEdge(page);
    expect(unapplied.panelTop).toBeGreaterThanOrEqual(unapplied.queryBottom);
    const picker = page.getByRole('dialog', { name: 'Status' });
    await picker.getByRole('checkbox', { name: 'Failed' }).check();
    await picker.getByRole('button', { name: 'Done' }).click();
    await rowOfChips(page)
      .getByRole('button', { name: /^Edit filter Status/ })
      .click();
    const applied = await popoverEdge(page);
    // One layout: the panel is as wide, and opens at the same height under the box.
    expect(applied.panelTop).toBeGreaterThanOrEqual(applied.queryBottom);
    expect(Math.abs(applied.panelTop - unapplied.panelTop)).toBeLessThan(2);
    expect(Math.abs(applied.panelWidth - unapplied.panelWidth)).toBeLessThan(2);
    await expect(picker.getByRole('checkbox')).toHaveCount(7);
    // A count is in the muted face and is not part of its option's name.
    const counts = picker.locator('.count');
    await expect(counts).toHaveText(['30', '12']);
    const colours = await counts.first().evaluate((node) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--cinder-text-muted)';
      document.body.appendChild(probe);
      const muted = getComputedStyle(probe).color;
      probe.remove();
      return { shown: getComputedStyle(node).color, muted };
    });
    expect(colours.shown).toBe(colours.muted);
    await expect(
      picker.getByRole('checkbox', { name: 'Failed', exact: true }),
    ).toBeVisible();
  });

  test('[executions] the Add filter popover opens below the query box', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]));
    await rowOfChips(page)
      .getByRole('button', { name: 'Add filter', exact: true })
      .click();
    const edge = await popoverEdge(page);
    expect(edge.panelTop).toBeGreaterThanOrEqual(edge.queryBottom);
  });

  test('[executions] an empty state starts its action on the edge of its words, first use and filtered alike', async ({
    page,
  }) => {
    await open(
      page,
      searchBy(() => ({ data: { entries: [] } })),
    );
    const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
    const title = await box(
      state.getByRole('heading', { name: 'No executions yet' }),
    );
    const action = await box(
      state.getByRole('button', { name: 'Start workflow' }),
    );
    expect(Math.abs(title.x - action.x)).toBeLessThan(2);
    // A query that matches nothing is the same state with its own words and its own action.
    await visit(page, withQuery("WorkflowType = 'ghost'"));
    const filtered = page.locator(
      '[data-state-gate="empty"] .cinder-empty-state',
    );
    const heading = await box(
      filtered.getByRole('heading', { name: 'No workflow runs match' }),
    );
    const clear = await box(
      filtered.getByRole('button', { name: 'Clear filters' }),
    );
    expect(Math.abs(heading.x - clear.x)).toBeLessThan(2);
  });

  test('[executions] the control area is a budget: the table starts 240px or less from the top of the viewport', async ({
    page,
  }) => {
    await open(page, searchPages([orders(25)]));
    await expect(rowCount(page)).toHaveCount(25);
    const top = (await box(table(page))).y;
    expect(top).toBeLessThanOrEqual(240);
    // Applying filters adds nothing: the row stays one row.
    await visit(page, withQuery(three));
    await expect(rowCount(page)).toHaveCount(25);
    expect((await box(table(page))).y).toBeLessThanOrEqual(top + 1);
  });

  test("[executions] the time a view ran at is in the view chip's tooltip, and nowhere else on the page", async ({
    page,
  }) => {
    const store = viewStore([
      savedView('failed-orders', "WorkflowType = 'order'", 604_800),
    ]);
    await open(page, { ...searchPages([orders(3)]), ...store.handlers });
    await page.locator('main button[aria-haspopup="menu"]').first().click();
    await page.getByRole('menuitemradio', { name: 'Failed orders' }).click();
    const chip = rowOfChips(page).getByRole('group', {
      name: /^View: Failed orders/,
    });
    await expect(chip).toBeVisible();
    await expect(page.getByText(/^As of /)).toHaveCount(0);
    await chip.focus();
    await expect(page.getByRole('tooltip')).toContainText(
      /As of \d{1,2}:\d{2}:\d{2}\s[AP]M\. Next pages use the same time\./,
    );
  });

  test('[executions] Escape closes each popover and menu in one press and returns focus to its opener', async ({
    page,
  }) => {
    await open(
      page,
      { ...searchPages([orders(3)]), ...viewStore().handlers },
      withQuery("ExecutionStatus = 'Failed' AND OrderTotal > 400"),
    );
    await expect(rowCount(page)).toHaveCount(3);
    const row = rowOfChips(page);
    await expect(row).toHaveAttribute('data-measured', '');
    const openers: { name: string; opener: Locator; panel: Locator }[] = [
      {
        name: 'Views menu',
        opener: page.locator('main button[aria-haspopup="menu"]').first(),
        panel: page.getByRole('menu'),
      },
      {
        name: 'More menu',
        opener: page.getByRole('button', { name: 'More' }),
        panel: page.getByRole('menu'),
      },
      {
        name: 'Add filter',
        opener: row.getByRole('button', { name: 'Add filter', exact: true }),
        panel: page.getByRole('dialog', { name: 'Add a filter' }),
      },
      {
        name: 'a shortcut',
        opener: row.getByRole('button', { name: 'Started', exact: true }),
        panel: page.getByRole('dialog', { name: 'Started' }),
      },
      {
        name: 'the Status picker',
        opener: row.getByRole('button', { name: /^Edit filter Status/ }),
        panel: page.getByRole('dialog', { name: 'Status' }),
      },
      {
        name: 'a chip editor',
        opener: row.getByRole('button', { name: /^Edit filter OrderTotal/ }),
        panel: page.getByRole('dialog', { name: 'Edit filter' }),
      },
    ];
    for (const { name, opener, panel } of openers) {
      await opener.press('Enter');
      await expect(panel, `${name} opens`).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel, `${name} closes on one press`).toBeHidden();
      await expect(opener, `${name} gets focus back`).toBeFocused();
    }
  });

  test('[executions] Delete on a chip lands on the next one, an add lands on the new chip and the last removal lands on Add filter', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]), withQuery(three));
    const row = rowOfChips(page);
    await expect(row).toHaveAttribute('data-measured', '');
    await row.getByRole('button', { name: /^Edit filter Type/ }).focus();
    await page.keyboard.press('Delete');
    // The chip after the removed one has focus.
    await expect(
      row.getByRole('button', { name: /^Edit filter OrderTotal/ }),
    ).toBeFocused();
    await expect(queryBox(page)).toHaveValue(
      "ExecutionStatus IN ('Failed', 'TimedOut') AND OrderTotal > 400",
    );
    // After an add, focus is on the new chip.
    await row.getByRole('button', { name: 'Add filter', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a filter' });
    await dialog
      .getByRole('combobox', { name: 'Attribute' })
      .fill('WorkflowId');
    await page.getByRole('option', { name: /^WorkflowId\b/ }).click();
    await dialog.getByRole('combobox', { name: 'Value' }).fill('order-2');
    await dialog.getByRole('combobox', { name: 'Value' }).press('Enter');
    await expect(
      row.getByRole('button', { name: /^Edit filter Workflow ID/ }),
    ).toBeFocused();
    // Removing the last chip lands on Add filter, each removal landing on the chip that is left.
    for (const [name, next] of [
      [/Workflow ID/, /^Edit filter OrderTotal/],
      [/OrderTotal/, /^Edit filter Status/],
    ] as const) {
      await row
        .getByRole('button', {
          name: new RegExp(`^Edit filter ${name.source}`),
        })
        .focus();
      await page.keyboard.press('Delete');
      await expect(row.getByRole('button', { name: next })).toBeFocused();
    }
    await row.getByRole('button', { name: /^Edit filter Status/ }).focus();
    await page.keyboard.press('Delete');
    await expect(
      row.getByRole('button', { name: 'Add filter', exact: true }),
    ).toBeFocused();
    await expect(queryBox(page)).toHaveValue('');
  });
});

test.describe('on a phone @own-device', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[executions] the header is two lines: the title, then the count with Views, More and Start workflow', async ({
    page,
  }) => {
    await open(page, searchPages([orders(25)]));
    await expect(rowCount(page)).toHaveCount(25);
    const heading = await box(page.getByRole('heading', { level: 1 }));
    const status = await box(
      page.getByRole('status').filter({ hasText: /\d+ runs?/ }),
    );
    const start = await box(
      page.getByRole('button', { name: 'Start workflow' }),
    );
    expect(status.y).toBeGreaterThan(heading.y + heading.height - 2);
    const centre = (found: { y: number; height: number }) =>
      found.y + found.height / 2;
    expect(Math.abs(centre(start) - centre(status))).toBeLessThan(14);
  });

  test('[executions] the Filter button sits beside the query box, and its sheet lists the applied filters first, each once with a 44px remove control, then the add rows', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]), withQuery(three));
    const filter = page.getByRole('button', { name: 'Filter, 3 applied' });
    await expect(filter).toHaveText('Filter 3');
    const field = await box(queryBox(page));
    const button = await box(filter);
    expect(button.x).toBeGreaterThan(field.x + field.width - 2);
    expect(
      Math.abs(button.y + button.height / 2 - (field.y + field.height / 2)),
    ).toBeLessThan(Math.max(field.height, button.height));
    await filter.click();
    const sheet = page.getByRole('dialog', { name: 'Filters' });
    await expect(sheet).toBeVisible();
    const applied = sheet
      .getByRole('region', { name: 'Applied' })
      .or(sheet.locator('section[aria-labelledby="applied-heading"]'));
    // Each applied filter once, in query order.
    await expect(
      applied.getByRole('button', { name: /^Edit filter/ }),
    ).toHaveText([
      /Status:\s+Failed, Timed out/,
      /Type:\s+order/,
      /OrderTotal:\s+is above 400/,
    ]);
    const removes = applied.getByRole('button', { name: /^Remove filter/ });
    await expect(removes).toHaveCount(3);
    // Every control in the open sheet, the remove controls among them, reaches 44px where a touch lands.
    await assertTouchTargets(page);
    // The ways to add come after, and what is applied is not offered again.
    const adds = sheet
      .locator('section[aria-labelledby="add-heading"]')
      .getByRole('button');
    await expect(adds).toHaveText(['Started', 'Workflow ID', 'Add filter']);
    const appliedBox = await box(applied);
    const addBox = await box(adds.first());
    expect(addBox.y).toBeGreaterThan(appliedBox.y + appliedBox.height - 2);
    // Removing one in the sheet rewrites the query.
    await removes.nth(1).click();
    await expect(queryBox(page)).toHaveValue(
      "ExecutionStatus IN ('Failed', 'TimedOut') AND OrderTotal > 400",
    );
  });

  test('[executions] with filters applied the query box stops at two lines and scrolls inside', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]), withQuery(three));
    const field = queryBox(page);
    // The visible text area is exactly two lines: the box has no bottom padding while it is capped,
    // so no part of a third line shows under the second.
    const measured = await field.evaluate((node) => {
      const style = getComputedStyle(node);
      const line = Number.parseFloat(style.lineHeight);
      const visible =
        node.clientHeight -
        Number.parseFloat(style.paddingTop) -
        Number.parseFloat(style.paddingBottom);
      return {
        visible,
        twoLines: line * 2,
        scrolls: node.scrollHeight > node.clientHeight,
      };
    });
    expect(Math.abs(measured.visible - measured.twoLines)).toBeLessThan(1);
    expect(measured.scrolls).toBe(true);
    // The whole text is one tap away: the sheet names every applied filter in full.
    await page.getByRole('button', { name: 'Filter, 3 applied' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Filters' }).getByText('is above 400'),
    ).toBeVisible();
  });

  test('[executions] the control area is a budget: the table starts 300px or less from the top of the viewport', async ({
    page,
  }) => {
    await open(page, searchPages([orders(25)]));
    await expect(rowCount(page)).toHaveCount(25);
    const found = await page.evaluate(() => {
      const element = document.querySelector('table, .cinder-table');
      return element?.getBoundingClientRect().top ?? -1;
    });
    expect(found).toBeGreaterThan(0);
    expect(found).toBeLessThanOrEqual(300);
  });

  test('[executions] a card holds its checkbox on the Workflow ID line, and no line holds only a checkbox', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]));
    await expect(rowCount(page)).toHaveCount(3);
    const lines = await page.evaluate(() => {
      const row = document.querySelector(
        '.cinder-table__body .cinder-table__row',
      );
      if (row === null) return undefined;
      const link = row.querySelector('a');
      const check = row.querySelector('input[type="checkbox"]');
      const label = row.querySelector(
        '.cinder-table__cell[data-cinder-stack-title]',
      );
      if (!link || !check || !label) return undefined;
      const one = link.getBoundingClientRect();
      const two = check.getBoundingClientRect();
      return {
        linkMiddle: one.top + one.height / 2,
        checkMiddle: two.top + two.height / 2,
        // The first thing under the checkbox's line is the next labelled line, not a lone box.
        rowTop: row.getBoundingClientRect().top,
        checkTop: two.top,
      };
    });
    expect(lines).toBeDefined();
    expect(Math.abs(lines!.linkMiddle - lines!.checkMiddle)).toBeLessThan(14);
    // The box is on the card's first line: not a line of its own above the title.
    expect(lines!.checkTop - lines!.rowTop).toBeLessThan(40);
  });

  test("[executions] a card's rows reach the 24px touch minimum where they hold a link, and stay one line", async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]));
    await expect(rowCount(page)).toHaveCount(3);
    const cells = await page.evaluate(() =>
      [
        ...(document
          .querySelector('.cinder-table__body .cinder-table__row')
          ?.querySelectorAll<HTMLElement>('[data-cinder-stack-label]') ?? []),
      ].map((cell) => ({
        label: cell.dataset.cinderStackLabel ?? '',
        height: cell.getBoundingClientRect().height,
        link: cell.querySelector('a') !== null,
      })),
    );
    expect(cells.map((cell) => cell.label)).toEqual([
      'Workflow ID',
      'Run',
      'Type',
      'Status',
      'Duration',
    ]);
    for (const cell of cells.filter(({ label }) => label !== 'Workflow ID')) {
      // Every row is one line: a link reaches the 24px minimum without growing its row.
      if (cell.link)
        expect(cell.height, cell.label).toBeGreaterThanOrEqual(23.5);
      expect(cell.height, cell.label).toBeLessThanOrEqual(28);
    }
  });

  test('[executions] every control reaches 44px where a touch lands, Load more and the row checkboxes below the fold included', async ({
    page,
  }) => {
    await open(
      page,
      searchPages([orders(25), orders(25, 26)]),
      withQuery(three),
    );
    await expect(rowCount(page)).toHaveCount(25);
    await assertTouchTargets(page);
  });

  test('[executions] the Add filter sheet is a bottom sheet with its buttons 44px high', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]));
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Filters' })
      .getByRole('button', { name: 'Add filter', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Add a filter' });
    await expect(dialog).toBeVisible();
    const found = await box(dialog);
    // Docked to the bottom edge of the viewport.
    expect(found.y + found.height).toBeGreaterThan(844 - 4);
    // The list of attribute rows is open here: each row is 44px under a touch (gap:combobox-option-touch).
    await dialog.getByRole('combobox', { name: 'Attribute' }).click();
    await expect(page.getByRole('option').first()).toBeVisible();
    await assertTouchTargets(page);
    await dialog.getByRole('combobox', { name: 'Attribute' }).fill('Region');
    await page.getByRole('option', { name: /^Region\b/ }).click();
    await expect(dialog.getByRole('textbox', { name: 'Value' })).toBeVisible();
    await assertTouchTargets(page);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    test(`[executions] the first paint shows the query and wraps rather than clipping at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await installGatewayStub(page, baseHandlers(searchPages([orders(3)])));
      await visitServerRendered(page, withQuery(three));
      const field = queryBox(page);
      await expect(field).toHaveValue(three);
      const measured = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth;
        const chips = [
          ...document.querySelectorAll('.filters [data-chip]'),
        ].filter((chip) => chip.getClientRects().length > 0);
        return {
          overflow: document.documentElement.scrollWidth - edge,
          clipped: chips.filter(
            (chip) => chip.getBoundingClientRect().right > edge + 0.5,
          ).length,
        };
      });
      expect(measured.overflow).toBeLessThanOrEqual(0);
      expect(measured.clipped).toBe(0);
      // On a phone the box is capped, and it never ends part-way down a line: what shows is a whole
      // number of lines, so a reader sees a clean cut where the text scrolls on, not half of a line.
      // Wider, the box is one field tall and grows to its text, with no cut at all.
      const lines = await field.evaluate((node) => {
        const style = getComputedStyle(node);
        const line = Number.parseFloat(style.lineHeight);
        const visible =
          node.clientHeight -
          Number.parseFloat(style.paddingTop) -
          Number.parseFloat(style.paddingBottom);
        return visible / line;
      });
      if (viewport.width < 640) {
        expect(Math.abs(lines - Math.round(lines))).toBeLessThan(0.05);
      }
      // Without script there is no sheet to read the rest in, so the box is the same two lines on a
      // phone as it is once the app runs, and a reader scrolls it to the rest: nothing is clipped
      // mid-line and nothing is out of reach. Wider, the box grows to its text and hides nothing.
      const hidden = await field.evaluate((node) => ({
        lines: node.scrollHeight - node.clientHeight,
        scrolls: ['auto', 'scroll'].includes(getComputedStyle(node).overflowY),
      }));
      if (viewport.width < 640) {
        expect(hidden.lines).toBeGreaterThan(1);
        expect(hidden.scrolls).toBe(true);
      } else {
        expect(hidden.lines).toBeLessThanOrEqual(1);
      }
    });
  }
});

test.describe('at every width', () => {
  // One row carries an id and a type as long as a scheduled run's, so the table is measured with the
  // data a real namespace holds and not only with short stub ids.
  const longRow = entry({
    workflowId:
      'every-minute-heartbeat-workflow-2026-12-03T19:19:00Z-in-the-billing-reconciliation-region',
    run: 25,
    type: 'workflowTypeThatDoesNotExist',
    status: 'failed',
    startedSecondsAgo: 4_000,
    tookSeconds: 1,
  });
  for (const width of [320, 390, 768, 1280, 1920]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`[executions] nothing scrolls sideways at ${width}px in ${colorScheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await installGatewayStub(
          page,
          baseHandlers({
            ...searchPages([[...orders(24), longRow]]),
            ...countHandler(() => 50),
          }),
        );
        await visit(page, withQuery(three));
        await expect(rowCount(page)).toHaveCount(25);
        const overflow = () =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          );
        expect(await overflow()).toBeLessThanOrEqual(0);
        // The table's own scroll box does not scroll sideways either, so no column is out of view.
        const sideways = await table(page).evaluate((node) => {
          const scroller = node.closest('.cinder-table-scroll');
          if (scroller === null) throw new Error('The table has no scroll box');
          return scroller.scrollWidth - scroller.clientWidth;
        });
        expect(sideways).toBeLessThanOrEqual(0);
        // With the Add filter popover open the page is still as wide as it was.
        const row = rowOfChips(page);
        const add = row.getByRole('button', {
          name: 'Add filter',
          exact: true,
        });
        if (await add.isVisible()) await add.click();
        else {
          await page.getByRole('button', { name: /^Filter/ }).click();
          await page
            .getByRole('dialog', { name: 'Filters' })
            .getByRole('button', { name: 'Add filter', exact: true })
            .click();
        }
        await expect(
          page.getByRole('dialog', { name: 'Add a filter' }),
        ).toBeVisible();
        expect(await overflow()).toBeLessThanOrEqual(0);
      });
    }
  }
});

test('[executions] uses the More menu for bulk selection when the table stacks beside the rail', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open(page, searchPages([orders(3)]));
  await expect(rowCount(page)).toHaveCount(3);
  const selectAllRows = table(page).getByRole('checkbox', {
    name: 'Select all rows',
  });
  const more = page.getByRole('button', { name: 'More' });
  await expect(selectAllRows).toBeHidden();
  await more.click();
  const selectAllRuns = page.getByRole('menuitemcheckbox', {
    name: 'Select all runs shown',
  });
  await selectAllRuns.click();
  await expect(selectAllRuns).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(selectAllRows).toBeChecked();
  await more.click();
  await expect(selectAllRuns).toHaveCount(0);
});

test('[executions] the phone selection bar can select every run shown', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, searchPages([orders(3)]));
  const checkboxes = table(page).getByRole('checkbox');
  await expect(checkboxes).toHaveCount(3);

  await checkboxes.first().press('Space');
  const bar = page.getByRole('group', { name: 'Selected runs' });
  await expect(bar).toContainText('1 selected');
  const selectAll = bar.getByRole('button', { name: 'Select all shown' });
  await expect(selectAll).toBeInViewport({ ratio: 1 });
  await selectAll.press('Enter');
  await expect(bar).toContainText('3 selected');
  await expect(selectAll).toBeFocused();
  await expect(selectAll).toBeDisabled();
  await expect(
    table(page).getByRole('checkbox', { checked: true }),
  ).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

// Under a finger a link that stands alone is a 44px box, which neither wraps nor ends in an
// ellipsis, so a long id was cut mid-letter under the checkbox. The title link is not such a box.
test.describe('a long Workflow ID under a finger', () => {
  test.use({ hasTouch: true, isMobile: true });

  const only = (workflowId: string) =>
    searchPages([[entry({ workflowId, run: 1 })]]);
  const titleLink = (page: Page, workflowId: string) =>
    table(page).getByRole('rowheader').getByRole('link', { name: workflowId });

  test('[executions] a phone card wraps a long Workflow ID over two lines, clear of its checkbox', async ({
    page,
  }) => {
    // Longer than one line of a card and shorter than two, with what tells it apart at its end.
    const workflowId = 'expense-approval-pending-region-eu-west-000003';
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, only(workflowId));
    const drawn = await titleLink(page, workflowId).evaluate((node) => {
      const title = node.closest('.cinder-table__cell-title');
      if (title === null) throw new Error('The link has no title box');
      const drawnLines = [...node.getClientRects()];
      return {
        display: getComputedStyle(node).display,
        lines: new Set(drawnLines.map((line) => Math.round(line.top))).size,
        hiddenBelow: title.scrollHeight - title.clientHeight,
        hiddenBeside: title.scrollWidth - title.clientWidth,
        right: Math.max(...drawnLines.map((line) => line.right)),
      };
    });
    expect(drawn.display).toBe('inline');
    expect(drawn.lines).toBe(2);
    expect(drawn.hiddenBelow).toBeLessThanOrEqual(1);
    expect(drawn.hiddenBeside).toBeLessThanOrEqual(0);
    const checkbox = await box(
      table(page).getByRole('checkbox', { name: `Select ${workflowId}` }),
    );
    expect(drawn.right).toBeLessThanOrEqual(checkbox.x);
  });

  test('[executions] a phone card keeps the end of an ID that needs more than two lines', async ({
    page,
  }) => {
    const workflowId = `${'reconciliation-'.repeat(8)}unique-000003`;
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, only(workflowId));
    const fits = await titleLink(page, workflowId).evaluate((node) => {
      const title = node.closest('.cinder-table__cell-title');
      return title !== null && title.scrollHeight <= title.clientHeight + 1;
    });
    expect(fits).toBe(true);
  });

  for (const width of [768, 1280]) {
    test(`[executions] a table under a finger at ${width}px shows the distinguishing Workflow ID suffix, and a finger within 12px of its link meets no other control`, async ({
      page,
    }) => {
      // Longer than the Workflow ID column can be at either width.
      const workflowId = `${'every-minute-heartbeat-workflow-in-the-billing-region-'.repeat(4)}000003`;
      await page.setViewportSize({ width, height: 900 });
      await open(page, only(workflowId));
      const drawn = await titleLink(page, workflowId).evaluate((node) => {
        const text = node.closest('.cinder-table__cell-text');
        const cell = node.closest('th');
        const head = node.querySelector('.workflow-id-head');
        const tail = node.querySelector('.workflow-id-tail');
        if (text === null || cell === null || head === null || tail === null)
          throw new Error('The link needs a prefix and suffix in a title cell');
        cell.scrollIntoView({ block: 'center', behavior: 'instant' });
        const line = text.getBoundingClientRect();
        const around = cell.getBoundingClientRect();
        const x = line.left + line.width / 2;
        const y = around.top + around.height / 2;
        return {
          display: getComputedStyle(node).display,
          cut: head.scrollWidth > head.clientWidth,
          ending: getComputedStyle(head).textOverflow,
          suffix: tail.textContent?.slice(-6),
          suffixFits: tail.getBoundingClientRect().right <= line.right + 1,
          // The link is one line of text in a box that ends it with an ellipsis, so it is shorter
          // than 24px and passes by WCAG 2.5.8's spacing: its middle is the link, and 12px above
          // and below it a finger meets no other control.
          reached: [-11.5, 0, 11.5].map((offset) => {
            const found = document.elementFromPoint(x, y + offset);
            if (found?.closest('a') === node) return 'link';
            return found?.closest(
              'a[href], button, input, select, textarea, [role="button"], [role="checkbox"]',
            ) === null
              ? 'nothing'
              : 'another control';
          }),
        };
      });
      expect(drawn).toEqual({
        display: 'inline',
        cut: true,
        ending: 'ellipsis',
        suffix: '000003',
        suffixFits: true,
        reached: [
          expect.stringMatching(/^(link|nothing)$/),
          'link',
          expect.stringMatching(/^(link|nothing)$/),
        ],
      });
    });
  }
});
