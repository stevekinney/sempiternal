import { expect, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  domainHandlers,
  failure,
  now,
  release,
  world,
  type StubType,
} from '../../fixtures/domain-view/domain-view.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// Every state of the domain view the design draws, each measured like every other route.

const base = '/connections/local/namespaces/default';
const domain = (type: string) => `${base}/workflow-types/${type}`;
const approvalType = approvals().name;
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = (types: StubType[] = world()) =>
  withHandlers(domainHandlers(types).handlers);
const loaded = async (page: Page) => {
  await expect(page.locator('[data-head]')).toBeVisible();
};

defineVisualChecks({
  routeId: 'domain view waiting',
  path: domain(approvalType),
  fixture: plain(),
  ready: loaded,
});

// Someone else decides the head while the page is open, and an approve finds it before sending.
const decidedFirst = world();
/** The head waits again, as it did before a check released it. */
const waitAgain = (types: StubType[]) => {
  const run = types[0]!.runs[0]!;
  delete run.decision;
  delete run.closedMinutes;
  run.version = 1;
  run.pending = false;
};
defineVisualChecks({
  routeId: 'domain view decided first',
  path: domain(approvalType),
  fixture: async (page) => {
    waitAgain(decidedFirst);
    await plain(decidedFirst)(page);
  },
  ready: async (page) => {
    await loaded(page);
    release(decidedFirst[0]!.runs[0]!, 'approved');
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('[data-decision-result]')).toContainText(
      'was decided by someone else',
    );
  },
});

// The version moves between the page's read and the update: the workflow refuses it as a
// `DecisionConflict`, and the page says another person decided first.
const conflicting = world();
const conflictHandlers = domainHandlers(conflicting).handlers;
defineVisualChecks({
  routeId: 'domain view version conflict',
  path: domain(approvalType),
  fixture: async (page) => {
    waitAgain(conflicting);
    await withHandlers({
      ...conflictHandlers,
      'workflow.update': (input, ...rest) => {
        conflicting[0]!.runs[0]!.version = 2;
        return (
          conflictHandlers['workflow.update'] as (...all: unknown[]) => never
        )(input, ...rest);
      },
    })(page);
  },
  ready: async (page) => {
    await loaded(page);
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('[data-decision-result]')).toContainText(
      'DecisionConflict',
    );
  },
});

defineVisualChecks({
  routeId: 'domain view update contract',
  path: domain('refundWorkflow'),
  fixture: plain(),
  ready: loaded,
});

defineVisualChecks({
  routeId: 'domain view nothing waiting',
  path: domain(approvalType),
  fixture: plain([{ ...approvals(), runs: [] }]),
  ready: async (page) => {
    await expect(page.locator('[data-nothing-waiting]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view no registered contract',
  path: domain('shipmentWorkflow'),
  fixture: plain(),
  ready: async (page) => {
    await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view held back',
  path: domain(approvalType),
  fixture: withHandlers({
    ...domainHandlers(world()).handlers,
    'connection.capabilities': capabilities({ 'workflow.update': 'forbidden' }),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="forbidden"]'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view loading',
  path: domain(approvalType),
  fixture: withHandlers({
    ...domainHandlers(world()).handlers,
    'application.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view read failed',
  path: domain(approvalType),
  fixture: withHandlers({
    ...domainHandlers(world()).handlers,
    'workflow.search': () => failure('UNAVAILABLE', 'Visibility is down.'),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-read-failure="UNAVAILABLE"]'),
    ).toBeVisible();
  },
});
