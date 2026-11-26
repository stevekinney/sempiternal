import { expect, test } from '@playwright/test';
import {
  chainHandlers,
  chainPath,
  shortChain,
  workflowId,
} from '../../fixtures/workflow-chain/stub-data.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { hold } from '../../support/hold.ts';
import { visit } from '../../support/navigation.ts';

// The chain page loads through the shared state gate: placeholders in the shape of what is coming
// while the read is in flight, and Cinder's EmptyState, on the page's left edge, for a workflow id
// with no run. Nothing above the content moves when the read arrives.

test('[workflow-chain] while the chain is read it shows placeholders, not a line of text, and the heading does not move when the runs arrive', async ({
  page,
}) => {
  const gate = hold();
  const handlers = chainHandlers({ runs: shortChain });
  const describe = handlers['workflow.describe'];
  if (describe === undefined) throw new Error('No describe handler');
  await installGatewayStub(page, {
    ...handlers,
    'workflow.describe': async (input) => {
      await gate.released;
      return describe(input);
    },
  });
  await visit(page, chainPath);
  const loading = page.locator('[data-state-gate="loading"]').first();
  await expect(loading).toBeVisible();
  await expect(loading).toContainText('Loading the workflow chain');
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: workflowId }),
  ).toBeVisible();
  const before = await page.getByRole('heading', { level: 1 }).boundingBox();
  const gateTop = (await loading.boundingBox())?.y;
  gate.release();
  await expect(
    page.getByRole('list', { name: 'Runs in this chain' }),
  ).toBeVisible();
  const after = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(after?.y).toBe(before?.y);
  const loaded = await page
    .locator('[data-state-gate="loaded"]')
    .first()
    .boundingBox();
  expect(loaded?.y).toBe(gateTop);
});

test('[workflow-chain] a workflow id with no run is an empty state on the left edge with a way to Executions', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...chainHandlers({ runs: shortChain }),
    'workflow.describe': () => ({
      error: {
        code: 'NOT_FOUND',
        message: 'Workflow execution not found.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await visit(page, chainPath);
  const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
  await expect(state).toBeVisible();
  await expect(
    state.getByRole('heading', { level: 2, name: 'No workflow with this id' }),
  ).toBeVisible();
  await expect(state.locator('.cinder-empty-state-icon')).toBeVisible();
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const box = await state.boundingBox();
  expect(box?.x).toBeCloseTo(heading?.x ?? -1, 0);
  const main = await page.locator('main').boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(
    (main?.x ?? 0) + (main?.width ?? 0),
    0,
  );
  await expect(
    state.getByRole('link', { name: 'Open Executions' }),
  ).toHaveAttribute('href', /\/namespaces\/default\/executions$/);
  await expect(page.getByRole('complementary')).toHaveCount(0);
  // The words and the action start on the heading's left edge, none of them centred, and the
  // namespace and the id in the sentence are monospace like the heading's.
  const left = heading?.x ?? -1;
  for (const part of [
    state.getByRole('heading', { level: 2 }),
    state.locator('.cinder-empty-state-details'),
    state.getByRole('link', { name: 'Open Executions' }),
  ]) {
    expect((await part.boundingBox())?.x, 'left edge').toBeCloseTo(left, 0);
  }
  const sentence = state.locator('.cinder-empty-state-details');
  await expect(sentence).toHaveText(
    'default has no run of account-4f2a, open or closed.',
  );
  const family = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily);
  const body = await sentence.evaluate(
    (element) => getComputedStyle(element).fontFamily,
  );
  expect(await family('h1 code')).not.toBe(body);
  for (const code of await sentence.locator('code').all())
    expect(
      await code.evaluate((element) => getComputedStyle(element).fontFamily),
    ).not.toBe(body);
  await expect(sentence.locator('code')).toHaveCount(2);
});

test('[workflow-chain] the workflow id and the run ids the page prints are monospace', async ({
  page,
}) => {
  await installGatewayStub(page, chainHandlers({ runs: shortChain }));
  await visit(page, chainPath);
  await expect(
    page.getByRole('list', { name: 'Runs in this chain' }),
  ).toBeVisible();
  const family = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily);
  const body = await family('p');
  for (const selector of [
    'h1 code',
    '.cinder-timeline-item__title',
    'table td code',
  ]) {
    expect(await family(selector), selector).not.toBe(body);
  }
});
