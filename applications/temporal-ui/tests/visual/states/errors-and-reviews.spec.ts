import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { hold } from '../../support/hold.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';
import {
  accepted,
  endpointHandlers,
  planHandlers,
} from '../../fixtures/nexus-endpoints/endpoints.ts';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import {
  chainHandlers,
  chainPath,
  shortChain,
} from '../../fixtures/workflow-chain/stub-data.ts';
import { scrollPage } from '../../support/scroll.ts';

// The states the other visual files leave out: the workflow chain loading, not found and failed,
// the namespaces and command journal failures, and the Nexus endpoints plan review. Each is
// measured for overlap and clipped text, and its screenshot is kept for the design review.

const refuse = (
  code: string,
  message: string,
  retry: 'safe-to-retry' | 'do-not-retry',
): StubAnswer => ({
  error: {
    code: code as never,
    message,
    retry,
    outcome: 'not-dispatched',
  },
});

const describeWith = (answer: () => Promise<StubAnswer> | StubAnswer) =>
  ({
    ...chainHandlers({ runs: shortChain }),
    'workflow.describe': answer,
  }) satisfies StubHandlers;

defineVisualChecks({
  routeId: 'workflow-chain-loading',
  path: chainPath,
  fixture: async (page) => {
    const pending = hold().released;
    await installGatewayStub(
      page,
      describeWith(async () => {
        await pending;
        return { data: {} };
      }),
    );
  },
  ready: async (page) => {
    await expect(
      page.locator('[data-state-gate="loading"]').first(),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workflow-chain-empty',
  path: chainPath,
  fixture: async (page) => {
    await installGatewayStub(
      page,
      describeWith(() =>
        refuse('NOT_FOUND', 'Workflow execution not found.', 'do-not-retry'),
      ),
    );
  },
  ready: async (page) => {
    await expect(
      page.locator('[data-chain-not-found] .cinder-empty-state'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workflow-chain-error',
  path: chainPath,
  fixture: async (page) => {
    await installGatewayStub(
      page,
      describeWith(() =>
        refuse('UNAVAILABLE', 'Temporal is down.', 'safe-to-retry'),
      ),
    );
  },
  ready: async (page) => {
    await expect(page.locator('[data-error-code="UNAVAILABLE"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespaces-error',
  path: '/connections/local/namespaces',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...listHandler(),
      ...namespaceCapabilities(),
      'namespace.list': () =>
        refuse('UNAVAILABLE', 'Temporal is down.', 'safe-to-retry'),
    });
  },
  ready: async (page) => {
    await expect(page.getByText('Namespaces could not be read')).toBeVisible();
    await expect(page.locator('[data-error-code="UNAVAILABLE"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'command-journal-error',
  path: journalPath,
  fixture: async (page) => {
    await installGatewayStub(
      page,
      journalHandlers({
        namespaceList: () =>
          refuse(
            'FORBIDDEN',
            'This caller may not list namespaces.',
            'do-not-retry',
          ),
      }),
    );
    await seedTabCommands(page, []);
  },
  ready: async (page) => {
    await expect(page.getByText('Receipts could not be read')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'nexus-endpoints-plan-review',
  path: '/connections/local/nexus-endpoints',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...namespaceListHandler(['default', 'payments']),
      ...endpointHandlers(),
      ...planHandlers(() => ({ data: accepted() })),
    });
  },
  ready: async (page) => {
    await page
      .getByRole('button', { name: 'Review delete of payments' })
      .click();
    await expect(page.locator('[data-plan-review]')).toBeVisible();
    await expect(page.locator('tr[data-reviewing]')).toHaveCount(1);
    await scrollPage(page, 'top');
  },
});
