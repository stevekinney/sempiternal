import { expect } from '@playwright/test';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';

defineVisualChecks({
  routeId: 'command-journal',
  path: journalPath,
  fixture: async (page) => {
    await installGatewayStub(page, journalHandlers());
    await seedTabCommands(page);
  },
  ready: async (page) => {
    await expect(page.locator('[data-journal-entry]')).toHaveCount(8);
  },
});
