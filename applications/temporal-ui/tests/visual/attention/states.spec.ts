import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  attentionStub,
  busyState,
  calmState,
} from '../../fixtures/attention/stubs.ts';
import { scrollPage } from '../../support/scroll.ts';

// The states of Attention beyond the busy page: loading (held in flight and never released, so what
// is measured is the placeholder), calm, a source that failed, no views directory, and the exact-Run
// details open. Each is measured for overlap and its screenshot is kept for the design review.

const path = '/connections/local/namespaces/default';

defineVisualChecks({
  routeId: 'attention-loading',
  path,
  fixture: async (page) => {
    const handlers = attentionStub(busyState());
    const pending = hold().released;
    await installGatewayStub(page, {
      ...handlers,
      'workflow.count': async () => {
        await pending;
        return { data: {} };
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'attention-calm',
  path: '/connections/local/namespaces/orders',
  fixture: async (page) => {
    await installGatewayStub(page, attentionStub(calmState()));
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="empty"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'attention-failed-source',
  path,
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...attentionStub(busyState()),
      'deployment.list': () => ({
        error: {
          code: 'UNAVAILABLE',
          message: 'The server is busy.',
          retry: 'safe-to-retry',
          outcome: 'not-dispatched',
        },
      }),
    });
  },
  ready: async (page) => {
    await expect(page.getByText('Some counts could not be read')).toBeVisible();
    await expect(page.getByText('4 things need you')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'attention-no-views',
  path,
  fixture: async (page) => {
    await installGatewayStub(
      page,
      attentionStub({ ...busyState(), views: null }),
    );
  },
  ready: async (page) => {
    await expect(
      page.getByText('Saved views are not configured here'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'attention-enrich',
  path,
  fixture: async (page) => {
    await installGatewayStub(page, attentionStub(busyState()));
  },
  ready: async (page) => {
    await page
      .getByRole('switch', {
        name: 'Look closer at the runs behind recent-failures',
      })
      .click();
    await expect(
      page.getByRole('table', {
        name: 'First runs of the view recent-failures, with exact-Run details',
      }),
    ).toBeVisible();
    // Clicking the switch scrolled the page to it; the capture is of the page from its top, so the
    // sticky header does not sit over the heading.
    await scrollPage(page, 'top');
  },
});
