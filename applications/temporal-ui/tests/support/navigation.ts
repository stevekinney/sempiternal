import { expect, type Page, type Response } from '@playwright/test';

// The server-rendered page shows controls before the app hydrates, and a control used before
// hydration has no handler. Every browser test navigates through these helpers, which return only
// once the root layout has marked the document as interactive.

async function hydrated(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute(
    'data-temporal-ui-hydrated',
    '',
  );
}

export async function visit(
  page: Page,
  path: string,
): Promise<Response | null> {
  const response = await page.goto(path);
  if (response === null || response.ok()) await hydrated(page);
  return response;
}

/**
 * What a page shows while it waits for data: Cinder's skeleton bars and groups, anything marked
 * `aria-busy`, the state gate's loading state, and the run pages' own placeholders. A page has read
 * its data once none of them is left.
 */
const placeholders = [
  '.cinder-skeleton',
  '[aria-busy="true"]',
  '[data-state-gate="loading"]',
  '[data-now-loading]',
  '[data-history-loading]',
  '[data-failure-loading]',
].join(', ');

/**
 * Waits for a hydrated page to finish loading its data. `visit` returns at hydration, before a
 * list's rows have arrived from the gateway, so a spec that reads links or rows uses this.
 */
export async function dataLoaded(page: Page): Promise<void> {
  await expect(
    page.locator(placeholders),
    `${new URL(page.url()).pathname} has finished loading its data`,
  ).toHaveCount(0, { timeout: 15_000 });
}

/** `visit`, then waits for the page to finish loading its data. */
export async function visitLoaded(
  page: Page,
  path: string,
): Promise<Response | null> {
  const response = await visit(page, path);
  if (response === null || response.ok()) await dataLoaded(page);
  return response;
}

export async function reload(page: Page): Promise<Response | null> {
  const response = await page.reload();
  if (response === null || response.ok()) await hydrated(page);
  return response;
}

/**
 * Navigates a page that runs no script and returns once the server's HTML has loaded. With
 * JavaScript off nothing hydrates, so `visit` would wait for a mark that never comes. It is for
 * specs that read the server's first paint and for nothing that uses a control.
 */
export async function visitServerRendered(
  page: Page,
  path: string,
): Promise<Response | null> {
  return page.goto(path, { waitUntil: 'load' });
}
