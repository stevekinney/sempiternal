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

export async function reload(page: Page): Promise<Response | null> {
  const response = await page.reload();
  if (response === null || response.ok()) await hydrated(page);
  return response;
}
