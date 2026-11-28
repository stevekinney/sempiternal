import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The run frame and the Now page against the real, seeded Temporal server. The scratch run is
// started with no worker, so it stays open with a workflow task waiting, and a Signal is sent to it
// through the gateway itself, the way the Messages tab will.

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
const runPath = (workflowId: string, runId: string) =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}`;

test('[run-now] an open seeded run shows Following new events, and a Signal sent through the gateway appears as an event within 15 seconds', async ({
  page,
  request,
  baseURL,
}) => {
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('now');
    await visit(page, runPath(workflowId, runId));
    await expect(
      page.getByRole('heading', { level: 1, name: 'uiScratchWorkflow' }),
    ).toBeVisible();
    // The frame is derived from the one read: open, with no worker polling the scratch queue.
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    await expect(page.getByText(/No worker polls/)).toBeVisible();
    await expect(page.getByText('Following new events')).toBeVisible();
    const cited = page.locator('[data-shape-block="events"]');
    await expect(cited).not.toContainText('Workflow execution signaled');
    await gateway(page, request, baseURL, 'workflow.signal', {
      execution: execution(workflowId, runId),
      requestId: `run-now-live-${Date.now()}`,
      name: 'note',
      arguments: { encoding: 'application', values: [] },
    });
    await expect(cited).toContainText('Workflow execution signaled', {
      timeout: 15_000,
    });
  } finally {
    await scratch.close();
  }
});

test('[run-now] a closed seeded run shows its result, and its rail never offers to change the version', async ({
  page,
  request,
  baseURL,
}) => {
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('closed');
    await visit(page, '/connections');
    await gateway(page, request, baseURL, 'workflow.terminate', {
      execution: execution(workflowId, runId),
      reason: 'Closed by a UI spec',
    });
    await visit(page, runPath(workflowId, runId));
    await expect(page.locator('[data-run-header]')).toContainText('Terminated');
    const result = page.locator('[data-closed-result]');
    await expect(result.locator('.cinder-spotlight')).toContainText(
      'Terminated after',
    );
    await expect(result).toContainText('Reason given');
    await expect(result).toContainText('Closed by a UI spec');
    await expect(
      page.getByRole('link', { name: 'Change the version' }),
    ).toHaveCount(0);
    // A closed run is not followed.
    await expect(page.getByText('Following new events')).toHaveCount(0);
  } finally {
    await scratch.close();
  }
});

test('[run-now] the tabs of a seeded run are real links and moving among them keeps the frame', async ({
  page,
}) => {
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('tabs');
    await visit(page, runPath(workflowId, runId));
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    await page.locator('[data-run-frame]').evaluate((element) => {
      element.setAttribute('data-test-tag', 'mounted');
    });
    await page
      .getByRole('navigation', { name: 'Run sections' })
      .getByRole('link', { name: 'Messages' })
      .click();
    await expect(page.locator('[data-route-status="unbuilt"]')).toHaveAttribute(
      'data-route-id',
      'run-messages',
    );
    await expect(
      page.locator('[data-run-frame][data-test-tag="mounted"]'),
    ).toHaveCount(1);
    await expect(page.locator('[data-run-header]')).toContainText('Running');
  } finally {
    await scratch.close();
  }
});
