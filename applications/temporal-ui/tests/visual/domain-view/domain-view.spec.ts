import { expect, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  domainHandlers,
  failure,
  decideElsewhere,
  now,
  revise,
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
/** The world each page's stub serves, so a check can change it once the page has read it. */
const worlds = new WeakMap<Page, StubType[]>();
const withWorld = async (page: Page) => {
  const types = world();
  worlds.set(page, types);
  await plain(types)(page);
};
const loaded = async (page: Page) => {
  await expect(page.locator('[data-head]')).toBeVisible();
};

defineVisualChecks({
  routeId: 'domain view waiting',
  path: domain(approvalType),
  fixture: plain(),
  ready: loaded,
});

// Someone else decides the head while the page is open: the Workflow refuses the second decision.
defineVisualChecks({
  routeId: 'domain view decided first',
  path: domain(approvalType),
  fixture: withWorld,
  ready: async (page) => {
    await loaded(page);
    const types = worlds.get(page)!;
    decideElsewhere(types[0]!.runs[0]!, 'approved', 'dana', false);
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('[data-decision-result]')).toContainText(
      'DecisionConflict',
    );
  },
});

// The requester revises the request between the page's read and the decision: the Workflow
// refuses it as stale, and the page asks for it to be reviewed again.
defineVisualChecks({
  routeId: 'domain view stale revision',
  path: domain(approvalType),
  fixture: withWorld,
  ready: async (page) => {
    await loaded(page);
    const types = worlds.get(page)!;
    revise(types[0]!.runs[0]!);
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('[data-decision-result]')).toContainText(
      'StaleRevision',
    );
  },
});

defineVisualChecks({
  routeId: 'domain view decided',
  path: domain(approvalType),
  fixture: plain(),
  ready: async (page) => {
    await loaded(page);
    await page.getByRole('radio', { name: 'Decided (2)' }).click();
    await expect(page.locator('[data-decided-list]')).toBeVisible();
  },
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
    'connection.capabilities': capabilities({ 'approval.decide': 'forbidden' }),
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
