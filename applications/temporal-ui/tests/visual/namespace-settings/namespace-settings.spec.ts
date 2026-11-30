import { expect, type Page } from '@playwright/test';
import {
  baseNamespace,
  capabilities,
  failure,
  legacyRule,
  settingsHandlers,
  type StubNamespace,
} from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// Every state of the namespace settings page the design draws, each measured like every other route.

const path = '/connections/local/namespaces/default/settings';
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = (state: StubNamespace = baseNamespace()) =>
  withHandlers(settingsHandlers(state));
const loaded = async (page: Page) => {
  await expect(page.locator('[data-namespace-settings]')).toBeVisible();
};

defineVisualChecks({
  routeId: 'namespace settings',
  path,
  fixture: plain(),
  ready: loaded,
});

defineVisualChecks({
  routeId: 'namespace settings two rules',
  path,
  fixture: plain({
    ...baseNamespace(),
    rules: [...baseNamespace().rules, legacyRule],
  }),
  ready: loaded,
});

defineVisualChecks({
  routeId: 'namespace settings no rules',
  path,
  fixture: plain({ ...baseNamespace(), rules: [] }),
  ready: async (page) => {
    await expect(
      page.getByText('No workflow rules in this namespace.'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings rules off',
  path,
  fixture: plain({ ...baseNamespace(), rulesOff: true }),
  ready: async (page) => {
    await expect(page.locator('[data-rules-off]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings archival without an address',
  path,
  fixture: plain({ ...baseNamespace(), archivalUri: undefined }),
  ready: async (page) => {
    await expect(page.locator('[data-archival-needs-address]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings operator grant',
  path,
  fixture: withHandlers({
    ...settingsHandlers(),
    'connection.capabilities': capabilities({
      'namespace.update': 'host-configuration',
      'namespace.remove-search-attributes': 'host-configuration',
      'workflow-rule.delete': 'host-configuration',
    }),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="host-configuration"]').first(),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings held back',
  path,
  fixture: withHandlers({
    ...settingsHandlers(),
    'connection.capabilities': capabilities({
      'namespace.update': 'forbidden',
      'workflow-rule.delete': 'unsupported',
    }),
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="forbidden"]'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings loading',
  path,
  fixture: withHandlers({
    ...settingsHandlers(),
    'namespace.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespace settings read failed',
  path,
  fixture: withHandlers({
    ...settingsHandlers(),
    'namespace.describe': () => failure('UNAVAILABLE', 'Temporal is down.'),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('Namespace settings could not be read'),
    ).toBeVisible();
  },
});
