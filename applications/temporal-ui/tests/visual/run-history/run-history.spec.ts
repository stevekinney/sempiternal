import { expect, type Page } from '@playwright/test';
import { defineRunCaptures } from '../../fixtures/run-now/captures.ts';
import {
  runHandlers,
  scenarios,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  eventIdOf,
  historyPath,
  long,
  rich,
  richOpen,
} from '../../fixtures/run-history/history-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';

// The states of History the design review reads: a closed run's log, an open run that is followed,
// the timeline lens, an event opened beside the log, a log of 200 events, a log with a gap, the
// placeholder while the events are read, and a read that was refused. Each is measured at 390 and
// 768 on a touch screen and at 1280, in light and dark.

const answered = (scenario: RunScenario) => async (page: Page) => {
  await installGatewayStub(page, runHandlers(scenario).handlers);
};

defineRunCaptures({
  id: 'run-history',
  path: historyPath(),
  fixture: answered(rich),
  ready: async (page) => {
    await expect(page.getByText(/^Closed after/)).toBeVisible();
    await expect(
      page.getByText(/^Workflow (execution )?completed$/).first(),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-open',
  path: historyPath(),
  fixture: answered(richOpen),
  ready: async (page) => {
    await expect(page.getByText('Following new events')).toBeVisible();
    await expect(
      page.getByText(/^Workflow (execution )?signaled$/).first(),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-timeline',
  path: `${historyPath()}?lens=timeline`,
  fixture: answered(rich),
  ready: async (page) => {
    await expect(page.locator('[data-frontier]')).toBeVisible();
    await expect(page.getByText('Signals and markers')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-event',
  path: `${historyPath()}?event=${eventIdOf(rich, 'child-workflow-execution-started')}`,
  fixture: answered(rich),
  ready: async (page) => {
    await expect(page.locator('#event-detail')).toBeVisible();
    await expect(page.locator('#event-detail')).toContainText('Raw event');
  },
});

// 200 events: the log a long run draws, with a link to an event far down it.
defineRunCaptures({
  id: 'run-history-200-events',
  path: `${historyPath()}?event=150`,
  fixture: answered(long),
  ready: async (page) => {
    await expect(page.locator('#event-detail')).toBeVisible();
    await expect(page.getByText('200 events').first()).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-gap',
  path: historyPath(),
  fixture: answered({ status: 'running', omit: [6, 7] }),
  ready: async (page) => {
    await expect(page.getByText('History has a gap')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-loading',
  path: historyPath(),
  fixture: async (page) => {
    const stub = runHandlers(scenarios.open);
    const pending = hold().released;
    const answer = stub.handlers['history.page'];
    if (answer === undefined) throw new Error('no history.page handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async (input) => {
        await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-history-loading="log"]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-history-forbidden',
  path: historyPath(),
  fixture: async (page) => {
    const stub = runHandlers(scenarios.open);
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'Not allowed.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-read-failure="FORBIDDEN"]')).toBeVisible();
  },
});
