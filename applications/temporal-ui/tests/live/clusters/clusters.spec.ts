import { expect, test } from '@playwright/test';
import { visit } from '../../support/navigation.ts';

// The live profile does not permit the cluster operations, and local trust refuses the cluster family
// unless a profile does. The page therefore shows the host's refusal as a reason and never a table,
// and offers neither a removal nor a way to connect a cluster.
test('[clusters] the live profile does not permit cluster operations, so the page renders the not-authorized reason', async ({
  page,
}) => {
  await visit(page, '/connections/live/clusters');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Clusters' }),
  ).toBeVisible();
  await expect(
    page.getByText('Your account cannot run this action'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /removing|connect cluster/i }),
  ).toHaveCount(0);
});
