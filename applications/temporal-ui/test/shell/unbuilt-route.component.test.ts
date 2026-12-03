import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from '../../src/routes/[...unbuilt]/+page.svelte';

const data = {
  status: 'unbuilt',
  routeId: 'run-history',
  label: 'Run: history',
  pattern:
    '/connections/:connectionId/namespaces/:namespace/workflows/:workflowId/runs/:runId/history',
  parameters: {},
};

test('the placeholder names the page in a sentence, without the registry prefix or the raw route template', async () => {
  const screen = await render(Page, { data } as never);
  const text = screen.container.textContent ?? '';
  expect(text).toContain(
    'History is part of the design and has a place in the navigation, but its page has not been built.',
  );
  expect(text).not.toContain('Run:');
  expect(text).not.toContain(':runId');
  expect(screen.container.querySelector('code')).toBeNull();
});

test('the placeholder keeps the markers the browser tests read', async () => {
  const screen = await render(Page, { data } as never);
  const marker = screen.container.querySelector(
    '[data-route-status="unbuilt"]',
  ) as HTMLElement;
  expect(marker.dataset.routeId).toBe('run-history');
  expect(marker.dataset.routeParameters).toBe('{}');
});

test('a label with no group prefix is capitalised as it is', async () => {
  const screen = await render(Page, {
    data: { ...data, label: 'schedules' },
  } as never);
  expect(screen.container.textContent).toContain(
    'Schedules is part of the design',
  );
});
