import { expect, test, type Page } from '@playwright/test';
import { endpointHandlers } from '../../fixtures/nexus-endpoints/endpoints.ts';
import { clusterHandlers } from '../../fixtures/clusters/clusters.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
  tabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// An empty collection is Cinder's EmptyState, used as its README says: under the page header, in
// the content column, with its own title, one sentence and a glyph, and none of the page's filters
// or counts. It is not a line of text floating in a void.
async function expectEmptyState(page: Page, title: string) {
  const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
  await expect(state).toBeVisible();
  await expect(
    state.getByRole('heading', { level: 2, name: title }),
  ).toBeVisible();
  // It has a glyph, so it reads as an empty state, and no table, list or other chrome beside it.
  await expect(state.locator('.cinder-empty-state-icon')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const box = await state.boundingBox();
  expect(heading).not.toBeNull();
  expect(box).not.toBeNull();
  // It sits in the content column: it starts at the heading's edge and runs the column's width.
  expect(box?.x).toBeCloseTo(heading?.x ?? -1, 0);
  const main = await page.locator('main').boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(
    (main?.x ?? 0) + (main?.width ?? 0),
    0,
  );
  // It sits under the heading, in the top half of the window, and is never centred in a tall one.
  expect(box?.y ?? 0).toBeGreaterThan(
    (heading?.y ?? 0) + (heading?.height ?? 0),
  );
  expect(box?.y ?? 0).toBeLessThan((page.viewportSize()?.height ?? 800) / 2);
  // The state has one filled primary at most.
  await expect(
    page.locator(
      'main .cinder-button[data-cinder-variant="primary"], main .button-variant-primary',
    ),
  ).toHaveCount(0);
}

async function open(page: Page, handlers: StubHandlers, path: string) {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default']),
    ...handlers,
  });
  await visit(page, path);
}

test('[namespaces] an empty list is an empty state under the heading, in the content column', async ({
  page,
}) => {
  await open(
    page,
    { ...listHandler([]), ...namespaceCapabilities() },
    '/connections/local/namespaces',
  );
  await expectEmptyState(page, 'No namespaces on this connection');
});

test('[nexus-endpoints] an empty list is an empty state under the heading, in the content column', async ({
  page,
}) => {
  await open(page, endpointHandlers([]), '/connections/local/nexus-endpoints');
  await expectEmptyState(page, 'This server has no Nexus endpoints');
});

test('[clusters] an empty list is an empty state under the heading, in the content column', async ({
  page,
}) => {
  await open(page, clusterHandlers([]), '/connections/local/clusters');
  await expectEmptyState(page, 'No clusters are listed');
});

test('[command-journal] an empty journal is an empty state under the heading, with no filter over nothing', async ({
  page,
}) => {
  await installGatewayStub(page, journalHandlers({ receipts: [] }));
  await seedTabCommands(page, []);
  await visit(page, journalPath);
  await expectEmptyState(page, 'No commands yet');
  // No control over an empty list: there is nothing to filter.
  await expect(page.getByRole('radio', { name: 'Rejected' })).toHaveCount(0);
});

test('[command-journal] a filter that hides every entry offers Clear filters', async ({
  page,
}) => {
  await installGatewayStub(page, journalHandlers({ receipts: [] }));
  await seedTabCommands(page, [tabCommands[2]]);
  await visit(page, journalPath);
  await page.getByRole('radio', { name: 'Rejected' }).check();
  const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
  await expect(
    state.getByRole('heading', { name: 'Nothing matches this filter' }),
  ).toBeVisible();
  await state.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText('Signal approve to order-ord-061')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'All' })).toBeChecked();
});
