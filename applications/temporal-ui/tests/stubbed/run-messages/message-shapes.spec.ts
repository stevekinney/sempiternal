import { expect, test } from '@playwright/test';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  messageRun,
  messagesPath,
} from '../../fixtures/run-messages/message-stubs.ts';

// A page that is still reading draws a placeholder in the loaded page's own markup. No spec measures
// that placeholder against the loaded page; this one checks that it is a placeholder and not a line
// of text.

test('[run-messages] the placeholder is the loaded markup held inert and hidden, with a skeleton over each block', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const release = hold();
  const stub = messageRun({ metadata: 'observed' });
  const metadata = stub.handlers['workflow.metadata'];
  if (metadata === undefined) throw new Error('no metadata handler');
  const { requests } = await installGatewayStub(page, {
    ...stub.handlers,
    'workflow.metadata': async (input) => {
      await release.released;
      return metadata(input);
    },
  });
  await visit(page, messagesPath());
  await expect(page.locator('[data-messages-loading]')).toBeVisible();
  await expect
    .poll(
      () => requests.filter((r) => r.operation === 'workflow.metadata').length,
    )
    .toBe(1);
  await expect(page.locator('[data-messages-loading] [inert]')).toHaveCount(2);
  await expect(
    page.locator('[data-messages-loading] .cinder-skeleton').first(),
  ).toBeVisible();
  release.release();
  await expect(page.locator('[data-messages-loading]')).toHaveCount(0);
});
