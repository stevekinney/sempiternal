import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import {
  readLiveState,
  scratchBundlePath,
} from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The Failure tab against the real, seeded Temporal server. A scratch worker runs a workflow that
// fails at once with an application failure that cannot be retried, and the page reads the failure
// `workflow.result` returns and the History that records it.

const path = (workflowId: string, runId: string, tab: string) =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}${tab}`;

test('[run-failure] a seeded run that failed names its root cause, says it cannot be retried, cites the event that closed it, and offers the Failure tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    await scratch.worker(scratchBundlePath);
    const { workflowId, runId } = await scratch.startWorkflow('failure', {
      failing: true,
    });
    await expect
      .poll(() => scratch.workflowIsOpen(workflowId), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(false);
    await visit(page, path(workflowId, runId, '/failure'));
    const failure = page.locator('[data-run-failure]');
    await expect(failure).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-run-header]')).toContainText('Failed');
    await expect(failure.locator('.cinder-spotlight')).toContainText(
      'Card declined',
    );
    await expect(failure.locator('.cinder-spotlight')).toContainText(
      'Root cause',
    );
    // The workflow's own code raised it, with no activity around it, and it is not retryable.
    await expect(failure.locator('.origin')).toContainText(
      'Raised inside the workflow code.',
    );
    await expect(failure.locator('[data-failure-retry]')).toContainText(
      'Non-retryable',
    );
    // The event that closed the run is the one cited, and it is a link into the real History.
    const cited = failure.locator('.events li a');
    await expect(cited).toHaveCount(1);
    await expect(cited).toContainText('Workflow execution failed');
    await expect(cited).toHaveAttribute('href', /\/history\?event=\d+$/);
    // Nothing wrapped it.
    await expect(page.getByRole('list', { name: 'Failure chain' })).toHaveCount(
      0,
    );
    await expect(
      page
        .getByRole('navigation', { name: 'Run sections' })
        .getByRole('link', { name: 'Failure' }),
    ).toHaveAttribute('aria-current', 'page');
  } finally {
    await scratch.close();
  }
});
