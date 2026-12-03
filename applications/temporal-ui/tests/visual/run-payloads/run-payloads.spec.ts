import { expect, type Page } from '@playwright/test';
import { defineRunCaptures } from '../../fixtures/run-now/captures.ts';
import {
  encryptedPayload,
  payloadRun,
  payloadsPath,
  type PayloadStubOptions,
} from '../../fixtures/run-payloads/payload-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';

// The states of Payloads the design review reads: the run's own payloads, an encrypted payload
// before and after it is decoded, a refusal, a payload too large to show, a host with no payload
// operations, a payload open in a sheet on a phone, a run with none, the placeholder while the
// events are read, and a read that was refused. Each is measured at 390 and 768 on a touch screen
// and at 1280, in light and dark.

const answered = (options: PayloadStubOptions) => async (page: Page) => {
  await installGatewayStub(page, payloadRun(options).handlers);
};
const encrypted = { input: [encryptedPayload] };
const signal = { name: 'approve', input: { by: 'ops' } };

defineRunCaptures({
  id: 'run-payloads',
  path: payloadsPath(),
  fixture: answered({ activities: 3, signal }),
  ready: async (page) => {
    await expect(
      page.getByText('9 payloads in this run').first(),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-encrypted',
  path: payloadsPath(),
  fixture: answered({ ...encrypted, activities: 3, signal }),
  ready: async (page) => {
    await expect(
      page.getByText('Encrypted', { exact: true }).first(),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-decoded',
  path: payloadsPath('?payload=1-0'),
  fixture: answered({ ...encrypted, activities: 3, signal }),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Decode with codec' }).click();
    await expect(
      page.getByText('Decoded by the codec', { exact: true }),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-refused',
  path: payloadsPath('?payload=1-0'),
  fixture: answered({
    ...encrypted,
    activities: 3,
    decode: { kind: 'refused' },
  }),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Decode with codec' }).click();
    await expect(
      page.getByText('The codec refused to decode this payload'),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-too-large',
  path: payloadsPath('?payload=1-0'),
  fixture: answered({
    ...encrypted,
    activities: 3,
    decode: { kind: 'too-large' },
  }),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Decode with codec' }).click();
    await expect(
      page.getByText('This payload is too large to show here'),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-not-installed',
  path: payloadsPath('?payload=1-0'),
  fixture: answered({
    ...encrypted,
    activities: 3,
    decodeInstallation: 'host-configuration-required',
  }),
  ready: async (page) => {
    await expect(
      page.getByText('This host has not been set up for this'),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-none',
  path: payloadsPath(),
  fixture: answered({ none: true }),
  ready: async (page) => {
    await expect(page.getByText('This run has no payloads')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-loading',
  path: payloadsPath(),
  fixture: async (page) => {
    const stub = payloadRun({ activities: 4 });
    const pending = hold().released;
    const answer = stub.handlers['history.page'];
    if (answer === undefined) throw new Error('no history.page handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async (input) => {
        await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-payloads-loading]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-payloads-forbidden',
  path: payloadsPath(),
  fixture: async (page) => {
    const stub = payloadRun({});
    await installGatewayStub(page, {
      ...stub.handlers,
      'history.page': async () => ({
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
