import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  batchHandlers,
  capabilities,
  finished,
  planHandlers,
  receiptHandlers,
  running,
  withFailures,
} from '../../fixtures/batches/batches.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { scrollPage } from '../../support/scroll.ts';
import { assertTouchTargets } from '../../support/touch-targets.ts';
import { animationsFinished } from '../../support/animation.ts';
import { visit } from '../../support/navigation.ts';

// Every state of the batches pages the design draws, each measured at a phone and a desktop width
// in light and dark, on a touch screen at 390 and 768, and for the page rhythm (`defineVisualChecks`).

const base = '/connections/local/namespaces/default';
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = withHandlers({
  ...batchHandlers([running, finished, withFailures]),
  ...planHandlers({ apply: accepted }),
});
const openStart = async (page: Page) => {
  await page.getByRole('button', { name: 'Start a batch' }).click();
  await expect(page.locator('[data-start-form]')).toBeVisible();
};

defineVisualChecks({
  routeId: 'batches',
  path: `${base}/batches`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByRole('table', { name: 'Batches' })).toBeVisible();
    await expect(page.getByText('40 of 60 handled')).toBeVisible();
    await expect(page.getByText('Finished with 3 failed')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches empty',
  path: `${base}/batches`,
  fixture: withHandlers({
    ...batchHandlers([]),
  }),
  ready: async (page) => {
    await expect(page.getByText('No batches yet')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches running',
  path: `${base}/batches/terminate-stuck-approvals`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-batch-progress]')).toBeVisible();
    await expect(page.getByText('Approvals stuck behind')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches finished',
  path: `${base}/batches/cancel-stale-subscriptions`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByText('1,204 of 1,204 handled')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches finished with failures',
  path: `${base}/batches/terminate-orphans`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByText('20 of 20 handled')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches start form',
  path: `${base}/batches`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByRole('table', { name: 'Batches' })).toBeVisible();
    await openStart(page);
  },
});

defineVisualChecks({
  routeId: 'batches start review',
  path: `${base}/batches`,
  fixture: plain,
  ready: async (page) => {
    await openStart(page);
    const form = page.locator('[data-start-form]');
    await form.locator('#batch-query').fill("WorkflowType = 'order'");
    await form.locator('#batch-reason').fill('Cleaning up');
    await form.getByRole('button', { name: 'Prepare plan' }).click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Start batch' }),
    ).toBeVisible();
    // Filling a field scrolls it under the sticky header; the page is measured from its top.
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'batches selected in executions',
  path: `${base}/batches?from=executions&count=3&workflowId=order-1&workflowId=order-2&workflowId=order-3`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-selected-count]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches query too large',
  path: `${base}/batches`,
  fixture: withHandlers({
    ...batchHandlers([running, finished]),
    ...planHandlers({ apply: accepted, frozen: 'too-large' }),
  }),
  ready: async (page) => {
    await openStart(page);
    const form = page.locator('[data-start-form]');
    await form.locator('#batch-query').fill("WorkflowType = 'order'");
    await form.locator('#batch-reason').fill('Cleaning up');
    await form.getByRole('button', { name: 'Prepare plan' }).click();
    await expect(
      page.getByRole('button', { name: 'Review it live instead' }),
    ).toBeVisible();
    // Filling a field scrolls it under the sticky header; the page is measured from its top.
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'batches selects no runs',
  path: `${base}/batches`,
  fixture: withHandlers({
    ...batchHandlers([running, finished]),
    ...planHandlers({ apply: accepted, frozen: 0 }),
  }),
  ready: async (page) => {
    await openStart(page);
    const form = page.locator('[data-start-form]');
    await form.locator('#batch-query').fill("WorkflowType = 'nothing'");
    await form.locator('#batch-reason').fill('Cleaning up');
    await form.getByRole('button', { name: 'Prepare plan' }).click();
    await expect(page.locator('[data-prepare-failure="none"]')).toBeVisible();
    // Filling a field scrolls it under the sticky header; the page is measured from its top.
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'batches live review',
  path: `${base}/batches`,
  fixture: plain,
  ready: async (page) => {
    await openStart(page);
    const form = page.locator('[data-start-form]');
    await form.locator('#batch-query').fill("WorkflowType = 'order'");
    await form.locator('#batch-reason').fill('Cleaning up');
    await form.getByRole('radio', { name: /Evaluate live/ }).check();
    await form.getByRole('button', { name: 'Prepare plan' }).click();
    await expect(
      page.getByText('A live query is not a list of runs'),
    ).toBeVisible();
    // Filling a field scrolls it under the sticky header; the page is measured from its top.
    await scrollPage(page, 'top');
  },
});

// The Add filter panel floats over the form, so it is measured for touch alone: the panel covers the
// controls under it by design, which the overlap check would report. It is a dialog, so the page
// rhythm does not measure it either.
for (const viewport of [
  { width: 390, height: 844, schemes: ['light', 'dark'] },
  { width: 768, height: 1024, schemes: ['light'] },
] as const) {
  for (const colorScheme of viewport.schemes) {
    const title = `[batches add filter] every control reaches 44 px where a touch lands at ${viewport.width}x${viewport.height} in ${colorScheme}`;
    test.describe(title, () => {
      test.use({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: true,
        isMobile: true,
        colorScheme,
      });
      test(title, async ({ page }) => {
        await plain(page);
        await visit(page, `${base}/batches`);
        await openStart(page);
        await page
          .locator('[data-start-form]')
          .getByRole('button', { name: 'Add filter' })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Add a filter' });
        await expect(dialog).toBeVisible();
        // A numeric attribute shows the number field and its steppers, which a finger must reach.
        await dialog
          .getByRole('combobox', { name: 'Attribute' })
          .fill('OrderTotal');
        await page.getByRole('option', { name: /^OrderTotal\b/ }).click();
        await expect(dialog.getByRole('spinbutton')).toBeVisible();
        await animationsFinished(dialog);
        await assertTouchTargets(page);
      });
    });
  }
}

defineVisualChecks({
  routeId: 'batches stop review',
  path: `${base}/batches/terminate-stuck-approvals`,
  fixture: plain,
  ready: async (page) => {
    await page
      .getByRole('button', {
        name: 'Review stopping terminate-stuck-approvals',
      })
      .click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Stop batch' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches stop review with a receipt',
  path: `${base}/batches/terminate-stuck-approvals`,
  fixture: withHandlers({
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
    ...receiptHandlers('accepted'),
  }),
  ready: async (page) => {
    await page
      .getByRole('button', {
        name: 'Review stopping terminate-stuck-approvals',
      })
      .click();
    await expect(
      page.getByText('A receipt for this write already exists'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches write receipt',
  path: `${base}/batches/terminate-stuck-approvals`,
  fixture: withHandlers({ ...batchHandlers(), ...receiptHandlers('accepted') }),
  ready: async (page) => {
    await page.getByText('Write receipt').click();
    await expect(page.locator('[data-batch-receipt]')).toContainText(
      'The host holds a receipt',
    );
  },
});

defineVisualChecks({
  routeId: 'batches held back',
  path: `${base}/batches`,
  fixture: withHandlers({
    ...batchHandlers(),
    'connection.capabilities': capabilities({ authorization: 'forbidden' }),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('You are not allowed to do this here'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches loading',
  path: `${base}/batches/terminate-stuck-approvals`,
  fixture: withHandlers({
    ...batchHandlers(),
    'batch.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'batches list loading',
  path: `${base}/batches`,
  fixture: withHandlers({
    ...batchHandlers(),
    'batch.list': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});
