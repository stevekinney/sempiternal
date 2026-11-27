import { expect, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';

// Interactions with the Executions page, shared by the stubbed and the visual specs. The query box
// is on the page at every width, so none of them differs between a wide screen and a phone.

/** The query box: a full-width monospace field that is always on the page. */
export async function searchField(page: Page) {
  const field = page.getByRole('textbox', { name: 'Visibility query' });
  await expect(field).toBeVisible();
  return field;
}

/** Types a query into the box and, unless told not to, commits it with Enter. */
export async function typeQuery(page: Page, query: string, commit = true) {
  const field = await searchField(page);
  await field.fill(query);
  if (commit) await field.press('Enter');
}

/** Checks what the query box holds. */
export async function expectQuery(page: Page, expected: string) {
  await expect(await searchField(page)).toHaveValue(expected);
}

/** Chooses a kind in the switcher above the box: a radio at every width. */
export async function chooseSegment(page: Page, label: RegExp) {
  const radio = page.getByRole('radio', { name: label });
  await expect(radio).toBeVisible();
  await radio.click();
}

/**
 * Presses one of the ways to add a filter: its chip in the row on a wide screen, and on a phone,
 * where the row is not drawn, its line in the Filter sheet. The label is the chip's: "Add filter",
 * "Status", "Type", "Started" or "Workflow ID".
 */
export async function pressAdd(page: Page, label: string) {
  const row = page.getByRole('group', { name: 'Execution filters' });
  if (await row.isVisible()) {
    await row.getByRole('button', { name: label, exact: true }).click();
    return;
  }
  await page.getByRole('button', { name: /^Filter/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await expect(sheet).toBeVisible();
  await animationsFinished(sheet);
  await sheet.getByRole('button', { name: label, exact: true }).click();
}

/**
 * Where the applied filters are listed: the chip row on a wide screen, and on a phone the Filter
 * sheet, which this opens. `closeFilterSheet` shuts it again, and does nothing on a wide screen.
 */
export async function appliedFilters(page: Page) {
  const row = page.getByRole('group', { name: 'Execution filters' });
  if (await row.isVisible()) return row;
  await page.getByRole('button', { name: /^Filter/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await expect(sheet).toBeVisible();
  await animationsFinished(sheet);
  return sheet;
}

export async function closeFilterSheet(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  if (await sheet.isVisible()) {
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toBeHidden();
  }
}
