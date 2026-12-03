import { expect, type Page } from '@playwright/test';
import { defineRunCaptures } from '../../fixtures/run-now/captures.ts';
import {
  runHandlers,
  runPath,
  scenarios,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';
import { long } from '../../fixtures/run-history/history-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';

// The states of Now the design review reads: an open run, an open run with no worker, an open run that has started nothing, a closed
// run (completed, failed, continued as new), the placeholder while the run is being read, and a
// read that failed. The frame is the same in every one, and is read beside them.

const answered = (scenario: RunScenario) => async (page: Page) => {
  await installGatewayStub(page, runHandlers(scenario).handlers);
};

defineRunCaptures({
  id: 'run-now-open',
  path: runPath(),
  fixture: answered(scenarios.open),
  ready: async (page) => {
    await expect(page.getByText(/^Waiting on activity/)).toBeVisible();
    await expect(page.getByText('Following new events')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-open-no-worker',
  path: runPath(),
  fixture: answered(scenarios.noWorker),
  ready: async (page) => {
    await expect(page.getByText(/No worker polls/)).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-open-bare',
  path: runPath(),
  fixture: answered({
    status: 'running',
    blocker: 'workflow-task',
    workers: 'none',
    bare: true,
  }),
  ready: async (page) => {
    await expect(page.getByText('Waiting for a worker')).toBeVisible();
    await expect(page.getByText('Nothing has started yet.')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-closed-completed',
  path: runPath(),
  fixture: answered(scenarios.completed),
  ready: async (page) => {
    await expect(page.getByText(/^Completed after/)).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-closed-failed',
  path: runPath(),
  fixture: answered(scenarios.failed),
  ready: async (page) => {
    await expect(page.getByText(/^Failed after/)).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-continued-as-new',
  path: runPath(),
  fixture: answered(scenarios.continuedAsNew),
  ready: async (page) => {
    await expect(page.getByText(/^Continued as new after/)).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-loading',
  path: runPath(),
  fixture: async (page) => {
    const stub = runHandlers(scenarios.open);
    const pending = hold().released;
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async () => {
        await pending;
        return {
          data: {
            execution: {
              kind: 'workflow-execution',
              connectionId: 'local',
              namespace: 'default',
              workflowId: 'order-4f2a',
              runId: 'c0ffee00-0000-4000-8000-c0ffee000001',
            },
            source: 'history',
            entries: [],
          },
        };
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-now-loading="open"]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-error',
  path: runPath(),
  fixture: answered({ status: 'running', describeFails: 'UNAVAILABLE' }),
  ready: async (page) => {
    await expect(page.getByText('The run could not be read')).toBeVisible();
  },
});

// A run of 200 events: the chart packs every activity of it, and the page reads the History to
// draw them, open and closed.
defineRunCaptures({
  id: 'run-now-200-events-closed',
  path: runPath(),
  fixture: answered(long),
  ready: async (page) => {
    await expect(page.getByText(/^Completed after/)).toBeVisible();
    await expect(page.locator('[data-frontier]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-now-200-events-open',
  path: runPath(),
  fixture: answered({ ...long, status: 'running' }),
  ready: async (page) => {
    await expect(page.getByText(/^Waiting on activity/)).toBeVisible();
    await expect(page.locator('[data-frontier]')).toBeVisible();
  },
});
