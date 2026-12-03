import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import {
  readLiveState,
  scratchBundlePath,
} from '../../../../../tooling/temporal-ui-live-state.ts';

// The scratch helpers against the live server: create a namespace, a schedule and a workflow, stop and
// restart a worker, then remove everything. The teardown project then verifies the seeded fixture still
// verifies, so scratch data cannot have disturbed it.
test('[scratch] creates a namespace, schedule and workflow, restarts a worker, and removes what it made', async () => {
  const state = readLiveState();
  const scratch = await openScratch(state.address, 'default');
  let namespace = '';
  let workflowId = '';
  let scheduleId = '';
  try {
    namespace = await scratch.createNamespace();
    expect(await scratch.namespaceExists(namespace)).toBe(true);
    ({ scheduleId } = await scratch.createSchedule());
    // Temporal's schedule listing is visibility-backed, so a new schedule joins it a moment after
    // the create is accepted; the live project's ceiling for an eventually consistent read.
    await expect
      .poll(() => scratch.scheduleExists(scheduleId), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(true);
    const worker = await scratch.worker(scratchBundlePath);
    expect(worker.running).toBe(true);
    ({ workflowId } = await scratch.startWorkflow());
    await expect
      .poll(() => scratch.workflowIsOpen(workflowId), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(true);
    await worker.stop();
    expect(worker.running).toBe(false);
    await worker.start();
    expect(worker.running).toBe(true);
  } finally {
    await scratch.close();
  }
  const reopened = await openScratch(state.address, 'default');
  try {
    await expect
      .poll(() => reopened.scheduleExists(scheduleId), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(false);
    await expect
      .poll(() => reopened.workflowIsOpen(workflowId), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(false);
    await expect
      .poll(() => reopened.namespaceExists(namespace), {
        intervals: [250],
        timeout: 15_000,
      })
      .toBe(false);
  } finally {
    await reopened.close();
  }
});
