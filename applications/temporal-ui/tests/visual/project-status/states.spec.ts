import { expect, type Page } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { hold } from '../../support/hold.ts';
import {
  installGatewayStub,
  type StubAnswer,
} from '../../support/gateway-stub.ts';
import {
  queueNames,
  scenario,
  statusHandlers,
  workflowIds,
  type Scenario,
} from '../../fixtures/project-status/stubs.ts';
import { scrollPage } from '../../support/scroll.ts';

// The states of Project status beyond the partial answer: loading (the first snapshot held in
// flight and never released), every child answered, no doctor handler, every child failed, and the
// picks at their limits. Each is measured for overlap and its screenshot is kept for the review.

const path = '/connections/local/namespaces/default/status';

const answered = (state: Partial<Scenario>) => async (page: Page) => {
  await installGatewayStub(page, statusHandlers(scenario(state)));
};

defineVisualChecks({
  routeId: 'project-status-loading',
  path,
  fixture: async (page) => {
    const handlers = statusHandlers(scenario());
    const pending = hold().released;
    await installGatewayStub(page, {
      ...handlers,
      'connection.status': async () => {
        await pending;
        return { data: {} };
      },
    });
  },
  ready: async (page) => {
    await expect(
      page.locator('[data-state-gate="loading"]', {
        hasText: 'Loading the first snapshot',
      }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'project-status-answered',
  path,
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'project-status-no-doctor',
  path,
  fixture: answered({ doctor: 'none' }),
  ready: async (page) => {
    await expect(
      page.getByText('Connection diagnostics need host configuration'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'project-status-doctor-failed',
  path,
  fixture: answered({ doctor: 'failed' }),
  ready: async (page) => {
    await expect(page.getByText(/\d+ of \d+ reads answered/)).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'project-status-doctor-skipped',
  path,
  fixture: answered({ doctor: 'skipped' }),
  ready: async (page) => {
    await expect(page.getByText('No check ran. 5 were skipped.')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'project-status-all-failed',
  path,
  fixture: answered({
    doctor: 'DEADLINE_EXCEEDED',
    queueFailures: Object.fromEntries(
      queueNames.slice(0, 3).map((name) => [name, 'UNAVAILABLE']),
    ),
    runFailures: Object.fromEntries(
      workflowIds.slice(0, 5).map((id) => [id, 'NOT_FOUND']),
    ),
  }),
  ready: async (page) => {
    await expect(page.getByText('0 of 9 reads answered')).toBeVisible();
  },
});

const choose = (page: Page, name: string) =>
  page.getByRole('checkbox', { name, exact: true });

// Nothing picked: the Task Queues and Runs sections say so in one sentence each.
defineVisualChecks({
  routeId: 'project-status-no-selection',
  path,
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
    for (const name of queueNames.slice(0, 3))
      await choose(page, name).uncheck();
    for (const id of workflowIds.slice(0, 5)) await choose(page, id).uncheck();
    await page.getByRole('button', { name: 'Take a new snapshot' }).click();
    await expect(page.getByText('No Task Queue is selected.')).toBeVisible();
    await scrollPage(page, 'top');
  },
});

// A pick changed after the snapshot, so the line under the headline says to take a new snapshot.
defineVisualChecks({
  routeId: 'project-status-stale-selection',
  path,
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
    await choose(page, 'search').check();
    await expect(
      page.getByText('Take a new snapshot to include it.'),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

// A second snapshot held in flight: the button is disabled and the first snapshot stays.
defineVisualChecks({
  routeId: 'project-status-refreshing',
  path,
  fixture: async (page) => {
    const handlers = statusHandlers(scenario());
    const answer = handlers['connection.status'];
    if (answer === undefined) throw new Error('No connection.status handler');
    const pending = hold().released;
    let calls = 0;
    await installGatewayStub(page, {
      ...handlers,
      'connection.status': async (input) => {
        calls += 1;
        if (calls > 1) await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
    await page.getByRole('button', { name: 'Take a new snapshot' }).click();
    await expect(
      page.getByRole('button', { name: 'Take a new snapshot' }),
    ).toBeDisabled();
    // The button is at the end of the page, and the capture reads from the top.
    await scrollPage(page, 'top');
  },
});

// The two lists that feed the picks cannot be read: each says so with its code, none is offered.
defineVisualChecks({
  routeId: 'project-status-picks-unreadable',
  path,
  fixture: async (page) => {
    const unavailable = (): StubAnswer => ({
      error: {
        code: 'UNAVAILABLE' as const,
        message: 'Temporal is down.',
        retry: 'safe-to-retry' as const,
        outcome: 'not-dispatched' as const,
      },
    });
    await installGatewayStub(page, {
      ...statusHandlers(scenario()),
      'worker.list': unavailable,
      'workflow.search': unavailable,
    });
  },
  ready: async (page) => {
    await expect(
      page.getByText('Task Queue choices could not be read'),
    ).toBeVisible();
  },
});

// Nothing to offer: no worker polls and the namespace has no Runs. Each section says why once, and
// no empty group of picks repeats it.
defineVisualChecks({
  routeId: 'project-status-nothing-offered',
  path,
  fixture: answered({ queues: [], runs: 0 }),
  ready: async (page) => {
    await expect(page.getByText('1 of 1 reads answered')).toBeVisible();
  },
});
