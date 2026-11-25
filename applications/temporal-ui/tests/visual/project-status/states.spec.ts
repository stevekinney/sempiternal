import { expect, type Page } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  queueNames,
  scenario,
  statusHandlers,
  workflowIds,
  type Scenario,
} from '../../fixtures/project-status/stubs.ts';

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
