import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The History tab against the real, seeded Temporal server. The scratch run is started with no
// worker, so it stays open with a workflow task waiting, and a Signal is sent to it through the
// gateway itself, the way the Messages tab will.

async function gateway(
  page: Page,
  request: APIRequestContext,
  baseURL: string | undefined,
  operation: string,
  input: unknown,
) {
  const session = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'temporal-ui-session',
  );
  expect(session, 'the layout issues the session cookie').toBeDefined();
  const response = await request.post('/temporal/live', {
    headers: {
      origin: baseURL ?? '',
      cookie: `${session?.name}=${session?.value}`,
    },
    data: {
      version: 1,
      operation,
      context: { connectionId: 'live', authorizationKey: session?.value },
      input,
    },
  });
  expect(response.status(), operation).toBe(200);
}

const execution = (workflowId: string, runId: string) => ({
  kind: 'workflow-execution',
  connectionId: 'live',
  namespace: 'default',
  workflowId,
  runId,
});
const historyPath = (workflowId: string, runId: string) =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}/history`;

test('[run-history] an open seeded run says it is following, and a Signal sent through the gateway appears as an event in the log within 15 seconds', async ({
  page,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('history');
    await visit(page, historyPath(workflowId, runId));
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    await expect(page.getByText('Following new events')).toBeVisible();
    const log = page.locator('[data-run-history]');
    await expect(log).toContainText('Workflow execution started');
    await expect(log).not.toContainText('Workflow execution signaled');
    await gateway(page, request, baseURL, 'workflow.signal', {
      execution: execution(workflowId, runId),
      requestId: `run-history-live-${Date.now()}`,
      name: 'note',
      arguments: { encoding: 'application', values: [] },
    });
    await expect(log).toContainText('Workflow execution signaled', {
      timeout: 15_000,
    });
  } finally {
    await scratch.close();
  }
});

test('[run-history] a closed seeded run lists its events, says how long it ran, and opens the event that closed it from its address', async ({
  page,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('history-closed');
    await visit(page, '/connections');
    await gateway(page, request, baseURL, 'workflow.terminate', {
      execution: execution(workflowId, runId),
      reason: 'Closed by a UI spec',
    });
    await visit(page, historyPath(workflowId, runId));
    await expect(page.locator('[data-run-header]')).toContainText('Terminated');
    await expect(page.getByText(/^Closed after /)).toBeVisible();
    await expect(page.getByText('Following new events')).toHaveCount(0);
    const terminated = page
      .locator('[data-run-history] .cinder-badge')
      .filter({ hasText: 'Workflow execution terminated' });
    await expect(terminated).toHaveAttribute('data-cinder-variant', 'warning');
    // The closing event is the last one, and its address opens it with the reason it was given.
    const row = page.getByRole('row', {
      name: /Workflow execution terminated/,
    });
    const number = (await row.getByRole('rowheader').innerText())
      .replace(/\D/g, '')
      .trim();
    await visit(page, `${historyPath(workflowId, runId)}?event=${number}`);
    await expect(page.locator('#event-detail')).toContainText(
      'Closed by a UI spec',
    );
  } finally {
    await scratch.close();
  }
});
