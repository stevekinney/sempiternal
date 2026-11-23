import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  createEndpoint,
  endpointsNamed,
  gatewayFor,
  removeEndpointsNamed,
} from '../../fixtures/nexus-endpoints/gateway.ts';
import { visit } from '../../support/navigation.ts';

// Scratch endpoints are made and removed through the application's own gateway mount, with names no
// other spec shares. Endpoint creation has no designed form, so the page never creates one.
const prefix = `ui-scratch-endpoint-${randomUUID().slice(0, 8)}`;

test.afterEach(async ({ page, request, baseURL }) => {
  const call = await gatewayFor(page, request, baseURL ?? '', 'live');
  await removeEndpointsNamed(call, prefix);
});

test('[nexus-endpoints] the live list shows a scratch endpoint and its detail reads nexus-endpoint.describe', async ({
  page,
  request,
  baseURL,
}) => {
  await visit(page, '/connections');
  const call = await gatewayFor(page, request, baseURL ?? '', 'live');
  const name = `${prefix}-list`;
  const endpoint = await createEndpoint(call, name, {
    namespace: 'default',
    taskQueue: `${name}-queue`,
  });
  await visit(page, '/connections/live/nexus-endpoints');
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(row.getByText('A worker')).toBeVisible();
  await expect(row.getByText(`${name}-queue`)).toBeVisible();
  await expect(row.getByText(`v${endpoint.version}`)).toBeVisible();
  await visit(page, `/connections/live/nexus-endpoints/${endpoint.id}`);
  await expect(
    page.getByRole('heading', { name: `Endpoint ${name}` }),
  ).toBeVisible();
  await expect(page.locator('[data-endpoint-detail]')).toContainText(
    endpoint.id,
  );
});

test('[nexus-endpoints] deleting a live scratch endpoint through a reviewed plan removes it from the server', async ({
  page,
  request,
  baseURL,
}) => {
  await visit(page, '/connections');
  const call = await gatewayFor(page, request, baseURL ?? '', 'live');
  const name = `${prefix}-delete`;
  await createEndpoint(call, name, {
    namespace: 'default',
    taskQueue: `${name}-queue`,
  });
  await visit(page, '/connections/live/nexus-endpoints');
  await page.getByRole('button', { name: `Review deleting ${name}` }).click();
  await page
    .getByRole('button', { name: 'Apply plan: Delete endpoint' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await expect(
    page.getByText(`Temporal's list no longer shows ${name}.`),
  ).toBeVisible();
  await expect
    .poll(async () => (await endpointsNamed(call, name)).length, {
      intervals: [250],
      timeout: 15_000,
    })
    .toBe(0);
});
