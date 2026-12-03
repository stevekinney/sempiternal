import { expect } from '@playwright/test';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { scrollPage } from '../../support/scroll.ts';

defineVisualChecks({
  routeId: 'command-journal',
  path: journalPath,
  fixture: async (page) => {
    await installGatewayStub(page, journalHandlers());
    await seedTabCommands(page);
  },
  ready: async (page) => {
    await expect(page.locator('[data-journal-entry]')).toHaveCount(8);
    // The design draws an observation under every entry that can be checked, so the page is
    // measured with each one read: seven callouts, and the signal's note that it has no receipt.
    const checks = page.getByRole('button', {
      name: /^Check what Temporal shows for /,
    });
    await expect(checks).toHaveCount(7);
    for (let remaining = 7; remaining > 0; remaining -= 1)
      await checks.first().click();
    await expect(
      page.locator('[data-journal-entry] .cinder-callout'),
    ).toHaveCount(7);
    // Clicking the last check scrolled the page, and the sticky header would cover a link there.
    await scrollPage(page, 'top');
  },
});
