import type { Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { baseHandlers, path } from '../../fixtures/executions/stub-data.ts';

/** Stubs the gateway with the Executions defaults plus the handlers a spec brings, then opens the page. */
export async function open(
  page: Page,
  handlers: StubHandlers,
  at: string = path,
) {
  const stub = await installGatewayStub(page, baseHandlers(handlers));
  await visit(page, at);
  return stub;
}

export const table = (page: Page) =>
  page.getByRole('table', { name: 'Workflow executions' });
export const rowCount = (page: Page) => table(page).getByRole('rowheader');

export {
  appliedFilters,
  chooseSegment,
  closeFilterSheet,
  expectQuery,
  pressAdd,
  searchField,
  typeQuery,
} from '../../fixtures/executions/interactions.ts';
