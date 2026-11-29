import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The Actions tab against the real, seeded Temporal server. The scratch run is started with no
// worker, so it stays open with a workflow task waiting. Terminating it goes through a reviewed plan
// (`plan.prepare`, then `plan.apply` with the digest), and `workflow.describe` is what reports the
// run Terminated afterwards, on the run's header and on the review's own read-back.

const base = (workflowId: string, runId: string) =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}`;

test('[run-actions] a scratch seeded run is terminated through a reviewed plan, and Describe reports it Terminated', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('actions');
    await visit(page, `${base(workflowId, runId)}/actions?action=terminate`);
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    await page
      .getByRole('button', { name: 'Review termination', exact: true })
      .click();
    const review = page.locator('[data-plan-review]');
    await expect(review).toContainText('Terminate', { timeout: 15_000 });
    await expect(review.locator('[data-plan-stage="review"]')).toBeVisible({
      timeout: 15_000,
    });
    await review.getByRole('button', { name: 'Apply plan: Terminate' }).click();
    await review.getByRole('button', { name: /press again to apply/i }).click();
    await expect(
      review.locator('.cinder-callout__title', {
        hasText: 'Temporal shows Terminated',
      }),
    ).toBeVisible({ timeout: 15_000 });
    // Describe, read again by the page, is what reports it.
    await expect(page.locator('[data-run-header]')).toContainText(
      'Terminated',
      { timeout: 15_000 },
    );
    await expect(page.locator('[data-action-panel]')).toContainText(
      'There is nothing left to terminate.',
    );
  } finally {
    await scratch.close();
  }
});
