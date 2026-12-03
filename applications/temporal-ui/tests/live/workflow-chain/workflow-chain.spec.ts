import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

test('[workflow-chain] a started workflow with no worker is a chain of one open run whose build is not yet known', async ({
  page,
}) => {
  const state = readLiveState();
  const scratch = await openScratch(state.address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('chain');
    await visit(
      page,
      `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}`,
    );
    await expect(
      page.getByRole('heading', { level: 1, name: workflowId }),
    ).toBeVisible();
    const run = page.locator(`[data-run-id="${runId}"]`);
    await expect(run).toContainText('Running');
    await expect(run).not.toContainText('Current run');
    // No worker has taken a workflow task, so the server reports no build for the run yet.
    await expect(run).toContainText('Build not known yet');
    await expect(
      page.getByText('The trace found no relation between runs'),
    ).toBeVisible();
    // The one run is its line, which links to the run; the rail names it no second time.
    await expect(
      page.getByRole('link', { name: /^Open run …/ }),
    ).toHaveAttribute(
      'href',
      `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}`,
    );
  } finally {
    await scratch.close();
  }
});
