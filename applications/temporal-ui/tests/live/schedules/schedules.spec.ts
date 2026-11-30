import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import {
  gatewayFor,
  listedSchedules,
  terminateRun,
} from '../../fixtures/schedules/gateway.ts';
import { visit } from '../../support/navigation.ts';

const base = '/connections/live/namespaces/default';

test('[schedules] a live scratch schedule is listed, triggered, deleted through a reviewed plan, and schedule.list no longer holds it', async ({
  page,
  request,
  baseURL,
}) => {
  const state = readLiveState();
  const scratch = await openScratch(state.address, 'default');
  let started: { workflowId: string; runId: string } | undefined;
  try {
    await visit(page, '/connections');
    const call = await gatewayFor(page, request, baseURL ?? '', 'live');
    // A paused scratch schedule, made through the fixture package, never starts a run by itself.
    const { scheduleId } = await scratch.createSchedule('schedule');
    // Temporal's schedule listing is visibility-backed, so a new schedule joins it a moment after
    // the create is accepted, not at that moment: the same ceiling the delete below polls under.
    await expect
      .poll(
        async () =>
          (await listedSchedules(call, 'default')).includes(scheduleId),
        {
          intervals: [250],
          timeout: 15_000,
        },
      )
      .toBe(true);

    // It is listed, with its state and its own page.
    await visit(page, `${base}/schedules`);
    const row = page
      .getByRole('table', { name: 'Schedules', exact: true })
      .getByRole('row')
      .filter({ hasText: scheduleId });
    await expect(row).toBeVisible();
    await expect(row.getByText('Paused', { exact: true })).toBeVisible();
    await row.getByRole('link', { name: scheduleId }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: new RegExp(scheduleId) }),
    ).toBeVisible();

    // Trigger now starts a run, which Temporal lists under Recent runs.
    await page.getByRole('button', { name: 'Trigger now' }).click();
    const runs = page.locator('[data-recent-runs] a');
    // The 15 s is the live project's own ceiling for an eventually consistent read: Temporal lists a
    // schedule's started run in its info a moment after the trigger, and the page reads it again.
    await expect(runs).toHaveCount(1, { timeout: 15_000 });
    const href = (await runs.first().getAttribute('href')) ?? '';
    const match = /\/workflows\/([^/]+)\/runs\/([^/]+)$/.exec(href);
    if (match?.[1] !== undefined && match[2] !== undefined)
      started = {
        workflowId: decodeURIComponent(match[1]),
        runId: decodeURIComponent(match[2]),
      };

    // Deleting goes through a reviewed plan.
    await page
      .getByRole('button', { name: `Review deletion of ${scheduleId}` })
      .click();
    await page
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .click();
    await page.getByRole('button', { name: /press again/i }).click();
    await expect(page.getByText(`${scheduleId} was deleted`)).toBeVisible();
    // The same ceiling: Temporal's schedule listing is visibility-backed, so a deleted schedule
    // leaves it after a short delay and not at the moment the delete is accepted.
    await expect
      .poll(
        async () =>
          (await listedSchedules(call, 'default')).includes(scheduleId),
        {
          intervals: [250],
          timeout: 15_000,
        },
      )
      .toBe(false);
    if (started !== undefined)
      await terminateRun(
        call,
        'live',
        'default',
        started.workflowId,
        started.runId,
      );
  } finally {
    await scratch.close();
  }
});
