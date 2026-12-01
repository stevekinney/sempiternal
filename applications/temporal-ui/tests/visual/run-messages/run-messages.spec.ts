import { expect, type Page } from '@playwright/test';
import {
  defineRunCaptures,
  type RunCapture,
} from '../../fixtures/run-now/captures.ts';
import {
  messageRun,
  messagesPath,
  type MessageStubOptions,
} from '../../fixtures/run-messages/message-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { scrollPage } from '../../support/scroll.ts';

// The states of Messages the design review reads: each source of handlers, a Query answered, a
// Signal and an Update shown as a pipeline, a typed value the manifest refused, a closed run, a run
// with no worker, a call the host holds back, a repeated Update refused, an Update the workflow
// rejected, the placeholder, and a read that was refused. Each is measured at 390 and 768 on a touch
// screen and at 1280, in light and dark.

// A press that sends scrolls the page to its control, and a sticky header over scrolled content is
// not a layout problem, so each state is measured from the top, as a person first sees it.
const capture = (spec: RunCapture) =>
  defineRunCaptures({
    ...spec,
    ready: async (page) => {
      await spec.ready(page);
      await scrollPage(page, 'top');
    },
  });

const answered = (options: MessageStubOptions) => async (page: Page) => {
  await installGatewayStub(page, messageRun(options).handlers);
};
const send = (page: Page, label: string) =>
  page.getByRole('button', { name: label, exact: true });
const kind = (page: Page, name: string) => page.getByRole('radio', { name });

capture({
  id: 'run-messages',
  path: messagesPath(),
  fixture: answered({ manifest: 'declared' }),
  ready: async (page) => {
    await expect(page.getByLabel('Approver')).toBeVisible();
  },
});

capture({
  id: 'run-messages-domain-view-link',
  path: messagesPath(),
  fixture: answered({ manifest: 'contract' }),
  ready: async (page) => {
    await expect(page.getByRole('link', { name: 'Domain view' })).toBeVisible();
  },
});

capture({
  id: 'run-messages-manifest-refused',
  path: messagesPath(),
  fixture: answered({ manifest: 'declared' }),
  ready: async (page) => {
    await page.getByLabel('Approver').fill('Dana 7');
    await send(page, 'Send signal').click();
    await expect(
      page.locator('[data-message-validation="manifest"]'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-query',
  path: messagesPath('?kind=query'),
  fixture: answered({ manifest: 'declared' }),
  ready: async (page) => {
    await send(page, 'Run query').click();
    await expect(page.locator('.cinder-payload-inspector')).toBeVisible();
  },
});

capture({
  id: 'run-messages-signal-sent',
  path: messagesPath(),
  fixture: answered({ manifest: 'declared' }),
  ready: async (page) => {
    await page.getByLabel('Approver').fill('dana');
    await send(page, 'Send signal').click();
    await expect(
      page.locator('.cinder-steps__item[data-cinder-state="complete"]'),
    ).toHaveCount(4);
  },
});

capture({
  id: 'run-messages-update-sent',
  path: messagesPath('?kind=update'),
  fixture: answered({ manifest: 'declared' }),
  ready: async (page) => {
    await page.getByLabel('Note').fill('gift wrap');
    await page.getByLabel('Update ID').fill('amend-9');
    await send(page, 'Send update').click();
    await expect(
      page.locator('.cinder-steps__item[data-cinder-state="complete"]'),
    ).toHaveCount(4);
  },
});

capture({
  id: 'run-messages-metadata',
  path: messagesPath(),
  fixture: answered({ metadata: 'observed' }),
  ready: async (page) => {
    await expect(page.locator('[data-form-source="metadata"]')).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'signal handlers' }),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-rejected',
  path: messagesPath(),
  fixture: answered({ metadata: 'rejected' }),
  ready: async (page) => {
    await expect(page.locator('[data-form-source="rejected"]')).toBeVisible();
  },
});

capture({
  id: 'run-messages-none',
  path: messagesPath(),
  fixture: answered({ metadata: 'fails' }),
  ready: async (page) => {
    await expect(page.locator('[data-form-source="none"]')).toBeVisible();
  },
});

capture({
  id: 'run-messages-closed',
  path: messagesPath(),
  fixture: answered({ run: { status: 'completed' }, manifest: 'declared' }),
  ready: async (page) => {
    await kind(page, 'Signal').click();
    await expect(
      page.getByText('The server refuses Signals once a run is closed.'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-no-worker',
  path: messagesPath(),
  fixture: answered({
    run: { status: 'running', workers: 'none' },
    manifest: 'declared',
  }),
  ready: async (page) => {
    await expect(page.locator('[data-worker-presence="none"]')).toBeVisible();
    await kind(page, 'Update').click();
    await expect(
      page.getByText('A worker has to run the workflow to accept an Update.'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-held-back',
  path: messagesPath(),
  fixture: answered({
    manifest: 'declared',
    held: 'host-configuration-required',
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="host-configuration"]'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-repeat-refused',
  path: messagesPath('?kind=update'),
  fixture: answered({ manifest: 'declared', receipt: 'accepted' }),
  ready: async (page) => {
    await page.getByLabel('Note').fill('gift wrap');
    await page.getByLabel('Update ID').fill('amend-9');
    await send(page, 'Send update').click();
    const refusal = page.locator('[data-message-refusal="already-sent"]');
    await refusal
      .getByRole('button', { name: 'Inspect the local receipt' })
      .click();
    await refusal
      .getByRole('button', { name: 'Check what Temporal shows' })
      .click();
    await expect(refusal).toContainText('Temporal shows');
    await expect(refusal).toContainText('Accepted');
  },
});

capture({
  id: 'run-messages-update-rejected',
  path: messagesPath('?kind=update'),
  fixture: answered({ manifest: 'declared', update: 'rejected' }),
  ready: async (page) => {
    await page.getByLabel('Note').fill('gift wrap');
    await page.getByLabel('Update ID').fill('amend-13');
    await send(page, 'Send update').click();
    await expect(
      page.getByText('The workflow rejected this Update'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-closed-no-worker',
  path: messagesPath(),
  fixture: answered({
    run: { status: 'completed' },
    manifest: 'declared',
    pollers: 0,
  }),
  ready: async (page) => {
    await expect(page.locator('[data-worker-presence="none"]')).toBeVisible();
    await expect(send(page, 'Run query')).toBeDisabled();
  },
});

capture({
  id: 'run-messages-closed-query',
  path: messagesPath(),
  fixture: answered({ run: { status: 'completed' }, manifest: 'declared' }),
  ready: async (page) => {
    await send(page, 'Run query').click();
    await expect(page.locator('.cinder-payload-inspector')).toBeVisible();
  },
});

capture({
  id: 'run-messages-no-receipt',
  path: messagesPath('?kind=update'),
  fixture: answered({ manifest: 'declared', receipt: 'not-configured' }),
  ready: async (page) => {
    await page.getByLabel('Note').fill('gift wrap');
    await page.getByLabel('Update ID').fill('amend-12');
    await send(page, 'Send update').click();
    await expect(
      page.getByText('Receipts are not configured here', { exact: false }),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-metadata-no-worker',
  path: messagesPath(),
  fixture: answered({ run: { status: 'running', workers: 'none' } }),
  ready: async (page) => {
    await expect(
      page.getByText(
        'Only a worker can answer the metadata Query, and none is polling.',
      ),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-loading',
  path: messagesPath(),
  fixture: async (page) => {
    const stub = messageRun({ manifest: 'declared' });
    const pending = hold().released;
    const answer = stub.handlers['connection.capabilities'];
    if (answer === undefined) throw new Error('no capabilities handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'connection.capabilities': async (input) => {
        await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-messages-loading]')).toBeVisible();
    await expect(
      page.locator('[data-messages-loading] .cinder-skeleton').first(),
    ).toBeVisible();
  },
});

capture({
  id: 'run-messages-forbidden',
  path: messagesPath(),
  fixture: async (page) => {
    const stub = messageRun({});
    await installGatewayStub(page, {
      ...stub.handlers,
      'workflow.describe': async () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'Not allowed.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-read-failure="FORBIDDEN"]')).toBeVisible();
  },
});
