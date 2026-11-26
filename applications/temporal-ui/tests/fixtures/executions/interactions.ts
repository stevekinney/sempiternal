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
  // The bar is on the page before it is asked which form it took.
  await expect(
    page.getByRole('search', { name: 'Execution filters' }),
  ).toBeVisible();
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter' });
    await expect(drawer).toBeVisible();
    // The button names the query it holds once there is one, and stays open when it was left open.
    const search = drawer.getByRole('button', { name: /^Search/ });
    await expect(search).toBeVisible();
    if ((await search.getAttribute('aria-expanded')) !== 'true')
      await search.click();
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
  const radios = page.getByRole('radio');
  const status = page.getByRole('combobox', { name: 'Status' });
  await expect(radios.first().or(status)).toBeVisible();
  if ((await radios.count()) > 0) {
    // A segment's count arrives after the bar, so the label can still be changing.
    const radio = page.getByRole('radio', { name: label });
    await expect(radio).toBeVisible();
    await radio.click();
    return;
  }
  // On a phone the bar folds the segments into a Status menu, which opens a list of options.
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: label }).click();
}
