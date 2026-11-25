import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { PageLinks } from '../../../src/generated/links.js';
import PageHost from './fixtures/page-host.svelte';
import { scriptedTransport, type Call, type Handlers } from './support.js';

const runId = (counter: number) =>
  `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
const payload = (value: unknown) => ({
  metadata: { encoding: btoa('json/plain') },
  data: btoa(JSON.stringify(value)),
});
const row = (
  workflowId: string,
  counter: number,
  attributes: Record<string, unknown> = {},
) => ({
  execution: {
    kind: 'workflow-execution',
    connectionId: 'local',
    namespace: 'orders',
    workflowId,
    runId: runId(counter),
  },
  status: 'running',
  statusCode: 1,
  workflowType: 'order',
  startTime: { seconds: '1000', nanos: 0 },
  observation: {
    searchAttributes: {
      indexedFields: Object.fromEntries(
        Object.entries(attributes).map(([name, value]) => [
          name,
          payload(value),
        ]),
      ),
    },
  },
});

const base: Handlers = {
  'workflow.search': () => ({ entries: [row('order-1', 1)] }),
  'workflow.count': () => ({ count: '1', groups: [], observation: {} }),
  'namespace.search-attributes': () => ({
    systemAttributes: {
      WorkflowId: 'keyword',
      TemporalScheduledById: 'keyword',
    },
    customAttributes: {},
    storageSchema: {},
    observation: {},
  }),
  'connection.capabilities': (input: { checks: { operation: string }[] }) => ({
    observedAt: 1,
    checks: input.checks.map(({ operation }) => ({
      operation,
      installation: 'host-configuration-required',
      authorization: 'not-applicable',
    })),
  }),
  'application.describe': () => {
    throw new Error('not installed');
  },
  'standalone-activity.count': () => ({
    count: '0',
    groups: [],
    observation: {},
  }),
  'standalone-nexus.count': () => ({ count: '0', groups: [], observation: {} }),
};

const links: PageLinks = {
  schedules: ({ connectionId, namespace, scheduleId }) =>
    `/connections/${connectionId}/namespaces/${namespace}/schedules/${scheduleId ?? ''}`,
  'run-now': ({ connectionId, namespace, workflowId, runId: run }) =>
    `/connections/${connectionId}/namespaces/${namespace}/workflows/${workflowId}/runs/${run}`,
};

function mount(
  handlers: Handlers,
  props: { links?: PageLinks; search?: string } = {},
) {
  const scripted = scriptedTransport({ ...base, ...handlers });
  return {
    ...scripted,
    screen: render(PageHost, { transport: scripted.transport, ...props }),
  };
}
const ofOperation = (calls: Call[], id: string) =>
  calls.filter((call) => call.id === id);

describe('[executions] schedule links', () => {
  const search = `query=${encodeURIComponent("TemporalScheduledById = 'nightly-reconcile'")}`;

  test('a query on a schedule id links to the schedule when the host has a schedules link', async () => {
    const { screen } = mount({}, { links, search });
    const view = await screen;
    const link = view.getByRole('link', { name: 'nightly-reconcile' });
    await expect.element(link).toBeVisible();
    expect(link.element().getAttribute('href')).toBe(
      '/connections/local/namespaces/orders/schedules/nightly-reconcile',
    );
  });

  test('without a schedules link the schedule id is plain text and nothing links', async () => {
    const { screen } = mount({}, { search });
    const view = await screen;
    await expect.element(view.getByText('nightly-reconcile')).toBeVisible();
    expect(view.getByRole('link').elements()).toHaveLength(0);
  });
});

describe('[executions] scope', () => {
  test('reads the namespace the host granted, whatever the address says', async () => {
    const { screen, calls } = mount(
      {},
      { search: "namespace=other&query=WorkflowType%20%3D%20'order'" },
    );
    const view = await screen;
    await expect.element(view.getByText('order-1')).toBeVisible();
    const searched = ofOperation(calls, 'workflow.search').map(
      (call) =>
        (call.input as { criteria: { namespace: string; query: string } })
          .criteria,
    );
    expect(searched).toEqual([
      { namespace: 'orders', query: "WorkflowType = 'order'" },
    ]);
  });

  test('a link that names a view reads the query instead when the host has no views directory', async () => {
    const { screen, calls } = mount(
      {},
      { search: 'view=failed-orders&query=Q' },
    );
    const view = await screen;
    await expect.element(view.getByText('order-1')).toBeVisible();
    expect(ofOperation(calls, 'view.run')).toHaveLength(0);
    expect(ofOperation(calls, 'workflow.search')).toHaveLength(1);
  });
});

describe('[executions] pinned versions', () => {
  test('with no rows the caption names the version the query asked about', async () => {
    const { screen } = mount(
      { 'workflow.search': () => ({ entries: [] }) },
      {
        search: `query=${encodeURIComponent("TemporalWorkerDeploymentVersion = 'orders:2026.11.06'")}`,
      },
    );
    const view = await screen;
    await expect
      .element(view.getByText('No workflow runs match'))
      .toBeVisible();
    await expect
      .element(view.getByText(/pinned to\s+orders 2026\.11\.06/))
      .toBeVisible();
  });
});

describe('[executions] rows without a run link', () => {
  test('a host with no run link shows the workflow id and run as text', async () => {
    const { screen } = mount({});
    const view = await screen;
    await expect.element(view.getByText('order-1')).toBeVisible();
    expect(view.getByRole('link').elements()).toHaveLength(0);
  });

  test('a host with the run link links the workflow id and the run to it', async () => {
    const { screen } = mount({}, { links });
    const view = await screen;
    const link = view.getByRole('link', { name: 'order-1' });
    await expect.element(link).toBeVisible();
    expect(link.element().getAttribute('href')).toBe(
      `/connections/local/namespaces/orders/workflows/order-1/runs/${runId(1)}`,
    );
  });
});
