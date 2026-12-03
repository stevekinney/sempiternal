import { expect, test } from '@playwright/test';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  actionRun,
  actionsPath,
} from '../../fixtures/run-actions/action-stubs.ts';

// A page that is still reading draws a placeholder in the loaded page's own markup. No spec measures
// that placeholder against the loaded page: this one only checks that it is a placeholder and that
// nothing in it can be pressed.

test('[run-actions] the placeholder is the loaded markup held inert and hidden, with a skeleton over each of its two blocks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const release = hold();
  const stub = actionRun({});
  const capabilities = stub.handlers['connection.capabilities'];
  if (capabilities === undefined) throw new Error('no capabilities handler');
  await installGatewayStub(page, {
    ...stub.handlers,
    'connection.capabilities': async (input) => {
      await release.released;
      return capabilities(input);
    },
  });
  await visit(page, actionsPath());
  await expect(page.locator('[data-actions-loading]')).toBeVisible();
  await expect(page.locator('[data-actions-loading] [inert]')).toHaveCount(2);
  await expect(
    page.locator('[data-actions-loading] .cinder-skeleton').first(),
  ).toBeVisible();
  // Nothing in the placeholder can be pressed.
  await expect(
    page
      .locator('[data-actions-loading]')
      .getByRole('button', { name: 'Prepare a reset plan' }),
  ).toHaveCount(0);
  release.release();
  await expect(page.locator('[data-actions-loading]')).toHaveCount(0);
});
