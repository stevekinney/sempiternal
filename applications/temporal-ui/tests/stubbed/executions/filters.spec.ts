import { expect, test, type Page } from '@playwright/test';
import {
  attributesHandler,
  orders,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import { animationsFinished } from '../../support/animation.ts';
import { expectQuery, open } from './support.ts';

async function openFilter(page: Page) {
  const trigger = page.getByRole('button', {
    name: 'Add a filter by attribute type',
  });
  await trigger.click();
  const region = page.getByRole('form').or(page.locator('form.builder'));
  await animationsFinished(page.locator('form.builder'));
  return region;
}

const lastQuery = (calls: { criteria: { query: string } }[]) =>
  calls.at(-1)?.criteria.query;

test('[executions] the typed filter builds a keyword clause with the operators a keyword has', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  await openFilter(page);
  await page.getByLabel('Attribute', { exact: true }).selectOption('Region');
  await expect(
    page.getByLabel('Operator', { exact: true }).locator('option'),
  ).toHaveText([
    'is',
    'is not',
    'is one of',
    'is none of',
    'starts with',
    'is not set',
    'is set',
  ]);
  await page
    .getByLabel('Operator', { exact: true })
    .selectOption('STARTS_WITH');
  await page.getByLabel('Value', { exact: true }).fill("eu-w'est");
  await page.getByRole('button', { name: 'Add to the query' }).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe("Region STARTS_WITH 'eu-w\\'est'");
  await expectQuery(page, "Region STARTS_WITH 'eu-w\\'est'");
});

test('[executions] the typed filter builds a range for a number and joins clauses with AND', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  await openFilter(page);
  await page
    .getByLabel('Attribute', { exact: true })
    .selectOption('OrderTotal');
  await page.getByLabel('Operator', { exact: true }).selectOption('BETWEEN');
  await page.getByLabel('From', { exact: true }).fill('100');
  await page.getByLabel('To', { exact: true }).fill('400.5');
  await page.getByRole('button', { name: 'Add to the query' }).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe('OrderTotal BETWEEN 100 AND 400.5');
  await page.getByLabel('Attribute', { exact: true }).selectOption('IsVip');
  await page.getByRole('button', { name: 'Add to the query' }).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe('OrderTotal BETWEEN 100 AND 400.5 AND IsVip = true');
});

test('[executions] the typed filter refuses a value that does not suit the type and sends nothing', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  await openFilter(page);
  await page
    .getByLabel('Attribute', { exact: true })
    .selectOption('OrderTotal');
  await page.getByLabel('Value', { exact: true }).fill('lots');
  const before = calls.length;
  await page.getByRole('button', { name: 'Add to the query' }).click();
  await expect(page.getByText('Enter a number')).toBeVisible();
  await page.waitForTimeout(300);
  expect(calls).toHaveLength(before);
});

test('[executions] an attribute whose type the server did not report gets only is and is not', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, {
    ...searchPages([orders(3)], calls as never),
    ...attributesHandler({ Legacy: 'unknown' }),
  });
  await openFilter(page);
  await page.getByLabel('Attribute', { exact: true }).selectOption('Legacy');
  await expect(
    page.getByLabel('Operator', { exact: true }).locator('option'),
  ).toHaveText(['is', 'is not']);
  await expect(
    page.getByText(/The server did not report this attribute's type/),
  ).toBeVisible();
  await page.getByLabel('Value', { exact: true }).fill('anything at all');
  await page.getByRole('button', { name: 'Add to the query' }).click();
  await expect.poll(() => lastQuery(calls)).toBe("Legacy = 'anything at all'");
});
