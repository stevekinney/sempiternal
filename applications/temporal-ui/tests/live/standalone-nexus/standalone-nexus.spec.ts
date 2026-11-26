import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { visit } from '../../support/navigation.ts';

// The live server runs the `standard` feature profile, which leaves standalone Nexus operations
// switched off (`nexusoperation.enableStandalone=false`) while standalone activities are on. So
// the page that reads a standalone Nexus operation shows the server's refusal, in its own words.
test('[standalone-nexus] on the live server that does not enable standalone Nexus, the page says so and offers no action', async ({
  page,
}) => {
  await visit(
    page,
    `/connections/live/namespaces/default/nexus-operations/ui-scratch-operation/runs/${randomUUID()}`,
  );
  // The feature is named once, by the page's own description, and the reason says what to do about it.
  await expect(
    page.getByText('A standalone Nexus operation, started without a workflow.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Standalone Nexus operations are a separately enabled server feature',
    ),
  ).toHaveCount(0);
  await expect(page.locator('[data-capability-kind]')).toBeVisible();
  await expect(page.getByText('Standalone activities')).toHaveCount(0);
  for (const name of ['Review cancel', 'Review terminate', 'Review delete'])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
});
