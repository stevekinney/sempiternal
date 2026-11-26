import { expect, type Page } from '@playwright/test';
import { defineRunCaptures } from '../../fixtures/run-now/captures.ts';
import {
  runHandlers,
  runPath,
  scenarios,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';

// The frame on each tab that has no page of its own yet: the header, the tabs and the placeholder
// the application draws, so the frame is read beside the design on every tab.

const answered = (scenario: RunScenario) => async (page: Page) => {
  await installGatewayStub(page, runHandlers(scenario).handlers);
};

for (const tab of ['history', 'messages', 'payloads', 'actions'] as const) {
  defineRunCaptures({
    id: `run-frame-${tab}`,
    path: `${runPath()}/${tab}`,
    fixture: answered(scenarios.open),
    ready: async (page) => {
      await expect(page.locator('[data-route-status="unbuilt"]')).toBeVisible();
      await expect(page.getByText('Running', { exact: true })).toBeVisible();
    },
  });
}

defineRunCaptures({
  id: 'run-frame-failure',
  path: `${runPath()}/failure`,
  fixture: answered(scenarios.failed),
  ready: async (page) => {
    await expect(page.locator('[data-route-status="unbuilt"]')).toBeVisible();
    await expect(page.getByText('Failed', { exact: true })).toBeVisible();
  },
});
