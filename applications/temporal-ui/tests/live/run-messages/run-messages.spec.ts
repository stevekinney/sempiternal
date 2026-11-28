import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The Messages tab against the real, seeded Temporal server. The scratch run is started with no
// worker, so it stays open with a workflow task waiting; the host declares no manifest. A Signal is
// sent through the composer itself, and the History tab then shows it as an event.

const base = (workflowId: string, runId: string) =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}`;

test('[run-messages] a Signal sent from the composer to an open seeded run is recorded, and the History tab shows it as an event', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('messages');
    await visit(page, `${base(workflowId, runId)}/messages`);
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    // No manifest, and no worker to ask: the name is typed, and nothing is checked.
    const source = page.locator('[data-form-source="metadata"]');
    await expect(source).toContainText(
      'Only a worker can answer the metadata Query, and none is polling.',
    );
    await expect(page.locator('[data-worker-presence="none"]')).toBeVisible();
    // With no worker, queries and updates are held back and signals are not.
    await page.getByRole('radio', { name: 'Update' }).click();
    await expect(
      page.getByRole('button', { name: 'Send update', exact: true }),
    ).toBeDisabled();
    await page.getByRole('radio', { name: 'Signal' }).click();
    await page.getByLabel('Handler name').fill('note');
    await page.getByLabel('Arguments as a JSON array').fill('["ping"]');
    await page
      .getByRole('button', { name: 'Send signal', exact: true })
      .click();
    const result = page.locator('[data-message-result="sent"]');
    await expect(result).toContainText('Recorded in history', {
      timeout: 15_000,
    });
    await expect(
      result.locator('.cinder-steps__item[data-cinder-state="complete"]'),
    ).toHaveCount(4, { timeout: 15_000 });
    // The History tab, reached from the link the result gives, shows the event the page saw.
    await result
      .getByRole('link', { name: 'See the event in the History' })
      .click();
    await expect(page).toHaveURL(/history\?event=\d+/);
    await expect(page.locator('[data-run-history]')).toContainText(
      'Workflow execution signaled',
      { timeout: 15_000 },
    );
  } finally {
    await scratch.close();
  }
});
