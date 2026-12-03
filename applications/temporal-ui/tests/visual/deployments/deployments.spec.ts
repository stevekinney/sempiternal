import { expect, type Page } from '@playwright/test';
import {
  accepted,
  billing,
  capabilities,
  deploymentHandlers,
  drained,
  failure,
  listing,
  now,
  orders,
  planHandlers,
  ramping,
  retired,
  world,
  type StubDeployment,
} from '../../fixtures/deployments/deployments.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// Every state of the deployment pages the design draws, each measured like every other route.

const base = '/connections/local/namespaces/default';
const list = `${base}/deployments`;
const detail = (name: string, build: string) =>
  `${list}/${encodeURIComponent(name)}/versions/${encodeURIComponent(build)}`;
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = (deployments: StubDeployment[] = world()) =>
  withHandlers(deploymentHandlers(deployments));
const table = (page: Page) =>
  page.getByRole('table', { name: 'Worker deployments', exact: true });
const slider = (page: Page) =>
  page.getByRole('slider', { name: 'Share of new runs' });

defineVisualChecks({
  routeId: 'deployment list',
  path: list,
  fixture: plain([orders, billing]),
  ready: async (page) => {
    await expect(table(page)).toBeVisible();
    await expect(page.getByText('14 runs pinned')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment list empty',
  path: list,
  fixture: withHandlers({
    ...deploymentHandlers(),
    'deployment.list': () => ({ data: listing([]) }),
  }),
  ready: async (page) => {
    await expect(page.getByText('No deployments yet')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment list no versioning',
  path: list,
  fixture: withHandlers({
    ...deploymentHandlers(),
    'deployment.list': () =>
      failure('UNSUPPORTED', 'ListWorkerDeployments is not implemented.'),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('This server has no Worker Versioning'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment list loading',
  path: list,
  fixture: withHandlers({
    ...deploymentHandlers(),
    'deployment.list': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment list read failed',
  path: list,
  fixture: withHandlers({
    ...deploymentHandlers(),
    'deployment.list': () => failure('UNAVAILABLE', 'Temporal is down.'),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('The deployments could not be read'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment ramping',
  path: detail('orders', ramping.build),
  fixture: plain(),
  ready: async (page) => {
    await expect(page.locator('[data-deployment]')).toBeVisible();
    await expect(slider(page)).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment current',
  path: detail('orders', '2026.11.13'),
  fixture: plain(),
  ready: async (page) => {
    await expect(page.locator('[data-deployment]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment draining',
  path: detail('orders', '2026.11.06'),
  fixture: plain(),
  ready: async (page) => {
    await expect(
      page.locator('[data-version-cannot-be-deleted]'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment no versions',
  path: detail('retired', 'none'),
  fixture: plain(),
  ready: async (page) => {
    await expect(
      page.getByText('This deployment has no versions.'),
    ).toBeVisible();
    expect(retired.versions).toHaveLength(0);
  },
});

defineVisualChecks({
  routeId: 'deployment stale ramp',
  path: detail('orders', ramping.build),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    'deployment.set-ramping': () =>
      failure('CONFLICT', 'The deployment changed since it was read.'),
  }),
  ready: async (page) => {
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('button', { name: 'Set ramp to 30%' }).click();
    await expect(page.locator('[data-ramp-write="stale"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment managed ramp',
  path: detail('orders', ramping.build),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    'deployment.set-ramping': () =>
      failure('FORBIDDEN', 'The deployment is managed by another identity.'),
  }),
  ready: async (page) => {
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('button', { name: 'Set ramp to 30%' }).click();
    await expect(page.locator('[data-ramp-write="managed"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment held back',
  path: detail('orders', ramping.build),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    'connection.capabilities': capabilities({
      'deployment.set-ramping': 'host-configuration',
      'deployment.delete-version': 'forbidden',
    }),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="host-configuration"]'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment delete version review',
  path: detail('orders', '2026.11.13'),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    ...planHandlers(() => accepted()),
  }),
  ready: async (page) => {
    await page
      .getByRole('button', { name: `Review deleting ${drained.build}` })
      .click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Delete version' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment delete review',
  path: detail('retired', 'none'),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    ...planHandlers(() => accepted()),
  }),
  ready: async (page) => {
    await page
      .getByRole('button', { name: 'Review deleting the retired deployment' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Delete deployment' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment loading',
  path: detail('orders', ramping.build),
  fixture: withHandlers({
    ...deploymentHandlers(world()),
    'deployment.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'deployment not found',
  path: detail('nobody', 'b1'),
  fixture: plain(),
  ready: async (page) => {
    await expect(page.getByText('No deployment by this name')).toBeVisible();
  },
});
