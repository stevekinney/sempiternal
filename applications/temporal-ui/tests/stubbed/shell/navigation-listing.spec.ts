import { expect, test } from '@playwright/test';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The design lists every page in every state. A page whose link needs something not yet in scope
// is listed without a link, and its accessible name says what to open first.
test('[shell] every page is listed, and one that cannot open yet is disabled with its reason', async ({
  page,
}) => {
  await installGatewayStub(page, namespaceListHandler(['default']));
  await visit(page, '/connections/local/namespaces/default/executions');
  // Under 900 px the pages live in a drawer behind the menu button, so the list is read once that
  // drawer is open. At the desktop width the rail is always there.
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 900)
    await page.getByRole('button', { name: 'All pages' }).click();
  const navigation = page.getByRole('navigation', { name: 'Pages' });
  const taskQueue = navigation.getByRole('button', {
    name: 'Task queue, Open a task queue first',
  });
  await expect(taskQueue).toBeDisabled();
  await expect(
    navigation.getByRole('button', {
      name: 'Run: history, Open a workflow first',
    }),
  ).toBeDisabled();
  await expect(
    navigation.getByRole('link', { name: 'Executions' }),
  ).toHaveAttribute('href', '/connections/local/namespaces/default/executions');
});
