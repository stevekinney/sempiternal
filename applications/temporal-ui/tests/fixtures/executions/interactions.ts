import { expect, type Page } from '@playwright/test';

// Interactions with the Executions page that differ between a wide screen and a phone, shared by
// the stubbed and the visual specs.

/**
 * The query field. On a phone the filter bar folds its search field into a Filter drawer, and the
 * drawer opens a collapsed Search button first, so both are pressed when the field is not on the
 * page.
 */
export async function searchField(page: Page) {
  const field = page.getByRole('searchbox');
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Search', exact: true }).click();
  }
  await expect(field).toBeVisible();
  return field;
}

/** Closes the Filter drawer a phone opens for the search field, and does nothing on a wide screen. */
async function closeFilterDrawer(page: Page) {
  const drawer = page.getByRole('dialog', { name: 'Filter' });
  if (await drawer.isVisible()) {
    await drawer.getByRole('button', { name: 'Close drawer' }).click();
    await expect(drawer).toBeHidden();
  }
}

/** Types a query into the filter and, unless told not to, commits it with Enter. */
export async function typeQuery(page: Page, query: string, commit = true) {
  const field = await searchField(page);
  await field.fill(query);
  if (commit) await field.press('Enter');
  await closeFilterDrawer(page);
}

/** Checks what the query field holds, opening and closing the phone's Filter drawer around it. */
export async function expectQuery(page: Page, expected: string) {
  const field = await searchField(page);
  await expect(field).toHaveValue(expected);
  await closeFilterDrawer(page);
}

/**
 * Chooses a segment of the filter bar: a radio on a wide screen, and on a phone the Status menu
 * that the bar folds the segments into.
 */
export async function chooseSegment(page: Page, label: RegExp) {
  const radio = page.getByRole('radio', { name: label });
  if ((await radio.count()) > 0) {
    await radio.click();
    return;
  }
  // On a phone the bar folds the segments into a Status menu, which opens a list of options.
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: label }).click();
}
