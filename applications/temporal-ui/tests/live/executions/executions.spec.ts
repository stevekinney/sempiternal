import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { Client, Connection } from '@temporalio/client';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { reload, visit } from '../../support/navigation.ts';

function seeded() {
  const state = readLiveState();
  const manifest = JSON.parse(readFileSync(state.manifest, 'utf8')) as {
    probe: { workflowId: string; runId: string };
    probeDefinition: { workflowType: string };
  };
  return {
    state,
    namespace: state.fixture.namespace,
    prefix: state.fixture.prefix,
    taskQueue: state.fixture.taskQueue,
    probe: manifest.probe,
    probeType: manifest.probeDefinition.workflowType,
    path: `/connections/live/namespaces/${encodeURIComponent(state.fixture.namespace)}/executions`,
  };
}

const rows = (page: import('@playwright/test').Page) =>
  page
    .getByRole('table', { name: 'Workflow executions' })
    .getByRole('rowheader');

test('[executions] the seeded namespace lists its seeded workflows', async ({
  page,
}) => {
  const { path, prefix } = seeded();
  await visit(page, path);
  await expect(
    page.getByRole('table', { name: 'Workflow executions' }),
  ).toBeVisible();
  await expect(page.getByText(/^\d+ of \d+ match$/)).toBeVisible();
  // Every workflow the fixture seeds is named with the fixture's own prefix.
  await expect(rows(page).filter({ hasText: prefix }).first()).toBeVisible();
});

test('[executions] a query typed in the filter goes into the address and survives a reload', async ({
  page,
}) => {
  const { path, probe, probeType } = seeded();
  await visit(page, path);
  const query = `WorkflowId = '${probe.workflowId}'`;
  await page.getByRole('searchbox').fill(query);
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(
    new RegExp(
      `[?&]query=${encodeURIComponent(query)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/%20/g, '(?:\\+|%20)')}`,
    ),
  );
  await expect(rows(page)).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: probe.workflowId, exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole('table')).toContainText(probeType);
  await reload(page);
  await expect(page.getByRole('searchbox')).toHaveValue(query);
  await expect(rows(page)).toHaveCount(1);
});

test('[executions] starting a seeded workflow type from the dialog lists it by its workflow id', async ({
  page,
}) => {
  const { state, namespace, path, probeType, taskQueue } = seeded();
  const workflowId = `ui-executions-${crypto.randomUUID().slice(0, 8)}`;
  const connection = await Connection.connect({ address: state.address });
  const client = new Client({ connection, namespace });
  try {
    await visit(page, path);
    await page.getByRole('button', { name: 'Start workflow' }).click();
    const dialog = page.getByRole('dialog', { name: 'Start a workflow' });
    await dialog.getByLabel('Workflow type', { exact: true }).fill(probeType);
    await dialog.getByLabel('Task queue', { exact: true }).fill(taskQueue);
    await dialog.getByLabel('Workflow ID', { exact: true }).fill(workflowId);
    await dialog.getByLabel('Arguments as a JSON array').fill('["pending"]');
    await dialog.getByRole('button', { name: 'Start workflow' }).click();
    await expect(page.getByText('Start request sent')).toBeVisible();
    await expect(
      page.getByText('does not prove that this request caused it', {
        exact: false,
      }),
    ).toBeVisible();
    // Visibility indexes a start a moment after the server accepts it, so wait on the server's own list.
    await expect
      .poll(
        async () => {
          for await (const found of client.workflow.list({
            query: `WorkflowId = '${workflowId}'`,
          }))
            return found.workflowId;
          return undefined;
        },
        { intervals: [250, 500, 1000], timeout: 15_000 },
      )
      .toBe(workflowId);
    await page.getByRole('link', { name: 'Find it by Workflow ID' }).click();
    await expect(
      page.getByRole('link', { name: workflowId, exact: true }).first(),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByRole('table')).toContainText('Running');
  } finally {
    await client.workflow
      .getHandle(workflowId)
      .terminate('executions live spec finished')
      .catch(() => undefined);
    await connection.close();
  }
});
