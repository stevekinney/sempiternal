import { expect, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  domainHandlers,
  failure,
  now,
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
  path: domain('approval'),
  fixture: plain(),
  ready: loaded,
});

// Someone else decides the head while the page is open, and an approve finds it before sending.
const decidedFirst = world();
defineVisualChecks({
  routeId: 'domain view decided first',
  path: domain('approval'),
  fixture: async (page) => {
    const run = decidedFirst[0]!.runs[0]!;
    delete run.outcome;
    delete run.decidedBy;
    await plain(decidedFirst)(page);
  },
  ready: async (page) => {
    await loaded(page);
    const run = decidedFirst[0]!.runs[0]!;
    run.outcome = 'Approved';
    run.decidedBy = 'ops-oncall';
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('[data-decision-result]')).toContainText(
      'was decided by ops-oncall',
    );
  },
});

defineVisualChecks({
  routeId: 'domain view update contract',
  path: domain('refund'),
  fixture: plain(),
  ready: loaded,
});

defineVisualChecks({
  routeId: 'domain view nothing waiting',
  path: domain('approval'),
  fixture: plain([{ ...approvals(), runs: [] }]),
  ready: async (page) => {
    await expect(page.locator('[data-nothing-waiting]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view no registered contract',
  path: domain('shipment'),
  fixture: plain(),
  ready: async (page) => {
    await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view held back',
  path: domain('approval'),
  fixture: withHandlers({
    ...domainHandlers(world()).handlers,
    'connection.capabilities': capabilities({ 'workflow.signal': 'forbidden' }),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="forbidden"]'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'domain view loading',
  path: domain('approval'),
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
  path: domain('approval'),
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
