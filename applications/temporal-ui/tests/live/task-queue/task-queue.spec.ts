import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import {
  readLiveState,
  scratchBundlePath,
} from '../../../../../tooling/temporal-ui-live-state.ts';
import { gatewayFor } from '../../fixtures/schedules/gateway.ts';
import { reload, visit } from '../../support/navigation.ts';

const base = '/connections/live/namespaces/default';

test('[task-queue] a live queue shows the pollers of the worker that polls it, and its diagnosis reads no pollers once the worker has stopped', async ({
  page,
  request,
  baseURL,
}) => {
  const state = readLiveState();
  const scratch = await openScratch(state.address, 'default');
  try {
    await visit(page, '/connections');
    const call = await gatewayFor(page, request, baseURL ?? '', 'live');
    const queue = {
      kind: 'task-queue',
      connectionId: 'live',
      namespace: 'default',
      taskQueue: scratch.taskQueue,
      taskType: 'workflow',
    };
    const pollerList = async () => {
      const read = await call('task-queue.section', {
        queue,
        section: 'pollers',
      });
      return (
        (read.data as { pollers?: { identity?: string }[] } | undefined)
          ?.pollers ?? []
      );
    };
    const pollers = async () => (await pollerList()).length;
    // A worker of the fixture package polls the scratch queue, which no other spec uses.
    const worker = await scratch.worker(scratchBundlePath);
    // The 15 s is the live project's own ceiling for an eventually consistent read: the matching
    // service lists a poller once its first long poll has arrived, a moment after the worker starts.
    await expect
      .poll(pollers, { timeout: 15_000, intervals: [500] })
      .toBeGreaterThan(0);

    // The page names the poller: the table, and a headline that says who polls.
    await visit(page, `${base}/task-queues/${scratch.taskQueue}/workflow`);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: new RegExp(scratch.taskQueue),
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('table', {
        name: `Pollers on ${scratch.taskQueue}, workflow`,
      }),
    ).toBeVisible();
    await expect(page.locator('[data-queue-statistics]')).toContainText(
      /poller/,
    );
    // The row is the scratch worker's own: the identity the server reports for its poller.
    const identity = (await pollerList()).find(
      (poller) => poller.identity !== undefined && poller.identity !== '',
    )?.identity;
    expect(
      identity,
      'the server reports an identity for the poller',
    ).toBeTruthy();
    await expect(
      page
        .getByRole('table', {
          name: `Pollers on ${scratch.taskQueue}, workflow`,
        })
        .getByRole('row')
        .filter({ hasText: identity! }),
    ).not.toHaveCount(0);

    // Once the worker is stopped, Temporal reports no recent pollers and the diagnosis says so.
    await worker.stop();
    // The server forgets a poller after four seconds (`matching.PollerHistoryTTL`, see
    // `temporal-ui-live-setup.ts`), so the ceiling covers that and one poll interval.
    await expect.poll(pollers, { timeout: 15_000, intervals: [500] }).toBe(0);
    await reload(page);
    await page.getByRole('button', { name: 'Diagnose this queue' }).click();
    // The diagnosis reads the queue's pollers and its worker registry, which answers once the
    // server has dropped the stopped poller; the same ceiling as the poll above.
    await expect(
      page.locator('[data-finding="no-recent-pollers"]'),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-no-pollers]')).toContainText(
      'No pollers in the last 5 minutes.',
    );
  } finally {
    await scratch.close();
  }
});
